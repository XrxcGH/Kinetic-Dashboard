package org.firstinspires.ftc.teamcode;

import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareMap;

// Synthetic test fixture shaped like a Road Runner 1.0 quickstart drive class (no team code). Params is the quickstart's: Copyright (c) 2014-2022 FIRST, license in app/tests/fixtures/road-runner-quickstart-LICENSE.txt.
@Config
public final class MecanumDrive {
    public static class Params {
        // IMU orientation
        public RevHubOrientationOnRobot.LogoFacingDirection logoFacingDirection =
                RevHubOrientationOnRobot.LogoFacingDirection.UP;

        // drive model parameters
        public double inPerTick = 1; // measured with a tape
        public double lateralInPerTick = inPerTick;
        public double trackWidthTicks = 0;

        // feedforward parameters (in tick units)
        public double kS = 0;
        public double kV = 0;
        public double kA = 0;

        // path profile parameters (in inches)
        public double maxAngVel = Math.PI; // shared with all profiles
        public double maxWheelVel = 48.0 / 2000 * 2500;
        public double minProfileAccel = -30;

        // path controller gains
        public double axialGain = 0.0;
        public double headingGain = SharedGains.HEADING;
    }

    public static Params PARAMS = new Params();

    public final DcMotorEx leftFront, leftBack, rightBack, rightFront;
    public Localizer localizer;

    public MecanumDrive(HardwareMap hardwareMap, Pose2d pose) {
        leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
        leftBack = hardwareMap.get(DcMotorEx.class, "leftBack");
        rightBack = hardwareMap.get(DcMotorEx.class, "rightBack");
        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");

        // TODO: reverse motor directions if needed
        //   leftFront.setDirection(DcMotorSimple.Direction.REVERSE);
        leftBack.setDirection(DcMotorSimple.Direction.REVERSE);

        localizer = new DriveLocalizer(pose);
    }

    public final class DriveLocalizer implements Localizer {
        public DriveLocalizer(Pose2d pose) {
        }
    }
}
