package com.kinetic.desktop;

import com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.robocol.TelemetryMessage;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeServices;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;

/**
 * A minimal stand-in for the simulator host in tests: plays FIRST's OpModeManagerImpl (prepare, INIT, event-loop
 * passes, START, STOP), keeps the telemetry the OpMode sends, and notes stop requests.
 */
final class TestHost implements OpModeServices {
    final Gamepad gamepad1 = new Gamepad();
    final Gamepad gamepad2 = new Gamepad();
    final List<String> telemetry = new ArrayList<String>();
    volatile int stopRequests;
    private final OpMode opMode;

    TestHost(OpMode opMode, HardwareMap hardwareMap) {
        this.opMode = opMode;
        KineticOpModeAccess.prepare(opMode, hardwareMap, new Gamepad(), new Gamepad(), this);
    }

    @Override
    public void refreshUserTelemetry(TelemetryMessage message, double sInterval) {
        synchronized (telemetry) {
            for (String v : message.getDataStrings().values()) telemetry.add(v);
        }
    }

    @Override
    public void requestOpModeStop(OpMode opModeToStopIfActive) {
        stopRequests++;
    }

    boolean telemetryContains(String text) {
        synchronized (telemetry) {
            for (String line : telemetry) if (line.contains(text)) return true;
            return false;
        }
    }

    void init() {
        KineticOpModeAccess.init(opMode);
    }

    void start() {
        KineticOpModeAccess.start(opMode);
    }

    void stop() {
        KineticOpModeAccess.stop(opMode);
    }

    /** Sends the host's gamepads to the OpMode, as the Driver Station's next packet would. */
    void sendGamepads() {
        KineticOpModeAccess.newGamepadData(opMode, gamepad1, gamepad2);
    }

    /** Runs event-loop passes (every 2 ms of wall time) until the condition holds; fails after the timeout. */
    void until(String what, long timeoutMs, Callable<Boolean> condition) throws Exception {
        long end = System.currentTimeMillis() + timeoutMs;
        while (true) {
            KineticOpModeAccess.eventLoopIteration(opMode);
            if (condition.call()) return;
            Throwable failure = KineticOpModeAccess.failure(opMode);
            if (failure != null) throw new AssertionError("OpMode failed while waiting for " + what, failure);
            if (System.currentTimeMillis() > end) throw new AssertionError("timed out waiting for " + what);
            Thread.sleep(2);
        }
    }
}
