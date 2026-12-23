// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** The core's own readings of the robot: battery rules, hub warnings, heap, and OpMode loop times. */
final class RobotReadings {
    static final Map<String, Object> MS_META = Collections.unmodifiableMap(Json.obj("units", "ms"));
    private static final Map<String, Object> MB_META = Collections.unmodifiableMap(Json.obj("units", "MB"));
    private static final Map<String, Object> HZ_META = Collections.unmodifiableMap(Json.obj("units", "Hz"));
    static final String LOOP_MS = "Robot/LoopMs";
    /** How long the core leaves Robot/LoopMs to robot code after it saw robot code write it (as LoopTimer's code hold). */
    static final long LOOP_MS_CODE_HOLD_NANOS = LoopTimer.CODE_HOLD_NANOS;
    private static final Map<String, Object> LOOP_MS_META = Collections.unmodifiableMap(Json.obj(
            "role", com.kinetic.KineticRoles.LOOP_TIME, "units", "ms"));
    private static final Map<String, Object> HUB_WARNINGS_META = Collections.unmodifiableMap(Json.obj(
            "role", com.kinetic.KineticRoles.HUB_WARNINGS));

    private final KineticCore core;
    /** When robot code last published "Robot/Battery" itself (Kinetic.battery). */
    private volatile long batteryFromCodeNanos;
    private volatile boolean batteryFromCodeSeen;
    private volatile boolean batteryNeeded;
    // Robot/Loop*: one timer for Kinetic.loop() and telemetry.update(), guarded by itself
    private final LoopTimer loopTimer = new LoopTimer();
    /** Robot/LoopMs written by robot code itself (an older guide's snippet): the core then skips it. Guarded by loopTimer. */
    private final CodeWriterWatch loopMsWatch = new CodeWriterWatch(LOOP_MS_CODE_HOLD_NANOS);

    RobotReadings(KineticCore core) {
        this.core = core;
    }

    /** See {@link KineticCore#noteBatteryFromCode}. */
    void noteBatteryFromCode() {
        batteryFromCodeNanos = System.nanoTime();
        batteryFromCodeSeen = true;
    }

    /** See {@link KineticCore#batteryFromCodeWithin}. */
    boolean batteryFromCodeWithin(long ms) {
        return batteryFromCodeSeen && System.nanoTime() - batteryFromCodeNanos < ms * 1000000L;
    }

    /** See {@link KineticCore#needBattery}. */
    void needBattery() {
        batteryNeeded = true;
    }

    /** See {@link KineticCore#batteryReadAllowed}. */
    boolean batteryReadAllowed() {
        return !core.competition.off && (batteryNeeded || diagPollAllowed()) && !batteryFromCodeWithin(3000);
    }

    void putMeta(String name, String type, String kind, Object value, Map<String, Object> meta) {
        Topic t = core.store.get(name);
        if (t == null || !type.equals(t.type) || (meta != null && !TopicStore.metaEquals(meta, t.meta))) {
            t = core.store.define(name, type, t == null ? kind : null, false, meta, null);
        }
        if (value instanceof Double) core.store.setDouble(t, ((Double) value).doubleValue(), KineticCore.now());
        else core.store.setValue(t, value, KineticCore.now());
    }

    /** See {@link KineticCore#diagPollAllowed}. */
    boolean diagPollAllowed() {
        return core.running && !core.competition.off && core.clientCount() > 0;
    }

    /** See {@link KineticCore#publishHubWarnings}. */
    void publishHubWarnings(List<String> warnings) {
        if (warnings == null || !diagPollAllowed()) return;
        try {
            List<String> out = new ArrayList<String>(warnings.size());
            for (String w : warnings) {
                if (w != null && !out.contains(w)) out.add(w);
            }
            putMeta("Robot/HubWarnings", Topic.STRING_ARR, null, out.toArray(new String[0]), HUB_WARNINGS_META);
        } catch (Throwable t) {
            // never throw into the caller's thread
        }
    }

    /** See {@link KineticCore#publishHeap}. */
    void publishHeap() {
        if (!diagPollAllowed()) return;
        try {
            Runtime rt = Runtime.getRuntime();
            double mb = 1024.0 * 1024.0;
            putMeta("Robot/HeapUsedMB", Topic.DOUBLE, null,
                    Math.round((rt.totalMemory() - rt.freeMemory()) / mb * 10) / 10.0, MB_META);
            long max = rt.maxMemory();
            if (max > 0 && max != Long.MAX_VALUE) {
                putMeta("Robot/HeapMaxMB", Topic.DOUBLE, null, Math.round(max / mb * 10) / 10.0, MB_META);
            }
        } catch (Throwable t) {
            // never throw into the caller's thread
        }
    }

    /** See {@link KineticCore#loopTick}. */
    void loopTick(long nowNanos, int source) {
        if (core.competition.off || !core.running) return;
        try {
            String st = core.opMode.opState;
            if (!"RUNNING".equals(st) && !"INIT".equals(st)) return;
            double mean, p95, max, hz;
            synchronized (loopTimer) {
                if (!loopTimer.tick(nowNanos, source) || !loopTimer.due(nowNanos)) return;
                mean = loopTimer.meanMs();
                p95 = loopTimer.p95Ms();
                max = loopTimer.maxMs();
                hz = loopTimer.hz();
                loopTimer.nextWindow(nowNanos);
                if (!loopMsWatch.codeHolds(core.store.get(LOOP_MS), nowNanos)) {
                    putMeta(LOOP_MS, Topic.DOUBLE, null, KineticCore.round3(mean), LOOP_MS_META);
                    loopMsWatch.ownWrite(core.store.get(LOOP_MS));
                }
            }
            putMeta("Robot/LoopMsP95", Topic.DOUBLE, null, KineticCore.round3(p95), MS_META);
            putMeta("Robot/LoopMsMax", Topic.DOUBLE, null, KineticCore.round3(max), MS_META);
            putMeta("Robot/LoopHz", Topic.DOUBLE, null, Math.round(hz * 10) / 10.0, HZ_META);
        } catch (Throwable t) {
            // never throw into robot code
        }
    }

    void resetLoopTimer() {
        synchronized (loopTimer) {
            loopTimer.reset();
            loopMsWatch.reset(core.store.get(LOOP_MS));
        }
    }
}
