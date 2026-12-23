package com.kinetic.ftc;

import com.kinetic.core.GamepadState;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.hardware.Gamepad;

import java.lang.reflect.Field;

/**
 * Run by compile-ftc.ps1 against the real SDK: the zero that ends a laptop gamepad reaches the SDK's gamepad, or throws
 * so that KineticCore tries again. The SDK hands the same two Gamepad objects from OpMode to OpMode, so a zero that got
 * lost while the OpMode changed would leave the last stick position in the next one.
 */
public final class GamepadReleaseCheck {
    public static final class SampleOpMode extends OpMode {
        @Override
        public void init() {
        }

        @Override
        public void loop() {
        }
    }

    public static void main(String[] args) throws Exception {
        OpModeManagerImpl manager = make(OpModeManagerImpl.class);
        FtcPlatform platform = make(FtcPlatform.class);
        set(FtcPlatform.class, platform, "manager", manager);
        Gamepad shared = new Gamepad();
        OpMode op = new SampleOpMode();
        op.gamepad1 = shared;

        active(manager, op, "Sample TeleOp");
        platform.apply(1, stick());
        check(shared.left_stick_y == -1f, "the laptop's stick reaches the OpMode");

        OpMode next = new SampleOpMode();
        active(manager, next, "Sample Auto"); // it has no gamepads until its first cycle
        check(refused(platform), "a zero with nowhere to go is refused, not dropped");
        next.gamepad1 = shared;
        check(!refused(platform) && shared.left_stick_y == 0f, "the next try zeroes it");

        platform.apply(1, stick());
        active(manager, next, OpModeManagerImpl.DEFAULT_OP_MODE_NAME);
        check(!refused(platform) && shared.left_stick_y == 0f, "no OpMode runs: zeroed all the same");
        platform.apply(1, stick());
        check(shared.left_stick_y == 0f, "a stick is never written while no OpMode runs");

        active(manager, null, null);
        check(refused(platform), "no OpMode at all: refused");
        System.out.println("GamepadReleaseCheck: passed");
    }

    private static GamepadState stick() {
        GamepadState s = new GamepadState();
        s.left_stick_y = -1f;
        return s;
    }

    private static boolean refused(FtcPlatform p) {
        try {
            p.apply(1, null);
            return false;
        } catch (IllegalStateException e) {
            return true;
        }
    }

    private static void active(OpModeManagerImpl m, OpMode op, String name) throws Exception {
        set(OpModeManagerImpl.class, m, "activeOpMode", op);
        set(OpModeManagerImpl.class, m, "activeOpModeName", name);
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new AssertionError(what);
    }

    /** Without its constructor, which needs a running robot app. */
    private static <T> T make(Class<T> c) throws Exception {
        Field f = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
        f.setAccessible(true);
        return c.cast(((sun.misc.Unsafe) f.get(null)).allocateInstance(c));
    }

    private static void set(Class<?> c, Object o, String field, Object v) throws Exception {
        Field f = c.getDeclaredField(field);
        f.setAccessible(true);
        f.set(o, v);
    }

    private GamepadReleaseCheck() {
    }
}
