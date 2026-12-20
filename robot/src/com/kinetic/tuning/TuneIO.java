// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

/**
 * The devices a mechanism test sees, by channel number in the order the test's {@code params} named them. Implemented
 * over the SDK by {@code ftc/FtcTuneIO} and over the physics plants by the simulator's {@code SimTuneIO}, so the tests
 * run unchanged on both. Internal: not a team API.
 *
 * <p>Rules for implementers: Java 8, no lambdas, no default methods; never throw (an unknown reading is {@code NaN},
 * or {@code false} for {@link #digital}); {@link #setPower} replaces a non-finite power by 0 and never sends it. The
 * Phase 2 readings (zero-power behavior, current, the hub's current alert, and a feeder servo) are the optional
 * {@link Extras}.
 */
public interface TuneIO {
    /** Motor power, -1 to 1. Non-finite values become 0. */
    void setPower(int ch, double power);

    /** Encoder position in ticks, or {@code NaN} when the channel has no encoder. */
    double position(int ch);

    /** Encoder velocity in ticks per second, or {@code NaN} when unknown. */
    double velocity(int ch);

    /** Battery (hub input) volts, or {@code NaN} when unknown. */
    double batteryVolts();

    /** A digital input (limit switch), true when pressed; false when unknown. */
    boolean digital(int ch);

    /** Monotonic time in nanoseconds (System.nanoTime on a robot, the simulated clock in the simulator). */
    long nanoTime();

    /**
     * Record the motor's run mode, direction, and zero-power behavior, then set RUN_WITHOUT_ENCODER and BRAKE, and the
     * direction the test's params name for this channel ({@code MechanismTests.Channels}). A second call keeps the first
     * recording.
     */
    void prepareForTest(int ch);

    /**
     * The zero-power behavior of a prepared motor during the test: FLOAT when {@code on}, BRAKE when not (the
     * {@link #prepareForTest} default). SWEEP floats every motor so a student can move the mechanism by hand; HOLD PROBE
     * floats while it searches for the volts where the mechanism starts to move. {@link #restore} puts back the
     * recorded behavior. Ignored for a channel that is not prepared. Never throws.
     */
    void setFloat(int ch, boolean on);

    /**
     * The run mode {@link #prepareForTest} recorded for this motor (the mode the team's code left): the SDK's
     * {@code DcMotor.RunMode} name ({@code "RUN_WITHOUT_ENCODER"}, {@code "RUN_USING_ENCODER"},
     * {@code "RUN_TO_POSITION"}, or {@code "STOP_AND_RESET_ENCODER"}), or null when unknown or not prepared. The Run
     * mode check reports it.
     */
    String previousRunMode(int ch);

    /** Put back everything {@link #prepareForTest} recorded (stop, fault, or OpMode end). Never throws. */
    void restore();

    /**
     * The Phase 2 motor readings and settings (MECHANISM-TOOLS-SPEC §3.6, §4.5, §8.2): the zero-power behavior read
     * (the set is {@link TuneIO#setFloat}), the motor current, the hub's current alert, and an optional feeder servo
     * for BURST. A {@link TuneIO} implements it next to {@link TuneIO} ({@code ftc/FtcTuneIO} and the simulator's
     * {@code SimTuneIO} do); {@code MechanismTests.extras} finds it (also behind the runner's guard), so an IO without it
     * still runs every test, and the checks that need it say so. Same rules as {@link TuneIO}: Java 8, no default
     * methods, never throw.
     *
     * <p><b>Restore.</b> {@link TuneIO#restore} also puts back every current alert {@link #currentAlert(int, double)}
     * set (the alert is set only inside Kinetic Mechanism Tuning, DIAGNOSTICS-SPEC G2) and the zero-power behavior.
     */
    interface Extras {
        /**
         * The motor's zero-power behavior now: the SDK's {@code DcMotor.ZeroPowerBehavior} name ({@code "BRAKE"},
         * {@code "FLOAT"}, or {@code "UNKNOWN"}), or null when it cannot be read.
         */
        String zeroPowerBehavior(int ch);

        /**
         * The zero-power behavior {@link TuneIO#prepareForTest} recorded for this motor (the behavior the team's code
         * left), or null when unknown or not prepared. The Zero-power FLOAT check reports it.
         */
        String previousZeroPowerBehavior(int ch);

        /** The motor's current in amps (one hub read, not part of the bulk read), or {@code NaN} when unknown. */
        double current(int ch);

        /**
         * Sets the hub's current alert of a prepared motor to {@code amps}, recording the alert it had (the first set of
         * a test), so {@link TuneIO#restore} puts it back. Ignored for a channel that is not prepared or a value that is
         * not above 0.
         */
        void currentAlert(int ch, double amps);

        /** True while the hub flags the motor's current as over its alert ({@code isOverCurrent}); false when unknown. */
        boolean currentAlert(int ch);

        /**
         * Commands the feeder servo the test's params name ({@code MechanismTests.Channels#feederServo}) to
         * {@code position} (0 to 1; others are ignored). False when there is no feeder servo.
         */
        boolean feederServo(double position);
    }
}
