package com.kinetic.desktop.host.testcode;

import com.qualcomm.hardware.dfrobot.HuskyLens;
import com.qualcomm.hardware.rev.RevBlinkinLedDriver;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.NormalizedColorSensor;

import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;

/**
 * A team-style OpMode reading a sensor the simulator does not model yet (a HuskyLens on I2C) next to simulated ones:
 * it must run to the end, with zero readings from the HuskyLens.
 */
@TeleOp(name = "Host: Sensors", group = "Host tests")
public class HostSensorOpMode extends LinearOpMode {
    public static volatile int blocksSeen = -1;
    public static volatile double frontInches = -1;
    public static volatile float colorAlpha = -1;
    public static volatile boolean finished;

    @Override public void runOpMode() {
        HuskyLens lens = hardwareMap.get(HuskyLens.class, "lens");
        DistanceSensor front = hardwareMap.get(DistanceSensor.class, "front_distance");
        NormalizedColorSensor color = hardwareMap.get(NormalizedColorSensor.class, "floor_color");
        RevBlinkinLedDriver lights = hardwareMap.get(RevBlinkinLedDriver.class, "lights");
        waitForStart();
        int loops = 0;
        while (opModeIsActive() && loops < 5) {
            blocksSeen = lens.blocks().length;
            frontInches = front.getDistance(DistanceUnit.INCH);
            colorAlpha = color.getNormalizedColors().alpha;
            lights.setPattern(RevBlinkinLedDriver.BlinkinPattern.GREEN);
            telemetry.addData("blocks", blocksSeen);
            telemetry.update();
            loops++;
        }
        finished = true;
    }
}
