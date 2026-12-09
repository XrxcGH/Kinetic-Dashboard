package org.firstinspires.ftc.teamcode.pedro;

import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DcMotorSimple.Direction;

public class Constants {
    public static ForesightConfig foresight = new ForesightConfig(c -> {
        c.maxAchievableForwardVelocity.set(60.0);
        c.maxAchievableStrafeVelocity.set(50.0);
    });

    public static PinpointConfig pinpoint = new PinpointConfig(c -> {
        c.xPodOffset.set(-2.0);
        c.yPodOffset.set(4.0);
        c.xPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
        c.yPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
    });

    public static NextMecanumConfig driveConfig() {
        NextMecanumConfig config = new NextMecanumConfig();
        config.getFrontLeftModule().set(CONTROL_HUB);
        config.getFrontLeftPort().set(0);
        config.getFrontLeftDirection().set(DcMotorSimple.Direction.REVERSE); // left side runs backward
        config.getFrontRightModule().set(CONTROL_HUB);
        config.getFrontRightPort().set(1);
        config.getFrontRightDirection().set(DcMotorSimple.Direction.FORWARD);
        config.getBackLeftModule().set(EXPANSION_HUB);
        config.getBackLeftPort().set(2);
        // config.getBackLeftDirection().set(Direction.FORWARD);
        config.getBackLeftDirection().set(Direction.REVERSE);
        config.getBackRightModule().set(EXPANSION_HUB);
        config.getBackRightPort().set(3);
        return config;
    }
}
