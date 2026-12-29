// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.lang.reflect.Field;

/**
 * Gamepad input and feedback for tests run by one person: reads the buttons of a gamepad
 * the robot code passes in, and plays short rumble and light cues on the Driver Station gamepads. Pure Java, no SDK
 * imports: the FTC glue registers a {@link Platform} that reads and drives the SDK's {@code Gamepad}; without one (the
 * JVM tests, a simulator that registers none) the cues do nothing and the reads fall back to plain field reads.
 *
 * <p><b>Reading.</b> {@link #buttons(Object)} returns the {@link GamepadSnapshot} button bits ({@code BIT_A} and the
 * rest) of a gamepad object: a {@link GamepadState}, a {@link GamepadSnapshot} array, an SDK {@code Gamepad} (through
 * the platform), or any object with the SDK's public boolean button fields (read by reflection, looked up once per
 * class). Input that did not come from a person holding a gamepad (an SDK gamepad that a Kinetic virtual gamepad is
 * driving, a snapshot flagged injected or synthetic, or a gamepad the SDK marks as synthetic) also carries
 * {@link #NOT_A_PERSON}: such input may stop a test but never confirms one. A {@link GamepadState} passed in directly
 * reads as plain buttons with no flag (the JVM tests and a simulator use it as their gamepad). A gamepad the SDK
 * shows as not associated with a Driver Station gamepad (or a snapshot without {@code FLAG_ASSIGNED}) carries
 * {@link #DISCONNECTED}, and an object whose buttons cannot be read (no button fields, or a read that fails) reads as
 * {@link #UNREADABLE}. Reads never call the SDK's "was pressed" getters (those clear a shared latch and would steal
 * presses from the team's code), and they allocate nothing after the first read of a class (two classes are cached at a
 * time).
 *
 * <p><b>Cues.</b> {@link #cue(Object, Cue)} rumbles the gamepad and sets its light (on gamepads that have one). A cue
 * is an event, not a per-loop call: the SDK allocates a little for each rumble. Cues are skipped for a gamepad the
 * platform cannot drive, and never throw.
 */
public final class GamepadFeedback {
    private GamepadFeedback() {
    }

    /**
     * Set with the button bits when the input did not come from a person holding a gamepad (a Kinetic virtual gamepad,
     * or an SDK gamepad with the synthetic id). Above every {@link GamepadSnapshot} bit.
     */
    public static final int NOT_A_PERSON = 1 << 30;

    /**
     * Returned alone for a gamepad object whose buttons cannot be read: an object with none of the SDK's button fields
     * (a wrapper class, for example), or a read that failed. A guard stops on it rather than reading "nothing pressed".
     */
    public static final int UNREADABLE = 1 << 29;

    /**
     * Set with the button bits when the SDK shows the gamepad as not associated with a Driver Station gamepad (its id is
     * the SDK's "unassociated" id, -1): for example, nothing is plugged in, or the gamepad was unplugged.
     */
    public static final int DISCONNECTED = 1 << 28;

    /** The button bits a reader can set (every {@link GamepadSnapshot} button, no flags). */
    public static final int ALL_BUTTONS = (1 << 18) - 1;

    /** A short feedback pattern on a Driver Station gamepad. */
    public enum Cue {
        /** Waiting for the person to press A: one short blip, amber light. */
        CONFIRM(1, 0, 1.0, 0.6, 0.0, -1),
        /** A run started: one 200 ms rumble, green light while it runs. */
        RUNNING(0, 200, 0.0, 1.0, 0.0, -1),
        /** A run ended normally: two blips, blue light for 2 s. */
        DONE(2, 0, 0.0, 0.3, 1.0, 2000),
        /** A run was stopped (a stop key, a guard, or a fault): one 600 ms rumble, red light for 2 s. */
        STOPPED(0, 600, 1.0, 0.0, 0.0, 2000);

        /** Rumble blips (0 = none). */
        public final int blips;
        /** One rumble of this many ms (0 = none). */
        public final int rumbleMs;
        /** Light color, 0 to 1 each. */
        public final double red, green, blue;
        /** Light duration in ms; -1 keeps the color until the next cue. */
        public final int ledMs;

        Cue(int blips, int rumbleMs, double red, double green, double blue, int ledMs) {
            this.blips = blips;
            this.rumbleMs = rumbleMs;
            this.red = red;
            this.green = green;
            this.blue = blue;
            this.ledMs = ledMs;
        }
    }

    /** The platform's gamepad access (the FTC glue implements it with the SDK's {@code Gamepad}). */
    public interface Platform {
        /** The active OpMode's gamepad1 (slot 1) or gamepad2 (slot 2), or null when there is none. */
        Object pad(int slot);

        /**
         * The {@link GamepadSnapshot} button bits of {@code pad}, with {@link #NOT_A_PERSON} when it is not a person's
         * input and {@link #DISCONNECTED} when it is not associated with a Driver Station gamepad, or -1 when {@code pad}
         * is not a type this platform reads. Plain field reads only; never allocates.
         */
        int buttons(Object pad);

        /**
         * Seconds since the Driver Station's last heartbeat, on the robot's own clock; NaN when this platform cannot tell,
         * and infinite while no Driver Station is connected (none yet, or the platform has given up the one it had).
         * The Driver Station sends one about every 0.1 s. A gamepad packet is no such sign: the Driver Station may stop
         * sending a gamepad with its sticks and triggers at rest after 1 s, even while a button is held. Never allocates.
         */
        double linkAgeS();

        /** Plays {@code cue} on {@code pad}; false when this gamepad or SDK cannot. Never throws. */
        boolean cue(Object pad, Cue cue);
    }

    private static volatile Platform platform;

    /** Registers the platform's gamepad access (null removes it). */
    public static void setPlatform(Platform p) {
        platform = p;
    }

