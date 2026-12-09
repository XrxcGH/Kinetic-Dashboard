package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;

// Synthetic fixture: setPIDFCoefficients in RUN_USING_ENCODER (counts) and RUN_TO_POSITION (does not), and a call
// straight on the get(...) result.
public class PidfRunMode {
    public PidfRunMode(HardwareMap hw) {
        DcMotorEx s = hw.get(DcMotorEx.class, "launcher");
        s.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, new PIDFCoefficients(10, 1, 0, 14));
        s.setPIDFCoefficients(DcMotor.RunMode.RUN_TO_POSITION, new PIDFCoefficients(5, 0, 0, 0));
        hw.get(DcMotorEx.class, "launcher").setVelocity(1500);
    }
}
