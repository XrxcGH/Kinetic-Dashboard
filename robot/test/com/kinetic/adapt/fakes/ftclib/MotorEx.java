package com.kinetic.adapt.fakes.ftclib;

/** Synthetic FTCLib-shaped MotorEx: adds the SDK motor in the public field {@code motorEx} and a public getVelocity(). */
public class MotorEx extends Motor {
    public SdkMotor motorEx;

    public MotorEx(SdkMotor motorEx) {
        super(motorEx);
        this.motorEx = motorEx;
    }

    public double getVelocity() {
        return motorEx.getVelocity();
    }
}
