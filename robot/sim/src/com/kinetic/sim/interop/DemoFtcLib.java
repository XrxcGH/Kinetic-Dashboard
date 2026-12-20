// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.adapt.KineticFtcLib;

/**
 * The simulator's FTCLib part of {@code --interop-demo} (item 10 S10): a flywheel on an FTCLib-shaped {@link MotorEx}
 * in velocity control and a lift held by a PIDF-shaped {@link PIDFController}, published the way a team using FTCLib or
 * SolversLib would publish them, through {@link KineticFtcLib#ftclibMotor(String, Object)} and
 * {@link KineticFtcLib#pidController(String, Object)}. Their gains are live: change {@code FTCLib/Flywheel/kV} or
 * {@code FTCLib/Lift/kP} in the app and the simulated mechanism responds.
 *
 * <p>Topics: {@code FTCLib/Flywheel/power}, {@code position}, {@code velocity}, {@code Setpoint}, {@code kP},
 * {@code kI}, {@code kD}, {@code kS}, {@code kV}, {@code kA}, and {@code Position/kP}; {@code FTCLib/Lift/Setpoint},
 * {@code Measured}, {@code Error}, {@code AtTarget}, {@code kP}, {@code kI}, {@code kD}, and {@code kF}.
 *
 * <p>The classes below are written from scratch for the simulator: they have the member names Kinetic reads on the real
 * libraries and nothing else is taken from them. Loaded by name by {@code InteropDemo}, which calls {@link #start()}
 * once and {@link #loop(double)} every sim tick, on the simulator thread. Generic for any team: no team, robot, or
 * season names.
 */
public final class DemoFtcLib {
    private DemoFtcLib() {
    }

    /** The topic names (prefixes). */
    static final String FLYWHEEL = "FTCLib/Flywheel", LIFT = "FTCLib/Lift";
    /** The flywheel's top speed (ticks per second) and the two speeds it switches between (fractions of it). */
    static final double MAX_TICKS_PER_S = 2800, LOW = 0.6, HIGH = 0.85;
    /** The lift's two heights (ticks) and how long each speed or height is held (seconds). */
    static final double LIFT_LOW = 200, LIFT_HIGH = 1200, HOLD_S = 5;

    // ------------------------------------------------------------------------------------------------ library shapes

    /** The SDK motor inside the wrapper (DcMotorEx shape): power, encoder position, and velocity. */
    public static final class DcMotor {
        private double power;
        private double position;
        private double velocity;

        /** The power last set, -1 to 1. */
        public double getPower() {
            return power;
        }

        /** Sets the power, clipped to -1 to 1. */
        public void setPower(double p) {
            power = Math.max(-1, Math.min(1, p));
        }

        /** The encoder position in ticks. */
        public int getCurrentPosition() {
            return (int) Math.round(position);
        }

        /** The encoder velocity in ticks per second. */
        public double getVelocity() {
            return velocity;
        }
    }

    /**
     * A PIDF controller with private {@code kP}, {@code kI}, {@code kD}, and {@code kF} fields, a private
     * {@code setPoint} and {@code errorVal_p}, and the usual getters and setters.
     */
    public static class PIDFController {
        private double kP, kI, kD, kF;
        private double setPoint;
        private double measuredValue;
        private double errorVal_p;
        private double prevErrorVal;
        private double totalError;
        private double errorTolerance_p = 10;
        private double period = 0.02;

        /** A controller with these gains. */
        public PIDFController(double kp, double ki, double kd, double kf) {
            setPIDF(kp, ki, kd, kf);
        }

        /** Sets all four gains. */
        public void setPIDF(double kp, double ki, double kd, double kf) {
            kP = kp;
            kI = ki;
            kD = kd;
            kF = kf;
        }

        /** Sets kP. */
        public void setP(double kp) {
            kP = kp;
        }

        /** Sets kI. */
        public void setI(double ki) {
            kI = ki;
        }

        /** Sets kD. */
        public void setD(double kd) {
            kD = kd;
        }

        /** Sets kF. */
        public void setF(double kf) {
            kF = kf;
        }

        /** kP. */
        public double getP() {
            return kP;
        }

