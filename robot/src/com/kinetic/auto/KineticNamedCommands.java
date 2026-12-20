// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;
import com.kinetic.core.TopicStore;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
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
 * <p>
 * Commands from FTCLib, SolversLib, NextFTC 1, and Ivy register with {@link #registerForeign} (direct mode) or
 * {@link #registerForeignScheduled} (proxy mode); see {@link KineticCommands#foreign}. The library each name comes
 * from is published as topic "Kinetic/Auto/CommandSources" (parallel to "Kinetic/Auto/Commands", same order), so the
 * Auto Builder shows it in a badge. That topic exists only while at least one name comes from another library.
 */
public final class KineticNamedCommands {
    private KineticNamedCommands() {
    }

    private static final Map<String, Object> COMMANDS = new LinkedHashMap<String, Object>();
    /** The library of each name that does not come from Kinetic (a name missing here is Kinetic's). */
    private static final Map<String, String> SOURCES = new HashMap<String, String>();
    private static int version;

    /** Values of topic "Kinetic/Auto/CommandSources": exactly AutoCommandSource in the app's protocol.ts. */
    static final String SOURCE_KINETIC = "kinetic";
    static final String SOURCE_FTCLIB = "ftclib";
    static final String SOURCE_SOLVERSLIB = "solverslib";
    static final String SOURCE_IVY = "ivy";
    static final String SOURCE_NEXTFTC1 = "nextftc1";

    /** Package prefixes of the libraries, checked on the class, its superclasses, and its interfaces. */
    private static final String[][] PACKAGES = {
            {"com.arcrobotics.ftclib.", SOURCE_FTCLIB},
            {"com.seattlesolvers.solverslib.", SOURCE_SOLVERSLIB},
            {"com.pedropathing.ivy.", SOURCE_IVY},
            {"dev.nextftc.", SOURCE_NEXTFTC1},
            {"com.rowanmcalpin.nextftc.", SOURCE_NEXTFTC1},
    };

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

    /**
     * Registers a command from FTCLib, SolversLib, NextFTC 1, or Ivy, run in direct mode ({@link KineticCommands#foreign}:
     * Kinetic calls its lifecycle and never touches its library's scheduler; use this for commands in groups). Give a
     * supplier (any object with a public {@code get()} that returns the command, such as
     * {@code java.util.function.Supplier}) to make a fresh command each time an auto runs the name; a command object is
     * reused on every run, so do not use it twice at the same time. The library shown in the Auto Builder is found from
     * the command's package (for a supplier, from {@code get()}'s return type, or else from one call to {@code get()}
     * when you register, whose command is not run). A {@link KineticCommand}, {@link Runnable}, or
     * {@link KineticCommandFactory} registers as with {@code register}. Replaces an earlier registration of the same
     * name. Never throws.
     *
     * @param name the name autos use
     * @param commandOrSupplier the command, or a supplier of fresh commands
     */
    public static void registerForeign(String name, Object commandOrSupplier) {
        foreignEntry(name, commandOrSupplier, false);
    }

    /**
     * Registers a command from FTCLib, SolversLib, or Ivy, run in proxy mode ({@link KineticCommands#foreignScheduled}:
     * Kinetic calls {@code schedule()} and waits until {@code isScheduled()} turns false, so call your library's
     * {@code CommandScheduler.run()} every loop). Do not use it for a command that belongs to one of the library's
     * groups; use {@link #registerForeign} for those. Suppliers and the library badge work as in
     * {@link #registerForeign}. Never throws.
     *
     * @param name the name autos use
     * @param commandOrSupplier the command, or a supplier of fresh commands
     */
    public static void registerForeignScheduled(String name, Object commandOrSupplier) {
        foreignEntry(name, commandOrSupplier, true);
    }

    private static void foreignEntry(String name, Object value, boolean scheduled) {
        try {
            if (value instanceof KineticCommand) {
                put(name, value);
                return;
            }
            if (value instanceof Runnable || value instanceof KineticCommandFactory) {
                put(name, value);
                return;
            }
            if (name == null || name.trim().isEmpty() || value == null) return;
            Method get = KineticCommands.shapeSource(value.getClass()) == null ? supplierMethod(value.getClass()) : null;
            ForeignEntry e = new ForeignEntry(value, get, scheduled);
            put(name, e, e.source);
        } catch (Throwable t) {
            KineticCommands.warn("The command “" + name + "” could not be registered: " + t);
        }
    }

    /** A public no-argument {@code get()} that returns something, or null. */
    private static Method supplierMethod(Class<?> c) {
        try {
            Method best = null;
            for (Method k : c.getMethods()) {
                if (!k.getName().equals("get") || k.getParameterTypes().length != 0 || k.getReturnType() == void.class
                        || k.getReturnType().isPrimitive()) {
                    continue;
                }
                if (best == null || (best.getReturnType() == Object.class && !k.isBridge())) best = k;
            }
            if (best != null) {
                try {
                    best.setAccessible(true); // a public method declared on a non-public class needs this
                } catch (Throwable ignored) {
                }
            }
            return best;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * The library of a foreign command class: by package (the class, its superclasses, and their interfaces), else by
     * lifecycle shape ({@code ftclib}, {@code nextftc1}, or {@code ivy}), else {@code kinetic}.
     */
    static String sourceOf(Class<?> c) {
        if (c == null) return SOURCE_KINETIC;
        if (KineticCommand.class.isAssignableFrom(c)) return SOURCE_KINETIC;
        String byPackage = packageSource(c, 0);
        if (byPackage != null) return byPackage;
        String byShape = KineticCommands.shapeSource(c);
        return byShape == null ? SOURCE_KINETIC : byShape;
    }

    private static String packageSource(Class<?> c, int depth) {
        if (c == null || depth > 16) return null;
        String s = sourceOfClassName(c.getName());
        if (s != null) return s;
        for (Class<?> i : c.getInterfaces()) {
            s = packageSource(i, depth + 1);
            if (s != null) return s;
        }
        return packageSource(c.getSuperclass(), depth + 1);
    }

    /** The library whose package holds the class named {@code className}, or null. */
    static String sourceOfClassName(String className) {
        if (className == null) return null;
        for (String[] p : PACKAGES) if (className.startsWith(p[0])) return p[1];
        return null;
    }

    /** A foreign registration: one reused command, or a supplier called on every run. */
    static final class ForeignEntry implements KineticCommandFactory {
        final String source;
        private final Object value;
        private final Method get;
        private final boolean scheduled;
        private final KineticCommand shared;

        ForeignEntry(Object value, Method get, boolean scheduled) {
            this.value = value;
            this.get = get;
            this.scheduled = scheduled;
            if (get == null) {
                shared = wrap(value);
                source = sourceOf(value.getClass());
            } else {
                shared = null;
                source = supplierSource();
            }
        }

        private KineticCommand wrap(Object command) {
            return scheduled ? KineticCommands.foreignScheduled(command) : KineticCommands.foreign(command);
        }

        private Object supply() throws Exception {
            return get.invoke(value);
        }

        private String supplierSource() {
            Class<?> declared = get.getReturnType();
            if (declared != Object.class) {
                String s = sourceOf(declared);
                if (!SOURCE_KINETIC.equals(s) || KineticCommand.class.isAssignableFrom(declared)) return s;
            }
            try {
                Object sample = supply(); // only to see the library; this command is not run
                return sample == null ? SOURCE_KINETIC : sourceOf(sample.getClass());
            } catch (Throwable t) {
                return SOURCE_KINETIC;
            }
        }

        @Override
        public KineticCommand create() {
            if (shared != null) return shared;
            Object c;
            try {
                c = supply();
            } catch (java.lang.reflect.InvocationTargetException t) {
                // create() reports the supplier's own exception as the factory's failure
                Throwable cause = t.getCause() == null ? t : t.getCause();
                if (cause instanceof RuntimeException) throw (RuntimeException) cause;
                if (cause instanceof Error) throw (Error) cause;
                throw new IllegalStateException(cause.toString());
            } catch (Exception t) {
                throw new IllegalStateException(t.toString());
            }
            return c == null ? null : wrap(c); // create() reports null
        }
    }

    private static void put(String name, Object value) {
        put(name, value, null);
    }

    private static synchronized void put(String name, Object value, String source) {
        if (name == null || name.trim().isEmpty() || value == null) return;
        COMMANDS.put(name, value);
        if (source == null || SOURCE_KINETIC.equals(source)) SOURCES.remove(name);
        else SOURCES.put(name, source);
        version++;
    }

    /** Removes a registration; true when there was one. */
    public static synchronized boolean unregister(String name) {
        boolean had = COMMANDS.remove(name) != null;
        SOURCES.remove(name);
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
        SOURCES.clear();
        version++;
    }

    /**
     * The library of each of {@code names} (the values of "Kinetic/Auto/CommandSources", same order), or null when
     * every one is Kinetic's.
     */
    static synchronized String[] sources(String[] names) {
        if (SOURCES.isEmpty() || names == null) return null;
        String[] out = new String[names.length];
        boolean foreign = false;
        for (int i = 0; i < names.length; i++) {
            String s = SOURCES.get(names[i]);
            if (s != null) foreign = true;
            out[i] = s == null ? SOURCE_KINETIC : s;
        }
        return foreign ? out : null;
    }

    /**
     * Publishes "Kinetic/Auto/CommandSources" for {@code names} (the array just published as "Kinetic/Auto/Commands"),
     * or removes it when every name is Kinetic's. Called by the auto runner only when the registrations changed.
     */
    static void publishSources(String topic, String[] names) {
        try {
            String[] s = sources(names);
            if (s != null) {
                Kinetic.put(topic, s);
                return;
            }
            KineticCore core = KineticCore.get();
            TopicStore store = core.topics();
            if (!core.off() && store.get(topic) != null) store.remove(topic);
        } catch (Throwable ignored) {
            // the names are published; the badges are optional
        }
    }

    /** Changes on every registration change (the runner republishes the names). */
    static synchronized int version() {
        return version;
    }
}
