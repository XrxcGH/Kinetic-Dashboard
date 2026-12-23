package com.qualcomm.robotcore.eventloop.opmode;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeServices;

import java.lang.reflect.Proxy;

/** In the SDK's package: runs an OpMode with the SDK's own code, on the SDK's own OpMode thread. */
public final class OpModeRunner {
    /** What the SDK does at INIT once the OpMode has its gamepads: tells the listeners, then starts the OpMode thread. */
    public static void init(OpModeManagerImpl manager) {
        // a LinearOpMode that ends asks for a stop, which would need the whole robot app
        manager.activeOpMode.internalOpModeServices = (OpModeServices) Proxy.newProxyInstance(
                OpModeRunner.class.getClassLoader(), new Class<?>[] {OpModeServices.class}, (p, m, a) -> null);
        manager.callActiveOpModeInit();
    }

    public static void start(OpMode op) {
        op.internalStart();
    }

    public static void stop(OpMode op) {
        op.internalStop();
        op.internalThrowOpModeExceptionIfPresent();
    }

    private OpModeRunner() {
    }
}