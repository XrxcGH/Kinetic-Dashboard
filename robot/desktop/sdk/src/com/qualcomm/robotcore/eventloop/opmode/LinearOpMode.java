package com.qualcomm.robotcore.eventloop.opmode;

import com.kinetic.desktop.SimTime;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.internal.opmode.TelemetryInternal;

import java.util.concurrent.ExecutorService;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code LinearOpMode}: the same members and behavior, with the
 * simulator's yield points (lockstep rule): {@code waitForStart}, {@code opModeIsActive}, {@code opModeInInit},
 * {@code idle}, and {@code sleep} hand control to {@link SimTime}, so a lockstep run moves the plant forward there.
 */
public abstract class LinearOpMode extends OpMode {
    private volatile boolean userMethodReturned = false;
    private volatile boolean userMonitoredForStart = false;
    private final Object runningNotifier = new Object();

    public LinearOpMode() {
    }

    public abstract void runOpMode() throws InterruptedException;

    /** Waits until START (or a stop or interrupt), as on a robot. */
    public void waitForStart() {
        while (!isStarted()) {
            if (SimTime.yieldQuietly(SimTime.Yield.WAIT_FOR_START)) continue; // lockstep: time moved; check again
            synchronized (runningNotifier) {
                if (isStarted()) return;
                try {
                    runningNotifier.wait();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
        }
    }

    /** Gives up the rest of this time slice (a yield point). */
    public final void idle() {
        SimTime.yieldQuietly(SimTime.Yield.IDLE);
    }

    /** Sleeps on the simulator's clock; an interrupt ends the sleep and stays set, as in the SDK. */
    public final void sleep(long milliseconds) {
        try {
            SimTime.sleep(milliseconds);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public final boolean opModeIsActive() {
        boolean isActive = !isStopRequested() && isStarted();
        if (isActive) SimTime.yieldQuietly(SimTime.Yield.OP_MODE_IS_ACTIVE);
        return isActive;
    }

    public final boolean opModeInInit() {
        boolean inInit = !isStarted() && !isStopRequested();
        if (inInit) SimTime.yieldQuietly(SimTime.Yield.OP_MODE_IN_INIT);
        return inInit;
    }

    public final boolean isStarted() {
        if (isStarted) userMonitoredForStart = true;
        return isStarted || Thread.currentThread().isInterrupted();
    }

    public final boolean isStopRequested() {
        return stopRequested || Thread.currentThread().isInterrupted();
    }

    @Override
    public final void init() {
    }

    @Override
    public final void init_loop() {
    }

    @Override
    public final void start() {
    }

    @Override
    public final void loop() {
    }

    @Override
    public final void stop() {
    }

    @Override
    final void internalRunOpMode() throws InterruptedException {
        userMethodReturned = false;
        userMonitoredForStart = false;
        try {
            runOpMode();
            SimTime.flushDeferred(); // a telemetry.update() that a library's lock kept from yielding (SimTelemetry)
        } finally {
            SimTime.clearDeferred();
        }
        userMethodReturned = true;
        RobotLog.d("User runOpModeMethod exited");
        requestOpModeStop();
    }

    @Override
    final void internalOnStart() {
        synchronized (runningNotifier) {
            runningNotifier.notifyAll();
        }
    }

    @Override
    final void internalOnEventLoopIteration() {
        time = getRuntime();
        synchronized (runningNotifier) {
            runningNotifier.notifyAll();
        }
        if (telemetry instanceof TelemetryInternal) ((TelemetryInternal) telemetry).tryUpdateIfDirty();
    }

    @Override
    final void internalOnStopRequested() {
        if (!userMonitoredForStart && userMethodReturned) {
            RobotLog.addGlobalWarningMessage("The OpMode which was just initialized ended prematurely as a result of "
                    + "not monitoring for the start condition. Did you forget to call waitForStart()?");
        }
        ExecutorService e = executorService;
        if (e != null) e.shutdownNow(); // interrupts the OpMode thread
    }

    @Override
    void newGamepadDataAvailable(Gamepad latestGamepad1Data, Gamepad latestGamepad2Data) {
        gamepad1.copy(latestGamepad1Data);
        gamepad2.copy(latestGamepad2Data);
    }
}
