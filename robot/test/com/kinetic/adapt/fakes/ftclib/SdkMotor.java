package com.kinetic.adapt.fakes.ftclib;

import com.kinetic.adapt.fakes.sdk.CurrentUnit;

/** Synthetic SDK motor (DcMotorEx shape) held inside the wrapper fakes: getPower, setPower, position, velocity, current. */
public class SdkMotor {
    public double power;
    public int position;
    public double velocity;
    public int setPowers;

    public SdkMotor(double power, int position, double velocity) {
        this.power = power;
        this.position = position;
        this.velocity = velocity;
    }

    public double getPower() {
        return power;
    }

    public void setPower(double p) {
        setPowers++;
        power = p;
    }

    public int getCurrentPosition() {
        return position;
    }

    public double getVelocity() {
        return velocity;
    }

    public double getCurrent(CurrentUnit u) {
        return u == CurrentUnit.AMPS ? 1.5 : 1500;
    }
}
