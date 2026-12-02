package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code DcMotorImplEx} (DcMotorEx): getVelocity() and getVelocity(AngleUnit), getCurrent. */
public class DcMotorImplEx {
    public double power = 0.75, velocity = 1500;
    public int position = 4321;
    public int currentReads, setPowers;

    public double getPower() {
        return power;
    }

    public void setPower(double p) {
        setPowers++;
    }

    public int getCurrentPosition() {
        return position;
    }

    public double getVelocity(AngleUnit u) {
        return -1;
    }

    public double getVelocity() {
        return velocity;
    }

    public double getCurrent(CurrentUnit u) {
        currentReads++;
        return u == CurrentUnit.AMPS ? 2.5 : 2500;
    }
}
