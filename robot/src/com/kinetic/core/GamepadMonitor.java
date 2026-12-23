// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Arrays;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** The gamepad monitor: samples the Driver Station gamepads for the clients that asked for them. */
final class GamepadMonitor {
    private final KineticCore core;
    /** One lease per requesting client: {hz, last renewal ms}. Guarded by core.monitorLock, like monitorOn. */
    final Map<WsClient, double[]> monitorLeases = new LinkedHashMap<WsClient, double[]>();
    boolean monitorOn;
    // the gamepad thread only (and tests, through gamepadMonitorTick)
    private long monitorTicks;
    private final double[][] padScratch = {GamepadSnapshot.create(), GamepadSnapshot.create()};
    private final double[][] padLast = {GamepadSnapshot.create(), GamepadSnapshot.create()};
    private final boolean[] padHasLast = new boolean[2];
    private final long[] padSentMs = new long[2];
    private final String[] padType = new String[2];
    private final Topic[] padTopics = new Topic[2];
    private final Topic[] padTypeTopics = new Topic[2];
    private final Map<String, long[]> monitorFails = new ConcurrentHashMap<String, long[]>();

    GamepadMonitor(KineticCore core) {
        this.core = core;
    }

    /**
     * The app's GamepadMonitorCmd: enabled:true starts or renews this client's request (a lease of
     * {@link KineticCore#GAMEPAD_MONITOR_LEASE_MS}) at hz (5..50, default 25); enabled:false ends it (and never fails, so
     * the app can always stop it). The monitor runs while any client holds a live lease, at the highest rate asked for.
     */
    void handleGamepadMonitor(WsClient c, Map<String, Object> m, long nowMs) {
        boolean enabled = Json.bool(m, "enabled", false);
        if (enabled && core.gamepadSource == null) {
            throw new IllegalStateException("The gamepad monitor is not available on this robot");
        }
        Double hzD = Json.num(m, "hz");
        double hz = hzD == null || Double.isNaN(hzD) ? KineticCore.GAMEPAD_MONITOR_DEFAULT_HZ
                : Math.max(KineticCore.GAMEPAD_MONITOR_MIN_HZ, Math.min(KineticCore.GAMEPAD_MONITOR_MAX_HZ, hzD));
        synchronized (core.monitorLock) {
            if (enabled) {
                monitorLeases.put(c, new double[]{hz, nowMs});
            } else {
                monitorLeases.remove(c);
            }
        }
    }

    /** True while some client held a live gamepad monitor lease at the last tick (tests and diagnostics). */
    boolean isGamepadMonitorOn() {
        synchronized (core.monitorLock) {
            return monitorOn;
        }
    }

    /**
     * One 20 ms tick of the gamepad thread: drops lapsed and closed leases, then every round(50 / hz) ticks samples both
     * slots, unless competition mode is on or no dashboard is connected. Each slot is sampled into a reused scratch buffer
     * and published (as a copy: the store keeps the reference it gets) only when it changed, or again after
     * {@link KineticCore#GAMEPAD_MONITOR_KEEPALIVE_MS} so the app can tell an idle controller from a silent robot. The type
     * topic is written only when it changes. A failure in one slot never stops the other.
     */
    void gamepadMonitorTick(long nowMs) {
        double hz = 0;
        boolean wasOn, lapsed = false;
        synchronized (core.monitorLock) {
            if (monitorLeases.isEmpty() && !monitorOn) return; // the usual case: no iterator every 20 ms all match long
            Iterator<Map.Entry<WsClient, double[]>> it = monitorLeases.entrySet().iterator();
            while (it.hasNext()) {
                Map.Entry<WsClient, double[]> e = it.next();
                if (e.getKey().isClosed()) {
                    it.remove();
                } else if (nowMs - (long) e.getValue()[1] > KineticCore.GAMEPAD_MONITOR_LEASE_MS) {
                    it.remove();
                    lapsed = true;
                } else {
                    hz = Math.max(hz, e.getValue()[0]);
                }
            }
            wasOn = monitorOn;
            monitorOn = hz > 0;
        }
        if (hz <= 0) {
            if (wasOn) {
                // a lapse (the app went away without turning it off) stays at info; a page closing it is debug
                if (lapsed) core.logInternal("info", "Gamepad monitor off: the app stopped renewing it");
                else core.logInternal("debug", "Gamepad monitor off");
            }
            return;
        }
        if (!wasOn) {
            core.logInternal("debug", "Gamepad monitor on at " + Math.round(hz) + " Hz");
            monitorTicks = 0;
            padHasLast[0] = false;
            padHasLast[1] = false;
        }
        long every = Math.max(1, Math.round(50 / hz));
        long tick = monitorTicks++;
        if (tick % every != 0) return;
        GamepadSource src = core.gamepadSource;
        if (src == null || core.competition.off || !core.isDashboardConnected()) return;
        for (int i = 0; i < 2; i++) {
            try {
                samplePad(src, i, nowMs);
            } catch (Throwable t) {
                monitorFail("gamepadMonitor(slot " + (i + 1) + ")", t);
            }
        }
    }

