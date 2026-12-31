// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.rr1;

import com.kinetic.sim.fakes.Action;
import com.kinetic.sim.fakes.DcMotorEx;
import com.kinetic.sim.fakes.DcMotorSimple;
import com.kinetic.sim.fakes.DriveLink;
import com.kinetic.sim.fakes.HardwareMap;
import com.kinetic.sim.fakes.Pose2d;
import com.kinetic.sim.fakes.RevHubOrientationOnRobot;
import com.kinetic.sim.fakes.TelemetryPacket;
import com.kinetic.sim.fakes.TrajectoryActionBuilder;

/**
 * A synthetic Road Runner 1.0 team drive (shaped like the quickstart's MecanumDrive, against Kinetic's stand-in
 * classes; no team's real code): a nested Params class reached as MecanumDrive.PARAMS, a Pinpoint localizer, and
 * actionBuilder(Pose2d), whose actions follow the path in time and correct with the six path gains (1/s, robot frame)
 * over their own simple feedforward. The fake HardwareMap's motors move nothing, so the actions drive the simulator
 * through DriveLink. Params is the quickstart's: Copyright (c) 2014-2022 FIRST, license in app/tests/fixtures/road-runner-quickstart-LICENSE.txt.
 */
public final class MecanumDrive {
    public static class Params {
        // IMU orientation
        public RevHubOrientationOnRobot.LogoFacingDirection logoFacingDirection =
                RevHubOrientationOnRobot.LogoFacingDirection.UP;
        public RevHubOrientationOnRobot.UsbFacingDirection usbFacingDirection =
                RevHubOrientationOnRobot.UsbFacingDirection.FORWARD;

        // drive model parameters
        public double inPerTick = 1;
        public double lateralInPerTick = inPerTick;
        public double trackWidthTicks = 0;

        // feedforward parameters (in tick units)
        public double kS = 0;
        public double kV = 0;
        public double kA = 0;

        // path profile parameters (in inches)
        public double maxWheelVel = 50;
        public double minProfileAccel = -30;
        public double maxProfileAccel = 50;

        // turn profile parameters (in radians)
        public double maxAngVel = Math.PI;
        public double maxAngAccel = Math.PI;

        // path controller gains
        public double axialGain = 0.0;
        public double lateralGain = 0.0;
        public double headingGain = 0.0;

        public double axialVelGain = 0.0;
        public double lateralVelGain = 0.0;
        public double headingVelGain = 0.0;
    }

    public static Params PARAMS = new Params();

    /** How many drives were built (Drive Tuning's testRebuild builds one). */
    public static int built;

    public final DcMotorEx leftFront, leftBack, rightBack, rightFront;
    public final PinpointLocalizer localizer;
    public Pose2d pose;

    public MecanumDrive(HardwareMap hardwareMap, Pose2d pose) {
        built++;
        this.pose = pose;
        leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
        leftBack = hardwareMap.get(DcMotorEx.class, "leftBack");
        rightBack = hardwareMap.get(DcMotorEx.class, "rightBack");
        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");

        leftFront.setDirection(DcMotorSimple.Direction.REVERSE);
        leftBack.setDirection(DcMotorSimple.Direction.REVERSE);

        localizer = new PinpointLocalizer(hardwareMap, PARAMS.inPerTick, pose);
    }

    public TrajectoryActionBuilder actionBuilder(Pose2d beginPose) {
        return new TrajectoryActionBuilder(new TrajectoryActionBuilder.Factory() {
            @Override
            public Action make(double[] x, double[] y, double[] heading, double[] s) {
                return new FollowTrajectoryAction(x, y, heading, s);
            }
        }, beginPose);
    }

    // pose estimate: odometry from the simulated drive, restarted when someone sets the pose field
    private final double[] est = new double[3], io = new double[3], last = new double[3], vel = new double[3];
    private final double[] pw = new double[4], zeros = new double[4];
    private Pose2d seen;