        /** kI. */
        public double getI() {
            return kI;
        }

        /** kD. */
        public double getD() {
            return kD;
        }

        /** kF. */
        public double getF() {
            return kF;
        }

        /** The four gains in a new array. */
        public double[] getCoefficients() {
            return new double[]{kP, kI, kD, kF};
        }

        /** Sets the setpoint. */
        public void setSetPoint(double sp) {
            setPoint = sp;
            errorVal_p = setPoint - measuredValue;
        }

        /** The setpoint. */
        public double getSetPoint() {
            return setPoint;
        }

        /** Setpoint minus the last measurement. */
        public double getPositionError() {
            return errorVal_p;
        }

        /** Sets how close counts as at the setpoint. */
        public void setTolerance(double tolerance) {
            errorTolerance_p = tolerance;
        }

        /** True when the last error is within the tolerance. */
        public boolean atSetPoint() {
            return Math.abs(errorVal_p) < errorTolerance_p;
        }

        /** Sets the time between calls (seconds) used for the integral and derivative terms. */
        public void setPeriod(double seconds) {
            if (seconds > 0) period = seconds;
        }

        /** Sets the setpoint, then {@link #calculate(double)}. */
        public double calculate(double pv, double sp) {
            setSetPoint(sp);
            return calculate(pv);
        }

        /** The controller output for the measurement {@code pv}. */
        public double calculate(double pv) {
            measuredValue = pv;
            prevErrorVal = errorVal_p;
            errorVal_p = setPoint - pv;
            double rate = (errorVal_p - prevErrorVal) / period;
            totalError = Math.max(-1000, Math.min(1000, totalError + errorVal_p * period));
            return kP * errorVal_p + kI * totalError + kD * rate + kF * setPoint;
        }
    }

    /** A feedforward with final {@code ks}, {@code kv}, and {@code ka} (replaced, never changed). */
    public static final class SimpleMotorFeedforward {
        /** Static, velocity, and acceleration gains. */
        public final double ks, kv, ka;

        /** A feedforward with these gains. */
        public SimpleMotorFeedforward(double ks, double kv, double ka) {
            this.ks = ks;
            this.kv = kv;
            this.ka = ka;
        }

        /** The output for a velocity and an acceleration. */
        public double calculate(double velocity, double acceleration) {
            return ks * Math.signum(velocity) + kv * velocity + ka * acceleration;
        }
    }

    /** The motor's control mode. */
    public enum RunMode {
        VelocityControl, PositionControl, RawPower
    }

    /**
     * A motor wrapper with the inner SDK motor in the public fields {@code motorEx} and {@code motor}, protected
     * {@code veloController}, {@code positionController}, {@code feedforward}, and {@code runmode}, and the coefficient
     * getters and setters. No {@code getPower()}: Kinetic reads the power from the inner motor.
     */
    public static class MotorEx {
        /** The SDK motor this wraps. */
        public final DcMotor motorEx = new DcMotor();
        /** The same SDK motor. */
        public final DcMotor motor = motorEx;
        protected PIDFController veloController = new PIDFController(1, 0, 0, 0);
        protected PIDFController positionController = new PIDFController(1, 0, 0, 0);
        protected SimpleMotorFeedforward feedforward = new SimpleMotorFeedforward(0, 1, 0);
        protected RunMode runmode = RunMode.RawPower;
        private final double maxTicksPerS;

        /** A motor whose top speed is {@code maxTicksPerS}. */
        public MotorEx(double maxTicksPerS) {
            this.maxTicksPerS = maxTicksPerS;
        }

        /** Sets the control mode. */
        public void setRunMode(RunMode mode) {
            runmode = mode;
        }

        /** Sets the velocity gains. */
        public void setVeloCoefficients(double kp, double ki, double kd) {
            veloController.setPIDF(kp, ki, kd, 0);
        }

        /** The velocity gains. */
        public double[] getVeloCoefficients() {
            return new double[]{veloController.getP(), veloController.getI(), veloController.getD()};
        }

        /** Sets the feedforward gains. */
        public void setFeedforwardCoefficients(double ks, double kv, double ka) {
            feedforward = new SimpleMotorFeedforward(ks, kv, ka);
        }

