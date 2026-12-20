// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

/**
 * The drive motors and localizer a drive test sees. Implemented over the SDK by {@code ftc/FtcDriveIO} (Pinpoint,
 * OTOS, and OctoQuad by reflection) and by the simulator's {@code SimDriveIO}. Internal: not a team API.
 *
 * <p>Rules for implementers: Java 8, no lambdas, no default methods, no allocation per call; never throw. Output arrays
 * are filled by the caller's size; a missing reading is {@code NaN}.
 */
public interface DriveIO {
    /** 4 for mecanum; 2 or more for tank (each side as a group). */
    int motorCount();

    /** One power per motor, -1 to 1. Non-finite values are replaced by 0, never sent. */
    void setPowers(double[] powers);

    /** True = BRAKE, false = FLOAT. */
    void zeroPowerBrake(boolean brake);

    /** Wheel encoder positions in ticks; {@code NaN} when a wheel has no encoder. */
    void wheelPositions(double[] out);

    /** Wheel encoder velocities in ticks per second; {@code NaN} when absent. */
    void wheelVelocities(double[] out);

    /** {x in, y in, heading rad} in the project frame; false when there is no pose. */
    boolean pose(double[] out);

    /** {vx in/s, vy in/s, omega rad/s} in the robot frame; false when unknown. */
    boolean robotVelocity(double[] out);

    /** Raw pod ticks and ticks per second (dead wheels, Pinpoint, OctoQuad); returns the pod count (0 when none). */
    int pods(double[] posOut, double[] velOut);

    /** {x, y, z} rad/s in the hub frame as configured; false when unknown. */
    boolean imuRates(double[] out);

    /** Battery (hub input) volts, or {@code NaN} when unknown. */
    double batteryVolts();

    /** Monotonic time in nanoseconds. */
    long nanoTime();

    /** Record each motor's run mode, direction, and zero-power behavior; set RUN_WITHOUT_ENCODER. */
    void prepareForTest();

    /**
     * Pinpoint and OTOS only (others ignore it): zero the pod offsets and set the scalars to 1.0 for a measurement
     * ({@code zeroOffsets}), and set the encoder directions to forward ({@code forwardDirections}).
     */
    void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections);

    /** Put the motors and the localizer configuration back, then read them back. Never throws. */
    void restore();
}
