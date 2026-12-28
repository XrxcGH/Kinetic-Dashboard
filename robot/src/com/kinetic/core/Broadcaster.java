// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Every server-to-client message, in order: the queue, the 50 Hz send loop, a new client's sync, and the last telemetry
 * snapshot. Other threads only add to the queue or set a dirty flag; the broadcaster thread does the rest.
 */
final class Broadcaster {
    private final KineticCore core;
    final ConcurrentLinkedQueue<Out> outbox = new ConcurrentLinkedQueue<Out>();
    final CopyOnWriteArrayList<Runnable> cycleHooks = new CopyOnWriteArrayList<Runnable>();
    private volatile String telemetryJson;
    private volatile boolean telemetryDirty;
    volatile boolean tunablesDirty;
    private double lastTelemetrySent = -1e9;

    Broadcaster(KineticCore core) {
        this.core = core;
    }

    static final class Out {
        final WsClient target; // null = all synced clients
        final String json;
        final boolean droppable;
        final int sync; // 0 = message, 1 = initial sync
        final long logSeq; // the line's number in logRing; 0 = not a log line kept in the ring

        Out(WsClient target, String json, boolean droppable, int sync) {
            this(target, json, droppable, sync, 0);
        }

        Out(WsClient target, String json, boolean droppable, int sync, long logSeq) {
            this.target = target;
            this.json = json;
            this.droppable = droppable;
            this.sync = sync;
            this.logSeq = logSeq;
        }
    }

    /** See {@link KineticCore#publishTelemetry}. */
    void publishTelemetry(String opMode, List<String[]> items, List<Object[]> captions) {
        if (core.competition.off) return; // competition mode
        try {
            List<Object> its = new ArrayList<Object>(items.size());
            for (String[] it : items) {
                if (it[0] != null) its.add(Json.obj("k", it[0], "v", it[1] == null ? "" : it[1]));
                else its.add(Json.obj("v", it[1] == null ? "" : it[1]));
            }
            telemetryJson = Json.write(Json.obj("t", "telemetry", "ts", KineticCore.round3(KineticCore.now()),
                    "opMode", opMode, "items", its));
            telemetryDirty = true;
            if (captions != null) {
                for (Object[] c : captions) {
                    String cap = c[0] == null ? "" : ((String) c[0]).trim();
                    if (cap.isEmpty()) continue;
                    String name = "Telemetry/" + cap.replace('/', KineticCore.DIVISION_SLASH);
                    Object raw = c[1];
                    if (raw instanceof Number) {
                        core.store.put(name, Topic.DOUBLE, "telemetry", ((Number) raw).doubleValue());
                    } else if (raw instanceof Boolean) {
                        core.store.put(name, Topic.BOOLEAN, "telemetry", raw);
                    } else {
                        core.store.put(name, Topic.STRING, "telemetry", raw == null ? "" : String.valueOf(raw));
                    }
                }
            }
        } catch (Throwable t) {
            // never throw into robot code
        }
    }

    void broadcast(String json, boolean droppable) {
        if (core.running) outbox.add(new Out(null, json, droppable, 0));
    }

    void sendTo(WsClient c, String json) {
        outbox.add(new Out(c, json, false, 0));
    }

    private String tunablesJson() {
        Map<String, Object> m = Json.obj("t", "tunables");
        m.putAll(core.tunables.manifestJson());
        return Json.write(m);
    }

