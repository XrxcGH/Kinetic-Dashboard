package com.kinetic.tuning;

/**
 * The devices a mechanism test sees, by channel number in the order the test's {@code params} named them. Implemented
 * over the SDK by {@code ftc/FtcTuneIO} and over the physics plants by the simulator's {@code SimTuneIO}, so the tests
 * run unchanged on both. Internal: not a team API.
 *
 * <p>Rules for implementers: Java 8, no lambdas, no default methods; never throw (an unknown reading is {@code NaN},
 * or {@code false} for {@link #digital}); {@link #setPower} replaces a non-finite power by 0 and never sends it.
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
}
