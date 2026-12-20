package com.qualcomm.robotcore.eventloop.opmode;

import com.kinetic.desktop.SimTelemetry;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.firstinspires.ftc.robotcore.internal.opmode.OpModeServices;
import org.firstinspires.ftc.robotcore.internal.opmode.TelemetryInternal;

import java.util.concurrent.CancellationException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's package-private {@code OpModeInternal}: the same fields and lifecycle
 * methods, run on a plain Java executor instead of the SDK's ThreadPool. The OpMode runs on its own thread, as on a
 * robot; the host (or an {@code OpModeManagerImpl}) drives it through {@code internalInit}, {@code internalStart},
 * {@code internalOnEventLoopIteration}, and {@code internalStop} (see {@link KineticOpModeAccess}).
 */
abstract class OpModeInternal {
    private static final String EXECUTOR_NAME = "OpModeExecutor";
    public static final int MS_BEFORE_FORCE_STOP_AFTER_STOP_REQUESTED = 900;

    public volatile Gamepad gamepad1 = null;
    public volatile Gamepad gamepad2 = null;
    /** FIRST's TelemetryImpl, with the simulator's telemetry.update() yield point (see SimTelemetry). */
    public Telemetry telemetry = new SimTelemetry((OpMode) this);
    public volatile HardwareMap hardwareMap = null;
    public int msStuckDetectStop = 900;

    volatile ExecutorService executorService = null;
    volatile OpModeServices internalOpModeServices = null;
    volatile boolean isStarted = false;
    volatile boolean stopRequested = false;
    volatile boolean opModeThreadFinished = false;
    volatile RuntimeException exception = null;
    volatile NoClassDefFoundError noClassDefFoundError = null;
    Gamepad previousGamepad1Data = new Gamepad();
    Gamepad previousGamepad2Data = new Gamepad();

    OpModeInternal() {
    }

    /** Asks the OpMode's manager to stop this OpMode, as the Driver Station's stop button does. */
    public final void requestOpModeStop() {
        OpModeServices services = internalOpModeServices;
        if (services != null) {
            services.requestOpModeStop((OpMode) this);
        } else {
            stopRequested = true; // no manager (a bare test): the OpMode's own loops see the stop
        }
    }

    abstract void internalRunOpMode() throws InterruptedException;

    void internalOnStart() {
    }

    void internalOnEventLoopIteration() {
    }

    void internalOnStopRequested() {
    }

    abstract void newGamepadDataAvailable(Gamepad latestGamepad1Data, Gamepad latestGamepad2Data);

    /** INIT: resets the per-run state and starts the OpMode thread. */
    final void internalInit() {
        executorService = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "OpModeThread");
            t.setDaemon(true);
            return t;
        });
        exception = null;
        noClassDefFoundError = null;
        isStarted = false;
        stopRequested = false;
        opModeThreadFinished = false;
        if (telemetry instanceof TelemetryInternal) ((TelemetryInternal) telemetry).resetTelemetryForOpMode();
        gamepad1.resetEdgeDetection();
        gamepad2.resetEdgeDetection();
        gamepad1.setTriggerThreshold(0.5f);
        gamepad2.setTriggerThreshold(0.5f);
        executorService.execute(this::runOnOpModeThread);
    }

    private void runOnOpModeThread() {
        try {
            internalRunOpMode();
        } catch (InterruptedException e) {
            RobotLog.d("OpMode received an InterruptedException; shutting down");
            requestOpModeStop();
        } catch (CancellationException e) {
            RobotLog.d("OpMode received a CancellationException; shutting down");
            requestOpModeStop();
        } catch (RuntimeException e) {
            exception = e;
        } catch (NoClassDefFoundError e) {
            noClassDefFoundError = e;
        } finally {
            if (telemetry instanceof TelemetryInternal) {
                try {
                    telemetry.setMsTransmissionInterval(0);
                    ((TelemetryInternal) telemetry).tryUpdateIfDirty();
                } catch (RuntimeException ignored) {
                    // telemetry has no manager to deliver to
                }
            }
            opModeThreadFinished = true;
        }
    }

    /** START: flags the OpMode as started (the OpMode thread picks it up). */
    final void internalStart() {
        gamepad1.resetEdgeDetection();
        gamepad2.resetEdgeDetection();
        stopRequested = false;
        isStarted = true;
        internalOnStart();
    }

    /** Rethrows an exception the OpMode thread ended with, once, as the SDK's event loop does (it clears it first). */
    final void internalThrowOpModeExceptionIfPresent() {
        RuntimeException e = exception;
        if (e != null) {
            exception = null;
            throw e;
        }
        if (noClassDefFoundError != null) throw noClassDefFoundError;
    }

    /** STOP: requests the stop and waits for the OpMode thread to end (the caller handles a stuck OpMode). */
    final void internalStop() {
        if (stopRequested) return;
        stopRequested = true;
        try {
            internalOnStopRequested();
            while (!opModeThreadFinished) {
                try {
                    Thread.sleep(5);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        } finally {
            ExecutorService e = executorService;
            if (e != null) e.shutdownNow();
            executorService = null;
        }
    }
}
