package org.firstinspires.ftc.teamcode.pedro;

import static org.firstinspires.ftc.teamcode.pedro.Encoder.*;

// Synthetic test fixture shaped like a Pedro Pathing 3 Constants file (ConfigVar lambdas; no team code).
public class Constants {
    public static MecanumConfig driveConfig = MecanumConfig.create(c -> {
        c.leftFrontMotorName.set(HardwareNames.LEFT_FRONT);
        c.leftFrontMotorDirection.set(DcMotorSimple.Direction.REVERSE);
        c.rightFrontMotorDirection.set(DcMotorSimple.Direction.FORWARD);
        c.powerThreshold.set(0.01);
    });

    public static PinpointConfig localizerConfig = PinpointConfig.create(p -> {
        p.xPodOffset.set(-3.5);
        p.yPodOffset.set(1.25);
        p.xPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
        p.podType.set(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
        p.ticksPerUnit.set(OptionalDouble.of(19.89));
    });

    public static TwoWheelConfig twoWheel = TwoWheelConfig.create((TwoWheelConfig w) -> {
        w.xPodOffset.set(2.0);
        w.forwardTicksToInches.set(0.002);
        w.xPodDirection.set(Encoder.FORWARD);
        w.yPodDirection.set(REVERSE);
        w.imu.set(new RevHubIMU(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,
                RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
    });

    public static OTOSConfig otosConfig = OTOSConfig.create(o -> {
        o.linearScalar.set(1.0);
        o.offset.set(new Pose(0.5, -1.0));
    });

    public static ForesightConfig foresight = ForesightConfig.create(f -> {
        Controller secondary = Controller.proportional(0.1);
        Controller primary = Controller.proportional(0.3);
        f.forwardTranslational.set(Controller.piecewise(secondary).put(2.5, primary));
        f.strafeTranslational.set(Controller.piecewise(Controller.proportional(0.05)).put(2.5, Controller.proportional(0.2)));
        f.headingBrakeCoefficients.set(Vector2D.cartesian(0.01, 0.002));
        f.linearBrakeCoefficients.set(Matrix.diag(0.1, 0.12));
        f.coast.set(Controller.proportionalFeedforward(0.012));
        f.headingFeedback.set(Controller.proportional(1.5));
        f.maxAchievableForwardVelocity.set(60.0);
        f.naturalForwardDeceleration.set(48.0 / 2);
    });

    public static void adjust() {
        OTOSConfig cfg = otosConfig;
        cfg.angularScalar.set(0.99);
    }
}
