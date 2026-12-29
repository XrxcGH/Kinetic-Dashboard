// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadState;
import com.qualcomm.robotcore.hardware.Gamepad;

/**
 * The OpMode's gamepad1 or gamepad2 while Kinetic is attached. The SDK copies the Driver Station's latest gamepad into
 * it before every loop() of an iterative OpMode, and at every gamepad packet in a LinearOpMode. A laptop gamepad that
 * was written beside that copy was gone before the loop read it, so this class puts it into the copy itself.
 *
 * <p>With no laptop gamepad it is a plain Gamepad. With one, the Driver Station's gamepad wins at once when someone uses
 * it, and until it was at rest for {@link #GIVE_BACK_NANOS}. A laptop button or trigger still held then, or when the
 * laptop's values come back after {@link #STALE_NANOS}, does nothing until it was released once, so it never counts as a
 * second press.
 */
final class LaptopPad extends Gamepad {
    /** A Driver Station stick or trigger that reads less than this is at rest: many sticks do not return to exactly 0. */
    private static final float AT_REST = 0.05f;
    /** The laptop drives again when the Driver Station's gamepad was at rest for this long. */
    private static final long GIVE_BACK_NANOS = 300L * 1000000L;
    /** Bits of {@link #blocked} for the two triggers, above the button bits of GamepadSnapshot. */
    private static final int LEFT_TRIGGER = 1 << 30, RIGHT_TRIGGER = 1 << 29;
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
    /** The Driver Station's gamepad has the robot; since when it is at rest, if resting. */
    private boolean stationHas, resting;
    private long restNanos;
    /** The laptop's buttons and triggers held since the Driver Station's gamepad gave back: ignored until released. */
    private int blocked;
    /** What the laptop held when its values were dropped as too old: still held when they come back, it is no new press. */
    private int heldAtDrop;
    private final Object lock = new Object();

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
            if (s == null) {
                blocked = heldAtDrop = 0;
            } else if ((blocked | heldAtDrop) != 0) {
                FtcPlatform.fill(mixed, s);
                int held = held(mixed);
                blocked &= held;
                heldAtDrop &= held;
            }
            if (now || laptopNanos - copiedNanos > STALE_NANOS) show();
        }
    }

    /** Forgets the laptop's values without touching the gamepad: no OpMode runs, or it is changing. */
    void forget() {
        synchronized (lock) {
            laptop = null;
            blocked = heldAtDrop = 0;
        }
    }

    private void show() {
        if (laptop != null && System.nanoTime() - laptopNanos > STALE_NANOS) {
            FtcPlatform.fill(mixed, laptop);
            heldAtDrop = held(mixed);
            laptop = null;
        }
        boolean gaveBack = stationHas;
        stationHas = stationHas();
        gaveBack &= !stationHas;
        if (laptop == null || stationHas) {
            super.copy(station);
            return;
        }
        if (mixedFrom != station) {
            mixed.copy(station);
            mixedFrom = station;
        }
        FtcPlatform.fill(mixed, laptop);
        if (gaveBack) blocked = held(mixed);
        else if (heldAtDrop != 0) blocked |= heldAtDrop & held(mixed);
        heldAtDrop = 0;
        if (blocked != 0) release(mixed, blocked);
        // copy() also updates the PS names, the trigger flags, and the edge detection
        super.copy(mixed);
    }

    /** Whether the Driver Station's gamepad has the robot now: at once when used, and until it rested long enough. */
    private boolean stationHas() {
        if (used(station)) {
            resting = false;
            return true;
        }
        if (!stationHas) return false;
        long now = System.nanoTime();
        if (!resting) {
            resting = true;
            restNanos = now;
        }
        return now - restNanos < GIVE_BACK_NANOS;
    }

    /** The buttons and triggers of g that are held. */
    private static int held(Gamepad g) {
        return FtcPlatform.pressed(g) | (moved(g.left_trigger) ? LEFT_TRIGGER : 0)
                | (moved(g.right_trigger) ? RIGHT_TRIGGER : 0);
    }

    /** Lets go of the buttons and triggers in bits. */
    private static void release(Gamepad g, int bits) {
        if ((bits & LEFT_TRIGGER) != 0) g.left_trigger = 0;
        if ((bits & RIGHT_TRIGGER) != 0) g.right_trigger = 0;
        g.a &= (bits & GamepadSnapshot.BIT_A) == 0;
        g.b &= (bits & GamepadSnapshot.BIT_B) == 0;
        g.x &= (bits & GamepadSnapshot.BIT_X) == 0;
        g.y &= (bits & GamepadSnapshot.BIT_Y) == 0;
        g.dpad_up &= (bits & GamepadSnapshot.BIT_DPAD_UP) == 0;
        g.dpad_down &= (bits & GamepadSnapshot.BIT_DPAD_DOWN) == 0;
        g.dpad_left &= (bits & GamepadSnapshot.BIT_DPAD_LEFT) == 0;
        g.dpad_right &= (bits & GamepadSnapshot.BIT_DPAD_RIGHT) == 0;
        g.left_bumper &= (bits & GamepadSnapshot.BIT_LEFT_BUMPER) == 0;
        g.right_bumper &= (bits & GamepadSnapshot.BIT_RIGHT_BUMPER) == 0;
        g.back &= (bits & GamepadSnapshot.BIT_BACK) == 0;
        g.start &= (bits & GamepadSnapshot.BIT_START) == 0;
        g.guide &= (bits & GamepadSnapshot.BIT_GUIDE) == 0;
        g.left_stick_button &= (bits & GamepadSnapshot.BIT_LEFT_STICK_BUTTON) == 0;
        g.right_stick_button &= (bits & GamepadSnapshot.BIT_RIGHT_STICK_BUTTON) == 0;
    }

    private static boolean used(Gamepad g) {
        return moved(g.left_stick_x) || moved(g.left_stick_y) || moved(g.right_stick_x) || moved(g.right_stick_y)
                || moved(g.left_trigger) || moved(g.right_trigger) || FtcPlatform.pressed(g) != 0;
    }

    private static boolean moved(float v) {
        return Math.abs(v) >= AT_REST;
    }
}