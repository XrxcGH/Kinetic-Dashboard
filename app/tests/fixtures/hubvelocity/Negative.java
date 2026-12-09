package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;

// Synthetic fixture with no hub velocity control on the launcher: setPower in RUN_WITHOUT_ENCODER, velocity control on
// another motor only, and the calls in comments and strings.
public class Negative {
    private DcMotorEx launcher;
    private DcMotorEx intake;

    public Negative(HardwareMap hardwareMap) {
        launcher = hardwareMap.get(DcMotorEx.class, "launcher");
        intake = hardwareMap.get(DcMotorEx.class, "intake");
        launcher.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        intake.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        /* launcher.setVelocity(1800); */
        String note = "launcher.setVelocityPIDFCoefficients(1, 0, 0, 1)";
    }

    public void spin(double power) {
        launcher.setPower(power);
        intake.setVelocity(500);
        launcher.getVelocity();
    }
}
