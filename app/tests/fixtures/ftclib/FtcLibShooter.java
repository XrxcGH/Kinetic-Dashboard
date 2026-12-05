package org.firstinspires.ftc.teamcode;

import com.arcrobotics.ftclib.controller.PIDFController;
import com.arcrobotics.ftclib.hardware.motors.MotorEx;
import com.arcrobotics.ftclib.util.InterpLUT;

// Synthetic fixture for tests/javaPatternsFtcLib.test.mjs (INTEROP-SPEC §4.7): the FTCLib and SolversLib forms Write to
// code meets.  Neutral names, no team code.
public class FtcLibShooter {
    private final MotorEx flywheel;
    private final MotorEx arm;
    private PIDFController armPid = new PIDFController(0.02, 0, 0.001, 0.0);
    private PIDFController wristPid;
    private final InterpLUT lut = new InterpLUT();

    public FtcLibShooter(MotorEx flywheel, MotorEx arm) {
        this.flywheel = flywheel;
        this.arm = arm;
        flywheel.setVeloCoefficients(0.6, 0.03, 0); // velocity PID
        flywheel.setFeedforwardCoefficients(0.92, 0.47, 0.3);
        arm.setPositionCoefficient(0.05);
        wristPid = new PIDFController(WRIST_KP, 0, 0, 0);
        lut.add(24, 0.45);
        lut.add(36.0, 0.52);
        lut.add(48, 0.61);
        lut.createLUT();
    }

    static final double WRIST_KP = 0.01;
}
