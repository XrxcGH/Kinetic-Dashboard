// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.core.KineticCore;
import com.kinetic.core.TelemetryLines;
import com.kinetic.core.Topic;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.util.Collection;
import java.util.concurrent.ConcurrentHashMap;

/**
 * NextFTC adapter (INTEROP-SPEC §4.8), experimental: NextFTC's telemetry shows in Kinetic, a NextFTC v2 OpMode can run
 * Kinetic's per-loop adapters through an {@code OpModeHook}, and {@link #present()} says whether NextFTC is in the app.
 *
 * <pre>
 *   // in a NextFTC v2 OpMode constructor (or call KineticNextFtc.telemetry() from any OpMode's init)
 *   super(robot, (OpModeHook) KineticNextFtc.hook(follower));
 * </pre>
 *
 * <p><b>Rules.</b> Reflection and {@code java.lang.reflect.Proxy} only: nothing from NextFTC is imported, so Kinetic
 * compiles without it. Nothing here ever throws into robot code (a missing class or member logs one line and does
 * nothing). Kinetic never changes a NextFTC setting: it never calls {@code setServerEnabled} and never touches
 * NextFTC's server, port, or log files. In competition mode every method returns at once, registers nothing, and
 * allocates nothing, and a backend already registered drops every line.
 *
 * <p><b>Experimental and not yet hub-tested.</b> NextFTC v2 is pre-1.0, so every NextFTC class and member name this
 * class looks up is in one constant marked UNVERIFIED, and whether a backend Kinetic registers stays registered across
 * OpModes is still to be confirmed on a Control Hub.
 */
public final class KineticNextFtc {
    private KineticNextFtc() {
    }

    // ------------------------------------------------------------------------------------------------ NextFTC names

    /**
     * NextFTC v2's telemetry object (a Kotlin object with a static {@code getRegistry()}). UNVERIFIED: NextFTC v2 is
     * pre-1.0, so this name is to be confirmed on a hub (H1).
     */
    static final String TELEMETRY = "dev.nextftc.telemetry.Telemetry";
    /** NextFTC v2's OpMode hook interface. UNVERIFIED (H1). */
    static final String OPMODE_HOOK = "dev.nextftc.robot.opmode.OpModeHook";
    /**
     * NextFTC member names Kinetic calls or answers, all UNVERIFIED (H1): the registry getter on {@link #TELEMETRY}
     * (static, or on the Kotlin object's {@code INSTANCE} field), the registry's {@code register(TelemetryBackend, String...)}, the backend's {@code entry(path, type, properties)}
     * and {@code close()}, and the prefix of every {@code TelemetryEntry} log method ({@code logDouble},
     * {@code logString}, ...). The backend and entry interfaces themselves are found from {@code register}'s first
     * parameter type and {@code entry}'s return type, so their names are not needed.
     */
    static final String GET_REGISTRY = "getRegistry", INSTANCE = "INSTANCE", REGISTER = "register", ENTRY = "entry",
            CLOSE = "close", LOG_PREFIX = "log";
    /**
     * {@link #OPMODE_HOOK} methods, UNVERIFIED (H1): the call after the OpMode is built (the cap on new keys restarts
     * there) and the calls after each loop, during INIT and after START (the hook's sources are published there).
     */
    static final String HOOK_CONSTRUCTED = "afterConstruction";
    static final String[] HOOK_LOOPS = {"afterPeriodic", "afterDisabledPeriodic", "afterDisabled"};

    /**
     * Simple class names of the hook sources Kinetic publishes with a {@link KineticAdapters} one-liner: a Pedro
     * Pathing {@code Follower}, a goBILDA Pinpoint, a SparkFun OTOS, and a Limelight 3A (published as
     * {@code "Limelight"}). Matched on the class and its superclasses, never by package.
     */
    static final String[] SOURCE_CLASSES = {"Follower", "GoBildaPinpointDriver", "SparkFunOTOS", "Limelight3A"};

    /** How many NextFTC telemetry keys one OpMode may publish; later new keys are dropped (one log line). */
    public static final int MAX_KEYS = TelemetryLines.MAX_NAMES;

    /** Log keys. */
    private static final String KEY = "KineticNextFtc.telemetry";
    private static final String KEY_HOOK = "KineticNextFtc.hook";

    // ------------------------------------------------------------------------------------------------ state

