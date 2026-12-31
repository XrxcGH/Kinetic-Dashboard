package com.kinetic.adapt.fakes.ftclib;

/**
 * Synthetic PIDF controller with the member names FTCLib and SolversLib use (written for these tests, only the names are the library's):
 * private gain fields {@code kP}, {@code kI}, {@code kD}, {@code kF}, a private {@code setPoint} and
 * {@code errorVal_p}, per-gain getters and setters that return nothing, {@code setPIDF}, {@code getCoefficients()},
 * {@code getSetPoint()}, {@code getPositionError()}, and {@code atSetPoint()}. {@code calculate} and {@code reset} count
 * their calls, so a test can check Kinetic never calls them.
 */
public class PIDFController {
    private double kP, kI, kD, kF;
    private double setPoint;
    private double measuredValue;
    private double errorVal_p;
    private double errorTolerance_p = 0.05;
    public int calculateCalls, resetCalls, setCalls, coefficientCalls;

    public PIDFController(double kp, double ki, double kd, double kf) {
        kP = kp;
        kI = ki;
        kD = kd;
        kF = kf;
    }

    public void setPIDF(double kp, double ki, double kd, double kf) {
        setCalls++;
        kP = kp;
        kI = ki;
        kD = kd;
        kF = kf;
    }

    public void setP(double kp) {
        setCalls++;
        kP = kp;
    }

    public void setI(double ki) {
        setCalls++;
        kI = ki;
    }

    public void setD(double kd) {
        setCalls++;
        kD = kd;
    }

    public void setF(double kf) {
        setCalls++;
        kF = kf;
    }

    public double getP() {
        return kP;
    }

    public double getI() {
        return kI;
    }

    public double getD() {
        return kD;
    }

    public double getF() {
        return kF;
    }

    public double[] getCoefficients() {
        coefficientCalls++;
        return new double[]{kP, kI, kD, kF};
    }

    public void setSetPoint(double sp) {
        setPoint = sp;
        errorVal_p = setPoint - measuredValue;
    }

    public double getSetPoint() {
        return setPoint;
    }

    public double getPositionError() {
        return errorVal_p;
    }

    public void setTolerance(double positionTolerance) {
        errorTolerance_p = positionTolerance;
    }

    public boolean atSetPoint() {
        return Math.abs(errorVal_p) < errorTolerance_p;
    }

    public double calculate(double pv, double sp) {
        setSetPoint(sp);
        return calculate(pv);
    }

    public double calculate(double pv) {
        calculateCalls++;
        measuredValue = pv;
        errorVal_p = setPoint - measuredValue;
        return kP * errorVal_p + kF * setPoint;
    }

    public void reset() {
        resetCalls++;
    }
}
