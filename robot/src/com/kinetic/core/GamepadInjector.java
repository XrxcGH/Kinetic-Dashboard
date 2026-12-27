// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The laptop's gamepads: applies them to the OpMode at 50 Hz, and zeroes them when they go silent, are turned off, or the
 * server stops. A slot's applyLock is always taken before the slot itself.
 */
final class GamepadInjector {
    /** How many times the gamepad thread tries to zero a held slot after the server stopped (20 ms apart). */
    private static final int RELEASE_TRIES = 100;
    /** A laptop gamepad that sent nothing for this long is released. */
    private static final long GAMEPAD_TIMEOUT_MS = 500;
    /**
     * A gamepad held at INIT or START reads as centered for this long: the app lets go of a locked stick only once it
     * hears of the new state. A controller that never rests, or an app that does not let go, drives after it. Frames
     * that say which state their sender heard of wait for that instead ({@link Slot#heardTs}).
     */
    private static final long CENTERED_MS = 500;
    private static final GamepadState CENTERED = new GamepadState();

    private final KineticCore core;
    final Slot[] slots = {new Slot(1), new Slot(2)};
    /** When the OpMode's state last changed, as the app gets it (opmodeState.ts). */
    private volatile double stateTs;

    GamepadInjector(KineticCore core) {
        this.core = core;
    }

    static final class Slot {
        final int n;
        /** Held around "read the slot, then apply", so a stopped server's thread and a new one never interleave. */
        final Object applyLock = new Object();
        volatile boolean enabled; // volatile, like lastMs: laptopGamepadActive reads them without the lock
        boolean zeroPending;
        GamepadState state;
        WsClient owner; // whose frames drive the slot; counts only while enabled
        volatile long lastMs;
        int timeouts; // how often the slot timed out
        boolean mustRest; // it timed out, and nobody drove it since
        long centeredUntil; // an OpMode changed while it was held: it reads as centered until then; 0 = no
        /**
         * The opmodeState.ts that the last frame's sender had heard of; NaN = it does not say. The app's on-screen and
         * keyboard gamepads say it: what they hold may be locked, and they let go of it when they hear of a new state.
         * So they read as centered until they did, however slow the link is.
         */
        double heardTs = Double.NaN;

        Slot(int n) {
            this.n = n;
        }

        /**
         * True while another client than c drives this slot. A client that is gone does not keep it, nor one that sent
         * nothing since c connected: c is then the same laptop after a dropped connection. The caller holds the slot.
         */
        boolean drivenByOther(WsClient c) {
            return enabled && owner != c && !owner.isClosed() && c.connectedMs < lastMs;
        }

        /** The gamepad went silent: whoever drives next, a stick that is still held must not. The caller holds the slot. */
        void timeOut() {
            enabled = false;
            zeroPending = true;
            timeouts++;
            mustRest = true;
            owner.padTimedOut[n - 1] = true;
        }

        /**
         * True while c drives only from a frame at rest: after a timeout, unless c turned its gamepad off since. A client
         * that timed out itself waits even when another one drove meanwhile. The caller holds the slot.
         */
        boolean mustRest(WsClient c) {
            return c.padTimedOut[n - 1] || mustRest && c.padOffAt[n - 1] != timeouts;
        }
    }

    String gamepadStatusJson() {
        boolean e1, e2;
        synchronized (slots[0]) {
            e1 = slots[0].enabled;
        }
        synchronized (slots[1]) {
            e2 = slots[1].enabled;
        }
        return Json.write(Json.obj("t", "gamepadStatus", "slot1", Json.obj("injecting", e1), "slot2",
                Json.obj("injecting", e2)));
    }

