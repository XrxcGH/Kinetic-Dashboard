// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

/**
 * One simulated motor port (MECHANISM-TOOLS-SPEC §5.1, "SimMotor run mode"): the run mode, direction, and zero-power
 * behavior team code would set on a {@code DcMotorEx}, the power command, and the hub's encoder reading for the motor
 * plugged into the port. A plant ({@link SimpleMotorPlant} and its subclasses) owns the physics: it reads
 * {@link #drivePower()}, {@link #direction()}, and {@link #zeroPowerBehavior()}, turns the motor shaft, and feeds the
 * encoder.
 *
 * <p>Run modes (D11): RUN_WITHOUT_ENCODER drives the motor at power times the simulated battery volts. RUN_USING_ENCODER
 * and RUN_TO_POSITION can be set (team code often leaves a motor in one, and a test's restore puts it back) but are not
 * simulated: the hub's built-in controllers have unmeasured units and loop rate, so {@link #setPower} refuses a non-zero
 * power in those modes with the plain message {@link #refusal()} returns, and the motor stays stopped.
 * STOP_AND_RESET_ENCODER zeroes the encoder and holds the motor stopped until another mode is set.
 *
 * <p>Encoder: like the SDK, the reading follows {@link #direction()} (REVERSE negates position and velocity). Velocity is
 * the hub-style window velocity ({@link EncoderModel}), rounded to the velocity step, and wrapped into a signed 16-bit
 * range only while the {@code velocityWrap} fault is on (only fast, high-resolution encoders reach the wrap, and the
 * wrap itself is UNVERIFIED against REV firmware). Faults that change the reading (reversed, dead, or missing encoder)
 * are applied by the plant every substep, because only the plant knows which port is the leader.
 *
 * <p>Java 8, SDK-free; not thread-safe (the simulator's physics thread owns it).
 */
public final class SimMotor {
    /** The SDK's {@code DcMotor.RunMode} values. */
    public enum RunMode { RUN_WITHOUT_ENCODER, RUN_USING_ENCODER, RUN_TO_POSITION, STOP_AND_RESET_ENCODER }

    /** The SDK's {@code DcMotorSimple.Direction} values. */
    public enum Direction { FORWARD, REVERSE }

    /** The SDK's {@code DcMotor.ZeroPowerBehavior} values that change anything. */
    public enum ZeroPowerBehavior { BRAKE, FLOAT }

    /** Bits of the hub's signed velocity value when {@code velocityWrap} is on. */
    public static final int WRAP_BITS = 16;
    /**
     * The encoder's window is this much shorter (relative) than asked, so a sample exactly one window old is found
     * despite rounding in the sample times (without it, 1 ms samples can give a 51 ms window and read 2% fast).
     */
    static final double WINDOW_TOLERANCE = 1e-7;

    private final String name;
    private final MotorModel motor;
    private final double countsPerRev, windowS, quantumCps;
    private EncoderModel encoder;

    private RunMode mode = RunMode.RUN_WITHOUT_ENCODER;
    private Direction direction = Direction.FORWARD;
    private ZeroPowerBehavior zeroPower = ZeroPowerBehavior.BRAKE;
    private double power;

    // recorded by prepareForTest, put back by restore
    private boolean prepared;
    private RunMode savedMode;
    private Direction savedDirection;
    private ZeroPowerBehavior savedZeroPower;

    // set by the plant every substep
    private Object plant;
    private double currentA;
    private int faultEncoderSign = 1;
    private boolean encoderDead, encoderMissing, velocityWrap;
    private long frozenCounts;

    /** A port with {@code motor} plugged in; the encoder has the motor's output-shaft resolution and the hub defaults. */
    public SimMotor(String name, MotorModel motor) {
        this(name, motor, motor == null ? 1 : motor.countsPerShaftRev(), EncoderModel.DEFAULT_WINDOW_S,
                EncoderModel.DEFAULT_QUANTUM_CPS);
    }

    /**
     * A port with {@code motor} and an encoder of {@code countsPerRev} counts per mechanism-shaft revolution, a velocity
     * window of {@code windowS} seconds, and a velocity step of {@code quantumCps} counts/s (0 = no rounding). Fixtures
     * sweep these.
     */
    public SimMotor(String name, MotorModel motor, double countsPerRev, double windowS, double quantumCps) {
        if (name == null || name.trim().isEmpty()) throw new IllegalArgumentException("A simulated motor needs a name.");
        if (motor == null) throw new IllegalArgumentException("The simulated motor " + name + " needs a motor model.");
        this.name = name;
        this.motor = motor;
        this.countsPerRev = countsPerRev;
        this.windowS = windowS;
        this.quantumCps = quantumCps;
        // the model validates resolution and window with plain messages; quantization and wrap happen here, after the
        // direction sign, so REVERSE wraps the same way a hub does
        this.encoder = newEncoder();
        if (!(quantumCps >= 0) || Double.isInfinite(quantumCps)) {
            throw new IllegalArgumentException("The velocity step of " + name + " must be zero or more counts/s, got "
                    + quantumCps + ".");
        }
    }

