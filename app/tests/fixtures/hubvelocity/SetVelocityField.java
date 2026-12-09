package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;

// Synthetic fixture: a flywheel motor held in a field, run with the hub's velocity control.
public class Shooter {
    private DcMotorEx wheel;
    private DcMotorEx indexer;

    public Shooter(HardwareMap hardwareMap) {
        wheel = hardwareMap.get(DcMotorEx.class, "launcher");
        indexer = hardwareMap.get(DcMotorEx.class, "indexer");
        wheel.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        indexer.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
    }

    public void spin(double ticksPerSecond) {
        // wheel.setVelocity(0); a comment, not a call
        wheel.setVelocity(ticksPerSecond);
        indexer.setVelocity(100);
    }
}
