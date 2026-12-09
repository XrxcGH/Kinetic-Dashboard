package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

// Synthetic fixture: the motor name in a constant, the variable named like the motor, and a cast receiver.
public class VelocityPidf extends OpMode {
    static final String LAUNCHER_NAME = "launcher";
    DcMotorEx launcher;

    @Override
    public void init() {
        DcMotorEx m = (DcMotorEx) hardwareMap.dcMotor.get(LAUNCHER_NAME);
        m.setVelocityPIDFCoefficients(10, 1, 0, 14);
    }

    @Override
    public void loop() {
        ((DcMotorEx) launcher).setVelocity(1800);
    }
}
