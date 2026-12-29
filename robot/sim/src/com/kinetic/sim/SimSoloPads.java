// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadState;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;

import java.util.Map;

/**
 * The simulator's gamepad access for the robot library's solo rules: a
 * {@link GamepadFeedback.Platform} over the injected gamepads (KineticSim's {@code gamepad1} and {@code gamepad2}, set by
 * a Kinetic virtual gamepad), never the {@link SimGamepads} demo pad (it presses A, B, and X in turn). A
 * {@link GamepadState} reads as a person's gamepad by library design, so the simulator can answer the A gate and the
 * review. Cues are recorded per pad as the topics {@code Sim/Gamepad1/Cue} and {@code Sim/Gamepad2/Cue} (the cue's name)
 * with {@code .../CueTime} (simulated seconds), and count as played.
 *
 * <p>{@link Prompt} keeps the last {@code testProgress} message a test runner sent through its sink, so the simulated
 * Driver Station can show the robot's prompt line (the library has no public prompt accessor).
 */
final class SimSoloPads implements GamepadFeedback.Platform {
    static final String CUE_1 = "Sim/Gamepad1/Cue", CUE_TIME_1 = "Sim/Gamepad1/CueTime";
    static final String CUE_2 = "Sim/Gamepad2/Cue", CUE_TIME_2 = "Sim/Gamepad2/CueTime";

    /** The injected gamepads (null: no virtual gamepad on that slot). */
    interface Pads {
        GamepadState pad(int slot);
    }

    /** Simulated seconds. */
    interface Clock {
        double t();
    }

    private final Pads pads;
    private final Clock clock;
    /** The last cue per slot (index 1 and 2), for tests; null before the first. */
    final GamepadFeedback.Cue[] lastCue = new GamepadFeedback.Cue[3];

    SimSoloPads(Pads pads, Clock clock) {
        this.pads = pads;
        this.clock = clock;
    }

    @Override
    public Object pad(int slot) {
        return slot == 1 || slot == 2 ? pads.pad(slot) : null;
    }

    /** GamepadState is read by the library itself; any other type is not one this platform reads. */
    @Override
    public int buttons(Object pad) {
        return -1;
    }

    @Override
    public double linkAgeS() {
        return Double.NaN; // no Driver Station link here
    }

    @Override
    public boolean cue(Object pad, GamepadFeedback.Cue cue) {
        if (pad == null || cue == null) return false;
        int slot = pad == pads.pad(1) ? 1 : pad == pads.pad(2) ? 2 : 0;
        if (slot == 0) return false;
        lastCue[slot] = cue;
        try {
            Kinetic.put(slot == 1 ? CUE_1 : CUE_2, cue.name());
            Kinetic.put(slot == 1 ? CUE_TIME_1 : CUE_TIME_2, Math.round(clock.t() * 1000) / 1000.0, "s");
        } catch (Throwable ignored) {
            // a topic write never stops a test
        }
        return true;
    }

    /** Registers this platform (each OpMode INIT in the simulator). */
    void register() {
        GamepadFeedback.setPlatform(this);
    }

    /** Removes this platform if it is the one registered (OpMode stop, simulator shutdown). */
    void unregister() {
        if (GamepadFeedback.platform() == this) GamepadFeedback.setPlatform(null);
    }

    /** The last testProgress message of a runner, kept from the sink the runner sends through. */
    static final class Prompt {
        private volatile String message;
        private volatile boolean running;

        /** {@code s} with every message also read here (null stays null). */
        TestHandler.Sink wrap(final TestHandler.Sink s) {
            if (s == null) return null;
            return new TestHandler.Sink() {
                @Override
                public void send(String json, boolean droppable) {
                    read(json);
                    s.send(json, droppable);
                }
            };
        }

        void read(String json) {
            if (json == null || json.indexOf("\"testProgress\"") < 0 && json.indexOf("\"testResult\"") < 0) return;
            try {
                Map<String, Object> m = Json.parseObject(json);
                String t = Json.str(m, "t");
                if ("testResult".equals(t)) {
                    if (m.get("test") != null) running = false;
                } else if ("testProgress".equals(t)) {
                    String st = Json.str(m, "state");
                    running = "starting".equals(st) || "running".equals(st);
                    Object msg = m.get("message");
                    message = msg == null ? null : String.valueOf(msg);
                }
            } catch (Throwable ignored) {
                // not a message this reads
            }
        }

        /**
         * The robot's prompt while a test waits for a gamepad answer ("press A to start ...", the check-in, or the
         * review), else null.
         */
        String line() {
            String m = message;
            if (!running || m == null) return null;
            return m.startsWith("press A") ? m : null;
        }
    }
}
