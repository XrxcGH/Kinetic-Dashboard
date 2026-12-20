// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.Kinetic;
import com.kinetic.core.OpModeInfo;
import com.kinetic.sim.KineticSim;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The simulator's {@code --interop-demo}: synthetic stand-ins for other FTC libraries, driven through the real
 * {@code com.kinetic.adapt} adapters, so the app shows their overlays, gains, and command events with no robot
 * (INTEROP-SPEC §7).
 *
 * <p>Each library is one optional part class in this package ({@link #PARTS}), loaded by name, with
 * {@code public static void start()} and {@code public static void loop(double tS)}. A part that is not compiled in is
 * skipped without an error, so each interop step adds only its own {@code Demo*.java}. A part without those two methods,
 * or one that throws, is logged once and left out; the simulator keeps running.
 *
 * <p>Every part runs on the simulator thread: {@link #start()} once before the server starts, then {@link #loop} once
 * per simulator step with the simulator's own clock. Without {@code --interop-demo} nothing here is loaded, so the
 * default topics stay exactly as they were.
 */
public final class InteropDemo {
    private InteropDemo() {
    }

    /** The part classes, in start order (each is optional). */
    public static final String[] PARTS = {"DemoPacket", "DemoRoadRunner", "DemoParams", "DemoFtcLib", "DemoScheduler",
            "DemoCommands", "DemoNextFtc"};

    /** The demo Autonomous that {@code --interop-demo} gives an {@code autoTransition}. */
    public static final String AUTO = KineticSim.ROUTE_AUTO;
    /** Its {@code autoTransition}: the TeleOp it preselects when it ends (as the SDK's OpMode metadata would say). */
    public static final String THEN_TELEOP = KineticSim.TELEOP;

    private static final String PACKAGE = InteropDemo.class.getPackage().getName() + ".";

    /** One loaded part: its simple name and its loop method (null once it failed). */
    private static final class Part {
        final String name;
        Method loop;

        Part(String name, Method loop) {
            this.name = name;
            this.loop = loop;
        }
    }

    private static final List<Part> RUNNING = new ArrayList<Part>();

    /** Loads and starts every part of {@link #PARTS} that is compiled in; returns their names, in start order. */
    public static synchronized List<String> start() {
        return start(PARTS);
    }

    /**
     * Loads and starts the named parts (a simple name is looked up in this package, a name with a dot as given); a
     * missing class is skipped silently. Replaces any parts started before. Returns the names of the parts started.
     */
    static synchronized List<String> start(String[] names) {
        RUNNING.clear();
        List<String> started = new ArrayList<String>();
        for (String name : names) {
            Class<?> c;
            try {
                c = Class.forName(name.indexOf('.') >= 0 ? name : PACKAGE + name);
            } catch (ClassNotFoundException e) {
                continue; // not compiled in: skipped
            } catch (LinkageError e) {
                problem(name, "could not be loaded (" + e + ")");
                continue;
            }
            Method start = entry(c, "start");
            Method loop = entry(c, "loop", double.class);
            if (start == null || loop == null) {
                problem(name, "needs public static void start() and loop(double tS)");
                continue;
            }
            try {
                start.invoke(null);
            } catch (Throwable t) {
                problem(name, "failed to start (" + cause(t) + ")");
                continue;
            }
            RUNNING.add(new Part(simpleName(name), loop));
            started.add(simpleName(name));
        }
        return started;
    }

    /** Runs one step of every started part at simulator time {@code tS} (seconds); a part that throws is left out. */
    public static synchronized void loop(double tS) {
        for (Part p : RUNNING) {
            if (p.loop == null) continue;
            try {
                p.loop.invoke(null, tS);
            } catch (Throwable t) {
                p.loop = null;
                problem(p.name, "failed and was stopped (" + cause(t) + ")");
            }
        }
    }

    /** The names of the parts that are running (started and not stopped by a failure), in start order. */
    public static synchronized List<String> running() {
        List<String> out = new ArrayList<String>();
        for (Part p : RUNNING) {
            if (p.loop != null) out.add(p.name);
        }
        return Collections.unmodifiableList(out);
    }

    /**
     * The OpMode list with {@link #AUTO} given the {@code autoTransition} {@link #THEN_TELEOP} (every other entry is the
     * same object). Returns a new list; {@code list} is not changed.
     */
    public static List<OpModeInfo> withAutoTransition(List<OpModeInfo> list) {
        List<OpModeInfo> out = new ArrayList<OpModeInfo>(list.size());
        for (OpModeInfo o : list) {
            out.add(AUTO.equals(o.name) && "AUTONOMOUS".equals(o.flavor)
                    ? new OpModeInfo(o.name, o.group, o.flavor, o.source, THEN_TELEOP) : o);
        }
        return out;
    }

    /** Stops every part; {@link #loop} then does nothing until the next {@link #start()} (tests clean up with it). */
    public static synchronized void stop() {
        RUNNING.clear();
    }

    private static Method entry(Class<?> c, String name, Class<?>... args) {
        try {
            Method m = c.getMethod(name, args);
            int mod = m.getModifiers();
            return Modifier.isStatic(mod) && m.getReturnType() == void.class ? m : null;
        } catch (Throwable t) {
            return null;
        }
    }

    private static String simpleName(String name) {
        int i = Math.max(name.lastIndexOf('.'), name.lastIndexOf('$'));
        return i >= 0 ? name.substring(i + 1) : name;
    }

    private static Throwable cause(Throwable t) {
        return t instanceof InvocationTargetException && t.getCause() != null ? t.getCause() : t;
    }

    private static void problem(String name, String what) {
        String msg = "Interop demo part " + simpleName(name) + " " + what;
        System.err.println(msg);
        try {
            Kinetic.log("warn", "sim", msg);
        } catch (Throwable ignored) {
            // the log is optional here
        }
    }
}
