// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Map;

/** Virtual gamepad state (protocol GamepadState). Sticks -1..1 (y down positive, like the SDK), triggers 0..1. */
public final class GamepadState {
    public float left_stick_x, left_stick_y, right_stick_x, right_stick_y;
    public float left_trigger, right_trigger;
    public boolean a, b, x, y;
    public boolean dpad_up, dpad_down, dpad_left, dpad_right;
    public boolean left_bumper, right_bumper;
    public boolean back, start, guide;
    public boolean left_stick_button, right_stick_button;

    /** Parses the JSON object of a GamepadCmd.state; missing fields stay 0/false, values are clamped. */
    public static GamepadState fromJson(Map<String, Object> m) {
        GamepadState s = new GamepadState();
        if (m == null) return s;
        s.left_stick_x = axis(m, "left_stick_x", -1);
        s.left_stick_y = axis(m, "left_stick_y", -1);
        s.right_stick_x = axis(m, "right_stick_x", -1);
        s.right_stick_y = axis(m, "right_stick_y", -1);
        s.left_trigger = axis(m, "left_trigger", 0);
        s.right_trigger = axis(m, "right_trigger", 0);
        s.a = Json.bool(m, "a", false);
        s.b = Json.bool(m, "b", false);
        s.x = Json.bool(m, "x", false);
        s.y = Json.bool(m, "y", false);
        s.dpad_up = Json.bool(m, "dpad_up", false);
        s.dpad_down = Json.bool(m, "dpad_down", false);
        s.dpad_left = Json.bool(m, "dpad_left", false);
        s.dpad_right = Json.bool(m, "dpad_right", false);
        s.left_bumper = Json.bool(m, "left_bumper", false);
        s.right_bumper = Json.bool(m, "right_bumper", false);
        s.back = Json.bool(m, "back", false);
        s.start = Json.bool(m, "start", false);
        s.guide = Json.bool(m, "guide", false);
        s.left_stick_button = Json.bool(m, "left_stick_button", false);
        s.right_stick_button = Json.bool(m, "right_stick_button", false);
        return s;
    }

    /** No button held, and every stick and trigger within 5% of rest: many sticks do not return to exactly 0. */
    boolean atRest() {
        return still(left_stick_x) && still(left_stick_y) && still(right_stick_x) && still(right_stick_y)
                && still(left_trigger) && still(right_trigger) && !(a || b || x || y || dpad_up || dpad_down || dpad_left
                || dpad_right || left_bumper || right_bumper || back || start || guide || left_stick_button
                || right_stick_button);
    }

    private static boolean still(float v) {
        return Math.abs(v) < 0.05f;
    }

    private static float axis(Map<String, Object> m, String k, float min) {
        Double d = Json.num(m, k);
        if (d == null || Double.isNaN(d)) return 0f;
        return (float) Math.max(min, Math.min(1.0, d));
    }
}
