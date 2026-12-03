package com.kinetic.sim.fakes.rr1;

import com.kinetic.sim.fakes.DcMotorEx;
import com.kinetic.sim.fakes.DcMotorSimple;
import com.kinetic.sim.fakes.HardwareMap;
import com.kinetic.sim.fakes.Pose2d;
import com.kinetic.sim.fakes.RevHubOrientationOnRobot;

/**
 * A synthetic Road Runner 1.0 team drive (shaped like the quickstart's MecanumDrive, against Kinetic's stand-in
 * classes; no team's real code): a nested Params class reached as MecanumDrive.PARAMS, and a Pinpoint localizer.
 */
public final class MecanumDrive {
    public static class Params {
        // IMU orientation
        public RevHubOrientationOnRobot.LogoFacingDirection logoFacingDirection =
                RevHubOrientationOnRobot.LogoFacingDirection.UP;
        public RevHubOrientationOnRobot.UsbFacingDirection usbFacingDirection =
                RevHubOrientationOnRobot.UsbFacingDirection.FORWARD;

        // drive model parameters
        public double inPerTick = 1;
        public double lateralInPerTick = inPerTick;
        public double trackWidthTicks = 0;

        // feedforward parameters (in tick units)
        public double kS = 0;
        public double kV = 0;
        public double kA = 0;

        // path profile parameters (in inches)
        public double maxWheelVel = 50;
        public double minProfileAccel = -30;
        public double maxProfileAccel = 50;

        // turn profile parameters (in radians)
        public double maxAngVel = Math.PI;
        public double maxAngAccel = Math.PI;

        // path controller gains
        public double axialGain = 0.0;
        public double lateralGain = 0.0;
        public double headingGain = 0.0;

        public double axialVelGain = 0.0;
        public double lateralVelGain = 0.0;
        public double headingVelGain = 0.0;
    }

    public static Params PARAMS = new Params();

    /** How many drives were built (Drive Tuning's testRebuild builds one). */
    public static int built;

    public final DcMotorEx leftFront, leftBack, rightBack, rightFront;
    public final PinpointLocalizer localizer;
    public Pose2d pose;

    public MecanumDrive(HardwareMap hardwareMap, Pose2d pose) {
        built++;
        this.pose = pose;
        leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
        leftBack = hardwareMap.get(DcMotorEx.class, "leftBack");
        rightBack = hardwareMap.get(DcMotorEx.class, "rightBack");
        rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");

        leftFront.setDirection(DcMotorSimple.Direction.REVERSE);
        leftBack.setDirection(DcMotorSimple.Direction.REVERSE);

        localizer = new PinpointLocalizer(hardwareMap, PARAMS.inPerTick, pose);
    }
}