    private static final Object LOCK = new Object();
    /** True while Kinetic's backend is registered (set at registration, cleared when NextFTC closes it). */
    private static volatile boolean registered;
    /** True once registration failed for a reason a retry cannot fix (logged once). */
    private static volatile boolean failed;
    /** The entry interface ({@code entry}'s return type) from the last registration. */
    private static volatile Class<?> entryType;
    /** The entry returned in competition mode for a key not seen before (it drops every line). */
    private static volatile Object inertEntry;
    /** One state per NextFTC path. */
    private static final ConcurrentHashMap<String, Key> KEYS = new ConcurrentHashMap<String, Key>();

    /** The cap on new keys: the OpMode it counts for, its generation, and how many keys it admitted (under LOCK). */
    private static String capOpMode;
    private static int generation = 1;
    private static int admitted;
    private static boolean capNoticed;

    /** The shared hook without sources, per hook interface (created once). */
    private static volatile Object plainHook;

    // ------------------------------------------------------------------------------------------------ public API

    /**
     * Shows NextFTC telemetry in Kinetic: registers one Kinetic backend with NextFTC's telemetry registry
     * ({@code Telemetry.getRegistry().register(backend)}), so each NextFTC telemetry key becomes the topic
     * {@code Telemetry/<key>} (the leading {@code /} dropped, and each further {@code /} shown as a division slash, as
     * Kinetic's own telemetry captions are). Numbers become numeric topics, booleans boolean topics, number arrays
     * number-array topics, and other values text topics; structs are not shown yet (one log line per key).
     *
     * <p>It registers once per app process: a second call does nothing, so calling it in every OpMode's
     * {@code init} is safe. Whether NextFTC keeps the backend across OpModes is still to be confirmed on a hub; if
     * NextFTC closes it, the next call registers again. At most {@link #MAX_KEYS} keys per OpMode become topics (one
     * log line at the cap). A key Kinetic's own telemetry also writes (for example {@code "Lift: 5"}) shares that one
     * topic, and the last write wins.
     *
     * <p>Experimental and not yet hub-tested. When NextFTC's telemetry is not in the app, it logs one line and does
     * nothing. It returns at once in competition mode, and never throws.
     *
     * <pre>KineticNextFtc.telemetry();</pre>
     */
    public static void telemetry() {
        try {
            if (Reflect.off() || registered || failed) return;
            Class<?> c = Reflect.findClass(TELEMETRY);
            if (c == null) {
                Reflect.note(KEY + ".absent", "NextFTC's telemetry is not in this app, so"
                        + " KineticNextFtc.telemetry() does nothing");
                return;
            }
            Object registry = registryOf(c);
            if (registry == null) {
                failed = true;
                Reflect.warn("Cannot read NextFTC's telemetry registry (" + c.getName() + "." + GET_REGISTRY
                        + "), so NextFTC telemetry does not show in Kinetic");
                return;
            }
            telemetry(registry);
        } catch (Throwable t) {
            Reflect.fail(KEY, t);
        }
    }

    /**
     * A NextFTC v2 {@code OpModeHook} without sources: it shows NextFTC telemetry in Kinetic (it calls
     * {@link #telemetry()}) and restarts the cap on new telemetry keys when an OpMode is built. Pass it to the
     * OpMode's constructor:
     *
     * <pre>super(robot, (OpModeHook) KineticNextFtc.hook());</pre>
     *
     * <p>Every call returns the same hook. Experimental and not yet hub-tested. Returns null (and logs one line) when
     * NextFTC's {@code OpModeHook} is not in the app. In competition mode the hook does nothing. Never throws.
     *
     * @return the hook (cast it to {@code OpModeHook}), or null when NextFTC v2 is not in the app
     */
    public static Object hook() {
        try {
            Object h = plainHook;
            if (h != null) return h;
            Class<?> c = hookType();
            return c == null ? null : plainHook(c);
        } catch (Throwable t) {
            Reflect.fail(KEY_HOOK, t);
            return null;
        }
    }