    private boolean updatePoseEstimate(DriveLink.Io d) {
        if (!d.pose(io)) return false;
        Pose2d field = pose;
        if (field != seen) {
            seen = field;
            est[0] = field.x;
            est[1] = field.y;
            est[2] = field.heading;
            System.arraycopy(io, 0, last, 0, 3);
            return true;
        }
        double dx = io[0] - last[0], dy = io[1] - last[1], dh = wrap(io[2] - last[2]);
        double c = Math.cos(last[2]), s = Math.sin(last[2]);
        double fwd = dx * c + dy * s, left = -dx * s + dy * c;
        double ce = Math.cos(est[2]), se = Math.sin(est[2]);
        est[0] += fwd * ce - left * se;
        est[1] += fwd * se + left * ce;
        est[2] += dh;
        System.arraycopy(io, 0, last, 0, 3);
        return true;
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a <= -Math.PI) a += 2 * Math.PI;
        return a;
    }

    /** Follows a sampled path on a trapezoid in time (maxWheelVel, maxProfileAccel, minProfileAccel). */
    public final class FollowTrajectoryAction implements Action {
        static final double WHEEL = 60, RADIUS = 13.75, STATIC = 0.1;
        final double[] x, y, h, s;
        final double length, accel, decel, peak, ta, tc, duration;
        long beginNs = -1;
        int k;

        FollowTrajectoryAction(double[] x, double[] y, double[] h, double[] s) {
            this.x = x;
            this.y = y;
            this.h = h;
            this.s = s;
            length = s[s.length - 1];
            accel = PARAMS.maxProfileAccel;
            decel = -PARAMS.minProfileAccel;
            double v = PARAMS.maxWheelVel, da = v * v / (2 * accel), dd = v * v / (2 * decel);
            if (da + dd > length) {
                v = Math.sqrt(2 * length * accel * decel / (accel + decel));
                da = v * v / (2 * accel);
                dd = v * v / (2 * decel);
            }
            peak = v;
            ta = v / accel;
            tc = v > 0 ? Math.max(0, (length - da - dd) / v) : 0;
            duration = ta + tc + v / decel;
        }

        @Override
        public boolean run(TelemetryPacket p) {
            DriveLink.Io d = DriveLink.io;
            if (d == null) return false;
            long now = d.nanoTime();
            if (beginNs < 0) beginNs = now;
            double t = (now - beginNs) / 1e9;
            if (t >= duration) {
                d.setPowers(zeros);
                return false;
            }
            if (!updatePoseEstimate(d)) return true;
            d.robotVelocity(vel);
            double dist, v;
            if (t < ta) {
                dist = 0.5 * accel * t * t;
                v = accel * t;
            } else if (t < ta + tc) {
                dist = 0.5 * accel * ta * ta + peak * (t - ta);
                v = peak;
            } else {
                double r = duration - t;
                dist = length - 0.5 * decel * r * r;
                v = decel * r;
            }
            while (k < s.length - 2 && s[k + 1] < dist) k++;
            double seg = s[k + 1] - s[k], f = seg > 0 ? Math.max(0, Math.min(1, (dist - s[k]) / seg)) : 1;
            double rx = x[k] + (x[k + 1] - x[k]) * f, ry = y[k] + (y[k + 1] - y[k]) * f;
            double dh = wrap(h[k + 1] - h[k]), rh = h[k] + dh * f;
            double ux = seg > 0 ? (x[k + 1] - x[k]) / seg : 0, uy = seg > 0 ? (y[k + 1] - y[k]) / seg : 0;
            double rw = seg > 0 ? v * dh / seg : 0;
            double c = Math.cos(est[2]), sn = Math.sin(est[2]);
            double ex = rx - est[0], ey = ry - est[1];
            double ax = ex * c + ey * sn, ay = -ex * sn + ey * c, eh = wrap(rh - est[2]);
            double vx = v * (ux * c + uy * sn), vy = v * (-ux * sn + uy * c);
            Params g = PARAMS;
            double cx = vx + g.axialGain * ax + g.axialVelGain * (vx - vel[0]);
            double cy = vy + g.lateralGain * ay + g.lateralVelGain * (vy - vel[1]);
            double cw = rw + g.headingGain * eh + g.headingVelGain * (rw - vel[2]);
            double fw = cx / WHEEL, lf = cy / WHEEL, w = cw * RADIUS / WHEEL, m = Math.hypot(fw, lf);
            if (m > 1e-6) {
                fw += STATIC * fw / m;
                lf += STATIC * lf / m;
            }
            pw[0] = fw - lf - w;
            pw[1] = fw + lf + w;
            pw[2] = fw + lf - w;
            pw[3] = fw - lf + w;
            d.setPowers(pw);
            return true;
        }
    }
}