    /**
     * A port with the catalog motor {@code motorId}. An unknown id (or a null catalog) gives the built-in fallback motor,
     * tagged {@link MotorModel#ESTIMATE}, under the asked id, so the mechanism still runs.
     */
    public static SimMotor fromCatalog(String name, MotorModel.Catalog catalog, String motorId) {
        MotorModel.Catalog c = catalog == null ? MotorModel.Catalog.builtInOnly() : catalog;
        return new SimMotor(name, c.get(motorId));
    }

    public String name() {
        return name;
    }

    public MotorModel motor() {
        return motor;
    }

    /** True when the motor's values are estimates (built-in fallback, or a catalog row not checked against a datasheet). */
    public boolean isEstimate() {
        return MotorModel.ESTIMATE.equals(motor.provenance);
    }

    public double countsPerRev() {
        return countsPerRev;
    }

    // ------------------------------------------------------------------------------------------- what team code sets

    /**
     * Sets the run mode. Every mode is recorded (so a test can report and restore what team code left); only
     * RUN_WITHOUT_ENCODER moves the motor. STOP_AND_RESET_ENCODER zeroes the encoder and stops the motor.
     */
    public void setMode(RunMode m) {
        if (m == null) throw new IllegalArgumentException("A run mode is needed for " + name + ".");
        mode = m;
        if (m == RunMode.STOP_AND_RESET_ENCODER) {
            power = 0;
            encoder.reset();
            frozenCounts = 0;
        } else if (refusal() != null) {
            power = 0;
        }
    }

    public RunMode mode() {
        return mode;
    }

    public void setDirection(Direction d) {
        if (d == null) throw new IllegalArgumentException("A direction is needed for " + name + ".");
        direction = d;
    }

    public Direction direction() {
        return direction;
    }

    /** +1 for FORWARD, -1 for REVERSE. */
    public int directionSign() {
        return direction == Direction.REVERSE ? -1 : 1;
    }

    public void setZeroPowerBehavior(ZeroPowerBehavior z) {
        if (z == null) throw new IllegalArgumentException("A zero-power behavior is needed for " + name + ".");
        zeroPower = z;
    }

    public ZeroPowerBehavior zeroPowerBehavior() {
        return zeroPower;
    }

    /**
     * Sets the power, -1 to 1 (clamped; NaN and infinity become 0). Throws {@link IllegalStateException} with
     * {@link #refusal()} for a non-zero power in RUN_USING_ENCODER or RUN_TO_POSITION (zero is always accepted, so
     * stopping never fails). Ignored, with the motor stopped, in STOP_AND_RESET_ENCODER, as on a hub.
     */
    public void setPower(double p) {
        double v = Double.isNaN(p) || Double.isInfinite(p) ? 0 : Math.max(-1, Math.min(1, p));
        String why = refusal();
        if (why != null) {
            power = 0;
            if (v != 0) throw new IllegalStateException(why);
            return;
        }
        power = mode == RunMode.STOP_AND_RESET_ENCODER ? 0 : v;
    }

    /** The last power accepted by {@link #setPower}. */
    public double power() {
        return power;
    }

    /** The power the plant applies: {@link #power()} in RUN_WITHOUT_ENCODER, otherwise 0. Before direction. */
    public double drivePower() {
        return mode == RunMode.RUN_WITHOUT_ENCODER ? power : 0;
    }

    /** Why this motor cannot be driven in its current mode, or null when it can (RUN_WITHOUT_ENCODER). */
    public String refusal() {
        return refusal(name, mode);
    }

    /** The plain-language refusal for {@code mode} on the motor {@code name}, or null when the simulator runs it. */
    public static String refusal(String name, RunMode mode) {
        if (mode == RunMode.RUN_USING_ENCODER) {
            return "The simulator cannot drive " + name + " in RUN_USING_ENCODER: the hub's built-in velocity control"
                    + " is not simulated, because its units and loop rate have not been measured on a real hub."
                    + " Set RUN_WITHOUT_ENCODER and control the motor with Kinetic's volts gains instead.";
        }
        if (mode == RunMode.RUN_TO_POSITION) {
            return "The simulator cannot drive " + name + " in RUN_TO_POSITION: the hub's built-in position control"
                    + " is not simulated, because its units and loop rate have not been measured on a real hub."
                    + " Set RUN_WITHOUT_ENCODER and control the motor with Kinetic's volts gains instead.";
        }
        return null;
    }

    // ------------------------------------------------------------------------------------------- test setup and restore

