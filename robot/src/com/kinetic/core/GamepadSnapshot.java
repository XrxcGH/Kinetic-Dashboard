// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The gamepad snapshot layout (version 1): one {@code double[13]} per Driver Station gamepad, published as
 * "Kinetic/Gamepad1" and "Kinetic/Gamepad2" while the app's Controllers page runs the gamepad monitor. The app's
 * decoder ({@code GAMEPAD_BITS} and {@code GAMEPAD_FLAGS} in {@code app/shared/protocol.ts}) reads the same layout.
 *
 * <pre>
 *   [0]      layout version (1)
 *   [1..4]   left_stick_x, left_stick_y, right_stick_x, right_stick_y (SDK sign: y negative = up), rounded to 0.001
 *   [5..6]   left_trigger, right_trigger, rounded to 0.001
 *   [7]      button bits in BITS order (bit 0 first), an integer below 2^21
 *   [8..11]  touchpad finger 1 x, y and finger 2 x, y (0 when the finger is up or not supported), rounded to 0.001
 *   [12]     flags: FLAG_ASSIGNED, FLAG_INJECTED, FLAG_SYNTHETIC, FLAG_NO_OPMODE
 * </pre>
 *
 * There is no staleness field: the SDK gamepad's timestamp mixes the Driver Station's clock with the robot's, so the app
 * measures "last input" itself. Pure Java, no SDK imports.
 */
public final class GamepadSnapshot {
    private GamepadSnapshot() {
    }

    public static final int VERSION = 1;
    public static final int LENGTH = 13;

    // indexes
    public static final int VERSION_INDEX = 0;
    public static final int LEFT_STICK_X = 1, LEFT_STICK_Y = 2, RIGHT_STICK_X = 3, RIGHT_STICK_Y = 4;
    public static final int LEFT_TRIGGER = 5, RIGHT_TRIGGER = 6;
    public static final int BUTTONS = 7;
    public static final int FINGER_1_X = 8, FINGER_1_Y = 9, FINGER_2_X = 10, FINGER_2_Y = 11;
    public static final int FLAGS_INDEX = 12;

    /** Button names in bit order (bit 0 first); the same list as the app's GAMEPAD_BITS. */
    public static final List<String> BITS = Collections.unmodifiableList(Arrays.asList(
            "a", "b", "x", "y", "dpad_up", "dpad_down", "dpad_left", "dpad_right", "left_bumper", "right_bumper",
            "back", "start", "guide", "left_stick_button", "right_stick_button", "touchpad", "touchpad_finger_1",
            "touchpad_finger_2"));

    public static final int BIT_A = 1, BIT_B = 1 << 1, BIT_X = 1 << 2, BIT_Y = 1 << 3;
    public static final int BIT_DPAD_UP = 1 << 4, BIT_DPAD_DOWN = 1 << 5, BIT_DPAD_LEFT = 1 << 6,
            BIT_DPAD_RIGHT = 1 << 7;
    public static final int BIT_LEFT_BUMPER = 1 << 8, BIT_RIGHT_BUMPER = 1 << 9;
    public static final int BIT_BACK = 1 << 10, BIT_START = 1 << 11, BIT_GUIDE = 1 << 12;
    public static final int BIT_LEFT_STICK_BUTTON = 1 << 13, BIT_RIGHT_STICK_BUTTON = 1 << 14;
    public static final int BIT_TOUCHPAD = 1 << 15, BIT_TOUCHPAD_FINGER_1 = 1 << 16, BIT_TOUCHPAD_FINGER_2 = 1 << 17;

    /** Flag names in bit order (bit 0 first); the same values as the app's GAMEPAD_FLAGS. */
    public static final List<String> FLAGS = Collections.unmodifiableList(Arrays.asList(
            "assigned", "injected", "synthetic", "noOpMode"));

    /** A controller is assigned to this slot on the Driver Station ({@code Gamepad.id != -1}). */
    public static final int FLAG_ASSIGNED = 1;
    /** A Kinetic virtual gamepad (from any app window) is driving this slot. */
    public static final int FLAG_INJECTED = 2;
    /** The SDK marks the gamepad as synthetic ({@code Gamepad.id == -2}). */
    public static final int FLAG_SYNTHETIC = 4;
    /** No OpMode is active, so there are no gamepads to read. */
    public static final int FLAG_NO_OPMODE = 8;

