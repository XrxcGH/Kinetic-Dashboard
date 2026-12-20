package com.qualcomm.robotcore.eventloop.opmode;

import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeServices;

/**
 * Kinetic desktop SDK only (not an SDK class): the simulator host's handle on an OpMode's package-private lifecycle,
 * the calls FIRST's {@code OpModeManagerImpl} makes on a robot. Order: {@link #prepare}, {@link #init}, then
 * {@link #eventLoopIteration} as often as the host's event loop runs, {@link #start}, and {@link #stop}. Kept in the
 * SDK's package so the stand-ins need no extra public members a team's OpMode could collide with.
 */
public final class KineticOpModeAccess {
    private KineticOpModeAccess() {
    }

    /** Gives the OpMode its hardware map, gamepads, and manager (which receives telemetry and stop requests). */
    public static void prepare(OpMode opMode, HardwareMap hardwareMap, Gamepad gamepad1, Gamepad gamepad2,
                               OpModeServices services) {
        opMode.hardwareMap = hardwareMap;
        opMode.gamepad1 = gamepad1;
        opMode.gamepad2 = gamepad2;
        opMode.internalOpModeServices = services;
    }

    /** INIT: starts the OpMode's own thread, which runs {@code init()} or {@code runOpMode()}. */
    public static void init(OpMode opMode) {
        opMode.internalInit();
    }

    /** START. */
    public static void start(OpMode opMode) {
        opMode.internalStart();
    }

    /** One event-loop pass: wakes a LinearOpMode waiting for START and sends dirty telemetry. */
    public static void eventLoopIteration(OpMode opMode) {
        opMode.internalOnEventLoopIteration();
    }

    /** New controller input: the next loop of an iterative OpMode sees it; a LinearOpMode sees it at once. */
    public static void newGamepadData(OpMode opMode, Gamepad gamepad1, Gamepad gamepad2) {
        opMode.newGamepadDataAvailable(gamepad1, gamepad2);
    }

    /** STOP: requests the stop and waits for the OpMode thread to end. Call it off the OpMode thread. */
    public static void stop(OpMode opMode) {
        opMode.internalStop();
    }

    public static boolean isStarted(OpMode opMode) {
        return opMode.isStarted;
    }

    public static boolean isStopRequested(OpMode opMode) {
        return opMode.stopRequested;
    }

    /** True once the OpMode thread has returned (normally or with an exception). */
    public static boolean isThreadFinished(OpMode opMode) {
        return opMode.opModeThreadFinished;
    }

    /** The exception the OpMode thread ended with, or null (a NoClassDefFoundError counts too). */
    public static Throwable failure(OpMode opMode) {
        if (opMode.exception != null) return opMode.exception;
        return opMode.noClassDefFoundError;
    }

    /** Rethrows the OpMode thread's exception, as the SDK's event loop does. */
    public static void throwIfFailed(OpMode opMode) {
        opMode.internalThrowOpModeExceptionIfPresent();
    }
}
