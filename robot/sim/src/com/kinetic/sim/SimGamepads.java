// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.GamepadState;

/**
 * The simulator's Driver Station gamepads for the gamepad monitor (the app's Controllers page).
 *
 * <ul>
 *   <li>A slot that a Kinetic virtual gamepad drives returns that state (the core adds the injected flag).</li>
 *   <li>Otherwise, with the demo on ("Sim/Demo gamepad" or {@code --demo-gamepad}), slot 1 walks every digital control
 *       ({@link #DEMO_STEP_MS} each), rolls both sticks around the edge, and ramps both triggers; slot 2 presses the face
 *       buttons in turn.</li>
 *   <li>Otherwise the slot is an assigned, neutral {@link #TYPE} pad.</li>
 * </ul>
 *
 * The demo values only reach the snapshot: the sim's drive model reads the injected pads, never this class, so the
 * simulated robot does not move while the demo runs. Called on the Kinetic gamepad thread; it changes no state.
 */
final class SimGamepads implements GamepadSource {
    /** The SDK Gamepad.Type the sim reports for both slots. */
    static final String TYPE = "XBOX_360";
    /** How long the demo holds each button. */
    static final long DEMO_STEP_MS = 350;
    /** One lap of the sticks around the edge, and one up-and-down ramp of the triggers. */
    static final long STICK_LAP_MS = 4000, TRIGGER_RAMP_MS = 3000;

    /** Slot 1 demo order: every digital control of an Xbox-style pad, in snapshot bit order. */
    static final int[] DIGITAL_BITS = {
            GamepadSnapshot.BIT_A, GamepadSnapshot.BIT_B, GamepadSnapshot.BIT_X, GamepadSnapshot.BIT_Y,
            GamepadSnapshot.BIT_DPAD_UP, GamepadSnapshot.BIT_DPAD_DOWN, GamepadSnapshot.BIT_DPAD_LEFT,
            GamepadSnapshot.BIT_DPAD_RIGHT, GamepadSnapshot.BIT_LEFT_BUMPER, GamepadSnapshot.BIT_RIGHT_BUMPER,
            GamepadSnapshot.BIT_BACK, GamepadSnapshot.BIT_START, GamepadSnapshot.BIT_GUIDE,
            GamepadSnapshot.BIT_LEFT_STICK_BUTTON, GamepadSnapshot.BIT_RIGHT_STICK_BUTTON};
    /** Slot 2 demo order: the face buttons. */
    static final int[] FACE_BITS = {
            GamepadSnapshot.BIT_A, GamepadSnapshot.BIT_B, GamepadSnapshot.BIT_X, GamepadSnapshot.BIT_Y};

    /** Where the injected virtual gamepads come from (KineticSim's gamepad1 and gamepad2; null = not injected). */
    interface Pads {
        GamepadState pad(int slot);
    }

    private final Pads pads;
    private volatile boolean demo;
    private volatile long demoStartMs;

    SimGamepads(Pads pads) {
        this.pads = pads;
    }

    /** Turns the demo on or off; turning it on restarts the walk from the first button. */
    void setDemo(boolean on, long nowMs) {
        if (on && !demo) demoStartMs = nowMs;
        demo = on;
    }

    boolean demo() {
        return demo;
    }

    @Override
    public String sample(int slot, double[] out) {
        return sampleAt(slot, out, System.currentTimeMillis());
    }

    /** {@link #sample} at a given time (tests). */
    String sampleAt(int slot, double[] out, long nowMs) {
        if (slot != 1 && slot != 2) return null;
        GamepadState s = pads == null ? null : pads.pad(slot);
        if (s != null) {
            packState(out, s);
        } else if (demo) {
            packDemo(slot, out, Math.max(0, nowMs - demoStartMs));
        } else {
            GamepadSnapshot.pack(out, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, GamepadSnapshot.FLAG_ASSIGNED);
        }
        return TYPE;
    }

    static void packState(double[] out, GamepadState s) {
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
        GamepadSnapshot.pack(out, s.left_stick_x, s.left_stick_y, s.right_stick_x, s.right_stick_y, s.left_trigger,
                s.right_trigger, b, 0, 0, 0, 0, GamepadSnapshot.FLAG_ASSIGNED);
    }

    static void packDemo(int slot, double[] out, long t) {
        if (slot == 2) {
            int b = FACE_BITS[(int) ((t / DEMO_STEP_MS) % FACE_BITS.length)];
            GamepadSnapshot.pack(out, 0, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, GamepadSnapshot.FLAG_ASSIGNED);
            return;
        }
        int b = DIGITAL_BITS[(int) ((t / DEMO_STEP_MS) % DIGITAL_BITS.length)];
        // sticks: full deflection around the edge, the two turning opposite ways
        double a = 2 * Math.PI * (t % STICK_LAP_MS) / STICK_LAP_MS;
        double lx = Math.cos(a), ly = Math.sin(a);
        double rx = Math.cos(-a), ry = Math.sin(-a);
        // triggers: up and down once per ramp, half a ramp apart
        double p = (double) (t % TRIGGER_RAMP_MS) / TRIGGER_RAMP_MS;
        double lt = triangle(p), rt = triangle(p + 0.5);
        GamepadSnapshot.pack(out, lx, ly, rx, ry, lt, rt, b, 0, 0, 0, 0, GamepadSnapshot.FLAG_ASSIGNED);
    }

    /** 0 → 1 → 0 over one period (p in turns). */
    static double triangle(double p) {
        double f = p - Math.floor(p);
        return f < 0.5 ? 2 * f : 2 - 2 * f;
    }
}
