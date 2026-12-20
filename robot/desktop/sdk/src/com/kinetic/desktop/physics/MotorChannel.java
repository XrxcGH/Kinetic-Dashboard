package com.kinetic.desktop.physics;

import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.desktop.hardware.SimMotorController;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;

import org.firstinspires.ftc.robotcore.external.navigation.Rotation;

/**
 * One configured motor in the simulator: the hub port the code commands (wave 1's
 * {@link SimMotorController.MotorPort}), the hub firmware's loops for it ({@link HubMotorLoop}), and the simulated
 * motor that turns a plant (robot/sim's {@link SimMotor}, whose {@link com.kinetic.sim.physics.EncoderModel} gives the
 * hub's counts and window velocity). {@link SimPhysics} owns it and calls it on the physics thread.
 *
 * <p>Frames: the port works in the hub's frame (FIRST's {@code DcMotorImpl} has already applied the code's direction
 * and the motor type's orientation), so the simulated motor is driven with the port's power as is and stays FORWARD in
 * robot/sim's terms. Which way that turns a mechanism is the mechanism's mount sign, set by {@link SimPhysics}.
 */
public final class MotorChannel {
    public final String name;
    final SimMotorController.MotorPort port;
    final SimHub hub;
    final SimMotor motor;
    final HubMotorLoop loop = new HubMotorLoop();
    /** The mechanism it drives, or null for a motor turning only its own gearbox or the drivetrain. */
    String mechanism;
    /**
     * A drivetrain motor: the drivetrain turns the wheels and writes the port's encoder, velocity, and current, so this
     * channel runs only the hub's loops (on the port's readings) and hands their output to the drivetrain.
     */
    boolean drive;
    /** Hub counts lost to a hub reset: subtracted from the simulated encoder. */
    private long resetCounts;
    private boolean off;
    private double appliedPower;

    MotorChannel(String name, SimMotorController.MotorPort port, SimHub hub, MotorModel model) {
        this.name = name;
        this.port = port;
        this.hub = hub;
        this.motor = new SimMotor(name, model);
        this.motor.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
    }

    /** The port the code commands. */
    public SimMotorController.MotorPort port() {
        return port;
    }

    /** The simulated motor (its model, current, and encoder). */
    public SimMotor motor() {
        return motor;
    }

    public MotorModel model() {
        return motor.motor();
    }

    /** The mechanism's name, or null. */
    public String mechanism() {
        return mechanism;
    }

    /** True for a drivetrain motor (see {@link SimPhysics}). */
    public boolean isDrive() {
        return drive;
    }

    /** The motor's current (A): the drivetrain's reading for a drive motor, else the simulated motor's. */
    public double current() {
        return drive ? port.current() : motor.getCurrent();
    }

    /** The power the motor got in the last substep, -1 to 1 (the hub's frame). */
    public double appliedPower() {
        return appliedPower;
    }

    /** The hub's velocity loop target in the last firmware tick (ticks/s), or 0 outside the closed-loop modes. */
    public double velocityTarget() {
        return HubMotorLoop.isClosedLoop(port.mode(), port.isVelocityCommanded()) ? loop.velocityTarget() : 0;
    }

    /**
     * +1 when the motor type turns the shaft clockwise for a positive power, -1 for counterclockwise (FIRST's
     * goBILDA and Core Hex types): FIRST's controller flips the power at the hub for those, so a mechanism moves the
     * way FORWARD code power asks when its mount sign is this value.
     */
    public int typeSign() {
        MotorConfigurationType t = port.motorType();
        return t != null && t.getOrientation() == Rotation.CCW ? -1 : 1;
    }

    // ------------------------------------------------------------------------------------------------ physics thread

    /** One firmware tick: closed-loop modes compute a new output from the measured counts and velocity. */
    void firmwareTick() {
        DcMotor.RunMode mode = port.mode();
        if (off || !port.isEnabled() || !HubMotorLoop.isClosedLoop(mode, port.isVelocityCommanded())) {
            loop.idle();
            return;
        }
        MotorConfigurationType t = port.motorType();
        double maxTps = t == null ? 0 : t.getAchieveableMaxTicksPerSecondRounded();
        loop.tick(mode, rawPower(), port.isVelocityCommanded(), port.velocityCommand(), port.targetPosition(),
                port.pidf(DcMotor.RunMode.RUN_USING_ENCODER), port.pidf(DcMotor.RunMode.RUN_TO_POSITION),
                position(), drive ? port.velocity() : motor.getVelocity(), maxTps);
    }

    /** The power the code set (not the velocity command scaled to a power). */
    private double rawPower() {
        return port.isVelocityCommanded() ? 0 : port.power();
    }

    /** Puts this substep's output on the simulated motor. */
    void applyOutput() {
        double p;
        boolean floatAtZero = port.zeroPowerBehavior() != DcMotor.ZeroPowerBehavior.BRAKE;
        DcMotor.RunMode mode = port.mode();
        if (off || !port.isEnabled()) {
            p = 0;
            floatAtZero = true; // a disabled bridge (or a resetting hub) drives nothing
        } else if (mode == DcMotor.RunMode.STOP_AND_RESET_ENCODER) {
            p = 0;
        } else if (HubMotorLoop.isClosedLoop(mode, port.isVelocityCommanded())) {
            p = loop.output();
        } else {
            p = port.power();
        }
        motor.setZeroPowerBehavior(floatAtZero ? SimMotor.ZeroPowerBehavior.FLOAT : SimMotor.ZeroPowerBehavior.BRAKE);
        motor.setPower(p);
        appliedPower = motor.power();
    }

    /** Writes the substep's readings to the port: counts, the hub's velocity, and the current. */
    void sense() {
        port.setEncoderTicks(motor.getCurrentPosition() - resetCounts);
        port.setVelocity(motor.getVelocity());
        port.setCurrent(motor.getCurrent());
    }

    /** The counts the hub measures in the code's frame (after STOP_AND_RESET_ENCODER). */
    double position() {
        return port.encoderTicks() - port.encoderOffset();
    }

    /** While a hub resets after a brownout: nothing is driven, and the loops start over. */
    void setOff(boolean value) {
        off = value;
        if (value) loop.idle();
    }

    /** A hub reset: its counters start again at zero (the hub, not the SDK, keeps them). */
    void zeroCounts() {
        resetCounts = motor.getCurrentPosition();
        port.setEncoderOffset(0);
        port.setEncoderTicks(0);
        port.setVelocity(0);
    }

    @Override
    public String toString() {
        return name + " (" + model().id + (mechanism == null ? "" : ", " + mechanism) + ")";
    }
}
