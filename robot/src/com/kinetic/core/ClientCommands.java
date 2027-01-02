// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The app's commands: each message is dispatched, checked, and answered. The connection's own thread calls this and
 * reads the next message (a STOP, say) only afterward, so nothing here waits for the disk: a command that writes a file
 * is checked here, written on the disk thread ({@link Io#onDisk}), and answered from there, once the file is written.
 */
final class ClientCommands {
    /** At most this many commands of one client wait for a file to be written; the next ones are refused. */
    static final int MAX_WAITING = 1000;
    static final String BUSY = "The robot is still saving, so it did not take this one. Try again in a moment";

    private final KineticCore core;

    ClientCommands(KineticCore core) {
        this.core = core;
    }

    /** One value, and one device command, at a time. Two locks, so that no slow value holds up STOP ALL. */
    private final Object valueOrder = new Object(), deviceOrder = new Object();

    private void requireLiveTuning() {
        if (!core.liveTuning) throw new IllegalStateException("Live tuning is locked by the robot code");
    }

    @SuppressWarnings("unchecked")
    void onClientMessage(final WsClient c, String text) {
        final Map<String, Object> m;
        try {
            m = Json.parseObject(text);
        } catch (Exception e) {
            core.logInternal("warn", "Bad message from " + c.remote + ": " + e.getMessage());
            return;
        }
        final String t = Json.str(m, "t");
        final Object req = m.get("req");
        try {
            if ("ping".equals(t)) {
                Object id = m.get("id");
                core.broadcaster.sendTo(c, Json.write(Json.obj("t", "pong", "id", id == null ? 0 : id,
                        "ts", KineticCore.round3(KineticCore.now()))));
            } else if ("sync".equals(t)) {
                c.syncAsked.set(true);
                reply(c, req, null, null);
            } else if ("set".equals(t)) {
                final String name = Json.str(m, "name");
                Topic topic = name == null ? null : core.store.get(name);
                ordered(c, "set/" + name, StopOrder.stops(m.get("value"), name, topic == null ? null : topic.meta), m,
                        new Runnable() {
                            @Override
                            public void run() {
                                handleSet(m);
                            }
                        });
                reply(c, req, null, null);
            } else if ("competition".equals(t)) {
                if (!Json.bool(m, "enabled", false)) {
                    throw new IllegalArgumentException("Competition mode can be turned off only on the robot: the Driver"
                            + " Station OpMode \"Kinetic Competition Mode\", or delete the flag file");
                }
                competitionFlag.put(true, c, req);
            } else if ("tune".equals(t)) {
                requireLiveTuning();
                final String id = Json.str(m, "id");
                if (id == null) throw new IllegalArgumentException("tune needs an id");
                ordered(c, "tune/" + id, StopOrder.stops(m.get("value"), id, core.tunables.fieldJson(id)), m,
                        new Runnable() {
                            @Override
                            public void run() {
                                core.tunables.write(id, m.get("value"));
                            }
                        });
                core.tunables.tell(id);
                reply(c, req, null, core.tunables.fieldJson(id));
            } else if ("tuneSave".equals(t)) {
                requireLiveTuning();
                Tunables.Written w = written(c, t, req);
                try {
                    core.tunables.saveThen(stringList(m.get("ids")), w);
                } catch (Throwable e) {
                    w.done(null, e);
                }
            } else if ("tuneRevert".equals(t)) {
                requireLiveTuning();
                core.opMode.refuseLateValue(m);
                Tunables.Written w = written(c, t, req);
                try {
                    List<String> ids = stringList(m.get("ids")), changed;
                    synchronized (valueOrder) {
                        core.stopOrder.refuseOlderTune(c, m, "The value", ids);
                        changed = core.tunables.revertThen(ids, w);
                    }
                    for (String id : changed) core.tunables.tell(id);
                } catch (Throwable e) {
                    w.done(null, e);
                }
            } else if ("opmode".equals(t)) {
                reply(c, req, null, core.opMode.handleOpMode(c, m));
            } else if ("gamepad".equals(t)) {
                core.gamepads.handleGamepad(c, m, req != null);
                reply(c, req, null, null);
            } else if ("hwMonitor".equals(t)) {
                core.hwMonitor.handleHwMonitor(c, m);
                reply(c, req, null, null);
            } else if ("gamepadMonitor".equals(t)) {
                core.padMonitor.handleGamepadMonitor(c, m, KineticCore.monoMs());
                reply(c, req, null, null);
            } else if ("hwSet".equals(t)) {
                String msg = handleHwSet(c, m);
                reply(c, req, null, msg == null ? null : Json.obj("msg", msg));
            } else if ("layoutPut".equals(t)) {
                if (core.storageDir == null) throw new IOException("Kinetic has no storage folder");
                if (!m.containsKey("layout")) throw new IllegalArgumentException("layoutPut needs a layout");
                layout.put(Json.write(m.get("layout")), c, req);
            } else if (TuningTests.TEST_COMMANDS.contains(t)) {
                Object data = core.tests.handleTest(c, t, m);
                reply(c, req, null, data);
            } else if ("simFault".equals(t) || "simDrag".equals(t)) {
                reply(c, req, null, handleSim(t, m));
            } else if ("serverConfig".equals(t)) {
                serverConfig.put(checkServerConfig(m), c, req);
            } else {
                throw new IllegalArgumentException("Unknown command '" + t + "'");
            }
        } catch (Throwable e) {
            fail(c, t, req, e);
        }
    }

    /**
     * Applies a value. One that stops something is never refused for its time; any other is refused when it arrives
     * late, or when the app sent it before a stop of the same value that is already here. One at a time, so that no stop
     * comes between the check and the write. {@code apply} must not call robot code: a stop would wait for it.
     */
    private void ordered(WsClient c, String key, boolean stop, Map<String, Object> m, Runnable apply) {
        synchronized (valueOrder) {
            if (!stop) {
                core.opMode.refuseLateValue(m);
                core.stopOrder.refuseOlder(c, m, "The value", key);
            }
            apply.run();
            if (stop) core.stopOrder.stopped(c, m, key);
        }
    }

    private void fail(WsClient c, String t, Object req, Throwable e) {
        String err = RobotLog.shorten(e.getMessage() != null ? e.getMessage() : e.toString(), 2000);
        if (req != null) reply(c, req, err, null);
        else core.logInternal("warn", "Command '" + RobotLog.shorten(String.valueOf(t), 100) + "' failed: " + err);
    }

    /** Counts one more command of the client that waits for a file; throws when there are too many. */
    private static void startWaiting(WsClient c) {
        if (c.waitingCommands.incrementAndGet() <= MAX_WAITING) return;
        c.waitingCommands.decrementAndGet();
        throw new IllegalStateException(BUSY);
    }

    /** Answers a save or revert once it is on the disk, or was refused. */
    private Tunables.Written written(final WsClient c, final String t, final Object req) {
        startWaiting(c);
        return new Tunables.Written() {
            @Override
            public void done(List<String> ids, Throwable error) {
                c.waitingCommands.decrementAndGet();
                if (error != null) fail(c, t, req, error);
                else reply(c, req, null, Json.obj("ids", ids));
            }
        };
    }

    private void reply(WsClient c, Object req, String error, Object data) {
        if (req == null) return;
        Map<String, Object> r = Json.obj("t", "result", "re", req, "ok", error == null);
        if (error != null) r.put("error", error);
        if (data != null) r.put("data", data);
        core.broadcaster.sendTo(c, Json.write(r));
    }

    @SuppressWarnings("unchecked")
    private static List<String> stringList(Object o) {
        if (!(o instanceof List)) return null;
        List<String> out = new ArrayList<String>();
        for (Object x : (List<Object>) o) out.add(String.valueOf(x));
        return out;
    }

    @SuppressWarnings("unchecked")
    private void handleSet(Map<String, Object> m) {
        String name = Json.str(m, "name");
        if (name == null) throw new IllegalArgumentException("set needs a topic name");
        Topic t = core.store.get(name);
        if (t == null) throw new IllegalArgumentException("Unknown topic '" + name + "'");
        if (!t.writable) throw new IllegalArgumentException("Topic '" + name + "' is read-only");
        if (core.competition.off) throw new IllegalStateException("Kinetic competition mode is on");
        requireLiveTuning();
        Object v = m.get("value");
        Object conv;
        String type = t.type;
        if (Topic.DOUBLE.equals(type)) {
            if (!(v instanceof Number)) throw new IllegalArgumentException(name + " needs a number");
            double d = ((Number) v).doubleValue();
            Map<String, Object> meta = t.meta;
            if (meta != null && "number".equals(t.kind)) {
                Object lo = meta.get("min"), hi = meta.get("max");
                double min = lo instanceof Number ? ((Number) lo).doubleValue() : Double.NEGATIVE_INFINITY;
                double max = hi instanceof Number ? ((Number) hi).doubleValue() : Double.POSITIVE_INFINITY;
                if (d < min || d > max) {
                    String rule = TunableRules.ruleText(lo instanceof Number, min, hi instanceof Number, max);
                    throw new IllegalArgumentException(name + " must be " + rule + ", not " + TunableRules.fmt(d));
                }
            }
            conv = d;
        } else if (Topic.BOOLEAN.equals(type)) {
            if (!(v instanceof Boolean)) throw new IllegalArgumentException(name + " needs true or false");
            conv = v;
        } else if (Topic.STRING.equals(type)) {
            if (v == null) throw new IllegalArgumentException(name + " needs a string");
            conv = String.valueOf(v);
            Map<String, Object> meta = t.meta;
            Object opts = meta == null ? null : meta.get("options");
            if ("chooser".equals(t.kind) && opts instanceof String[]) {
                boolean found = false;
                for (String s : (String[]) opts) if (s.equals(conv)) found = true;
                if (!found) throw new IllegalArgumentException("'" + conv + "' is not an option of " + name);
            }
        } else if (Topic.DOUBLE_ARR.equals(type)) {
            if (!(v instanceof List)) throw new IllegalArgumentException(name + " needs an array of numbers");
            List<Object> l = (List<Object>) v;
            double[] a = new double[l.size()];
            for (int i = 0; i < a.length; i++) {
                if (!(l.get(i) instanceof Number)) throw new IllegalArgumentException(name + " needs numbers");
                a[i] = ((Number) l.get(i)).doubleValue();
            }
            conv = a;
        } else if (Topic.STRING_ARR.equals(type)) {
            if (!(v instanceof List)) throw new IllegalArgumentException(name + " needs an array of strings");
            List<Object> l = (List<Object>) v;
            String[] a = new String[l.size()];
            for (int i = 0; i < a.length; i++) a[i] = String.valueOf(l.get(i));
            conv = a;
        } else if (Topic.BOOLEAN_ARR.equals(type)) {
            if (!(v instanceof List)) throw new IllegalArgumentException(name + " needs an array of booleans");
            List<Object> l = (List<Object>) v;
            boolean[] a = new boolean[l.size()];
            for (int i = 0; i < a.length; i++) a[i] = Boolean.TRUE.equals(l.get(i));
            conv = a;
        } else {
            conv = new Json.Raw(Json.write(v));
        }
        synchronized (t) {
            t.lastSetByDashboardSeq++;
            t.lastSetByDashboardNanos = System.nanoTime();
            core.store.setValue(t, conv, KineticCore.now());
        }
    }

    /**
     * The app's hwSet command, passed to the Device Tester's {@link HwSetHandler} (which validates the device and the
     * value and queues it for its OpMode thread). Checked here: competition mode (no device command ever, R704), the
     * tester OpMode in INIT or running, a prop, a device name (not for {@code stop}, {@code clearFault}, or
     * {@code currentLimit}), and a value (not for {@code stop} or {@code clearFault}). A command that moves something is
     * also refused when it arrives late ({@link OpModeTracker#refuseLate}).
     */
    private String handleHwSet(WsClient c, Map<String, Object> m) throws Exception {
        if (core.competition.off) {
            throw new IllegalStateException("Competition mode is on: device commands never run during competition"
                    + " (R704)");
        }
        HwSetHandler h = core.hwSetHandler;
        boolean active = KineticCore.DEVICE_TESTER_OPMODE.equals(core.opMode.opName)
                && ("INIT".equals(core.opMode.opState) || "RUNNING".equals(core.opMode.opState));
        if (!active || h == null) {
            throw new IllegalStateException("Device commands are accepted only while the \""
                    + KineticCore.DEVICE_TESTER_OPMODE + "\" OpMode is in INIT or running; select it on the Driver"
                    + " Station or in Kinetic first");
        }
        String name = Json.str(m, "name");
        String prop = Json.str(m, "prop");
        if (prop == null || prop.isEmpty()) {
            throw new IllegalArgumentException("hwSet needs prop: power, position, velocity, stop, currentLimit,"
                    + " clearFault, signCheck, pairNudge, servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch,"
                    + " or snapshot");
        }
        boolean stop = "stop".equals(prop), clear = "clearFault".equals(prop);
        boolean noName = stop || clear || "currentLimit".equals(prop);
        if (!noName && (name == null || name.isEmpty())) {
            throw new IllegalArgumentException("hwSet needs a device name");
        }
        Double v = Json.num(m, "value");
        if (!stop && !clear && v == null) throw new IllegalArgumentException("hwSet " + prop + " needs a value");
        String moves = movement(prop, v);
        synchronized (deviceOrder) {
            if (moves != null) {
                core.opMode.refuseLate(moves, "Try again.", m);
                core.stopOrder.refuseOlder(c, m, moves, "hw", "hw/" + name);
            }
            String done = h.handle(name, prop, v == null ? 0 : v);
            if (stop) core.stopOrder.stopped(c, m, "hw");
            else if (moves == null && ("power".equals(prop) || "velocity".equals(prop) || "pwmEnable".equals(prop))) {
                core.stopOrder.stopped(c, m, "hw/" + name);
            }
            return done;
        }
    }

    /**
     * What a late hwSet would still do, in words, or null when it moves nothing: stop, clearFault, zero power or
     * velocity, PWM off, the current limit, a servo's range marks, and the reads are never refused for being late.
     */
    private static String movement(String prop, Double value) {
        boolean on = value != null && value != 0;
        if ("signCheck".equals(prop)) return "The sign check";
        if ("pairNudge".equals(prop)) return "The pair nudge";
        if ("position".equals(prop)) return "The servo move";
        if ("pwmLow".equals(prop) || "pwmHigh".equals(prop)) return "The PWM range change";
        if ("pwmEnable".equals(prop)) return on ? "Turning PWM on" : null;
        if ("power".equals(prop) || "velocity".equals(prop)) return on ? "The motor command" : null;
        return null;
    }

    /**
     * The app's serverConfig command: the port settings to save in server.json (used when the Robot Controller app next
     * starts). Refused while an OpMode runs.
     */
    ServerConfig checkServerConfig(Map<String, Object> m) throws IOException {
        if ("RUNNING".equals(core.opMode.opState)) {
            throw new IllegalStateException("Stop the OpMode first; the port is saved only while no OpMode runs.");
        }
        if (core.storageDir == null) throw new IOException("Kinetic has no storage folder");
        if (!m.containsKey("port") || !m.containsKey("fallbackPort") || !m.containsKey("nextFtc")) {
            throw new IllegalArgumentException("serverConfig needs port, fallbackPort, and nextFtc");
        }
        ServerConfig cfg = ServerConfig.parse(m);
        cfg.validate();
        return cfg;
    }

    /** Writes the port settings (on the disk thread). Returns the file. */
    File saveServerConfig(ServerConfig cfg, File dir) throws IOException {
        File f = cfg.write(dir);
        core.serverConfigInfo = cfg;
        core.logInternal("info", "Dashboard: saved the server port settings (port " + cfg.port + ", fallback "
                + cfg.fallbackPort + ", NextFTC: " + cfg.nextFtc + ") in " + f.getAbsolutePath()
                + "; restart the Robot Controller app to use them");
        return f;
    }

    /** Who sent a command that writes a file, to answer once it is on the disk; {@code value}: see Newest#small. */
    private static final class Sender {
        final WsClient c;
        final Object req, value;

        Sender(WsClient c, Object req, Object value) {
            this.c = c;
            this.req = req;
            this.value = value;
        }
    }

    /**
     * A file that a command writes whole. Only the newest content waits, so a slow disk cannot fill the memory: it
     * replaces the older ones, and their senders are answered when it is on the disk.
     */
    private abstract class Newest<T> {
        private final String command;
        /** The content is small: a sender whose content was replaced by a different one is told so. */
        private final boolean small;
        private T waiting;
        private List<Sender> senders = new ArrayList<Sender>();

        Newest(String command, boolean small) {
            this.command = command;
            this.small = small;
        }

        /** Writes the file. Returns the data for the answer. */
        abstract Object write(T value) throws Exception;

        /** Runs after the senders were answered. */
        void answered() {
        }

        void start(Runnable r) {
            Io.onDisk(r);
        }

        final void put(T value, WsClient c, Object req) {
            startWaiting(c);
            synchronized (this) {
                boolean queued = waiting != null;
                waiting = value;
                senders.add(new Sender(c, req, small ? value : null));
                if (queued) return;
            }
            start(new Runnable() {
                @Override
                public void run() {
                    writeNewest();
                }
            });
        }

        private void writeNewest() {
            T value;
            List<Sender> from;
            synchronized (this) {
                value = waiting;
                from = senders;
                waiting = null;
                senders = new ArrayList<Sender>();
            }
            Object data = null;
            Throwable error = null;
            try {
                data = write(value);
            } catch (Throwable e) {
                error = e;
            }
            for (Sender s : from) {
                s.c.waitingCommands.decrementAndGet();
                if (error != null) {
                    fail(s.c, command, s.req, error);
                } else if (small && !String.valueOf(s.value).equals(String.valueOf(value))) {
                    fail(s.c, command, s.req, new IOException("Not saved: newer settings came first, and the robot"
                            + " saved those: " + value));
                } else {
                    reply(s.c, s.req, null, data);
                }
            }
            answered();
        }
    }

    private final Newest<String> layout = new Newest<String>("layoutPut", false) {
        @Override
        Object write(String text) throws IOException {
            saveLayout(core.storageDir, text);
            return null;
        }
    };

    private final Newest<ServerConfig> serverConfig = new Newest<ServerConfig>("serverConfig", true) {
        @Override
        Object write(ServerConfig cfg) throws IOException {
            File f = saveServerConfig(cfg, core.storageDir);
            return Json.obj("restartNeeded", true, "file", f.getAbsolutePath());
        }
    };

    private final Newest<Boolean> competitionFlag = new Newest<Boolean>("competition", true) {
        @Override
        void start(Runnable r) {
            Io.daemon("kinetic-competition-flag", r); // its own thread: competition mode does not wait for a save either
        }

        @Override
        Object write(Boolean on) {
            boolean written = core.competition.competitionFlagFile != null
                    && core.competition.writeCompetitionFlagFileOnly();
            core.competition.appWroteFlagFile = written;
            core.logInternal("info", "Dashboard: competition mode on"
                    + (written ? " (flag file " + core.competition.competitionFlagFile + ")" : ""));
            return null;
        }

        @Override
        void answered() {
            core.competition.setCompetitionVote(KineticCore.VOTE_APP, true);
        }
    };

    private void saveLayout(File dir, String layout) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
        File f = new File(dir, KineticCore.LAYOUT_FILE);
        Io.writeSaved(f, layout);
        core.logInternal("info", "Dashboard layout saved on the robot");
    }

    /** simFault and simDrag: simulator only. */
    Object handleSim(String t, Map<String, Object> m) throws Exception {
        if (core.competition.off) throw new IllegalStateException("Kinetic competition mode is on");
        SimHandler h = core.simHandler;
        if (h == null) throw new IllegalStateException(t + " works only in the Kinetic simulator.");
        if ("simFault".equals(t)) {
            if (!h.faults()) throw new IllegalStateException("This simulator has no simulated faults.");
            String flag = Json.str(m, "flag");
            if (flag == null || flag.isEmpty()) throw new IllegalArgumentException("simFault needs a flag");
            Double v = Json.num(m, "value");
            return h.simFault(flag, Json.bool(m, "on", false), v == null ? Double.NaN : v);
        }
        if (!h.drag()) throw new IllegalStateException("This simulator cannot drag mechanisms.");
        String group = Json.str(m, "group");
        if (group == null || group.isEmpty()) throw new IllegalArgumentException("simDrag needs a group");
        Double v = Json.num(m, "value");
        if (v == null || Double.isNaN(v) || Double.isInfinite(v)) {
            throw new IllegalArgumentException("simDrag needs a value");
        }
        return h.simDrag(group, v, Json.bool(m, "done", false));
    }
}
