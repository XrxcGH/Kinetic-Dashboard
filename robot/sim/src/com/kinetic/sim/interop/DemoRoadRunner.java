// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.adapt.KineticAdapters;

import java.util.SortedMap;
import java.util.TreeMap;

/**
 * The simulator's Road Runner part of {@code --interop-demo} (item 10 C11): a robot that follows an oval trajectory a
 * little behind its target, published the way a team using Road Runner 1.0 would publish it, through
 * {@link KineticAdapters#roadRunnerPacket(Object, String)} on a packet shaped like FTC Dashboard's
 * {@code TelemetryPacket}. Topics: {@code Field/RoadRunner/Pose}, {@code RoadRunner/Error} (role poseError), and
 * {@code Field/RoadRunner/Target} (role targetPose), FTC frame, inches and radians.
 *
 * <p>Loaded by name by {@code InteropDemo}, which calls {@link #start()} once and {@link #loop(double)} every sim tick.
 * Generic for any team: no team, robot, or season names.
 */
public final class DemoRoadRunner {
    private DemoRoadRunner() {
    }

    /** The topic group (the packet prefix). */
    static final String GROUP = "RoadRunner";
    /** Oval half sizes (inches) around the field center, and the lap time (seconds). */
    static final double RX = 36, RY = 24, LAP_S = 16;
    /** How far the robot trails its target (seconds), plus a small sideways wobble (inches) and heading wobble (rad). */
    static final double LAG_S = 0.3, WOBBLE_IN = 1.5, WOBBLE_RAD = 0.06;

    /**
     * A stand-in for FTC Dashboard's {@code TelemetryPacket}: the adapter reads only its private {@code data} map, as it
     * does on a robot. Road Runner's action stores every value as text.
     */
    static final class Packet {
        private final SortedMap<String, String> data = new TreeMap<String, String>();

        void put(String key, double v) {
            data.put(key, Double.toString(v));
        }
    }

    private static final Packet PACKET = new Packet();
    private static final double[] TARGET = new double[3];
    private static final double[] POSE = new double[3];

    /** Called once when the demo starts. Nothing to set up: the topics appear at the first loop. */
    public static void start() {
        // nothing to set up
    }

    /**
     * Publishes one step of the trajectory at sim time {@code tS} (seconds).
     *
     * @param tS seconds since the sim started
     */
    public static void loop(double tS) {
        oval(tS, TARGET);
        oval(tS - LAG_S, POSE);
        double wob = Math.sin(tS * 1.7);
        double ch = Math.cos(POSE[2]), sh = Math.sin(POSE[2]);
        POSE[0] += -sh * WOBBLE_IN * wob;
        POSE[1] += ch * WOBBLE_IN * wob;
        POSE[2] += WOBBLE_RAD * Math.sin(tS * 2.3);

        // Road Runner's error: target.minusExp(pose), the target in the robot's frame
        double dx = TARGET[0] - POSE[0], dy = TARGET[1] - POSE[1];
        double c = Math.cos(POSE[2]), s = Math.sin(POSE[2]);
        double ex = c * dx + s * dy, ey = -s * dx + c * dy;
        double eh = Math.atan2(Math.sin(TARGET[2] - POSE[2]), Math.cos(TARGET[2] - POSE[2]));

        PACKET.put("x", POSE[0]);
        PACKET.put("y", POSE[1]);
        PACKET.put("heading (deg)", Math.toDegrees(POSE[2]));
        PACKET.put("xError", ex);
        PACKET.put("yError", ey);
        PACKET.put("headingError (deg)", Math.toDegrees(eh));
        KineticAdapters.roadRunnerPacket(PACKET, GROUP);
    }

    /** The point of the oval at time {@code t}, heading along the path. */
    static void oval(double t, double[] out) {
        double w = 2 * Math.PI / LAP_S;
        double a = w * t;
        out[0] = RX * Math.cos(a);
        out[1] = RY * Math.sin(a);
        out[2] = Math.atan2(RY * Math.cos(a), -RX * Math.sin(a));
    }
}