    /**
     * A NextFTC v2 {@code OpModeHook} that does what {@link #hook()} does and also publishes each source after every
     * loop, during INIT and after START, with the {@link KineticAdapters} one-liner that fits it: a Pedro Pathing
     * {@code Follower} ({@code KineticAdapters.pedro}), a goBILDA Pinpoint ({@code pinpoint}), a SparkFun OTOS
     * ({@code otos}), or a Limelight 3A ({@code limelight}, named {@code "Limelight"}). A {@code Runnable} source is
     * run, for any other publishing code. Any other source is skipped with one log line. Sources are matched once,
     * here, so a loop allocates nothing of Kinetic's own.
     *
     * <pre>super(robot, (OpModeHook) KineticNextFtc.hook(follower, pinpoint));</pre>
     *
     * <p>Experimental and not yet hub-tested. Returns null (and logs one line) when NextFTC's {@code OpModeHook} is
     * not in the app. In competition mode it returns the hook without sources, which does nothing. Never throws.
     *
     * @param sources the objects to publish each loop (null entries are skipped)
     * @return the hook (cast it to {@code OpModeHook}), or null when NextFTC v2 is not in the app
     */
    public static Object hook(Object... sources) {
        try {
            if (sources == null || sources.length == 0 || Reflect.off()) return hook();
            Class<?> c = hookType();
            return c == null ? null : hook(c, sources);
        } catch (Throwable t) {
            Reflect.fail(KEY_HOOK, t);
            return null;
        }
    }

