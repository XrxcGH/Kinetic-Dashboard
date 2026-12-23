// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.LinkedHashMap;
import java.util.Map;

/** The hardware monitor: merges what the clients asked for, and reads the devices and hubs at that rate. */
final class HardwareMonitorLoop {
    private static final double HW_DEFAULT_HZ = 5;
    /** Hub passes run at most this often (Hz); see {@link #hubEvery(double)}. */
    static final double HUB_MAX_HZ = 2;
    /** Every this-many hub passes is a slow one (5 V rail, bus currents, temperature, status flags). */
    static final int HUB_SLOW_EVERY = 4;

    private final KineticCore core;
    private volatile boolean hwEnabled;
    private volatile double hwHz = HW_DEFAULT_HZ;
    /** hwMonitor scope "hubs": only the hub readings (HubMonitor), no per-device reads. Reset whenever the monitor stops. */
    private volatile boolean hwHubsOnly;
    /** Each client's request {hz, 1 = hubs only}, merged into the three fields above. Guarded by core.monitorLock. */
    final Map<WsClient, double[]> hwRequests = new LinkedHashMap<WsClient, double[]>();
    // Kinetic/MonitorMs: pass durations since the last publish (monitor thread only)
    private boolean monitorMsStarted;
    private long monitorMsSince;
    private long monitorMsSumNanos;
    private int monitorMsPasses;

    HardwareMonitorLoop(KineticCore core) {
        this.core = core;
    }

    void handleHwMonitor(Map<String, Object> m) {
        handleHwMonitor(null, m);
    }

    /**
     * The app's HwMonitorCmd: sets or ends this client's request (c may be null in tests). The monitor runs while any
     * client asks for it: "all" beats "hubs", and the highest rate wins. A request ends with its client's connection.
     */
    void handleHwMonitor(WsClient c, Map<String, Object> m) {
        HardwareMonitor mon = core.hardwareMonitor;
        if (mon == null) throw new IllegalStateException("The hardware monitor is not available");
        boolean en = Json.bool(m, "enabled", false);
        Double hz = Json.num(m, "hz");
        Object sc = m.get("scope");
        boolean hubsOnly;
        if (sc == null || "all".equals(sc)) {
            hubsOnly = false;
        } else if ("hubs".equals(sc)) {
            hubsOnly = true;
        } else {
            throw new IllegalArgumentException("hwMonitor scope must be \"all\" or \"hubs\", not \"" + sc + "\"");
        }
        if (hubsOnly && en && !(mon instanceof HubMonitor)) {
            throw new IllegalStateException("This robot cannot read its hubs (hwMonitor scope \"hubs\")");
        }
        synchronized (core.monitorLock) {
            if (!en) {
                hwRequests.remove(c);
            } else if (c == null || !c.isClosed()) { // a closed client's onClientClosed may have run already
                double[] had = hwRequests.get(c);
                double rate = hz != null ? Math.max(1, Math.min(20, hz)) : had != null ? had[0] : HW_DEFAULT_HZ;
                hwRequests.put(c, new double[]{rate, hubsOnly ? 1 : 0});
            }
            mergeHwRequests();
        }
    }

    /** Sets what the monitor does from every client's request. The caller holds monitorLock. */
    void mergeHwRequests() {
        HardwareMonitor mon = core.hardwareMonitor;
        boolean en = !hwRequests.isEmpty();
        boolean hubsOnly = en; // the scope never outlives the monitor
        double hz = 0;
        for (double[] r : hwRequests.values()) {
            hz = Math.max(hz, r[0]);
            if (r[1] == 0) hubsOnly = false;
        }
        if (en) hwHz = hz;
        if (en != hwEnabled || hubsOnly != hwHubsOnly) {
            String what;
            if (!en) what = "off";
            else if (hubsOnly) what = "on at " + hwHz + " Hz: the hubs only (at most " + (int) HUB_MAX_HZ + " Hz)";
            else if (mon instanceof HubMonitor) what = "on at " + hwHz + " Hz: all devices, and the hubs at most "
                    + (int) HUB_MAX_HZ + " Hz";
            else what = "on at " + hwHz + " Hz: all devices";
            core.logInternal("debug", "Hardware monitor " + what);
        }
        hwHubsOnly = hubsOnly;
        hwEnabled = en;
    }

    /** The hardware monitor's merged rate, or 0 while no client asks for it (tests). */
    double hwMonitorHz() {
        return hwEnabled ? hwHz : 0;
    }

    /** True while the app's hardware monitor asked for the hubs only (tests). */
    boolean hwHubsOnly() {
        return hwHubsOnly;
    }

    /** The hub pass runs on every n-th monitor tick: ceil(hz / 2), so hubs are read at most twice a second. */
    static long hubEvery(double hz) {
        long n = (long) Math.ceil(hz / HUB_MAX_HZ);
        return n < 1 ? 1 : n;
    }

    void hwMonitorLoop(int gen) {
        long tick = 0;
        while (core.running && gen == core.generation) {
            long sleep = 200;
            if (hwEnabled && core.clientCount() > 0) {
                double hz = hwHz;
                try {
                    monitorPass(tick, System.nanoTime());
                } catch (Throwable t) {
                    // per-device errors are handled by the monitor; ignore the rest
                }
                tick++;
                sleep = (long) (1000 / hz);
            } else {
                tick = 0; // the next start reads the hubs (slow readings included) on its first pass
            }
            try {
                Thread.sleep(sleep);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    /**
     * One hardware monitor tick ({@code tick} counts from 0 since the monitor started): the per-device sample unless the
     * scope is "hubs" (motor current only at 5 Hz or slower), and on every {@link #hubEvery}-th tick the hub pass, slow on
     * every 4th hub pass. The pass is timed and {@code Kinetic/MonitorMs} (the mean pass, ms) published at most once a
     * second; {@code nowNanos} is the tick's System.nanoTime, used for that rate limit only.
     */
    void monitorPass(long tick, long nowNanos) {
        HardwareMonitor mon = core.hardwareMonitor;
        if (mon == null || core.competition.off) return; // no hub or device read while the server winds down
        double hz = hwHz;
        long t0 = System.nanoTime();
        if (!hwHubsOnly) {
            try {
                mon.sample(core, hz <= 5);
            } catch (Throwable t) {
                // per-device errors are handled by the monitor
            }
        }
        if (mon instanceof HubMonitor) {
            long every = hubEvery(hz);
            if (tick % every == 0) {
                boolean slow = (tick / every) % HUB_SLOW_EVERY == 0;
                try {
                    ((HubMonitor) mon).sampleHubs(core, slow);
                } catch (Throwable t) {
                    // per-hub errors are handled by the monitor
                }
            }
        }
        long dt = System.nanoTime() - t0;
        monitorMsSumNanos += dt;
        monitorMsPasses++;
        if (monitorMsStarted && nowNanos - monitorMsSince < 1000000000L) return;
        double ms = monitorMsSumNanos / (double) monitorMsPasses / 1e6;
        monitorMsStarted = true;
        monitorMsSince = nowNanos;
        monitorMsSumNanos = 0;
        monitorMsPasses = 0;
        core.readings.putMeta("Kinetic/MonitorMs", Topic.DOUBLE, null, KineticCore.round3(ms), RobotReadings.MS_META);
    }
}
