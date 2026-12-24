// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.DriveTests.finite;
import static com.kinetic.tuning.DriveTests.wrap;

/**
 * What a drive test reads each loop (wheels, pose, velocity, IMU, pods, and battery), the motion worked out from it, and
 * the sample row. {@link DriveProc} adds the guards and the life cycle.
 *
 * <p><b>Samples.</b> Each test declares its columns at start (up to 32): {@code t} (seconds since the start),
 * {@code phase}, the test's own columns, {@code p0..} (the powers sent), {@code vbatt}, {@code x, y, h} (pose, project
 * frame, inches and radians), {@code vx, vy, w} (robot-frame velocity), {@code pos0.., vel0..} (wheel ticks and
 * ticks/s), {@code gx, gy, gz} (IMU rad/s), and {@code pod0.., podv0..}; lower groups are left out when the row would
 * pass 32.
 */
abstract class DriveReadings {
    static final int MAX_COLUMNS = 32;
    static final int MAX_PODS = 4;
    static final int BATTERY_EVERY = 5;
    /** Motion detection for hand tests. */
    static final double STILL_TICKS = 4, MOVED_TICKS = 200, STILL_IN = 0.1, MOVED_IN = 2, STILL_RAD = 0.01,
            MOVED_RAD = 0.35;

    final DriveIO io;
    final int n;

    // readings, refreshed every step (no allocation per loop)
    final double[] pos, vel, pos0, lastPos;
    /** The powers sent. */
    final double[] out;
    final double[] pose = new double[3], rv = new double[3], imu = new double[3], v3 = new double[3];
    final double[] podPos = new double[MAX_PODS], podVel = new double[MAX_PODS], pod0 = new double[MAX_PODS],
            lastPod = new double[MAX_PODS];
    boolean hasPose, hasVel, hasImu;
    int podCount;
    double vbatt = Double.NaN, vStart = Double.NaN;
    int loops;
    private final double[] prevPose = new double[3];
    private boolean havePrev;
    private double prevT;

    // start pose and heading tracking
    final double[] start = new double[3], lastMovePose = new double[3];
    double turned;
    private double lastH;
    private boolean haveH;

    /** Seconds since the start. */
    double t;
    int phase;

    // motion tracking for hand tests
    boolean moved;
    double lastMoveT;

    // the sample row
    String[] columns = new String[0];
    private int[] sources = new int[0];
    double[] row = new double[0];
    boolean rowFresh;
    final double[] extra = new double[8];

    DriveReadings(DriveIO io) {
        this.io = io;
        int c = io.motorCount();
        this.n = c < 0 ? 0 : c;
        pos = new double[n];
        vel = new double[n];
        out = new double[n];
        pos0 = new double[n];
        lastPos = new double[n];
    }

    /** Names of this test's own columns (at most 8), written from {@link #extra}. */
    String[] extraColumns() {
        return null;
    }

    /** Displacement from {@code o} along o's forward axis (in). */
    double fwdFrom(double[] o) {
        double dx = pose[0] - o[0], dy = pose[1] - o[1];
        return dx * Math.cos(o[2]) + dy * Math.sin(o[2]);
    }

    /** Displacement from {@code o} along o's left axis (in). */
    double leftFrom(double[] o) {
        double dx = pose[0] - o[0], dy = pose[1] - o[1];
        return -dx * Math.sin(o[2]) + dy * Math.cos(o[2]);
    }

    /** Robot-frame speed along the test axis: x (0), y (1), or omega (2); NaN when unknown. */
    double speed(int axis) {
        return v3[axis];
    }

    /** Snapshot of the pose and readings as a result entry {dx, dy, dh, wheels[], pods[]} relative to {@code o}. */
    Map<String, Object> delta(double[] o, double h0, double[] wheels0, double[] pods0) {
        Map<String, Object> m = Json.obj("dx", hasPose ? fwdFrom(o) : Double.NaN,
                "dy", hasPose ? leftFrom(o) : Double.NaN, "dh", turned - h0);
        double[] w = new double[n];
        for (int i = 0; i < n; i++) w[i] = pos[i] - wheels0[i];
        m.put("wheels", w);
        double[] pd = new double[podCount];
        for (int i = 0; i < podCount; i++) pd[i] = podPos[i] - pods0[i];
        m.put("pods", pd);
        return m;
    }

    double[] wheelSnapshot() {
        return pos.clone();
    }

    double[] podSnapshot() {
        return podPos.clone();
    }

    /** Seconds since the last motion (hand tests); {@link #moved} says whether the robot moved at all. */
    double stillFor() {
        return t - lastMoveT;
    }

    void sense() {
        io.wheelPositions(pos);
        io.wheelVelocities(vel);
        hasPose = io.pose(pose) && finite(pose[0]) && finite(pose[1]) && finite(pose[2]);
        hasVel = io.robotVelocity(rv) && finite(rv[0]) && finite(rv[1]) && finite(rv[2]);
        hasImu = io.imuRates(imu) && finite(imu[0]) && finite(imu[1]) && finite(imu[2]);
        int pc = io.pods(podPos, podVel);
        podCount = pc < 0 ? 0 : Math.min(pc, MAX_PODS);
        if (loops % BATTERY_EVERY == 0 || !finite(vbatt)) {
            double v = io.batteryVolts();
            if (finite(v)) {
                vbatt = v;
                if (!finite(vStart)) vStart = v;
            }
        }
        // robot-frame velocity: the localizer's, else the pose's finite difference
        if (hasVel) {
            System.arraycopy(rv, 0, v3, 0, 3);
        } else if (hasPose && havePrev) {
            if (t > prevT) {
                double dt = t - prevT;
                double dx = (pose[0] - prevPose[0]) / dt, dy = (pose[1] - prevPose[1]) / dt;
                double c = Math.cos(pose[2]), s = Math.sin(pose[2]);
                v3[0] = dx * c + dy * s;
                v3[1] = -dx * s + dy * c;
                v3[2] = wrap(pose[2] - prevPose[2]) / dt;
            } else if (!finite(v3[0])) {
                v3[0] = v3[1] = v3[2] = 0; // no time has passed since the first pose: at rest
            }
        } else {
            v3[0] = v3[1] = v3[2] = Double.NaN;
        }
        if (!hasVel && hasImu) v3[2] = imu[2];
        if (hasPose) {
            System.arraycopy(pose, 0, prevPose, 0, 3);
            havePrev = true;
            prevT = t;
            if (!haveH) {
                lastH = pose[2];
                haveH = true;
            }
            turned += wrap(pose[2] - lastH);
            lastH = pose[2];
        }
    }

