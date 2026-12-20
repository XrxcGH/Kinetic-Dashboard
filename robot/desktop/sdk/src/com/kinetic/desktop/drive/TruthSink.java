package com.kinetic.desktop.drive;

import java.lang.reflect.Method;

/**
 * Where the simulated robot's true pose goes (FTC-SIM-SPEC §4.9): Kinetic's "Field/Truth" topic, the same topic and role
 * KineticSim publishes (kind pose, no role, so no pose consumer mistakes it for the robot's estimate), drawn on the
 * Field and 3D Field pages against the team's own estimated pose. Inches and radians in the FTC field frame: origin at
 * the field center, heading counterclockwise from +x.
 */
public interface TruthSink {
    /** The topic's name under "Field/" ({@code Kinetic.pose("Truth", ...)} publishes "Field/Truth"). */
    String NAME = "Truth";
    /** The full topic name. */
    String TOPIC = "Field/" + NAME;
    /** The frame the pose is in (Kinetic's "ftc" frame: origin at the field center). */
    String FRAME = "ftc";

    /** The true pose at simulated time {@code timeS}. Called on the physics thread. */
    void truePose(double xIn, double yIn, double headingRad, double timeS);

    /** Publishes nothing. */
    TruthSink NONE = new TruthSink() {
        @Override
        public void truePose(double xIn, double yIn, double headingRad, double timeS) {
        }
    };

    /**
     * Publishes through the Kinetic library the team's code runs ({@code com.kinetic.Kinetic.pose(name, x, y, heading,
     * frame)}, found through {@code loader}, the team code's class loader), so the pose reaches the app on the team's own
     * core. Returns {@link #NONE} when that library is not there (a project without Kinetic: the host then publishes on
     * its own core).
     */
    static TruthSink kinetic(ClassLoader loader) {
        final Method pose;
        try {
            Class<?> k = Class.forName("com.kinetic.Kinetic", false, loader);
            pose = k.getMethod("pose", String.class, double.class, double.class, double.class, String.class);
        } catch (Exception | LinkageError e) {
            return NONE;
        }
        return new TruthSink() {
            @Override
            public void truePose(double xIn, double yIn, double headingRad, double timeS) {
                try {
                    pose.invoke(null, NAME, xIn, yIn, headingRad, FRAME);
                } catch (Exception ignored) {
                    // Kinetic.pose never throws on its own; a failure here is a library mismatch, and the sim keeps running
                }
            }
        };
    }
}
