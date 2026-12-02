package com.kinetic.auto;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Commands that autos refer to by name ("named" steps in the Auto Builder and event markers). Register them before the
 * auto starts, usually in KineticAutoOpMode.registerCommands():
 * <pre>
 *   KineticNamedCommands.register("intake", new KineticCommandFactory() {
 *       public KineticCommand create() { return KineticCommands.runUntil(intakeRun, intakeFull); }
 *   });
 *   KineticNamedCommands.register("score", new Runnable() { public void run() { claw.open(); } });
 * </pre>
 * A Runnable runs once (a fresh instant command each time); a factory makes a fresh command each time; a command
 * object is shared (do not use it twice at the same time). Unknown names run as no-ops with a warning. The names are
 * published as topic "Kinetic/Auto/Commands" so the desktop app can suggest them. Thread-safe.
 */
public final class KineticNamedCommands {
    private KineticNamedCommands() {
    }

    private static final Map<String, Object> COMMANDS = new LinkedHashMap<String, Object>();
    private static int version;

    /** Registers a shared command instance (replaces an earlier registration of the same name). */
    public static void register(String name, KineticCommand command) {
        put(name, command);
    }

    /** Registers an action that runs once each time the name is used. */
    public static void register(String name, Runnable action) {
        put(name, action);
    }

    /** Registers a factory that makes a fresh command each time the name is used. */
    public static void register(String name, KineticCommandFactory factory) {
        put(name, factory);
    }

    private static synchronized void put(String name, Object value) {
        if (name == null || name.trim().isEmpty() || value == null) return;
        COMMANDS.put(name, value);
        version++;
    }

    /** Removes a registration; true when there was one. */
    public static synchronized boolean unregister(String name) {
        boolean had = COMMANDS.remove(name) != null;
        if (had) version++;
        return had;
    }

    public static synchronized boolean has(String name) {
        return name != null && COMMANDS.containsKey(name);
    }

    /**
     * The command for {@code name} (a fresh one for actions and factories), or null when the name is unknown or the
     * factory failed (the failure is reported as a warning).
     */
    public static KineticCommand create(String name) {
        Object v;
        synchronized (KineticNamedCommands.class) {
            v = name == null ? null : COMMANDS.get(name);
        }
        if (v instanceof KineticCommand) return (KineticCommand) v;
        if (v instanceof Runnable) return KineticCommands.instant((Runnable) v);
        if (v instanceof KineticCommandFactory) {
            try {
                KineticCommand c = ((KineticCommandFactory) v).create();
                if (c == null) KineticCommands.warn("The factory of command “" + name + "” returned null");
                return c;
            } catch (Throwable t) {
                KineticCommands.warn("The factory of command “" + name + "” failed: " + t);
                return null;
            }
        }
        return null;
    }

    /** Registered names, sorted case-insensitively. */
    public static synchronized String[] names() {
        List<String> out = new ArrayList<String>(COMMANDS.keySet());
        Collections.sort(out, String.CASE_INSENSITIVE_ORDER);
        return out.toArray(new String[0]);
    }

    /** Forgets every registration (a new OpMode starts clean). */
    public static synchronized void clear() {
        if (COMMANDS.isEmpty()) return;
        COMMANDS.clear();
        version++;
    }

    /** Changes on every registration change (the runner republishes the names). */
    static synchronized int version() {
        return version;
    }
}