    /**
     * What a mechanism test does first (TuneIO {@code prepareForTest}): records the run mode, direction, and zero-power
     * behavior, then sets RUN_WITHOUT_ENCODER, power 0, and BRAKE (FLOAT when {@code floatAtZero}). With the
     * {@code leftInRunUsingEncoder} fault on, the recorded mode is RUN_USING_ENCODER, as if team code had left the motor
     * there. A second call while prepared keeps the first recording and only changes the zero-power behavior.
     */
    public void prepareForTest(boolean floatAtZero, SimFaults faults) {
        if (!prepared) {
            if (faults != null && faults.isOn(SimFaults.LEFT_IN_RUN_USING_ENCODER)) mode = RunMode.RUN_USING_ENCODER;
            savedMode = mode;
            savedDirection = direction;
            savedZeroPower = zeroPower;
            prepared = true;
        }
        power = 0;
        mode = RunMode.RUN_WITHOUT_ENCODER;
        zeroPower = floatAtZero ? ZeroPowerBehavior.FLOAT : ZeroPowerBehavior.BRAKE;
    }

    /** True between {@link #prepareForTest} and {@link #restore}. */
    public boolean prepared() {
        return prepared;
    }

    /** The run mode {@link #prepareForTest} recorded (the mode the team's code left), or null when not prepared. */
    public RunMode previousRunMode() {
        return prepared ? savedMode : null;
    }

    /**
     * Stops the motor and puts back the mode, direction, and zero-power behavior {@link #prepareForTest} recorded.
     * Never throws; does nothing when not prepared. A recorded STOP_AND_RESET_ENCODER is put back without zeroing the
     * encoder again.
     */
    public void restore() {
        power = 0;
        if (!prepared) return;
        mode = savedMode;
        direction = savedDirection;
        zeroPower = savedZeroPower;
        prepared = false;
        savedMode = null;
        savedDirection = null;
        savedZeroPower = null;
    }

    // ------------------------------------------------------------------------------------------- what the hub reports

    /** True when an encoder cable is plugged into this port ({@code followerReversedNoEncoder} unplugs the follower's). */
    public boolean encoderConnected() {
        return !encoderMissing;
    }

    /** {@code getCurrentPosition()}: counts, negated for REVERSE; 0 with no encoder; fixed while the encoder is dead. */
    public int getCurrentPosition() {
        if (encoderMissing) return 0;
        if (encoderDead) return (int) frozenCounts;
        return (int) liveCounts();
    }

    private long liveCounts() {
        return directionSign() * faultEncoderSign * encoder.position();
    }

    /**
     * {@code getVelocity()}: counts/s over the hub window, negated for REVERSE, rounded to the velocity step, and wrapped
     * to 16 bits while {@code velocityWrap} is on; 0 with no encoder or a dead one.
     */
    public double getVelocity() {
        if (encoderMissing || encoderDead) return 0;
        double v = directionSign() * faultEncoderSign * encoder.windowVelocity();
        v = EncoderModel.quantize(v, quantumCps);
        return velocityWrap ? EncoderModel.wrap(v, WRAP_BITS) : v;
    }

    /** The window velocity before rounding and wrap (counts/s, after direction): the truth a fixture compares with. */
    public double trueVelocity() {
        if (encoderMissing || encoderDead) return 0;
        return directionSign() * faultEncoderSign * encoder.windowVelocity();
    }

    /** {@code getCurrent(AMPS)}: the motor's current, never negative (0 while coasting in FLOAT). */
    public double getCurrent() {
        return Math.abs(currentA);
    }

    @Override
    public String toString() {
        return name + " (" + motor.id + ", " + mode + ", " + direction + ", " + zeroPower + ")";
    }

    // ------------------------------------------------------------------------------------------- plant side (package)

    /** Throws when this port already drives a mechanism other than {@code owner}; a port drives only one mechanism. */
    void checkFree(Object owner) {
        if (plant != null && plant != owner) {
            throw new IllegalArgumentException("The motor " + name + " already drives another simulated mechanism.");
        }
    }

    /** Claims this port for {@code owner} (call {@link #checkFree} on every port of the mechanism first). */
    void attach(Object owner) {
        checkFree(owner);
        plant = owner;
    }

    /** A fresh encoder at {@code shaftRad} and {@code timeS}, reading zero (used when a plant is placed). */
    void resetEncoder(double timeS, double shaftRad) {
        encoder = newEncoder();
        encoder.update(timeS, shaftRad);
        encoder.reset();
        frozenCounts = 0;
    }

    private EncoderModel newEncoder() {
        return new EncoderModel(countsPerRev, windowS * (1 - WINDOW_TOLERANCE), 0, 0);
    }

    /** The velocity window (s). */
    public double windowS() {
        return windowS;
    }

    /** Applies the encoder faults for this substep: sign (+1/-1), dead (freezes the reading), missing, and wrap. */
    void encoderFaults(int sign, boolean dead, boolean missing, boolean wrap) {
        faultEncoderSign = sign < 0 ? -1 : 1;
        if (dead && !encoderDead) frozenCounts = liveCounts();
        encoderDead = dead;
        encoderMissing = missing;
        velocityWrap = wrap;
    }

    /** Records the encoder shaft angle (rad) at {@code timeS}. */
    void sense(double timeS, double shaftRad) {
        encoder.update(timeS, shaftRad);
    }

    void setCurrent(double amps) {
        currentA = Double.isNaN(amps) ? 0 : amps;
    }
}