    /**
     * True when NextFTC is in the app: its telemetry, its command library, or its v2 OpMode base class
     * ({@link KineticCoexist#NEXT_FTC}, {@link KineticCoexist#NEXT_FTC_CORE}, or
     * {@link KineticCoexist#NEXT_FTC_V2_OPMODE}). Class probes only, cached, so it is cheap to call often; it answers
     * the same in competition mode, and never throws. Experimental and not yet hub-tested.
     *
     * @return true when any of NextFTC's classes is loadable
     */
    public static boolean present() {
        try {
            return KineticCoexist.present(KineticCoexist.NEXT_FTC)
                    || KineticCoexist.present(KineticCoexist.NEXT_FTC_CORE)
                    || KineticCoexist.present(KineticCoexist.NEXT_FTC_V2_OPMODE);
        } catch (Throwable t) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ registration

    /** {@code getRegistry()} on the telemetry class: a static method first, then the Kotlin {@code INSTANCE}. */
    private static Object registryOf(Class<?> c) {
        Method m = Reflect.method(c, GET_REGISTRY, 0);
        if (m == null) return null;
        try {
            if (Modifier.isStatic(m.getModifiers())) return m.invoke(null);
            Field f = Reflect.field(c, INSTANCE);
            Object instance = f != null && Modifier.isStatic(f.getModifiers()) ? f.get(null) : null;
            return instance == null ? null : m.invoke(instance);
        } catch (Throwable t) {
            Reflect.fail(KEY + "." + GET_REGISTRY, t);
            return null;
        }
    }

    /**
     * The test seam behind {@link #telemetry()}: registers Kinetic's backend with {@code registry} unless one is
     * registered already. True when a backend is registered after the call. Nothing in competition mode. Never throws.
     */
    static boolean telemetry(Object registry) {
        try {
            if (registry == null || Reflect.off()) return false;
            synchronized (LOCK) {
                if (registered) return true;
                Method register = registerMethod(registry.getClass());
                Class<?> backendType = register == null ? null : register.getParameterTypes()[0];
                Method entry = backendType == null ? null : anyMethod(backendType, ENTRY, 3);
                Class<?> entryIface = entry == null ? null : entry.getReturnType();
                if (entryIface == null || !entryIface.isInterface()) {
                    failed = true;
                    Reflect.warn("NextFTC's telemetry registry (" + registry.getClass().getName() + ") has no"
                            + " register method Kinetic can use, so NextFTC telemetry does not"
                            + " show in Kinetic");
                    return false;
                }
                ClassLoader loader = backendType.getClassLoader();
                entryType = entryIface;
                inertEntry = Proxy.newProxyInstance(entryIface.getClassLoader(), new Class<?>[]{entryIface},
                        INERT);
                Object backend = Proxy.newProxyInstance(loader, new Class<?>[]{backendType}, new Backend());
                register.invoke(registry, backend, new String[0]);
                registered = true;
                info("NextFTC telemetry now shows in Kinetic as Telemetry/ topics (experimental)");
                return true;
            }
        } catch (Throwable t) {
            failed = true;
            Reflect.fail(KEY + "." + REGISTER, t);
            return false;
        }
    }

    /** The public {@code register(Interface, String[])} method, or null. */
    private static Method registerMethod(Class<?> k) {
        try {
            for (Method m : k.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals(REGISTER) && p.length == 2 && p[0].isInterface() && p[1] == String[].class) {
                    open(m);
                    return m;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    /**
     * A public method by name and parameter count whatever it returns (void included), or null. Looked up here
     * rather than through {@code Reflect.method}, which skips methods that return nothing.
     */
    private static Method anyMethod(Class<?> k, String name, int arity) {
        try {
            for (Method m : k.getMethods()) {
                if (m.getName().equals(name) && m.getParameterTypes().length == arity) {
                    open(m);
                    return m;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static void open(Method m) {
        try {
            m.setAccessible(true);
        } catch (Throwable ignored) {
            // a public method of a public interface works without it
        }
    }

    // ------------------------------------------------------------------------------------------------ proxies

    private static final Object FALSE = Boolean.FALSE;
    private static final Object ZERO_INT = 0;
    private static final Object ZERO_LONG = 0L;
    private static final Object ZERO_DOUBLE = 0.0;
    private static final Object ZERO_FLOAT = 0f;
    private static final Object ZERO_SHORT = (short) 0;
    private static final Object ZERO_BYTE = (byte) 0;
    private static final Object ZERO_CHAR = (char) 0;

    /** What a proxy returns for a method it does not implement: null, or a cached zero for a primitive type. */
    static Object neutral(Class<?> rt) {
        if (rt == null || !rt.isPrimitive() || rt == void.class) return null;
        if (rt == boolean.class) return FALSE;
        if (rt == int.class) return ZERO_INT;
        if (rt == long.class) return ZERO_LONG;
        if (rt == double.class) return ZERO_DOUBLE;
        if (rt == float.class) return ZERO_FLOAT;
        if (rt == short.class) return ZERO_SHORT;
        if (rt == byte.class) return ZERO_BYTE;
        return ZERO_CHAR;
    }

    /** {@code equals}, {@code hashCode}, and {@code toString} of a proxy, or {@code this} when it is another method. */
    private static Object objectMethod(Object proxy, Method m, Object[] args, String label) {
        String n = m.getName();
        int arity = args == null ? 0 : args.length;
        if (arity == 1 && n.equals("equals")) return proxy == args[0] ? Boolean.TRUE : FALSE;
        if (arity == 0 && n.equals("hashCode")) return System.identityHashCode(proxy);
        if (arity == 0 && n.equals("toString")) return label;
        return NOT_OBJECT;
    }

    private static final Object NOT_OBJECT = new Object();

    /** The handler of the entry returned in competition mode or for a path Kinetic cannot use: it drops every line. */
    private static final InvocationHandler INERT = new InvocationHandler() {
        @Override
        public Object invoke(Object proxy, Method m, Object[] args) {
            try {
                Object o = objectMethod(proxy, m, args, "Kinetic NextFTC entry (inactive)");
                return o != NOT_OBJECT ? o : neutral(m.getReturnType());
            } catch (Throwable t) {
                return null;
            }
        }
    };

    /** Kinetic's {@code TelemetryBackend}: {@code entry(path, ...)} returns the path's cached entry. */
    static final class Backend implements InvocationHandler {
        @Override
        public Object invoke(Object proxy, Method m, Object[] args) {
            try {
                Object o = objectMethod(proxy, m, args, "Kinetic NextFTC telemetry backend");
                if (o != NOT_OBJECT) return o;
                String n = m.getName();
                if (n.equals(ENTRY) && args != null && args.length >= 1) return entryFor(args[0]);
                if (n.equals(CLOSE)) {
                    registered = false; // NextFTC closed it: the next telemetry() call registers again
                    return null;
                }
                return neutral(m.getReturnType());
            } catch (Throwable t) {
                Reflect.fail(KEY + ".backend", t);
                return neutral(m.getReturnType());
            }
        }
    }

    /** The entry for a NextFTC path: the cached one, a new one, or the inactive one (competition mode, bad path). */
    static Object entryFor(Object path) {
        Object inert = inertEntry;
        if (Reflect.off()) { // competition mode: a key seen before keeps its entry (it drops lines), nothing new
            Key seen = path instanceof String ? KEYS.get(path) : null;
            return seen != null ? seen.proxy : inert;
        }
        if (!(path instanceof String)) {
            Reflect.note(KEY + ".path", "A NextFTC telemetry path was not text (" + Reflect.nameOf(path)
                    + "), so it is not shown in Kinetic");
            return inert;
        }
        String raw = (String) path;
        Key k = KEYS.get(raw);
        if (k != null) return k.proxy;
        String key = keyOf(raw);
        Class<?> type = entryType;
        if (key == null || type == null) {
            Reflect.note(KEY + ".emptyPath", "A NextFTC telemetry path had no name, so it is not shown in Kinetic");
            return inert;
        }
        Key nk = new Key(key, topicName(key));
        nk.proxy = Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, nk);
        k = KEYS.putIfAbsent(raw, nk);
        return k != null ? k.proxy : nk.proxy;
    }

    /** The key of a NextFTC path: without leading slashes and surrounding spaces; null when nothing is left. */
    static String keyOf(String path) {
        int from = 0;
        int to = path.length();
        while (from < to && (path.charAt(from) == '/' || path.charAt(from) == ' ')) from++;
        while (to > from && path.charAt(to - 1) == ' ') to--;
        return from >= to ? null : path.substring(from, to);
    }

    /** {@code Telemetry/<key>} with each {@code /} shown as a division slash, as Kinetic's telemetry captions are. */
    static String topicName(String key) {
        return "Telemetry/" + key.replace('/', KineticCore.DIVISION_SLASH);
    }

    // ------------------------------------------------------------------------------------------------ one key

    /** One NextFTC path: its topic slots (one per value type, made on first use) and the OpMode it was admitted in. */
    static final class Key implements InvocationHandler {
        final String key;
        final String topic;
        Object proxy;
        /** The cap generation this key was admitted in (under LOCK). */
        int gen;
        private Out.Slot num;
        private Out.Slot bool;
        private Out.Slot text;
        private Out.Slot array;
        private double[] scratch = new double[0];
        private boolean unsupportedNoted;

        Key(String key, String topic) {
            this.key = key;
            this.topic = topic;
        }

        @Override
        public Object invoke(Object proxy, Method m, Object[] args) {
            try {
                if (Reflect.off()) return neutral(m.getReturnType()); // competition mode: drop at once
                if (m.getName().startsWith(LOG_PREFIX) && args != null && args.length >= 1) {
                    if (admit(this)) write(args[args.length - 1]);
                    return neutral(m.getReturnType());
                }
                Object o = objectMethod(proxy, m, args, topic);
                return o != NOT_OBJECT ? o : neutral(m.getReturnType());
            } catch (Throwable t) {
                Reflect.fail(KEY + ".log", t);
                return neutral(m.getReturnType());
            }
        }

        /**
         * Publishes one value: a number, boolean, text, or array; null is skipped, and anything else logs once and is
         * skipped.
         */
        synchronized void write(Object v) {
            if (v == null) return;
            if (v instanceof Number) {
                if (num == null) num = new Out.Slot(topic, Topic.DOUBLE, "telemetry", null);
                num.put(((Number) v).doubleValue());
            } else if (v instanceof Boolean) {
                if (bool == null) bool = new Out.Slot(topic, Topic.BOOLEAN, "telemetry", null);
                bool.put(((Boolean) v).booleanValue());
            } else if (v instanceof CharSequence) {
                putText(v.toString());
            } else if (!putNumbers(v)) {
                if (v instanceof Object[] || v instanceof Collection || v instanceof boolean[]) {
                    putText(join(v));
                } else if (!unsupportedNoted) {
                    unsupportedNoted = true; // one line per key, and no text built on later lines
                    Reflect.note(KEY + ".type." + key, "NextFTC telemetry key \"" + key + "\" logs "
                            + Reflect.nameOf(v) + ", which Kinetic does not show yet");
                }
            }
        }

        private void putText(String s) {
            if (text == null) text = new Out.Slot(topic, Topic.STRING, "telemetry", null);
            text.put(s);
        }

        /** A number array or a collection of numbers, published as a number array; false for anything else. */
        private boolean putNumbers(Object v) {
            int n;
            if (v instanceof double[]) {
                double[] a = (double[]) v;
                n = a.length;
                putArray(a, n);
                return true;
            } else if (v instanceof float[]) {
                float[] a = (float[]) v;
                n = a.length;
                double[] s = scratch(n);
                for (int i = 0; i < n; i++) s[i] = a[i];
            } else if (v instanceof long[]) {
                long[] a = (long[]) v;
                n = a.length;
                double[] s = scratch(n);
                for (int i = 0; i < n; i++) s[i] = a[i];
            } else if (v instanceof int[]) {
                int[] a = (int[]) v;
                n = a.length;
                double[] s = scratch(n);
                for (int i = 0; i < n; i++) s[i] = a[i];
            } else if (v instanceof Collection && allNumbers((Collection<?>) v)) {
                Collection<?> c = (Collection<?>) v;
                n = c.size();
                double[] s = scratch(n);
                int i = 0;
                for (Object o : c) {
                    if (i >= n) break;
                    s[i++] = ((Number) o).doubleValue();
                }
                n = i;
            } else {
                return false;
            }
            putArray(scratch, n);
            return true;
        }

        private void putArray(double[] a, int n) {
            if (array == null) array = new Out.Slot(topic, Topic.DOUBLE_ARR, "telemetry", null);
            array.put(a, n);
        }

        private double[] scratch(int n) {
            if (scratch.length < n) scratch = new double[n];
            return scratch;
        }

        private static boolean allNumbers(Collection<?> c) {
            if (c.isEmpty()) return true;
            for (Object o : c) {
                if (!(o instanceof Number)) return false;
            }
            return true;
        }

        /** Text arrays and lists as one text value, items separated by a comma and a space. */
        private static String join(Object v) {
            StringBuilder sb = new StringBuilder();
            if (v instanceof boolean[]) {
                boolean[] a = (boolean[]) v;
                for (int i = 0; i < a.length; i++) sb.append(i == 0 ? "" : ", ").append(a[i]);
            } else if (v instanceof Object[]) {
                Object[] a = (Object[]) v;
                for (int i = 0; i < a.length; i++) sb.append(i == 0 ? "" : ", ").append(a[i]);
            } else {
                boolean first = true;
                for (Object o : (Collection<?>) v) {
                    sb.append(first ? "" : ", ").append(o);
                    first = false;
                }
            }
            return sb.toString();
        }
    }

    // ------------------------------------------------------------------------------------------------ the cap

    /**
     * True when {@code k} may publish in this OpMode: admitted already, or a new key while fewer than
     * {@link #MAX_KEYS} keys are in use. A different OpMode name restarts the count. Allocates nothing.
     */
    static boolean admit(Key k) {
        String op = opModeName();
        boolean notice;
        synchronized (LOCK) {
            if (op != capOpMode && (op == null || !op.equals(capOpMode))) restartCapLocked(op);
            if (k.gen == generation) return true;
            if (admitted < MAX_KEYS) {
                admitted++;
                k.gen = generation;
                return true;
            }
            notice = !capNoticed;
            capNoticed = true;
        }
        if (notice) {
            Reflect.warn("Only the first " + MAX_KEYS + " NextFTC telemetry keys in "
                    + (op == null ? "this OpMode" : op) + " became Kinetic topics; later keys are not shown");
        }
        return false;
    }

    private static void restartCapLocked(String op) {
        capOpMode = op;
        generation++;
        admitted = 0;
        capNoticed = false;
    }

    /** A new OpMode was built (the hook's construction call): the cap on new keys starts again. */
    static void newOpMode() {
        String op = opModeName();
        synchronized (LOCK) {
            restartCapLocked(op);
        }
    }

    private static void info(String msg) {
        try {
            KineticCore.get().logInternal("info", msg);
        } catch (Throwable ignored) {
        }
    }

    private static String opModeName() {
        try {
            return KineticCore.get().opModeName();
        } catch (Throwable t) {
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ the hook

    /** The {@code OpModeHook} interface, or null (logged once) when NextFTC v2 is not in the app. */
    private static Class<?> hookType() {
        Class<?> c = Reflect.findClass(OPMODE_HOOK);
        if (c == null || !c.isInterface()) {
            Reflect.note(KEY_HOOK + ".absent", "NextFTC's OpModeHook is not in this app, so KineticNextFtc.hook()"
                    + " returns null");
            return null;
        }
        return c;
    }

    private static Object plainHook(Class<?> hookIface) {
        synchronized (LOCK) {
            Object h = plainHook;
            if (h == null || !hookIface.isInstance(h)) {
                h = Proxy.newProxyInstance(hookIface.getClassLoader(), new Class<?>[]{hookIface},
                        new Hook(new Object[0], new int[0]));
                plainHook = h;
            }
            return h;
        }
    }

    /** Source kinds, in the order of {@link #SOURCE_CLASSES}, after {@link #SKIP} and {@link #RUN}. */
    static final int SKIP = 0, RUN = 1, PEDRO = 2, PINPOINT = 3, OTOS = 4, LIMELIGHT = 5;

    /**
     * The test seam behind {@link #hook(Object...)}: a hook proxy of {@code hookIface} that publishes
     * {@code sources}. Each source is matched once here; one that fits nothing logs one line and is skipped.
     */
    static Object hook(Class<?> hookIface, Object[] sources) {
        Object[] src = sources == null ? new Object[0] : sources.clone();
        int[] kinds = new int[src.length];
        for (int i = 0; i < src.length; i++) {
            kinds[i] = kindOf(src[i]);
            if (kinds[i] == SKIP && src[i] != null) {
                Reflect.note(KEY_HOOK + ".source." + src[i].getClass().getName(), "KineticNextFtc.hook() has no"
                        + " adapter for " + src[i].getClass().getName() + ", so it is not published; pass a"
                        + " Runnable that publishes it");
            }
        }
        return Proxy.newProxyInstance(hookIface.getClassLoader(), new Class<?>[]{hookIface}, new Hook(src, kinds));
    }

    /** The source kind of {@code o} by its class's (or a superclass's) simple name; {@link #SKIP} when none fits. */
    static int kindOf(Object o) {
        if (o == null) return SKIP;
        if (o instanceof Runnable) return RUN;
        for (Class<?> k = o.getClass(); k != null && k != Object.class; k = k.getSuperclass()) {
            String n = k.getSimpleName();
            for (int i = 0; i < SOURCE_CLASSES.length; i++) {
                if (SOURCE_CLASSES[i].equals(n)) return PEDRO + i;
            }
        }
        return SKIP;
    }

    /** Kinetic's {@code OpModeHook}: telemetry, the cap restart, and the sources after each loop. */
    static final class Hook implements InvocationHandler {
        private final Object[] sources;
        private final int[] kinds;

        Hook(Object[] sources, int[] kinds) {
            this.sources = sources;
            this.kinds = kinds;
        }

        @Override
        public Object invoke(Object proxy, Method m, Object[] args) {
            try {
                Object o = objectMethod(proxy, m, args, "Kinetic NextFTC hook");
                if (o != NOT_OBJECT) return o;
                if (Reflect.off()) return neutral(m.getReturnType());
                String n = m.getName();
                if (n.equals(HOOK_CONSTRUCTED)) newOpMode();
                telemetry(); // one volatile read once registered
                for (int i = 0; i < HOOK_LOOPS.length; i++) {
                    if (HOOK_LOOPS[i].equals(n)) {
                        publish();
                        break;
                    }
                }
                return neutral(m.getReturnType());
            } catch (Throwable t) {
                Reflect.fail(KEY_HOOK, t);
                return neutral(m.getReturnType());
            }
        }

        /** Each source with its adapter (each adapter never throws and returns at once in competition mode). */
        void publish() {
            for (int i = 0; i < sources.length; i++) {
                Object s = sources[i];
                switch (kinds[i]) {
                    case RUN:
                        try {
                            ((Runnable) s).run();
                        } catch (Throwable t) {
                            Reflect.fail(KEY_HOOK + ".run", t);
                        }
                        break;
                    case PEDRO:
                        KineticAdapters.pedro(s);
                        break;
                    case PINPOINT:
                        KineticAdapters.pinpoint(s);
                        break;
                    case OTOS:
                        KineticAdapters.otos(s);
                        break;
                    case LIMELIGHT:
                        KineticAdapters.limelight(s, "Limelight");
                        break;
                    default:
                        break;
                }
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ tests

    /** Forgets the registration, every key, the cap, and the shared hook (tests only). */
    static void resetForTests() {
        synchronized (LOCK) {
            registered = false;
            failed = false;
            entryType = null;
            inertEntry = null;
            KEYS.clear();
            capOpMode = null;
            generation++;
            admitted = 0;
            capNoticed = false;
            plainHook = null;
        }
    }

    /** The cached state of a NextFTC path (tests only), or null. */
    static Key keyForTests(String path) {
        return KEYS.get(path);
    }

    /** True while Kinetic's backend is registered (tests only). */
    static boolean registeredForTests() {
        return registered;
    }
}
