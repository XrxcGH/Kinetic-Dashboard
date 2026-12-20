package com.kinetic.desktop;

import android.content.Context;

import com.qualcomm.robotcore.util.SerialNumber;

import org.firstinspires.ftc.robotcore.external.function.Consumer;
import org.firstinspires.ftc.robotcore.external.function.Continuation;
import org.firstinspires.ftc.robotcore.external.hardware.camera.CameraCharacteristics;
import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.internal.system.Deadline;

/**
 * An inert webcam for the simulated hardware map: what {@code hardwareMap.get(WebcamName.class, "Webcam 1")} returns
 * for a configured webcam. It reports as attached and grants camera permission, so vision portals build; the
 * simulator's portal delivers no frames.
 */
public class DesktopWebcam implements WebcamName {
    private final String name;
    private final SerialNumber serialNumber;

    public DesktopWebcam(String name) {
        this(name, SerialNumber.createFake());
    }

    public DesktopWebcam(String name, SerialNumber serialNumber) {
        this.name = name;
        this.serialNumber = serialNumber;
    }

    @Override public SerialNumber getSerialNumber() { return serialNumber; }

    @Override public String getUsbDeviceNameIfAttached() { return null; }

    @Override public boolean isAttached() { return true; }

    @Override public boolean isWebcam() { return true; }

    @Override public boolean isCameraDirection() { return false; }

    @Override public boolean isSwitchable() { return false; }

    @Override public boolean isUnknown() { return false; }

    @Override public void asyncRequestCameraPermission(Context context, Deadline deadline,
                                                       final Continuation<? extends Consumer<Boolean>> continuation) {
        continuation.dispatch(consumer -> consumer.accept(true));
    }

    @Override public boolean requestCameraPermission(Deadline deadline) { return true; }

    /** No camera, so no characteristics: null, as for a webcam that is not attached. */
    @Override public CameraCharacteristics getCameraCharacteristics() { return null; }

    @Override public Manufacturer getManufacturer() { return Manufacturer.Other; }

    @Override public String getDeviceName() { return "Simulated webcam"; }

    @Override public String getConnectionInfo() { return "simulated webcam " + name + " (" + serialNumber + ")"; }

    @Override public int getVersion() { return 1; }

    @Override public void resetDeviceConfigurationForOpMode() { }

    @Override public void close() { }

    @Override public String toString() { return name; }
}