    void broadcastLoop(int gen) {
        long lastTunablePoll = -1000, lastPing = -5000; // both are due in the first cycle
        boolean errorLogged = false;
        while (core.running && gen == core.generation) {
            long t0 = KineticCore.monoMs();
            for (Runnable h : cycleHooks) {
                try {
                    h.run();
                } catch (Throwable ignored) {
                    // a hook never stops the broadcaster
                }
            }
            try {
                tick();
                core.connections.connectionLogTick(t0);
                if (t0 - lastTunablePoll >= 1000) {
                    lastTunablePoll = t0;
                    String clock = core.hello.clockMovedJson();
                    if (clock != null) sendAll(clock, false);
                    List<String> changed = core.tunables.pollChanged();
                    if (changed != null) {
                        for (String id : changed) core.onTunableChanged(id, core.tunables.get(id));
                    }
                }
                if (t0 - lastPing >= 5000) {
                    lastPing = t0;
                    byte[] ping = WsCodec.encode(WsCodec.OP_PING, new byte[0], true, null);
                    for (WsClient c : core.connections.clients) {
                        if (c.isClosed()) {
                            core.connections.clients.remove(c);
                        } else if (t0 - c.lastReceiveMs > 30000) {
                            core.logInternal("warn", "Dashboard " + c.remote + " stopped answering; disconnecting it");
                            c.close();
                        } else {
                            c.sendFrame(ping);
                        }
                    }
                }
            } catch (Throwable t) {
                if (!errorLogged) {
                    errorLogged = true;
                    core.logInternal("error", "Broadcaster error: " + t);
                }
            }
            long sleep = 20 - (KineticCore.monoMs() - t0);
            if (sleep > 0) {
                try {
                    Thread.sleep(sleep);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }
    }

    private void tick() {
        // 1. queued messages and syncs, in order
        Out o;
        while ((o = outbox.poll()) != null) {
            if (o.sync != 0) {
                doSync(o.target, true);
            } else if (o.target != null) {
                o.target.send(o.json, o.droppable);
            } else {
                for (WsClient c : core.connections.clients) {
                    // a log line the client's sync already replayed from the ring is not sent again
                    if (c.synced && (o.logSeq == 0 || o.logSeq > c.logFloor)) c.send(o.json, o.droppable);
                }
            }
        }
        for (WsClient c : core.connections.clients) {
            if (c.synced && c.syncAsked.getAndSet(false)) doSync(c, false);
        }
        // 2. topic declarations
        List<Topic> ann = core.store.drainAnnouncements();
        if (ann != null) sendAll(Json.write(Json.obj("t", "announce", "topics", ann)), false);
        List<String> unann = core.store.drainUnannouncements();
        if (unann != null) sendAll(Json.write(Json.obj("t", "unannounce", "names", unann)), false);
        if (tunablesDirty) {
            tunablesDirty = false;
            sendAll(tunablesJson(), false);
        }
        // 3. telemetry at most 25 Hz
        double now = KineticCore.now();
        if (telemetryDirty && now - lastTelemetrySent >= 40) {
            telemetryDirty = false;
            lastTelemetrySent = now;
            String tj = telemetryJson;
            if (tj != null) sendAll(tj, true);
        }
        // 4. values
        TopicStore.Batch b = core.store.drainValues();
        if (!b.isEmpty()) {
            for (WsClient c : core.connections.clients) {
                if (c.synced) c.offerValues(b);
            }
        }
    }

    private void sendAll(String json, boolean droppable) {
        for (WsClient c : core.connections.clients) {
            if (c.synced) c.send(json, droppable);
        }
    }

    private void doSync(WsClient c, boolean initial) {
        if (c.isClosed()) return;
        // an empty list may be from before the configuration loaded: read it again (a sync is rare and never in a match)
        List<DeviceInfo> known = core.deviceList.devices;
        if ((known == null || known.isEmpty()) && core.deviceProvider != null) core.deviceList.refreshDevicesQuiet();
        c.send(core.hello.helloJson(), false);
        c.send(core.opMode.opModesJson(), false);
        c.send(core.opMode.opModeStateJson(), false);
        c.send(Json.write(Json.obj("t", "topics", "topics", core.store.all())), false);
        c.send(Json.write(Json.obj("t", "values", "ts", KineticCore.round3(KineticCore.now()),
                "v", core.store.allValues())), false);
        c.send(tunablesJson(), false);
        c.send(core.deviceList.devicesJson(), false);
        String tj = telemetryJson;
        if (tj != null) c.send(tj, false);
        c.send(core.gamepads.gamepadStatusJson(), false);
        if (initial) {
            List<String> logs;
            synchronized (core.robotLog.logRing) {
                logs = new ArrayList<String>(core.robotLog.logRing);
                c.logFloor = core.robotLog.logSeq;
            }
            for (String l : logs) c.send(l, true);
        }
        c.firstSyncDone();
    }
}