    private void samplePad(GamepadSource src, int i, long nowMs) {
        int slot = i + 1;
        double[] scratch = padScratch[i];
        GamepadSnapshot.clear(scratch);
        String type = src.sample(slot, scratch);
        if (type == null) return; // no data for this slot
        scratch[GamepadSnapshot.VERSION_INDEX] = GamepadSnapshot.VERSION;
        boolean injected;
        GamepadInjector.Slot s = core.gamepads.slots[i];
        synchronized (s) {
            injected = s.enabled;
        }
        GamepadSnapshot.setFlag(scratch, GamepadSnapshot.FLAG_INJECTED, injected);

        String name = GamepadSnapshot.topic(slot);
        Topic t = padTopics[i];
        if (t == null || core.store.get(name) != t) {
            t = core.store.define(name, Topic.DOUBLE_ARR, null, false, Collections.unmodifiableMap(Json.obj(
                    "role", GamepadSnapshot.ROLE, "group", "gamepad" + slot)), null);
            padTopics[i] = t;
            padHasLast[i] = false;
        }
        if (!padHasLast[i]) {
            // the first sample after the monitor (re)starts always goes out, even when it equals the store's last value
            System.arraycopy(scratch, 0, padLast[i], 0, GamepadSnapshot.LENGTH);
            padHasLast[i] = true;
            padSentMs[i] = nowMs;
            synchronized (t) {
                t.value = null;
                core.store.setValue(t, scratch.clone(), KineticCore.now());
            }
        } else if (!Arrays.equals(scratch, padLast[i])) {
            System.arraycopy(scratch, 0, padLast[i], 0, GamepadSnapshot.LENGTH);
            padSentMs[i] = nowMs;
            core.store.setValue(t, scratch.clone(), KineticCore.now());
        } else if (nowMs - padSentMs[i] >= KineticCore.GAMEPAD_MONITOR_KEEPALIVE_MS) {
            padSentMs[i] = nowMs;
            synchronized (t) {
                t.value = null; // an equal value is otherwise skipped; sent again so the app sees the robot is live
                core.store.setValue(t, scratch.clone(), KineticCore.now());
            }
        }

        String typeName = GamepadSnapshot.typeTopic(slot);
        Topic tt = padTypeTopics[i];
        if (tt == null || core.store.get(typeName) != tt) {
            tt = core.store.define(typeName, Topic.STRING, null, false, Collections.unmodifiableMap(Json.obj(
                    "role", GamepadSnapshot.TYPE_ROLE, "group", "gamepad" + slot)), null);
            padTypeTopics[i] = tt;
            padType[i] = null;
        }
        if (!type.equals(padType[i])) {
            padType[i] = type;
            core.store.setValue(tt, type, KineticCore.now());
        }
    }

    /** Logs a gamepad monitor failure: the first one per key, then at most one "(repeated N times)" line every 10 s. */
    void monitorFail(String key, Throwable t) {
        try {
            long now = KineticCore.monoMs();
            long[] st = monitorFails.get(key);
            if (st == null) {
                monitorFails.put(key, new long[]{0, now});
                core.logInternal("error", key + " failed: " + t);
                return;
            }
            long repeated = -1;
            synchronized (st) {
                st[0]++;
                if (now - st[1] >= 10000) {
                    repeated = st[0];
                    st[0] = 0;
                    st[1] = now;
                }
            }
            if (repeated > 0) core.logInternal("error", key + " failed again (repeated " + repeated + " times): " + t);
        } catch (Throwable ignored) {
            // never stop the gamepad thread
        }
    }
}
