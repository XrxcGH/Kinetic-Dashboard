package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/. It is not compiled into the
// Kinetic library, and check-examples skips it because it needs the FTC SDK's vision classes (the SDK stubs have none).
//
// A TeleOp that publishes what a Limelight 3A and a USB webcam see, so the Vision page, the Camera widget's overlays,
// the Limelight widget, and the Field widget show it. Every camera gets its own name:
//   "Limelight"   Limelight 3A: Limelight/valid, tx, ty, ta, tags, ..., pipeline, captureAgeMs, stdDevs, Field/Limelight
//                 (the MegaTag 2 pose), and Field/Limelight MT1 (the other pose)
//   "Webcam"      AprilTags from a VisionPortal webcam: Webcam/valid, tags, ..., Webcam/det/* (one entry per tag),
//                 and Field/Webcam when the processor knows the camera's pose on the robot
//   "ColorBlobs"  color blobs from the same webcam: ColorBlobs/box/* (one entry per blob)
//
// The hardware names ("limelight", "imu", and "Webcam 1") are the SDK samples' names: change them to match your robot
// configuration. Nothing here drives the robot. The webcam's picture itself does not reach Kinetic yet (the values do),
// so use the Driver Station's camera preview to see it. The adapters only read: they never switch the Limelight's
// pipeline or start it, and they do nothing in competition mode.

import android.util.Size;

import com.kinetic.Kinetic;
import com.kinetic.adapt.KineticAdapters;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.IMU;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.vision.VisionPortal;
import org.firstinspires.ftc.vision.apriltag.AprilTagProcessor;
import org.firstinspires.ftc.vision.opencv.ColorBlobLocatorProcessor;
import org.firstinspires.ftc.vision.opencv.ColorRange;
import org.firstinspires.ftc.vision.opencv.ImageRegion;

@TeleOp(name = KineticVisionExample.NAME, group = "Kinetic")
public class KineticVisionExample extends LinearOpMode {
    static final String NAME = "Kinetic Vision Example";

    // The webcam image size. The color blob adapter needs it to scale the boxes over a camera picture.
    static final int IMAGE_WIDTH = 640;
    static final int IMAGE_HEIGHT = 480;

    @Override
    public void runOpMode() {
        // The Limelight's MegaTag poses and the SDK's AprilTag robot pose are in the FTC field frame.
        Kinetic.setFieldFrame("ftc");

        // Limelight 3A. pipelineSwitch and start are your calls: the adapter never makes them.
        Limelight3A limelight = hardwareMap.get(Limelight3A.class, "limelight");
        limelight.pipelineSwitch(0);
        limelight.start();

        // MegaTag 2 needs the robot heading every loop, so the OpMode keeps an IMU running.
        IMU imu = hardwareMap.get(IMU.class, "imu");
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));

        // A webcam with two processors on one VisionPortal. For a robot pose from the tags, also give the AprilTag
        // builder setCameraPose(...) with the camera's measured position and angles on the robot.
        AprilTagProcessor aprilTag = new AprilTagProcessor.Builder().build();
        ColorBlobLocatorProcessor colorLocator = new ColorBlobLocatorProcessor.Builder()
                .setTargetColorRange(ColorRange.BLUE)
                .setContourMode(ColorBlobLocatorProcessor.ContourMode.EXTERNAL_ONLY)
                .setRoi(ImageRegion.entireFrame())
                .setBlurSize(5)
                .build();
        VisionPortal portal = new VisionPortal.Builder()
                .setCamera(hardwareMap.get(WebcamName.class, "Webcam 1"))
                .setCameraResolution(new Size(IMAGE_WIDTH, IMAGE_HEIGHT))
                .addProcessors(aprilTag, colorLocator)
                .build();

        // The blob list has no image size: tell Kinetic once. Boxes are in these pixels.
        Kinetic.vision("ColorBlobs").imageSize(IMAGE_WIDTH, IMAGE_HEIGHT).send();

        telemetry.addLine("Ready. Open the Vision page in Kinetic.");
        telemetry.update();

        while (opModeInInit() || opModeIsActive()) {
            // Send the heading before reading the Limelight's result, every loop. The third argument chooses
            // MegaTag 2 as the main pose; MegaTag 1 is published beside it as Field/Limelight MT1.
            limelight.updateRobotOrientation(imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES));
            KineticAdapters.limelight(limelight, "Limelight", true);

            // The webcam's tags (with fps and camera state from the portal) and color blobs.
            KineticAdapters.aprilTags(aprilTag, "Webcam", false, portal);
            KineticAdapters.colorBlobs(colorLocator.getBlobs(), "ColorBlobs");

            Kinetic.loop(); // optional: loop timing on the app's Robot/LoopMs graph
            sleep(20);
        }

        limelight.stop();
        portal.close();
    }
}
