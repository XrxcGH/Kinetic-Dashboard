package com.kinetic.adapt.fakes.ftclib;

/**
 * Synthetic profiled controller with the member names of FTCLib's WPILib-style {@code ProfiledPIDController} (written
 * for these tests, only the names are the library's): an inner PID controller in the private field {@code m_controller}, a goal and a
 * moving setpoint as {@link State} objects with a public {@code position}, {@code getGoal()}, {@code getSetpoint()},
 * {@code getPositionError()}, {@code atGoal()}, {@code atSetpoint()}, and {@code getP()} to {@code setD(double)}
 * delegating to the inner controller. No {@code getF()}.
 */
public class ProfiledPIDController {
    /** A profile state: position and velocity. */
    public static class State {
        public double position;
        public double velocity;

        public State(double position, double velocity) {
            this.position = position;
            this.velocity = velocity;
        }
    }

    private final PIDFController m_controller;
    private final State m_goal = new State(0, 0);
    private final State m_setpoint = new State(0, 0);
    public int calculateCalls;

    public ProfiledPIDController(double kp, double ki, double kd) {
        m_controller = new PIDFController(kp, ki, kd, 0);
    }

    public PIDFController inner() {
        return m_controller;
    }

    public void setP(double kp) {
        m_controller.setP(kp);
    }

    public void setI(double ki) {
        m_controller.setI(ki);
    }

    public void setD(double kd) {
        m_controller.setD(kd);
    }

    public double getP() {
        return m_controller.getP();
    }

    public double getI() {
        return m_controller.getI();
    }

    public double getD() {
        return m_controller.getD();
    }

    public void setGoal(double goal) {
        m_goal.position = goal;
        m_goal.velocity = 0;
    }

    public State getGoal() {
        return m_goal;
    }

    public State getSetpoint() {
        return m_setpoint;
    }

    public boolean atGoal() {
        return atSetpoint() && m_goal.position == m_setpoint.position;
    }

    public boolean atSetpoint() {
        return m_controller.atSetPoint();
    }

    public double getPositionError() {
        return m_controller.getPositionError();
    }

    /** Moves the setpoint up to {@code step} toward the goal, then runs the inner controller (no real profile). */
    public double calculate(double measurement, double step) {
        calculateCalls++;
        double d = m_goal.position - m_setpoint.position;
        m_setpoint.position += Math.abs(d) <= step ? d : Math.signum(d) * step;
        return m_controller.calculate(measurement, m_setpoint.position);
    }
}
