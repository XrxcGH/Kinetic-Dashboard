package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import org.firstinspires.ftc.robotcore.external.hardware.camera.BuiltinCameraDirection;
import org.firstinspires.ftc.vision.VisionPortal;
import org.firstinspires.ftc.vision.apriltag.AprilTagProcessor;

/** A VisionPortal AprilTag OpMode: it runs in the simulator and sees no tags yet. */
@TeleOp(name = "Tag Finder")
public class TagFinder extends LinearOpMode {
    @Override
    public void runOpMode() {
        AprilTagProcessor tags = AprilTagProcessor.easyCreateWithDefaults();
        VisionPortal portal = VisionPortal.easyCreateWithDefaults(BuiltinCameraDirection.BACK, tags);
        waitForStart();
        while (opModeIsActive()) {
            telemetry.addData("Tags", tags.getDetections().size());
            telemetry.update();
        }
        portal.close();
    }
}
