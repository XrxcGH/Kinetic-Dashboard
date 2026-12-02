package com.kinetic.adapt.fakes.sdk;

/** Fake of SDK 12 {@code VisionPortal}: getFps(), getCameraState(). */
public class VisionPortal {
    public enum CameraState {
        OPENING_CAMERA_DEVICE, CAMERA_DEVICE_READY, STARTING_STREAM, STREAMING, STOPPING_STREAM, CLOSING_CAMERA_DEVICE,
        CAMERA_DEVICE_CLOSED, ERROR
    }

    public float getFps() {
        return 29.5f;
    }

    public CameraState getCameraState() {
        return CameraState.STREAMING;
    }
}
