package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/. It is not compiled into the
// Kinetic library, and check-examples skips it because it needs the FTC SDK's vision classes (the SDK stubs have none).
//
// A TeleOp that publishes what a Limelight 3A and a USB webcam see, so the Vision page, the Camera card's overlays,
// the Limelight card, and the Field card show it. Every camera gets its own name:
//   "Limelight"   Limelight 3A: Limelight/valid, tx, ty, ta, tags, ..., pipeline, captureAgeMs, stdDevs, Field/Limelight
//                 (the MegaTag 2 pose), and Field/Limelight MT1 (the other pose)
//   "Webcam"      AprilTags from a VisionPortal webcam: Webcam/valid, tags, ..., Webcam/det/* (one entry per tag),
//                 and Field/Webcam when the processor knows the camera's pose on the robot
//   "ColorBlobs"  color blobs from the same webcam: ColorBlobs/box/* (one entry per blob)
//   "Fused"       KineticPoseEstimator: odometry plus the Limelight's MegaTag 2 pose, in SHADOW (Field/Fused, Fused/mode,
//                 Fused/decision, Fused/counts, Fused/correction, and Fused/stdDevs); the Vision page's Fusion card shows it
//
// The hardware names ("limelight", "imu", and "Webcam 1") are the SDK samples' names: change them to match your robot
// configuration. Nothing here drives the robot. The webcam's picture itself does not reach Kinetic yet (the values do),
// so use the Driver Station's camera preview to see it. The adapters only read: they never switch the Limelight's
// pipeline or start it, and they do nothing in competition mode. limelightHeading is the exception: it sends the robot
// heading to the Limelight, in competition mode, too.
//
// The estimator starts in SHADOW: it publishes what it would do and your robot's pose is never changed. readOdometry()
// is a stand-in for your localizer (Pedro Pathing, Road Runner, or your own): replace it, and keep every pose in the
// frame the estimator was given. When the Fusion card shows the fused pose tracking the robot, switch to APPLY and call
// your localizer's setPose where the example shows (Pedro: follower.setPose, Road Runner: localizer.setPose).

import android.util.Size;

import com.kinetic.Kinetic;
import com.kinetic.KineticPoseEstimator;
import com.kinetic.adapt.KineticAdapters;
import com.qualcomm.hardware.limelightvision.LLResult;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.IMU;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.Pose3D;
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

    // The estimator's name. It must differ from every vision name above, or their topics would share a prefix.
    static final String FUSED_NAME = "Fused";
    static final double METERS_TO_INCHES = 39.3701;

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

        // Fusion in SHADOW (the default): odometry and vision poses both in the FTC frame here. Use frame("pedro") when
        // your localizer reports Pedro Pathing's frame; vision stays "ftc" for the Limelight and the AprilTag adapters.
        KineticPoseEstimator fused = new KineticPoseEstimator(FUSED_NAME).frame("ftc").visionFrame("ftc");
        // MegaTag 2 returns the heading that you sent it, a little late. The large 999 keeps it out of the fused heading.
        // Its position comes from that heading too, so frames in a turn faster than 30 degrees per second are left out.
        fused.visionStdDevs(8, 8, 999).maxSpinDegPerSec(30);
        double[] start = readOdometry();
        fused.reset(start[0], start[1], start[2]);
        double lastFrameStamp = -1;

        telemetry.addLine("Ready. Open the Vision page in Kinetic.");
        telemetry.update();

        while (opModeInInit() || opModeIsActive()) {
            // Send the heading before reading the Limelight's result, every loop. The third argument chooses
            // MegaTag 2 as the main pose; MegaTag 1 is published beside it as Field/Limelight MT1.
            // Do not call limelight.updateRobotOrientation here: it waits for the camera's answer, up to 15 seconds when
            // a camera hangs, and the motors keep their last power for that long.
            KineticAdapters.limelightHeading(limelight, imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES));
            KineticAdapters.limelight(limelight, "Limelight", true);

            // The webcam's tags (with fps and camera state from the portal) and color blobs.
            KineticAdapters.aprilTags(aprilTag, "Webcam", false, portal);
            KineticAdapters.colorBlobs(colorLocator.getBlobs(), "ColorBlobs");

            // Fusion: the localizer's pose first, then a vision pose only when the Limelight made a new one. The capture
            // time is now minus the frame's age, on System.nanoTime(), the clock addOdometry uses.
            double[] odo = readOdometry();
            fused.addOdometry(odo[0], odo[1], odo[2], System.nanoTime());
            LLResult result = limelight.getLatestResult();
            if (result != null && result.isValid() && result.getBotposeTagCount() > 0
                    && result.getControlHubTimeStamp() != lastFrameStamp) {
                lastFrameStamp = result.getControlHubTimeStamp();
                Pose3D pose = result.getBotpose_MT2();
                double ageMs = result.getStaleness() + result.getCaptureLatency() + result.getTargetingLatency();
                fused.addVision(pose.getPosition().toUnit(DistanceUnit.INCH).x,
                        pose.getPosition().toUnit(DistanceUnit.INCH).y,
                        pose.getOrientation().getYaw(AngleUnit.RADIANS),
                        System.nanoTime() - (long) (ageMs * 1e6),
                        result.getBotposeTagCount(), result.getBotposeAvgDist() * METERS_TO_INCHES, result.getTa());
            }
            // APPLY only (not used in SHADOW): hand the correction to your localizer in the loop it was made, for
            // example follower.setPose(new Pose(fused.x(), fused.y(), fused.heading())) with Pedro Pathing, or
            // localizer.setPose(...) with Road Runner. Kinetic never calls your localizer itself.
            //   if (fused.correctedThisLoop()) { ... }
            fused.send();

            Kinetic.loop(); // optional: loop timing on the app's Robot/LoopMs graph
            sleep(20);
        }

        limelight.stop();
        portal.close();
    }

    /**
     * Stand-in for your localizer: x and y in inches and the heading in radians (counterclockwise), in the frame given to
     * the estimator's frame(...). It returns a fixed pose here, so replace it with your localizer's pose before you
     * trust the Fusion card.
     */
    private double[] readOdometry() {
        return new double[] {0, 0, 0};
    }
}
