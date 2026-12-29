package com.qualcomm.robotcore.eventloop.opmode;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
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

    /** What initOpMode queues for this OpMode, without the registry of the robot app. */
    public static void queue(OpModeManagerImpl manager, String name) {
        OpModeManagerImpl.OpModeStateTransition t = manager.new OpModeStateTransition();
        OpModeMeta.Builder meta = new OpModeMeta.Builder().setName(name);
        if (OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) {
            meta.setFlavor(OpModeMeta.Flavor.SYSTEM).setSystemOpModeBaseDisplayName("Stop");
        }
        t.queuedOpModeMetadata = meta.build();
        t.opModeSwapNeeded = true;
        t.callToInitNeeded = true;
        t.gamepadResetNeeded = true;
        t.telemetryClearNeeded = true;
        t.callToStartNeeded = false;
        t.onlyTransitionIfDefaultOpModeIsRunning = false;
        manager.nextOpModeState.set(t);
    }

    /** What the event loop does first: it takes the queued change. The swap itself follows. */
    public static void take(OpModeManagerImpl manager) {
        manager.nextOpModeState.getAndSet(null).apply();
    }

    public static String queued(OpModeManagerImpl manager) {
        OpModeManagerImpl.OpModeStateTransition t = manager.nextOpModeState.get();
        return t == null || t.queuedOpModeMetadata == null ? null : t.queuedOpModeMetadata.name;
    }

    public static boolean startQueued(OpModeManagerImpl manager) {
        OpModeManagerImpl.OpModeStateTransition t = manager.nextOpModeState.get();
        return t != null && Boolean.TRUE.equals(t.callToStartNeeded);
    }

    private OpModeRunner() {
    }
}