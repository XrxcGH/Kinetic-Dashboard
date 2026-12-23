// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** The app's commands: each message is dispatched, checked, and answered. */
final class ClientCommands {
    private final KineticCore core;

    ClientCommands(KineticCore core) {
        this.core = core;
    }

    private void requireLiveTuning() {
        if (!core.liveTuning) throw new IllegalStateException("Live tuning is locked by the robot code");
    }

    @SuppressWarnings("unchecked")
    void onClientMessage(WsClient c, String text) {
        Map<String, Object> m;
        try {
            m = Json.parseObject(text);
        } catch (Exception e) {
            core.logInternal("warn", "Bad message from " + c.remote + ": " + e.getMessage());
            return;
        }
        String t = Json.str(m, "t");
        Object req = m.get("req");
        try {
            if ("ping".equals(t)) {
                Object id = m.get("id");
                core.broadcaster.sendTo(c, Json.write(Json.obj("t", "pong", "id", id == null ? 0 : id,
                        "ts", KineticCore.round3(KineticCore.now()))));
            } else if ("sync".equals(t)) {
                core.broadcaster.outbox.add(new Broadcaster.Out(c, null, false, 2));
                reply(c, req, null, null);
            } else if ("set".equals(t)) {
                handleSet(m);
                reply(c, req, null, null);
            } else if ("competition".equals(t)) {
                if (!Json.bool(m, "enabled", false)) {
                    throw new IllegalArgumentException("Competition mode can be turned off only on the robot: the Driver"
                            + " Station OpMode \"Kinetic Competition Mode\", or delete the flag file");
                }
                boolean written = core.competition.competitionFlagFile != null
                        && core.competition.writeCompetitionFlagFileOnly();
                core.competition.appWroteFlagFile = written;
                core.logInternal("info", "Dashboard: competition mode on"
                        + (written ? " (flag file " + core.competition.competitionFlagFile + ")" : ""));
                reply(c, req, null, null);
                core.competition.setCompetitionVote(KineticCore.VOTE_APP, true);
            } else if ("tune".equals(t)) {
                requireLiveTuning();
                String id = Json.str(m, "id");
                if (id == null) throw new IllegalArgumentException("tune needs an id");
                core.tunables.set(id, m.get("value"));
                reply(c, req, null, core.tunables.fieldJson(id));
            } else if ("tuneSave".equals(t)) {
                requireLiveTuning();
                List<String> ids = stringList(m.get("ids"));
                List<String> done = core.tunables.save(ids);
                if (!done.isEmpty()) core.logInternal("info", "Saved tuned values: " + KineticCore.joinList(done));
                reply(c, req, null, Json.obj("ids", done));
            } else if ("tuneRevert".equals(t)) {
                requireLiveTuning();
                List<String> ids = stringList(m.get("ids"));
                List<String> done = core.tunables.revert(ids);
                if (!done.isEmpty()) core.logInternal("info", "Reverted tuned values: " + KineticCore.joinList(done));
                reply(c, req, null, Json.obj("ids", done));
            } else if ("opmode".equals(t)) {
                reply(c, req, null, core.opMode.handleOpMode(m));
            } else if ("gamepad".equals(t)) {
                core.gamepads.handleGamepad(m);
                reply(c, req, null, null);
            } else if ("hwMonitor".equals(t)) {
                core.hwMonitor.handleHwMonitor(c, m);
                reply(c, req, null, null);
            } else if ("gamepadMonitor".equals(t)) {
                core.padMonitor.handleGamepadMonitor(c, m, KineticCore.monoMs());
                reply(c, req, null, null);
            } else if ("hwSet".equals(t)) {
                String msg = handleHwSet(m);
                reply(c, req, null, msg == null ? null : Json.obj("msg", msg));
            } else if ("layoutPut".equals(t)) {
                handleLayoutPut(m);
                reply(c, req, null, null);
            } else if (TuningTests.TEST_COMMANDS.contains(t)) {
                Object data = core.tests.handleTest(c, t, m);
                reply(c, req, null, data);
            } else if ("simFault".equals(t) || "simDrag".equals(t)) {
                reply(c, req, null, handleSim(t, m));
            } else if ("serverConfig".equals(t)) {
                File f = handleServerConfig(m);
                reply(c, req, null, Json.obj("restartNeeded", true, "file", f.getAbsolutePath()));
            } else {
                throw new IllegalArgumentException("Unknown command '" + t + "'");
            }
        } catch (Throwable e) {
            String err = e.getMessage() != null ? e.getMessage() : e.toString();
            if (req != null) reply(c, req, err, null);
            else core.logInternal("warn", "Command '" + t + "' failed: " + err);
        }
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
            core.store.setValue(t, conv, KineticCore.now());
        }
    }

    /**
     * The app's hwSet command, passed to the Device Tester's {@link HwSetHandler} (which validates the device and the
     * value and queues it for its OpMode thread). Checked here: competition mode (no device command ever, R704), the
     * tester OpMode in INIT or running, a prop, a device name (not for {@code stop}, {@code clearFault}, or
     * {@code currentLimit}), and a value (not for {@code stop} or {@code clearFault}).
     */
    private String handleHwSet(Map<String, Object> m) throws Exception {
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
        return h.handle(name, prop, v == null ? 0 : v);
    }

    /**
     * The app's serverConfig command: saves the port settings in server.json (used when the Robot Controller app next
     * starts). Refused while an OpMode runs. Returns the file.
     */
    File handleServerConfig(Map<String, Object> m) throws IOException {
        if ("RUNNING".equals(core.opMode.opState)) {
            throw new IllegalStateException("Stop the OpMode first; the port is saved only while no OpMode runs.");
        }
        File dir = core.storageDir;
        if (dir == null) throw new IOException("Kinetic has no storage folder");
        if (!m.containsKey("port") || !m.containsKey("fallbackPort") || !m.containsKey("nextFtc")) {
            throw new IllegalArgumentException("serverConfig needs port, fallbackPort, and nextFtc");
        }
        ServerConfig cfg = ServerConfig.parse(m);
        cfg.validate();
        File f = cfg.write(dir);
        core.serverConfigInfo = cfg;
        core.logInternal("info", "Dashboard: saved the server port settings (port " + cfg.port + ", fallback "
                + cfg.fallbackPort + ", NextFTC: " + cfg.nextFtc + ") in " + f.getAbsolutePath()
                + "; restart the Robot Controller app to use them");
        return f;
    }

    private void handleLayoutPut(Map<String, Object> m) throws IOException {
        File dir = core.storageDir;
        if (dir == null) throw new IOException("Kinetic has no storage folder");
        if (!m.containsKey("layout")) throw new IllegalArgumentException("layoutPut needs a layout");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
        File f = new File(dir, KineticCore.LAYOUT_FILE);
        File tmp = new File(dir, KineticCore.LAYOUT_FILE + ".tmp");
        FileOutputStream fo = new FileOutputStream(tmp);
        try {
            fo.write(Json.write(m.get("layout")).getBytes(WsCodec.UTF8));
        } finally {
            fo.close();
        }
        if (f.exists() && !f.delete()) throw new IOException("Cannot replace " + f);
        if (!tmp.renameTo(f)) throw new IOException("Cannot write " + f);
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
