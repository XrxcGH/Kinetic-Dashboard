package com.qualcomm.hardware.limelightvision;

import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.util.SerialNumber;

import org.json.JSONObject;

import java.net.InetAddress;

/**
 * Desktop replacement for FIRST's Limelight 3A driver. On a robot it polls the camera over the Control Hub's USB
 * network; the simulator has no Limelight and makes no network calls. It starts, pauses, and switches pipelines as
 * asked, never connects, and reports the same empty result a robot reports before the first frame
 * ({@code isValid()} is false). Uploads, snapshots, and calibration reads fail as with no camera attached. Every
 * public member of FIRST's class is kept.
 */
public class Limelight3A implements HardwareDevice {
    private final String name;
    private final SerialNumber serialNumber;
    private final InetAddress inetAddress;
    private volatile boolean running;
    private volatile int pollRateHz = 100;
    private volatile int pipeline;
    private LLResult latestResult;

    public Limelight3A(SerialNumber serialNumber, String name, InetAddress ipAddress) {
        this.serialNumber = serialNumber;
        this.name = name;
        this.inetAddress = ipAddress;
    }

    public synchronized void start() { running = true; }

    public synchronized void pause() { running = false; }

    public synchronized void stop() { running = false; }

    public boolean isRunning() { return running; }

    public synchronized void setPollRateHz(int rateHz) { pollRateHz = Math.max(1, Math.min(250, rateHz)); }

    /** No update ever arrives on the desktop. */
    public long getTimeSinceLastUpdate() { return Long.MAX_VALUE; }

    public boolean isConnected() { return false; }

    /** The empty result a robot gives before its first frame: never null, never valid. */
    public synchronized LLResult getLatestResult() {
        if (latestResult == null) latestResult = LLResult.parse(new JSONObject());
        return latestResult;
    }

    /** A default status, as on a robot when the camera does not answer. */
    public LLStatus getStatus() { return new LLStatus(); }

    public boolean reloadPipeline() { return false; }

    public boolean pipelineSwitch(int index) {
        pipeline = index;
        return false;
    }

    public boolean captureSnapshot(String snapname) { return false; }

    public boolean deleteSnapshots() { return false; }

    public boolean deleteSnapshot(String snapname) { return false; }

    public boolean updatePythonInputs(double input1, double input2, double input3, double input4,
                                      double input5, double input6, double input7, double input8) {
        return false;
    }

    public boolean updatePythonInputs(double[] inputs) { return false; }

    public boolean updateRobotOrientation(double yaw) { return false; }

    public boolean uploadPipeline(String jsonString, Integer index) { return false; }

    public boolean uploadFieldmap(LLFieldMap fieldmap, Integer index) { return false; }

    public boolean uploadPython(String pythonString, Integer index) { return false; }

    public LLResultTypes.CalibrationResult getCalDefault() { return new LLResultTypes.CalibrationResult(); }

    public LLResultTypes.CalibrationResult getCalFile() { return new LLResultTypes.CalibrationResult(); }

    public LLResultTypes.CalibrationResult getCalEEPROM() { return new LLResultTypes.CalibrationResult(); }

    public LLResultTypes.CalibrationResult getCalLatest() { return new LLResultTypes.CalibrationResult(); }

    public void shutdown() { stop(); }

    @Override public Manufacturer getManufacturer() { return Manufacturer.LimelightVision; }

    @Override public String getDeviceName() { return name; }

    @Override public String getConnectionInfo() { return String.valueOf(serialNumber); }

    @Override public int getVersion() { return 0; }

    @Override public void resetDeviceConfigurationForOpMode() { }

    @Override public void close() { stop(); }
}
