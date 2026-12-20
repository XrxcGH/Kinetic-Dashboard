package com.qualcomm.robotcore.eventloop.opmode;

import com.kinetic.desktop.SimTime;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.robocol.TelemetryMessage;

import org.firstinspires.ftc.robotcore.external.Telemetry;

import java.util.HashMap;
import java.util.concurrent.TimeUnit;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code OpMode}: the same members and lifecycle, with time from the
 * simulator's clock ({@link SimTime}) and a yield point between loop calls instead of the SDK's 1 ms sleep.
 */
public abstract class OpMode extends OpModeInternal {
    public static final HashMap<String, Object> blackboard = new HashMap<String, Object>();

    public volatile double time = 0.0;
    private volatile long startTime = 0L;
    private volatile Gamepad latestGamepad1Data = new Gamepad();
    private volatile Gamepad latestGamepad2Data = new Gamepad();
    public int msStuckDetectInit = 5000;
    public int msStuckDetectInitLoop = 5000;
    public int msStuckDetectStart = 5000;
    public int msStuckDetectLoop = 5000;

    public OpMode() {
        startTime = SimTime.nanoTime();
    }

    public abstract void init();

    public void init_loop() {
    }

    public void start() {
    }

    public abstract void loop();

    public void stop() {
    }

    /** Ends the OpMode now, from any of its methods, as the SDK does. */
    public final void terminateOpModeNow() {
        throw new OpModeManagerImpl.ForceStopException();
    }

    /** Seconds since this OpMode was constructed or {@link #resetRuntime()} was called, on the simulator's clock. */
    public double getRuntime() {
        final double nanoSeconds = TimeUnit.SECONDS.toNanos(1);
        return (SimTime.nanoTime() - startTime) / nanoSeconds;
    }

    public void resetRuntime() {
        startTime = SimTime.nanoTime();
    }

    public void updateTelemetry(Telemetry telemetry) {
        telemetry.update();
    }

    @Override
    void internalRunOpMode() throws InterruptedException {
        internalPreInit();
        init();
        while (!isStarted && !stopRequested) {
            internalPreUserCode();
            init_loop();
            internalPostUserCode();
            internalPostInitLoop();
            SimTime.yieldPoint(SimTime.Yield.INIT_LOOP);
        }
        if (isStarted) {
            internalPreUserCode();
            start();
            internalPostUserCode();
            while (!stopRequested) {
                internalPreUserCode();
                loop();
                internalPostUserCode();
                internalPostLoop();
                SimTime.yieldPoint(SimTime.Yield.LOOP);
            }
        }
        internalPreUserCode();
        stop();
        internalPostUserCode();
    }

    @Override
    void newGamepadDataAvailable(Gamepad latestGamepad1Data, Gamepad latestGamepad2Data) {
        this.latestGamepad1Data = latestGamepad1Data;
        this.latestGamepad2Data = latestGamepad2Data;
    }

    /** Called by FIRST's {@code TelemetryImpl} to send a telemetry message to the Driver Station (the host). */
    public final void internalUpdateTelemetryNow(TelemetryMessage telemetry) {
        if (internalOpModeServices != null) internalOpModeServices.refreshUserTelemetry(telemetry, 0.0);
    }

    private void internalPreUserCode() {
        time = getRuntime();
        gamepad1.copy(latestGamepad1Data);
        gamepad2.copy(latestGamepad2Data);
    }

    private void internalPostUserCode() {
        telemetry.update();
    }

    public void internalPreInit() {
    }

    public void internalPostInitLoop() {
    }

    public void internalPostLoop() {
    }
}
