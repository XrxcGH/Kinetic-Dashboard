package org.firstinspires.ftc.vision.apriltag;

import android.graphics.Canvas;

import org.firstinspires.ftc.robotcore.external.matrices.OpenGLMatrix;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.internal.camera.calibration.CameraCalibration;
import org.opencv.calib3d.Calib3d;
import org.opencv.core.CvType;
import org.opencv.core.Mat;

import java.util.ArrayList;

/**
 * Desktop replacement for FIRST's AprilTag processor. On a robot it runs the native AprilTag detector, which the
 * desktop does not have, so the simulator's processor sees no tags: {@link #getDetections()} is empty and
 * {@link #getFreshDetections()} is null, as on a robot before a new frame. Every public and protected member of
 * FIRST's class is kept.
 */
@SuppressWarnings("WeakerAccess")
public class AprilTagProcessorImpl extends AprilTagProcessor {
    public static final String TAG = "AprilTagProcessorImpl";

    private final AprilTagLibrary tagLibrary;
    private final TagFamily tagFamily;
    private volatile float decimation = 2f;
    private volatile PoseSolver poseSolver = PoseSolver.APRILTAG_BUILTIN;

    public AprilTagProcessorImpl(OpenGLMatrix robotInCameraFrame, double fx, double fy, double cx, double cy,
                                 DistanceUnit outputUnitsLength, AngleUnit outputUnitsAngle, AprilTagLibrary tagLibrary,
                                 boolean drawAxes, boolean drawCube, boolean drawOutline, boolean drawTagID,
                                 TagFamily tagFamily, int threads, boolean suppressCalibrationWarnings) {
        this.tagLibrary = tagLibrary;
        this.tagFamily = tagFamily;
    }

    /** Nothing native to release on the desktop. */
    @Override protected void finalize() { }

    @Override public void init(int width, int height, CameraCalibration calibration) { }

    /** Never called on the desktop (no frames); returns no findings. */
    @Override public Object processFrame(Mat input, long captureTimeNanos) { return null; }

    @Override public void onDrawFrame(Canvas canvas, int onscreenWidth, int onscreenHeight, float scaleBmpPxToCanvasPx,
                                      float scaleCanvasDensity, Object userContext) { }

    @Override public void setDecimation(float decimation) { this.decimation = decimation; }

    @Override public void setPoseSolver(PoseSolver poseSolver) { this.poseSolver = poseSolver; }

    @Override public int getPerTagAvgPoseSolveTime() { return 0; }

    /** No tags are seen on the desktop. */
    @Override public ArrayList<AprilTagDetection> getDetections() { return new ArrayList<>(); }

    /** Null, as on a robot when no new frame has been processed since the last call. */
    @Override public ArrayList<AprilTagDetection> getFreshDetections() { return null; }

    /**
     * FIRST's conversion of a raw tag pose to OpenCV's rotation and translation vectors, kept because FIRST's
     * {@code AprilTagCanvasAnnotator} calls it (it needs OpenCV's native library, which the desktop does not load,
     * and nothing calls it while the processor reports no detections).
     */
    static Pose aprilTagPoseToOpenCvPose(AprilTagPoseRaw aprilTagPose) {
        Pose pose = new Pose();
        pose.tvec.put(0, 0, aprilTagPose.x);
        pose.tvec.put(1, 0, aprilTagPose.y);
        pose.tvec.put(2, 0, aprilTagPose.z);
        Mat r = new Mat(3, 3, CvType.CV_32F);
        for (int i = 0; i < 3; i++) {
            for (int j = 0; j < 3; j++) r.put(i, j, aprilTagPose.R.get(i, j));
        }
        Calib3d.Rodrigues(r, pose.rvec);
        return pose;
    }

    /** FIRST's OpenCV pose pair, as in the real class (package-private, used by the canvas annotator). */
    static class Pose {
        Mat rvec;
        Mat tvec;

        public Pose() {
            rvec = new Mat(3, 1, CvType.CV_32F);
            tvec = new Mat(3, 1, CvType.CV_32F);
        }

        public Pose(Mat rvec, Mat tvec) {
            this.rvec = rvec;
            this.tvec = tvec;
        }
    }
}
