package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/. It is not compiled into the
// Kinetic library, and check-examples skips it because it needs the SDK's vision classes and OpenCV.
//
// Tunes a color blob search live from the app's Tunables page, with the rebuild-the-processor pattern. The SDK's
// ColorBlobLocatorProcessor fixes its color range, region, blur, and morphology when it is built (ColorRange keeps its
// bounds in protected final fields), so a tuned value cannot reach a running processor. Instead, this OpMode keeps the
// values in plain tunable fields, and while it is in INIT it closes the VisionPortal and builds a new one (with a new
// processor) whenever a value changed. After START it keeps the processor it has.
//
// Tunable types used here:
//   - org.opencv.core.Scalar (LOWER and UPPER): Kinetic shows it as 4 numbers (double[] with a fixed length of 4). For
//     HSV the values are hue 0-180 (OpenCV's scale), saturation 0-255, and value 0-255; the fourth number is unused.
//   - double[] (ROI): a plain array, here the search region in unity-center coordinates (left, top, right, bottom;
//     -1 to 1, y up), the form ImageRegion.asUnityCenterCoordinates takes. Plain arrays work for any ColorRange or
//     ImageRegion value, and on any Kinetic version.
//   - org.opencv.core.Rect is supported too (x, y, width, height in pixels, as int[] with a fixed length of 4), for a
//     team's own OpenCV processor that reads its fields every frame. That kind of processor needs no rebuild.
// Kinetic replaces the field's object (a new Scalar or a new array) on every change from the app, so comparing
// references is enough to notice a change, and the check allocates nothing per loop.
//
// Match use: Kinetic is a practice and pit tool. In competition mode it publishes nothing and the app cannot change
// values, and this OpMode simply uses the values in the code (or the values saved on the robot).

import android.util.Size;

import com.kinetic.Kinetic;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.vision.VisionPortal;
import org.firstinspires.ftc.vision.opencv.ColorBlobLocatorProcessor;
import org.firstinspires.ftc.vision.opencv.ColorRange;
import org.firstinspires.ftc.vision.opencv.ColorSpace;
import org.firstinspires.ftc.vision.opencv.ImageRegion;
import org.opencv.core.Scalar;

import java.util.List;

@TeleOp(name = KineticColorTuningExample.NAME, group = "Kinetic")
public class KineticColorTuningExample extends LinearOpMode {
    static final String NAME = "Kinetic Color Tuning Example";

    /** The camera's name in the robot configuration. */
    static final String CAMERA = "Webcam 1";

    /** The values the Tunables page edits. Public, static, and not final, so Kinetic can change them. */
    public static class ColorTuning {
        /** HSV lower bound: hue 0-180, saturation 0-255, value 0-255 (the fourth number is unused). */
        public static Scalar LOWER = new Scalar(100, 120, 60);
        /** HSV upper bound. */
        public static Scalar UPPER = new Scalar(130, 255, 255);
        /** Search region in unity-center coordinates: left, top, right, bottom (-1 to 1, y up). */
        public static double[] ROI = {-0.75, 0.5, 0.75, -0.5};
        /** Blur before the color test, in pixels (0 = none). */
        public static int BLUR_SIZE = 5;
        /** Blobs smaller than this, in pixels, are ignored. */
        public static int MIN_AREA = 50;
    }

    /** Waits this long after a change before rebuilding, so dragging a value does not reopen the camera each step. */
    static final long REBUILD_DELAY_MS = 500;

    private VisionPortal portal;
    private ColorBlobLocatorProcessor blobs;
    // the objects and values the current processor was built from
    private Scalar builtLower, builtUpper;
    private double[] builtRoi;
    private int builtBlur;

    @Override
    public void runOpMode() {
        Kinetic.tunables(ColorTuning.class);
        build();

        long changedAt = 0;
        while (opModeInInit()) {
            // INIT: rebuild once the values have been still for a moment
            if (changed()) {
                if (changedAt == 0) changedAt = System.currentTimeMillis();
                if (System.currentTimeMillis() - changedAt >= REBUILD_DELAY_MS) {
                    build();
                    changedAt = 0;
                }
            } else {
                changedAt = 0;
            }
            report(changed() ? "Rebuilding after the change" : "Ready");
            sleep(20);
        }

        while (opModeIsActive()) {
            report(changed() ? "Changed values apply at the next INIT" : "Running");
            sleep(20);
        }
        portal.close();
    }

    /** True when a tuned value differs from the ones the current processor was built with. */
    private boolean changed() {
        return ColorTuning.LOWER != builtLower || ColorTuning.UPPER != builtUpper || ColorTuning.ROI != builtRoi
                || ColorTuning.BLUR_SIZE != builtBlur;
    }

    /** Closes the current portal (if any) and builds a new one with a processor made from the tuned values. */
    private void build() {
        if (portal != null) portal.close();
        builtLower = ColorTuning.LOWER;
        builtUpper = ColorTuning.UPPER;
        builtRoi = ColorTuning.ROI;
        builtBlur = ColorTuning.BLUR_SIZE;
        double[] roi = builtRoi != null && builtRoi.length == 4 ? builtRoi : new double[]{-1, 1, 1, -1};
        blobs = new ColorBlobLocatorProcessor.Builder()
                .setTargetColorRange(new ColorRange(ColorSpace.HSV, builtLower, builtUpper))
                .setContourMode(ColorBlobLocatorProcessor.ContourMode.EXTERNAL_ONLY)
                .setRoi(ImageRegion.asUnityCenterCoordinates(roi[0], roi[1], roi[2], roi[3]))
                .setBlurSize(Math.max(0, builtBlur))
                .setDrawContours(true)
                .build();
        portal = new VisionPortal.Builder()
                .setCamera(hardwareMap.get(WebcamName.class, CAMERA))
                .setCameraResolution(new Size(320, 240))
                .addProcessor(blobs)
                .build();
    }

    /** Publishes the largest blob and the state, for the app and the Driver Station. */
    private void report(String state) {
        List<ColorBlobLocatorProcessor.Blob> found = blobs.getBlobs();
        int count = 0;
        double bestArea = 0, bestX = 0, bestY = 0;
        for (int i = 0; i < found.size(); i++) {
            ColorBlobLocatorProcessor.Blob b = found.get(i);
            if (b.getContourArea() < ColorTuning.MIN_AREA) continue;
            count++;
            if (b.getContourArea() > bestArea) {
                bestArea = b.getContourArea();
                bestX = b.getBoxFit().center.x;
                bestY = b.getBoxFit().center.y;
            }
        }
        Kinetic.put("Color/blobs", count);
        Kinetic.put("Color/largestArea", bestArea);
        Kinetic.put("Color/largestX", bestX);
        Kinetic.put("Color/largestY", bestY);
        telemetry.addData("Color tuning", state);
        telemetry.addData("Blobs", count);
        if (count > 0) telemetry.addData("Largest blob", "%.0f px at (%.0f, %.0f)", bestArea, bestX, bestY);
        telemetry.update();
    }
}
