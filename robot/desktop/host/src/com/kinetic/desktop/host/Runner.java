package com.kinetic.desktop.host;

import com.kinetic.desktop.DesktopRobot;
import com.kinetic.desktop.config.ConfigException;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegister;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;

import java.io.File;
import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** {@link HostMain}'s run, in its own class so no SDK class loads before the host sets the desktop SDK's properties. */
final class Runner implements SimHost.Listener {
    private final HostMain.Args args;
    private SimHost host;
    private volatile boolean quit, scriptDone;
    private volatile long initAt = -1, runAt = -1;
    private boolean startSent, stopSent;

    private Runner(HostMain.Args args) {
        this.args = args;
    }

    static int run(HostMain.Args a) {
        return new Runner(a).run();
    }

    private int run() {
        SimHost.Options o = new SimHost.Options()
                .mode(args.mode)
                .stepMillis(args.stepMs)
                .register(register(args.register))
                .configFile(args.config == null ? null : new File(args.config))
                .simFile(args.simFile == null ? null : new File(args.simFile))
                .catalog(args.motorCatalog == null ? null : MotorModel.Catalog.load(new File(args.motorCatalog)))
                .kineticLibrary(args.kineticLib == null ? null : new File(args.kineticLib))
                .webPort(args.webPort == 0 ? -1 : args.webPort)
                .verboseLog(args.verbose)
                .listener(this);
        host = new SimHost(o);
        try {
            host.start();
        } catch (IOException | ConfigException e) {
            HostMain.emit("error", "message", "The robot configuration could not be read: " + e.getMessage());
            return HostMain.EXIT_BOOT;
        } catch (Exception | LinkageError e) {
            HostMain.emit("error", "message", "The simulated Robot Controller did not start: " + e, "stack", stack(e));
            return HostMain.EXIT_BOOT;
        }
        Runtime.getRuntime().addShutdownHook(new Thread(host::close, "Kinetic host shutdown"));
        HostMain.emit("ready", "mode", args.mode == SimClock.Mode.LOCKSTEP ? "lockstep" : "realtime",
                "kineticPort", host.kineticPort(), "teamKinetic", host.teamKinetic(), "webPort", host.webPort(),
                "scanMs", DesktopRobot.scanMillis(), "opModes", opModeList());
        if (args.list) {
            host.close();
            return HostMain.EXIT_OK;
        }
        if (args.run != null) {
            host.addStepper(this::script);
            control("init", args.run);
        }
        if (args.topics != null) watchTopics(args.topics);
        HostMain.readCommands(this);
        host.run();
        try {
            while (host.isRunning() && !quit && !scriptDone) host.join(100);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        host.close();
        String reason = host.stopReason();
        if ("stuck".equals(reason)) return HostMain.EXIT_STUCK;
        if ("error".equals(reason)) return HostMain.EXIT_ERROR;
        return HostMain.EXIT_OK;
    }

    private static OpModeRegister register(Map<String, String> entries) {
        if (entries.isEmpty()) return null;
        return manager -> {
            for (Map.Entry<String, String> e : entries.entrySet()) {
                try {
                    Class<?> c = Class.forName(e.getValue(), false, Runner.class.getClassLoader());
                    manager.register(e.getKey(), c.asSubclass(OpMode.class));
                } catch (ClassNotFoundException | ClassCastException | LinkageError x) {
                    HostMain.emit("notice", "text", "The OpMode \"" + e.getKey() + "\" (" + e.getValue()
                            + ") could not be registered: " + x);
                }
            }
        };
    }

    private List<Object> opModeList() {
        List<Object> out = new ArrayList<Object>();
        for (OpModeMeta m : host.opModes()) {
            Map<String, Object> e = new LinkedHashMap<String, Object>();
            e.put("name", m.name);
            e.put("group", OpModeMeta.DefaultGroup.equals(m.group) ? "" : m.group);
            e.put("flavor", String.valueOf(m.flavor));
            out.add(e);
        }
        return out;
    }

    // ------------------------------------------------------------------------------------------------ commands

    /** One stdin command; false ends the reader. */
    boolean command(String line) {
        if (line.isEmpty()) return true;
        String verb = line, rest = "";
        int sp = line.indexOf(' ');
        if (sp > 0) {
            verb = line.substring(0, sp);
            rest = line.substring(sp + 1).trim();
        }
        switch (verb) {
            case "init":
                if (rest.isEmpty()) HostMain.emit("notice", "text", "init needs an OpMode name.");
                else control("init", rest);
                return true;
            case "start":
            case "stop":
                control(verb, null);
                return true;
            case "list":
                HostMain.emit("opModes", "opModes", opModeList());
                return true;
            case "quit":
                quit = true;
                return false;
            default:
                HostMain.emit("notice", "text", "Unknown command \"" + verb + "\". Use init NAME, start, stop, list, or quit.");
                return true;
        }
    }

    /** INIT, START, or STOP through Kinetic's OpModeControl when a core runs (as the app does), else directly. */
    private void control(String what, String name) {
        KineticLink k = host.kinetic();
        try {
            boolean viaKinetic;
            if (what.equals("init")) viaKinetic = k != null && k.init(name);
            else if (what.equals("start")) viaKinetic = k != null && k.start();
            else viaKinetic = k != null && k.stop();
            if (!viaKinetic) {
                if (what.equals("init")) host.init(name);
                else if (what.equals("start")) host.startOpMode();
                else host.stopOpMode();
            }
            HostMain.emit("control", "command", what, "opMode", name, "via", viaKinetic ? "OpModeControl" : "host");
        } catch (Exception e) {
            HostMain.emit("notice", "text", "The " + what.toUpperCase(java.util.Locale.ROOT) + " request failed: " + e.getMessage());
        }
    }

    /** {@code --start-after-ms} and {@code --stop-after-ms}, on the loop thread in simulated time (repeatable). */
    private void script(long now, long dt) {
        long ms = 1_000_000L;
        if (!startSent && initAt >= 0 && args.startAfterMs >= 0 && now - initAt >= args.startAfterMs * ms) {
            startSent = true;
            control("start", null);
        }
        if (!stopSent && runAt >= 0 && args.stopAfterMs >= 0 && now - runAt >= args.stopAfterMs * ms) {
            stopSent = true;
            control("stop", null);
        }
    }

    private void watchTopics(String prefix) {
        Thread t = new Thread(() -> {
            Map<String, String> last = new HashMap<String, String>();
            while (!quit && host.isRunning()) {
                KineticLink k = host.kinetic();
                if (k != null) {
                    for (Map.Entry<String, Object> e : k.topics(prefix).entrySet()) {
                        String v = String.valueOf(e.getValue());
                        if (!v.equals(last.put(e.getKey(), v))) {
                            HostMain.emit("topic", "name", e.getKey(), "value", e.getValue());
                        }
                    }
                }
                try {
                    Thread.sleep(20);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }, "Kinetic host topics");
        t.setDaemon(true);
        t.start();
    }

    // ------------------------------------------------------------------------------------------------ reports

    @Override
    public void notice(String text) {
        HostMain.emit("notice", "text", text);
    }

    @Override
    public void log(char level, String tag, String message, Throwable error) {
        HostMain.emit("log", "level", String.valueOf(level), "tag", tag, "message", message,
                "stack", error == null ? null : stack(error));
    }

    @Override
    public void opModeState(String opMode, String state) {
        long now = host.clock().nanoTime();
        if (opMode.equals(args.run)) {
            if (state.equals("INIT")) initAt = now;
            else if (state.equals("RUNNING")) runAt = now;
            else if (state.equals("STOPPED") && args.exitWhenStopped) scriptDone = true;
        }
        HostMain.emit("state", "opMode", opMode, "state", state, "simMs", now / 1_000_000L);
    }

    @Override
    public void opModeError(String opMode, String message, Throwable error) {
        HostMain.emit("error", "opMode", opMode, "message", message + (error != null ? ": " + error : ""),
                "stack", error == null ? null : stack(error));
    }

    @Override
    public void globalError(String text) {
        HostMain.emit("globalError", "text", text);
    }

    @Override
    public void stuck(String opMode, String message, StackTraceElement[] stack) {
        StringBuilder b = new StringBuilder();
        for (StackTraceElement e : stack) b.append("\tat ").append(e).append('\n');
        HostMain.emit("stuck", "opMode", opMode, "message", message, "stack", b.toString());
    }

    @Override
    public void stopped(String reason) {
        HostMain.emit("stopped", "reason", reason);
    }

    static String stack(Throwable t) {
        StringWriter w = new StringWriter();
        t.printStackTrace(new PrintWriter(w));
        return w.toString();
    }
}