    /** Topic roles (KineticRoles.GAMEPAD and KineticRoles.GAMEPAD_TYPE; the core does not import the facade). */
    public static final String ROLE = "gamepad", TYPE_ROLE = "gamepadType";

    /** "Kinetic/Gamepad1" or "Kinetic/Gamepad2". */
    public static String topic(int slot) {
        return slot == 2 ? "Kinetic/Gamepad2" : "Kinetic/Gamepad1";
    }

    /** "Kinetic/Gamepad1/Type" or "Kinetic/Gamepad2/Type". */
    public static String typeTopic(int slot) {
        return slot == 2 ? "Kinetic/Gamepad2/Type" : "Kinetic/Gamepad1/Type"; // constants: no String built per sample
    }

    /** A new snapshot buffer: version set, everything else 0. */
    public static double[] create() {
        double[] d = new double[LENGTH];
        d[VERSION_INDEX] = VERSION;
        return d;
    }

    /** Resets out to version 1 with everything else 0 (no controller data). */
    public static void clear(double[] out) {
        Arrays.fill(out, 0, LENGTH, 0);
        out[VERSION_INDEX] = VERSION;
    }

    /** Rounds to 0.001 (and turns NaN, infinities, and -0 into 0). */
    public static double round3(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return 0;
        double r = Math.round(v * 1000.0) / 1000.0;
        return r == 0 ? 0 : r;
    }

    /** Returns bits with the given bit set when on is true. */
    public static int bit(int bits, int bit, boolean on) {
        return on ? bits | bit : bits;
    }

    /** The bit of a button name in {@link #BITS}, or 0 for an unknown name. */
    public static int bitOf(String name) {
        int i = BITS.indexOf(name);
        return i < 0 ? 0 : 1 << i;
    }

    /** The bit of a flag name in {@link #FLAGS}, or 0 for an unknown name. */
    public static int flagOf(String name) {
        int i = FLAGS.indexOf(name);
        return i < 0 ? 0 : 1 << i;
    }

    /** Writes the sticks and triggers (rounded to 0.001). */
    public static void packAxes(double[] out, double lx, double ly, double rx, double ry, double lt, double rt) {
        out[LEFT_STICK_X] = round3(lx);
        out[LEFT_STICK_Y] = round3(ly);
        out[RIGHT_STICK_X] = round3(rx);
        out[RIGHT_STICK_Y] = round3(ry);
        out[LEFT_TRIGGER] = round3(lt);
        out[RIGHT_TRIGGER] = round3(rt);
    }

    /** Writes the touchpad fingers (rounded to 0.001); pass 0 for a finger that is up. */
    public static void packTouch(double[] out, double f1x, double f1y, double f2x, double f2y) {
        out[FINGER_1_X] = round3(f1x);
        out[FINGER_1_Y] = round3(f1y);
        out[FINGER_2_X] = round3(f2x);
        out[FINGER_2_Y] = round3(f2y);
    }

    /** Fills a whole snapshot. */
    public static void pack(double[] out, double lx, double ly, double rx, double ry, double lt, double rt, int buttons,
            double f1x, double f1y, double f2x, double f2y, int flags) {
        out[VERSION_INDEX] = VERSION;
        packAxes(out, lx, ly, rx, ry, lt, rt);
        out[BUTTONS] = buttons & 0x1FFFFF;
        packTouch(out, f1x, f1y, f2x, f2y);
        out[FLAGS_INDEX] = flags & 0xF;
    }

    /** The button bits of a snapshot (0 when it is not a version 1 snapshot). */
    public static int buttons(double[] v) {
        return isValid(v) ? (int) v[BUTTONS] : 0;
    }

    /** The flags of a snapshot (0 when it is not a version 1 snapshot). */
    public static int flags(double[] v) {
        return isValid(v) ? (int) v[FLAGS_INDEX] : 0;
    }

    /** Sets or clears one flag in out. */
    public static void setFlag(double[] out, int flag, boolean on) {
        int f = (int) out[FLAGS_INDEX];
        out[FLAGS_INDEX] = on ? f | flag : f & ~flag;
    }

    /** True for a version 1 snapshot of the right length. */
    public static boolean isValid(double[] v) {
        return v != null && v.length == LENGTH && v[VERSION_INDEX] == VERSION;
    }
}