    /**
     * One frame of a laptop gamepad, or its end. A slot that another client drives is refused, and stays refused until
     * this client turned its gamepad off: a stick it still holds must not start to drive when the other one lets go.
     * After a timeout, frames are ignored until one is at rest or the client turned its gamepad off ({@link
     * Slot#mustRest(WsClient)}).
     *
     * @param answered the client waits for an answer; if not (the app's 30 frames a second), it is told once
     */
    @SuppressWarnings("unchecked")
    void handleGamepad(WsClient c, Map<String, Object> m, boolean answered) {
        if (core.gamepadSink == null) {
            throw new IllegalStateException("Gamepad injection is not available on this robot");
        }
        Double slotD = Json.num(m, "slot");
        int slot = slotD == null ? 0 : slotD.intValue();
        if (slot != 1 && slot != 2) throw new IllegalArgumentException("Gamepad slot must be 1 or 2");
        boolean enabled = Json.bool(m, "enabled", false);
        Slot s = slots[slot - 1];
        boolean changed;
        String refusedFor = null;
        boolean paused = false, tellPaused = false;
        synchronized (s) {
            boolean other = s.drivenByOther(c);
            if (!enabled) {
                c.padRefused &= ~slot;
                c.padTimedOut[slot - 1] = false;
                c.padOffAt[slot - 1] = s.timeouts;
                if (other) return; // it had nothing to turn off
            } else if (other || (c.padRefused & slot) != 0) {
                refusedFor = other ? s.owner.remote : "";
            }
            GamepadState next = null;
            if (enabled && refusedFor == null) {
                Object st = m.get("state");
                next = GamepadState.fromJson(st instanceof Map ? (Map<String, Object>) st : null);
                paused = s.mustRest(c) && !next.atRest();
            }
            changed = refusedFor == null && !paused && s.enabled != enabled;
            if (paused) {
                tellPaused = c.padToldAt[slot - 1] != s.timeouts;
                c.padToldAt[slot - 1] = s.timeouts;
            } else if (next != null) {
                s.state = next;
                Double heard = Json.num(m, "stateTs");
                s.heardTs = heard == null ? Double.NaN : heard;
                if (next.atRest() || s.heardTs == stateTs) s.centeredUntil = 0;
                s.mustRest = false;
                c.padTimedOut[slot - 1] = false;
                s.lastMs = KineticCore.monoMs();
                s.owner = c;
                s.enabled = true;
                s.zeroPending = false;
            } else if (refusedFor == null && s.enabled) {
                s.centeredUntil = 0;
                s.enabled = false;
                s.zeroPending = true;
            }
        }
        if (paused) {
            if (tellPaused || answered) {
                tell(c, "Virtual gamepad " + slot + " is paused after a gap in its messages. Let go of its sticks, triggers,"
                        + " and buttons to drive again, or turn it off and on.", answered);
            }
            return;
        }
        if (refusedFor != null) {
            refuse(c, slot, refusedFor, answered);
            return;
        }
        if (changed) {
            core.broadcaster.broadcast(gamepadStatusJson(), false);
            core.logInternal("info", "Virtual gamepad " + slot + (enabled ? " enabled" : " disabled"));
        }
    }

    /** Tells c that another client drives the slot. */
    private void refuse(WsClient c, int slot, String driver, boolean answered) {
        boolean first = (c.padRefused & slot) == 0;
        c.padRefused |= slot;
        if (!first && !answered) return;
        String msg = "Another laptop or Kinetic window is driving gamepad " + slot + ". Turn its virtual gamepad off,"
                + " then turn yours off and on again.";
        if (first) {
            core.logInternal("warn", "Virtual gamepad " + slot + " of " + c.remote + " refused: " + driver
                    + " is driving it");
        }
        tell(c, msg, answered);
    }

    /** Why a frame does not drive: as the answer, else as a notification only c gets. */
    private void tell(WsClient c, String msg, boolean answered) {
        if (answered) throw new IllegalStateException(msg);
        core.broadcaster.sendTo(c, Json.write(Json.obj("t", "log", "ts", KineticCore.round3(KineticCore.now()),
                "level", "warn", "src", "notify", "msg", msg)));
    }

    /** See {@link KineticCore#laptopGamepadActive}. */
    boolean laptopGamepadActive(int slot) {
        if (core.competition.off || !core.running || slot < 1 || slot > slots.length) return false;
        Slot s = slots[slot - 1];
        return s.enabled && KineticCore.monoMs() - s.lastMs <= GAMEPAD_TIMEOUT_MS;
    }

    /**
     * Before an OpMode's own init() or start(): a stick or button held on the laptop, maybe locked there, must not drive
     * it before the app could let go. It is centered here, too, because the gamepad thread's next cycle can be too late
     * for the first loop(): also when the app has just let go or turned its gamepad off, as the OpMode's gamepad still has
     * the frame before. Without the applyLock: this is the OpMode's thread, which the sink may wait for. Never throws.
     *
     * @param ts the new state's opmodeState.ts
     */
    void opModeChanges(double ts) {
        stateTs = ts;
        for (Slot s : slots) {
            boolean on;
            synchronized (s) {
                on = s.enabled;
                if (!on && !s.zeroPending) continue;
                if (on && !s.state.atRest()) s.centeredUntil = KineticCore.monoMs() + CENTERED_MS;
            }
            GamepadSink sink = core.gamepadSink;
            try {
                if (sink != null) sink.apply(s.n, on ? CENTERED : null);
            } catch (Throwable t) {
                // OpMode changing; the gamepad thread does it
            }
        }
    }

