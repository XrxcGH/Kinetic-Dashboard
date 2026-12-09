package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.hardware.DcMotorEx;

// Synthetic fixture: the motor comes in as a parameter, so the variable cannot be tied to a name; the file names it.
public class Unresolved {
    public static final String[] MOTORS = {"launcher"};
    private final DcMotorEx motor;

    public Unresolved(DcMotorEx motor) {
        this.motor = motor;
    }

    public void run(double tps) {
        this.motor.setVelocity(tps);
    }
}
