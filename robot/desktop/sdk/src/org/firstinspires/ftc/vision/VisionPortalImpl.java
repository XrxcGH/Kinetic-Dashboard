package org.firstinspires.ftc.vision;

import android.graphics.Bitmap;
import android.util.Size;

import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerNotifier;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.function.Consumer;
import org.firstinspires.ftc.robotcore.external.function.Continuation;
import org.firstinspires.ftc.robotcore.external.hardware.camera.CameraName;
import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.hardware.camera.controls.CameraControl;
import org.firstinspires.ftc.robotcore.internal.camera.calibration.CameraCalibration;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;
import org.openftc.easyopencv.OpenCvCamera;
import org.openftc.easyopencv.OpenCvCameraRotation;

import java.util.ArrayList;
import java.util.concurrent.Semaphore;

/**
 * Desktop replacement for FIRST's vision portal. The simulator has no camera: the portal builds as on a robot, calls
 * each processor's {@code init} with the requested resolution, reports {@link CameraState#STREAMING} so code that
 * waits for the stream goes on, and never delivers a frame, so processors report no detections. Live view, frame
 * capture, and camera controls do nothing. When the OpMode stops, the portal closes. Every public and protected
 * member of FIRST's class is kept.
 */
@SuppressWarnings("WeakerAccess")
public class VisionPortalImpl extends VisionPortal {
    /** Always null on the desktop: there is no EasyOpenCV camera. */
    protected OpenCvCamera camera;
    protected final int cameraMonitorViewId;
    protected volatile CameraState cameraState = CameraState.OPENING_CAMERA_DEVICE;
    protected VisionProcessor[] processors;
    protected volatile boolean[] processorsEnabled;
    /** Always null on the desktop: there is no lens calibration. */
    protected volatile CameraCalibration calibration;
    protected final boolean autoPauseCameraMonitor;
    protected final boolean autoStartStream;
    protected final boolean showStats;
    protected final Semaphore userStateSemaphore = new Semaphore(1);
    protected final Size cameraResolution;
    protected final StreamFormat webcamStreamFormat;
    protected static final OpenCvCameraRotation CAMERA_ROTATION = OpenCvCameraRotation.SENSOR_NATIVE;
    protected String captureNextFrame;
    protected final Object captureFrameMtx = new Object();
    protected OpModeNotificationsListener opModeNotificationsListener = new OpModeNotificationsListener();
    protected static final Object viewUseMtx = new Object();
    protected static ArrayList<Integer> viewsInUse = new ArrayList<>();

    private volatile WebcamName activeCamera;

    /** Closes the portal when the OpMode that opened it stops. */
    protected class OpModeNotificationsListener implements OpModeManagerNotifier.Notifications {
        protected OpModeNotificationsListener() { }

        @Override public void onOpModePreInit(OpMode opMode) { }

        @Override public void onOpModePreStart(OpMode opMode) { }

        @Override public void onOpModePostStop(OpMode opMode) { close(); }
    }

    public VisionPortalImpl(CameraName camera, int cameraMonitorViewId, boolean autoPauseCameraMonitor,
                            Size cameraResolution, StreamFormat webcamStreamFormat, boolean autoStartStream,
                            boolean showStats, VisionProcessor[] processors) {
        if (cameraResolution == null) throw new IllegalArgumentException("parameters.cameraResolution == null");
        this.processors = processors == null ? new VisionProcessor[0] : processors;
        this.cameraMonitorViewId = cameraMonitorViewId;
        this.cameraResolution = cameraResolution;
        this.webcamStreamFormat = webcamStreamFormat;
        this.processorsEnabled = new boolean[this.processors.length];
        for (int i = 0; i < processorsEnabled.length; i++) processorsEnabled[i] = true;
        this.autoPauseCameraMonitor = autoPauseCameraMonitor;
        this.showStats = showStats;
        this.autoStartStream = autoStartStream;
        if (camera instanceof WebcamName) activeCamera = (WebcamName) camera;
        OpModeManagerImpl mgr = OpModeManagerImpl.getOpModeManagerOfActivity(AppUtil.getInstance().getActivity());
        if (mgr != null) mgr.registerListener(opModeNotificationsListener);
        createCamera(camera, cameraMonitorViewId);
        startCamera();
    }

    /** Opens the simulated camera: the processors get their init call, then the stream reports as running. */
    protected void startCamera() {
        cameraState = CameraState.CAMERA_DEVICE_READY;
        for (VisionProcessor p : processors) {
            p.init(cameraResolution.getWidth(), cameraResolution.getHeight(), calibration);
        }
        cameraState = autoStartStream ? CameraState.STREAMING : CameraState.CAMERA_DEVICE_READY;
    }

    /** No camera device on the desktop. */
    protected void createCamera(CameraName cameraName, int cameraMonitorViewId) {
        RobotLog.vv("VisionPortalImpl", "simulated camera (no frames): %s", cameraName);
    }

    @Override public void setProcessorEnabled(VisionProcessor processor, boolean enabled) {
        for (int i = 0; i < processors.length; i++) {
            if (processors[i] == processor) {
                processorsEnabled[i] = enabled;
                return;
            }
        }
        throw new IllegalArgumentException("Processor not attached to this helper!");
    }

    @Override public boolean getProcessorEnabled(VisionProcessor processor) {
        for (int i = 0; i < processors.length; i++) if (processors[i] == processor) return processorsEnabled[i];
        throw new IllegalArgumentException("Processor not attached to this helper!");
    }

    @Override public CameraState getCameraState() { return cameraState; }

    @Override public void setActiveCamera(WebcamName webcamName) { activeCamera = webcamName; }

    @Override public WebcamName getActiveCamera() { return activeCamera; }

    /** No camera controls on the desktop: always null. */
    @Override public <T extends CameraControl> T getCameraControl(Class<T> controlType) { return null; }

    /** No frames on the desktop: the continuation is never called. */
    @Override public void getFrameBitmap(Continuation<? extends Consumer<Bitmap>> continuation) { }

    @Override public void saveNextFrameRaw(String filename) {
        synchronized (captureFrameMtx) { captureNextFrame = filename; }
    }

    @Override public void stopStreaming() {
        if (cameraState == CameraState.STREAMING) cameraState = CameraState.CAMERA_DEVICE_READY;
    }

    @Override public void resumeStreaming() {
        if (cameraState == CameraState.CAMERA_DEVICE_READY) cameraState = CameraState.STREAMING;
    }

    @Override public void stopLiveView() { }

    @Override public void resumeLiveView() { }

    @Override public float getFps() { return 0f; }

    @Override public void close() {
        cameraState = CameraState.CAMERA_DEVICE_CLOSED;
        OpModeManagerImpl mgr = OpModeManagerImpl.getOpModeManagerOfActivity(AppUtil.getInstance().getActivity());
        if (mgr != null) mgr.unregisterListener(opModeNotificationsListener);
    }
}