        /** The feedforward gains. */
        public double[] getFeedforwardCoefficients() {
            return new double[]{feedforward.ks, feedforward.kv, feedforward.ka};
        }

        /** Sets the position gain. */
        public void setPositionCoefficient(double kp) {
            positionController.setP(kp);
        }

        /** The position gain. */
        public double getPositionCoefficient() {
            return positionController.getP();
        }

        /** The encoder position in ticks. */
        public int getCurrentPosition() {
            return motorEx.getCurrentPosition();
        }

        /** The encoder velocity in ticks per second. */
        public double getVelocity() {
            return motorEx.getVelocity();
        }

        /**
         * In velocity control, {@code output} is a fraction of the top speed and the power comes from the velocity
         * controller plus the feedforward; in raw power mode it is the power.
         */
        public void set(double output, double dtS) {
            if (runmode == RunMode.VelocityControl) {
                double speed = output * maxTicksPerS;
                veloController.setPeriod(dtS);
                motorEx.setPower(veloController.calculate(getVelocity(), speed) + feedforward.calculate(speed, 0));
            } else {
                motorEx.setPower(output);
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ the demo

    private static MotorEx flywheel;
    private static PIDFController lift;
    private static final DcMotor LIFT_MOTOR = new DcMotor();
    private static double lastT = Double.NaN;

    /** The demo's flywheel motor (tests). */
    static MotorEx flywheel() {
        return flywheel;
    }

    /** The demo's lift controller (tests). */
    static PIDFController lift() {
        return lift;
    }

    /** Builds the flywheel and the lift with starting gains a team might have before tuning. */
    public static void start() {
        flywheel = new MotorEx(MAX_TICKS_PER_S);
        flywheel.setRunMode(RunMode.VelocityControl);
        flywheel.setVeloCoefficients(0.0006, 0, 0);
        flywheel.setFeedforwardCoefficients(0.03, 0.00032, 0);
        flywheel.setPositionCoefficient(0.01);
        lift = new PIDFController(0.004, 0, 0.0002, 0.00005);
        lift.setTolerance(15);
        LIFT_MOTOR.position = 0;
        LIFT_MOTOR.velocity = 0;
        flywheel.motorEx.position = 0;
        flywheel.motorEx.velocity = 0;
        lastT = Double.NaN;
    }

    /**
     * Runs the flywheel and the lift for one step at sim time {@code tS} (seconds) and publishes them.
     *
     * @param tS seconds since the sim started
     */
    public static void loop(double tS) {
        if (flywheel == null) start();
        double dt = Double.isNaN(lastT) ? 0.02 : Math.max(0, Math.min(0.1, tS - lastT));
        lastT = tS;
        boolean high = ((long) Math.floor(tS / HOLD_S)) % 2 == 1;

        // flywheel: the robot code sets a speed; the plant has friction and a 0.25 s time constant
        flywheel.set(high ? HIGH : LOW, dt);
        DcMotor fm = flywheel.motorEx;
        double drive = Math.signum(fm.power) * Math.max(0, Math.abs(fm.power) - 0.03);
        fm.velocity += (drive * MAX_TICKS_PER_S * 1.05 - fm.velocity) * Math.min(1, dt / 0.25);
        fm.position += fm.velocity * dt;

        // lift: the robot code's PIDF holds one of two heights against gravity
        lift.setPeriod(dt);
        LIFT_MOTOR.setPower(lift.calculate(LIFT_MOTOR.position, high ? LIFT_HIGH : LIFT_LOW));
        double accel = (LIFT_MOTOR.power - 0.12) * 9000 - 6 * LIFT_MOTOR.velocity;
        LIFT_MOTOR.velocity += accel * dt;
        LIFT_MOTOR.position += LIFT_MOTOR.velocity * dt;
        if (LIFT_MOTOR.position < 0) {
            LIFT_MOTOR.position = 0;
            LIFT_MOTOR.velocity = Math.max(0, LIFT_MOTOR.velocity);
        }

        KineticFtcLib.ftclibMotor(FLYWHEEL, flywheel);
        KineticFtcLib.pidController(LIFT, lift);
    }
}
