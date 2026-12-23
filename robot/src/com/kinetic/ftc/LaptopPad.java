// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.GamepadState;
import com.qualcomm.robotcore.hardware.Gamepad;

/**
 * The OpMode's gamepad1 or gamepad2 while Kinetic is attached. The SDK copies the Driver Station's latest gamepad into
 * it before every loop() of an iterative OpMode, and at every gamepad packet in a LinearOpMode. A laptop gamepad that
 * was written beside that copy was gone before the loop read it, so this class puts it into the copy itself.
 *
 * <p>With no laptop gamepad it is a plain Gamepad. With one, the Driver Station's gamepad wins while someone uses it.
 */
final class LaptopPad extends Gamepad {
    /** A Driver Station stick or trigger that reads less than this is at rest: many sticks do not return to exactly 0. */
    private static final float AT_REST = 0.05f;
    /** The laptop's values are written every 20 ms. When that ends without a word, they are dropped after this long. */
    private static final long STALE_NANOS = 200L * 1000000L;

    /** The laptop's values and when they were written; guarded by lock, like everything below. */
    private GamepadState laptop;
    private long laptopNanos;
    /** What the SDK copied last, and when. */
    private Gamepad station = new Gamepad();
    private long copiedNanos = System.nanoTime();
    /** The laptop's values as a Gamepad, with the id, user, and type of {@link #mixedFrom}. */
    private final Gamepad mixed = new Gamepad();
    private Gamepad mixedFrom;
    private final Object lock = new Object();

    /** Takes the place of the SDK's own object, with the values it has now. */
    LaptopPad(Gamepad replaced) {
        super.copy(replaced);
    }

    /** The SDK's copy of the Driver Station's gamepad, on the OpMode thread or the event loop's. */
    @Override
    public void copy(Gamepad from) {
        synchronized (lock) {
            station = from;
            copiedNanos = System.nanoTime();
            show();
        }
    }

    /**
     * The laptop's values, or null when it is off. They show at the SDK's next copy, so they never change within a
     * loop(). With now, or when the SDK has not copied for a while (a LinearOpMode without a Driver Station gamepad, or
     * an init() that waits for a button), they show at once.
     */
    void laptop(GamepadState s, boolean now) {
        synchronized (lock) {
            laptop = s;
            laptopNanos = System.nanoTime();
            if (now || laptopNanos - copiedNanos > STALE_NANOS) show();
        }
    }

    /** Forgets the laptop's values without touching the gamepad: no OpMode runs, or it is changing. */
    void forget() {
        synchronized (lock) {
            laptop = null;
        }
    }

    private void show() {
        if (laptop != null && System.nanoTime() - laptopNanos > STALE_NANOS) laptop = null;
        if (laptop == null || used(station)) {
            super.copy(station);
            return;
        }
        if (mixedFrom != station) {
            mixed.copy(station);
            mixedFrom = station;
        }
        FtcPlatform.fill(mixed, laptop);
        // copy() also updates the PS names, the trigger flags, and the edge detection
        super.copy(mixed);
    }

    private static boolean used(Gamepad g) {
        return moved(g.left_stick_x) || moved(g.left_stick_y) || moved(g.right_stick_x) || moved(g.right_stick_y)
                || moved(g.left_trigger) || moved(g.right_trigger) || FtcPlatform.pressed(g) != 0;
    }

    private static boolean moved(float v) {
        return Math.abs(v) >= AT_REST;
    }
}