    final void trackMotion() {
        boolean change = false;
        for (int i = 0; i < n; i++) {
            if (finite(pos[i]) && finite(lastPos[i]) && Math.abs(pos[i] - lastPos[i]) > STILL_TICKS) change = true;
            if (finite(pos[i]) && finite(pos0[i]) && Math.abs(pos[i] - pos0[i]) > MOVED_TICKS) moved = true;
        }
        for (int i = 0; i < podCount; i++) {
            if (finite(podPos[i]) && finite(lastPod[i]) && Math.abs(podPos[i] - lastPod[i]) > STILL_TICKS) {
                change = true;
            }
            if (finite(podPos[i]) && finite(pod0[i]) && Math.abs(podPos[i] - pod0[i]) > MOVED_TICKS) moved = true;
        }
        if (hasPose) {
            if (Math.hypot(pose[0] - lastMovePose[0], pose[1] - lastMovePose[1]) > STILL_IN
                    || Math.abs(wrap(pose[2] - lastMovePose[2])) > STILL_RAD) {
                change = true;
            }
            if (Math.hypot(pose[0] - start[0], pose[1] - start[1]) > MOVED_IN || Math.abs(turned) > MOVED_RAD) {
                moved = true;
            }
        }
        if (change) {
            lastMoveT = t;
            System.arraycopy(pos, 0, lastPos, 0, n);
            System.arraycopy(podPos, 0, lastPod, 0, MAX_PODS);
            System.arraycopy(pose, 0, lastMovePose, 0, 3);
        }
    }

    private static final int S_T = 1, S_PHASE = 2, S_EXTRA = 3, S_P = 4, S_VB = 5, S_POSE = 6, S_RV = 7, S_POS = 8,
            S_VEL = 9, S_IMU = 10, S_POD = 11, S_PODV = 12;

    final void buildColumns() {
        List<String> names = new ArrayList<String>();
        List<Integer> src = new ArrayList<Integer>();
        add(names, src, new String[]{"t", "phase"}, new int[]{S_T << 8, S_PHASE << 8});
        String[] ex = extraColumns();
        if (ex != null) {
            int k = Math.min(ex.length, extra.length);
            String[] e = new String[k];
            int[] s = new int[k];
            for (int i = 0; i < k; i++) {
                e[i] = ex[i];
                s[i] = (S_EXTRA << 8) | i;
            }
            add(names, src, e, s);
        }
        add(names, src, indexed("p", n), codes(S_P, n));
        add(names, src, new String[]{"vbatt"}, new int[]{S_VB << 8});
        add(names, src, new String[]{"x", "y", "h"}, codes(S_POSE, 3));
        add(names, src, new String[]{"vx", "vy", "w"}, codes(S_RV, 3));
        add(names, src, indexed("pos", n), codes(S_POS, n));
        add(names, src, indexed("vel", n), codes(S_VEL, n));
        add(names, src, new String[]{"gx", "gy", "gz"}, codes(S_IMU, 3));
        add(names, src, indexed("pod", podCount), codes(S_POD, podCount));
        add(names, src, indexed("podv", podCount), codes(S_PODV, podCount));
        columns = names.toArray(new String[0]);
        sources = new int[src.size()];
        for (int i = 0; i < sources.length; i++) sources[i] = src.get(i);
        row = new double[columns.length];
    }

    private static void add(List<String> names, List<Integer> src, String[] group, int[] codes) {
        if (group.length == 0 || names.size() + group.length > MAX_COLUMNS) return;
        for (int i = 0; i < group.length; i++) {
            names.add(group[i]);
            src.add(codes[i]);
        }
    }

    private static String[] indexed(String prefix, int count) {
        String[] s = new String[count];
        for (int i = 0; i < count; i++) s[i] = prefix + i;
        return s;
    }

    private static int[] codes(int group, int count) {
        int[] c = new int[count];
        for (int i = 0; i < count; i++) c[i] = (group << 8) | i;
        return c;
    }

    final void fillRow() {
        for (int c = 0; c < sources.length; c++) {
            int g = sources[c] >> 8, i = sources[c] & 0xff;
            double v;
            switch (g) {
                case S_T: v = t; break;
                case S_PHASE: v = phase; break;
                case S_EXTRA: v = extra[i]; break;
                case S_P: v = out[i]; break;
                case S_VB: v = vbatt; break;
                case S_POSE: v = hasPose ? pose[i] : Double.NaN; break;
                case S_RV: v = v3[i]; break;
                case S_POS: v = pos[i]; break;
                case S_VEL: v = vel[i]; break;
                case S_IMU: v = hasImu ? imu[i] : Double.NaN; break;
                case S_POD: v = i < podCount ? podPos[i] : Double.NaN; break;
                case S_PODV: v = i < podCount ? podVel[i] : Double.NaN; break;
                default: v = Double.NaN;
            }
            row[c] = v;
        }
        rowFresh = true;
    }
}