    void gamepadLoop(int gen) {
        try {
            while (core.running && gen == core.generation) {
                for (Slot s : slots) {
                    boolean timedOut = false;
                    synchronized (s.applyLock) {
                        GamepadState apply = null;
                        boolean zero;
                        synchronized (s) {
                            if (s.enabled) {
                                if (KineticCore.monoMs() - s.lastMs > GAMEPAD_TIMEOUT_MS) {
                                    s.timeOut();
                                    timedOut = true;
                                } else {
                                    boolean unheard = !Double.isNaN(s.heardTs) && s.heardTs != stateTs;
                                    apply = unheard || KineticCore.monoMs() < s.centeredUntil ? CENTERED : s.state;
                                }
                            }
                            zero = s.zeroPending;
                        }
                        GamepadSink sink = core.gamepadSink;
                        if (zero) {
                            zeroSlot(s); // refused: still pending, so the next cycle tries again
                        } else if (sink != null && apply != null) {
                            try {
                                sink.apply(s.n, apply);
                            } catch (Throwable t) {
                                // OpMode changing; try again next cycle
                            }
                        }
                    }
                    if (timedOut) {
                        core.broadcaster.broadcast(gamepadStatusJson(), false);
                        core.logInternal("warn", "Virtual gamepad " + s.n + " stopped: no update for 500 ms");
                    }
                }
                try {
                    core.padMonitor.gamepadMonitorTick(KineticCore.monoMs());
                } catch (Throwable t) {
                    core.padMonitor.monitorFail("gamepadMonitor", t);
                }
                try {
                    Thread.sleep(20);
                } catch (InterruptedException e) {
                    break;
                }
            }
        } finally {
            releaseGamepads(gen);
        }
    }

    /** Zeroes one slot in the OpMode; false (and still pending) when that failed. The caller holds the slot's applyLock. */
    private boolean zeroSlot(Slot s) {
        GamepadSink sink = core.gamepadSink;
        if (sink == null) return false;
        try {
            sink.apply(s.n, null);
        } catch (Throwable t) {
            return false; // OpMode changing
        }
        synchronized (s) {
            s.zeroPending = false;
        }
        return true;
    }

    /**
     * The server stopped (competition mode, or the robot app closing) while a laptop gamepad was on: zeroes it, so the
     * OpMode does not keep the last stick position. Runs on the gamepad thread, after its last apply. An OpMode that is
     * just changing can refuse, so it tries for about {@link #RELEASE_TRIES} * 20 ms. When the server is already running
     * again, the slot stays pending and the new gamepad thread zeroes it.
     */
    private void releaseGamepads(int gen) {
        List<Slot> held = new ArrayList<Slot>(2);
        for (Slot s : slots) {
            synchronized (s) {
                if (!s.enabled && !s.zeroPending) continue;
                s.enabled = false;
                s.zeroPending = true;
            }
            held.add(s);
        }
        // both slots on every try: one that refuses never delays the other
        for (int i = 0; i < RELEASE_TRIES && !held.isEmpty(); i++) {
            for (Slot s : new ArrayList<Slot>(held)) {
                boolean released;
                synchronized (s.applyLock) {
                    if (core.running && gen != core.generation) return; // the new gamepad thread zeroes what is pending
                    released = zeroSlot(s);
                }
                if (!released) continue;
                held.remove(s);
                core.logInternal("info", "Virtual gamepad " + s.n + " released: the Kinetic server stopped");
            }
            if (held.isEmpty()) return;
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                // keep trying: the robot may still be moving
            }
        }
        for (Slot s : held) {
            core.logInternal("warn", "Virtual gamepad " + s.n + " could not be released after the Kinetic server"
                    + " stopped. If the robot is still moving, press STOP on the Driver Station.");
        }
    }

    /** No OpMode is in INIT or running any more: nothing to center, but the app hears of that state, too. */
    void opModeStopped(double ts) {
        stateTs = ts;
    }

    /** See {@link KineticCore#stopGamepads}. */
    void stopGamepads() {
        for (Slot s : slots) {
            synchronized (s) {
                if (s.enabled) {
                    s.enabled = false;
                    s.zeroPending = true;
                }
            }
        }
        core.broadcaster.broadcast(gamepadStatusJson(), false);
    }
}