    /** The registered platform, or null. */
    public static Platform platform() {
        return platform;
    }

    /** The active OpMode's gamepad1 or gamepad2 from the platform, or null (no platform, no OpMode, or a bad slot). */
    public static Object pad(int slot) {
        Platform p = platform;
        if (p == null || (slot != 1 && slot != 2)) return null;
        try {
            return p.pad(slot);
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * The button bits of {@code pad} ({@link GamepadSnapshot} {@code BIT_*}, plus {@link #NOT_A_PERSON} and
     * {@link #DISCONNECTED}), 0 for null, or {@link #UNREADABLE} for an object whose buttons cannot be read (no button
     * fields, a snapshot array that is not valid, or a read that failed). Never throws.
     */
    public static int buttons(Object pad) {
        if (pad == null) return 0;
        try {
            if (pad instanceof GamepadState) return stateBits((GamepadState) pad);
            if (pad instanceof double[]) return snapshotBits((double[]) pad);
            Platform p = platform;
            if (p != null) {
                int b = p.buttons(pad);
                if (b >= 0) return b;
            }
            return reflectBits(pad);
        } catch (Throwable t) {
            return UNREADABLE;
        }
    }

    /** {@link Platform#linkAgeS()} of the platform; NaN without one or when it fails. */
    public static double linkAgeS() {
        Platform p = platform;
        if (p == null) return Double.NaN;
        try {
            return p.linkAgeS();
        } catch (Throwable t) {
            return Double.NaN;
        }
    }

    /** Plays {@code cue} on {@code pad} through the platform; false when there is no platform or it cannot. */
    public static boolean cue(Object pad, Cue cue) {
        Platform p = platform;
        if (p == null || pad == null || cue == null) return false;
        try {
            return p.cue(pad, cue);
        } catch (Throwable t) {
            return false;
        }
    }

    /** Plays {@code cue} on both Driver Station gamepads of the active OpMode (those the platform can drive). */
    public static void cueBoth(Cue cue) {
        cue(pad(1), cue);
        cue(pad(2), cue);
    }

    // ------------------------------------------------------------------------------------------------ readers

    static int stateBits(GamepadState s) {
        int b = 0;
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_A, s.a);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_B, s.b);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_X, s.x);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_Y, s.y);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_UP, s.dpad_up);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_DOWN, s.dpad_down);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_LEFT, s.dpad_left);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_RIGHT, s.dpad_right);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_BUMPER, s.left_bumper);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_BUMPER, s.right_bumper);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_BACK, s.back);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_START, s.start);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_GUIDE, s.guide);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_STICK_BUTTON, s.left_stick_button);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_STICK_BUTTON, s.right_stick_button);
        return b;
    }

    static int snapshotBits(double[] v) {
        if (!GamepadSnapshot.isValid(v)) return UNREADABLE;
        int b = GamepadSnapshot.buttons(v) & ALL_BUTTONS;
        int f = GamepadSnapshot.flags(v);
        if ((f & (GamepadSnapshot.FLAG_INJECTED | GamepadSnapshot.FLAG_SYNTHETIC)) != 0) b |= NOT_A_PERSON;
        if ((f & GamepadSnapshot.FLAG_ASSIGNED) == 0) b |= DISCONNECTED; // not associated with a Driver Station gamepad
        return b;
    }

    /** The SDK's public boolean button fields, in {@link GamepadSnapshot#BITS} order up to the touchpad. */
    private static final String[] FIELD_NAMES = {"a", "b", "x", "y", "dpad_up", "dpad_down", "dpad_left", "dpad_right",
            "left_bumper", "right_bumper", "back", "start", "guide", "left_stick_button", "right_stick_button",
            "touchpad"};

    /**
     * The fields of a class read by reflection. Two classes are cached (the newest and the one before), so gamepad1 and
     * gamepad2 of two different types do not look their fields up again on every call.
     */
    private static final class Fields {
        final Class<?> cls;
        final Field[] fields;
        final Field id;
        final boolean any;

        Fields(Class<?> cls, Field[] fields, Field id) {
            this.cls = cls;
            this.fields = fields;
            this.id = id;
            boolean a = false;
            for (Field f : fields) a |= f != null;
            this.any = a;
        }
    }

    private static volatile Fields cached, cachedOlder;

    static int reflectBits(Object pad) throws IllegalAccessException {
        Class<?> c = pad.getClass();
        Fields f = cached;
        if (f == null || f.cls != c) {
            Fields o = cachedOlder;
            if (o != null && o.cls == c) {
                f = o;
            } else {
                Field[] fs = new Field[FIELD_NAMES.length];
                for (int i = 0; i < fs.length; i++) fs[i] = booleanField(c, FIELD_NAMES[i]);
                Field id = null;
                try {
                    id = c.getField("id");
                    if (id.getType() != int.class) id = null;
                } catch (Throwable ignored) {
                    // no id field
                }
                cachedOlder = cached;
                f = new Fields(c, fs, id);
                cached = f;
            }
        }
        if (!f.any) return UNREADABLE;
        int b = 0;
        for (int i = 0; i < f.fields.length; i++) {
            Field fd = f.fields[i];
            if (fd != null && fd.getBoolean(pad)) b |= 1 << i;
        }
        if (f.id != null) {
            int id = f.id.getInt(pad);
            if (id == -2) b |= NOT_A_PERSON; // the SDK's synthetic id
            else if (id == -1) b |= DISCONNECTED; // the SDK's unassociated id
        }
        return b;
    }

    private static Field booleanField(Class<?> c, String name) {
        try {
            Field f = c.getField(name);
            return f.getType() == boolean.class ? f : null;
        } catch (Throwable t) {
            return null;
        }
    }
}
