// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// In the SDK, gamepad1, gamepad2, telemetry, hardwareMap, and requestOpModeStop come from a package-private base class
// (OpModeInternal); the stub declares them here. Not stubbed: the internal* lifecycle hooks.
package com.qualcomm.robotcore.eventloop.opmode;

import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcore.external.Telemetry;

import java.util.HashMap;

public abstract class OpMode {
    public static final HashMap<String, Object> blackboard = null; // stub: an empty map in the SDK

    public volatile Gamepad gamepad1;
    public volatile Gamepad gamepad2;
    public Telemetry telemetry;
    public volatile HardwareMap hardwareMap;
    public volatile double time;
    public int msStuckDetectInit;
    public int msStuckDetectInitLoop;
    public int msStuckDetectStart;
    public int msStuckDetectLoop;
    public int msStuckDetectStop;

    public OpMode() {
        throw new RuntimeException("Stub!");
    }

    public abstract void init();

    public void init_loop() {
        throw new RuntimeException("Stub!");
    }

    public void start() {
        throw new RuntimeException("Stub!");
    }

    public abstract void loop();

    public void stop() {
        throw new RuntimeException("Stub!");
    }

    public final void requestOpModeStop() {
        throw new RuntimeException("Stub!");
    }

    public final void terminateOpModeNow() {
        throw new RuntimeException("Stub!");
    }

    public double getRuntime() {
        throw new RuntimeException("Stub!");
    }

    public void resetRuntime() {
        throw new RuntimeException("Stub!");
    }

    public void updateTelemetry(Telemetry telemetry) {
        throw new RuntimeException("Stub!");
    }
}
