package com.kinetic.desktop.physics;

import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;

/**
 * The hub firmware's closed-loop motor control for one port (new in FS4; the SDK leaves it to the hub, and the robot
 * simulator never had it): the velocity PIDF behind {@code RUN_USING_ENCODER} and {@code setVelocity}, and the
 * position loop behind {@code RUN_TO_POSITION}, which feeds the velocity loop. It runs once per firmware tick
 * ({@link #DEFAULT_PERIOD_S}), with the coefficients the code set (or the hub's defaults), in the hub's units:
 *
 * <ul>
 * <li>Velocity loop: error in encoder ticks per second; output in the hub's power units, -32767 to 32767
 * ({@link #OUTPUT_SCALE}, the scale FIRST's controller uses for a constant power and the reason REV's tuning advice
 * puts F at 32767 / top speed). {@code u = P·e + I·Σe + D·Δe + F·target}, with the sum and difference per tick.</li>
 * <li>Position loop: error in ticks; output a velocity target in ticks per second, {@code P·e + I·Σe + D·Δe}, held to
 * the speed the code allows (the power times the motor type's top speed, as FIRST's controller sends it, or the
 * {@code setVelocity} value).</li>
 * </ul>
 *
 * <p>The firmware's loop period, its integral and derivative units, and what it does at a zero target are not
 * published; the values here are estimates (UNVERIFIED against a real hub) chosen so the SDK's default coefficients
 * (velocity P 10, I 3; position P 10) settle the way they do on robots, and they are parameters so a later measurement
 * can replace them. A zero velocity target (or a zero speed limit in {@code RUN_TO_POSITION}) turns the output off, so
 * the zero-power behavior applies. Java 8; one physics thread.
 */
public final class HubMotorLoop {
    /** The hub's full-power output, in its own units. */
    public static final double OUTPUT_SCALE = 32767.0;
    /** The firmware loop period (s): an estimate. */
    public static final double DEFAULT_PERIOD_S = 0.010;

    private double velIntegral, velPrevError, posIntegral, posPrevError;
    private boolean velHasPrev, posHasPrev;
    private DcMotor.RunMode lastMode;
    private int lastTarget;
    private double output;
    private double velocityTarget;

    /** Clears both loops (a mode change, a disabled motor, a hub reset). */
    public void reset() {
        velIntegral = 0;
        velPrevError = 0;
        velHasPrev = false;
        posIntegral = 0;
        posPrevError = 0;
        posHasPrev = false;
        output = 0;
        velocityTarget = 0;
    }

    /** The port left the closed-loop modes: both loops start over when it comes back. */
    public void idle() {
        reset();
        lastMode = null;
    }

    /** The last output, -1 to 1 (power). */
    public double output() {
        return output;
    }

    /** The velocity target of the last tick in the velocity or position loop (ticks/s; 0 otherwise). */
    public double velocityTarget() {
        return velocityTarget;
    }

    /**
     * One firmware tick for a motor that is in a closed-loop mode (see {@link #isClosedLoop}). {@code position} and
     * {@code velocity} are what the hub measures (ticks and ticks/s, the port's frame); {@code maxTicksPerSecond} is the
     * motor type's achievable top speed, rounded, as FIRST's controller scales a power by it. Returns the output power.
     */
    public double tick(DcMotor.RunMode mode, double power, boolean velocityCommanded, double velocityCommand,
                       int targetPosition, PIDFCoefficients velocityPidf, PIDFCoefficients positionPidf,
                       double position, double velocity, double maxTicksPerSecond) {
        if (mode != lastMode) {
            reset();
            lastMode = mode;
        }
        if (mode == DcMotor.RunMode.RUN_TO_POSITION) {
            if (targetPosition != lastTarget) {
                posIntegral = 0;
                posHasPrev = false;
                lastTarget = targetPosition;
            }
            double limit = Math.abs(velocityCommanded ? velocityCommand : power * maxTicksPerSecond);
            if (limit == 0) {
                reset();
                return output;
            }
            PIDFCoefficients c = positionPidf == null ? new PIDFCoefficients(10, 0, 0, 0) : positionPidf;
            double e = targetPosition - position;
            if (c.i != 0) {
                posIntegral += e;
                double cap = limit / Math.abs(c.i);
                if (posIntegral > cap) posIntegral = cap;
                if (posIntegral < -cap) posIntegral = -cap;
            }
            double d = posHasPrev ? e - posPrevError : 0;
            posPrevError = e;
            posHasPrev = true;
            double v = c.p * e + c.i * posIntegral + c.d * d;
            v = Math.max(-limit, Math.min(limit, v));
            return velocityLoop(v, velocityPidf, velocity);
        }
        double target = velocityCommanded ? velocityCommand : power * maxTicksPerSecond;
        if (target == 0) {
            reset();
            return output;
        }
        return velocityLoop(target, velocityPidf, velocity);
    }

    private double velocityLoop(double target, PIDFCoefficients pidf, double velocity) {
        PIDFCoefficients c = pidf == null ? new PIDFCoefficients(10, 3, 0, 0) : pidf;
        velocityTarget = target;
        double e = target - velocity;
        double ff = c.f * target;
        if (c.i != 0) {
            velIntegral += e;
            // anti-windup: the integral alone never asks for more than full power
            double cap = OUTPUT_SCALE / Math.abs(c.i);
            if (velIntegral > cap) velIntegral = cap;
            if (velIntegral < -cap) velIntegral = -cap;
        }
        double d = velHasPrev ? e - velPrevError : 0;
        velPrevError = e;
        velHasPrev = true;
        double u = (c.p * e + c.i * velIntegral + c.d * d + ff) / OUTPUT_SCALE;
        if (Double.isNaN(u)) u = 0;
        output = Math.max(-1, Math.min(1, u));
        return output;
    }

    /**
     * True when the hub runs a loop for this port: {@code RUN_USING_ENCODER}, {@code RUN_TO_POSITION}, or a
     * {@code setVelocity} in {@code RUN_WITHOUT_ENCODER} (FIRST's controller switches the port to RUN_USING_ENCODER for
     * a velocity command).
     */
    public static boolean isClosedLoop(DcMotor.RunMode mode, boolean velocityCommanded) {
        return mode == DcMotor.RunMode.RUN_USING_ENCODER || mode == DcMotor.RunMode.RUN_TO_POSITION
                || (mode == DcMotor.RunMode.RUN_WITHOUT_ENCODER && velocityCommanded);
    }
}
