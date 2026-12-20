// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for the robot's wiring in the simulator (synthetic; not a library class): the fake HardwareMap has no
 * motors, so the path-following stand-ins ({@link PathFollower}, the rr1 team drive) read the pose and write the four
 * mecanum powers through {@link #io}. The simulator binds it to its drive after testRebuild (KineticSim.DriveRig,
 * through java.lang.reflect.Proxy); with no link they read no pose and send nothing.
 */
public final class DriveLink {
    /** What the fakes read and drive: the simulated drive's pose, robot-frame velocity, powers, and clock. */
    public interface Io {
        boolean pose(double[] out);

        boolean robotVelocity(double[] out);

        void setPowers(double[] powers);

        long nanoTime();
    }

    /** The simulated drive, or null. */
    public static volatile Io io;

    private DriveLink() {
    }
}
