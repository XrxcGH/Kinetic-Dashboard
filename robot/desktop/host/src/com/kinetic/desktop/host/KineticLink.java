package com.kinetic.desktop.host;

import com.qualcomm.ftccommon.FtcEventLoop;

import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The simulator's link to Kinetic's robot library, which provides {@code OpModeControl}, the device list, telemetry
 * topics, and the server the app connects to (spec §5.3, Q22).
 *
 * <ul>
 *   <li><b>Kinetic installed</b> (the team's code has {@code com.kinetic.ftc.KineticHooks}): the team's own copy runs.
 *   The host only plays the SDK: FIRST's hook scan finds the team's {@code @OnCreate} and {@code @OnCreateEventLoop}
 *   hooks, which start {@code KineticCore} (5810, with the fallback port) and attach the team's {@code FtcPlatform}.
 *   The host never starts a core of its own.</li>
 *   <li><b>Not installed</b>: the host loads Kinetic's library from {@code --kinetic-lib} in a class loader of its
 *   own (so it is not in the code path, and its tuning OpModes are not listed) and fires the same hooks, so the run
 *   gets the same core, control, and topics.</li>
 * </ul>
 *
 * Everything here goes through reflection: the library's classes may live in a loader the host cannot see at compile
 * time. Nothing here throws into the run.
 */
final class KineticLink {
    static final String HOOKS = "com.kinetic.ftc.KineticHooks";
    static final String CORE = "com.kinetic.core.KineticCore";

    private final ClassLoader loader;
    private final boolean bundled;
    private final URLClassLoader own;

    private KineticLink(ClassLoader loader, boolean bundled, URLClassLoader own) {
        this.loader = loader;
        this.bundled = bundled;
        this.own = own;
    }

    /** True when the team's code (the host's class path) has Kinetic's library. */
    static boolean installed(ClassLoader teamLoader) {
        try {
            Class.forName(HOOKS, false, teamLoader);
            return true;
        } catch (ClassNotFoundException | LinkageError e) {
            return false;
        }
    }

    /** The team's own copy (its hooks run from FIRST's hook scan). */
    static KineticLink team(ClassLoader teamLoader) {
        return new KineticLink(teamLoader, false, null);
    }

    /** Kinetic's library from a classes folder or jar, in its own loader under the team's. */
    static KineticLink bundled(File library, ClassLoader teamLoader) throws java.io.IOException {
        if (!library.exists()) throw new java.io.FileNotFoundException("Kinetic's robot library was not found: " + library);
        URLClassLoader l = new URLClassLoader(new URL[]{library.toURI().toURL()}, teamLoader);
        return new KineticLink(l, true, l);
    }

    boolean isBundled() {
        return bundled;
    }

    /** Fires the bundled library's hooks as the SDK would (the team's run from FIRST's scan instead). */
    void fireCreateHooks(FtcEventLoop eventLoop) throws ReflectiveOperationException {
        if (!bundled) return;
        Class<?> hooks = Class.forName(HOOKS, true, loader);
        Object context = AppUtil.getInstance().getApplication();
        invokeStatic(hooks, "onCreate", new Class<?>[]{android.content.Context.class}, context);
        invokeStatic(hooks, "onCreateEventLoop", new Class<?>[]{android.content.Context.class, FtcEventLoop.class},
                context, eventLoop);
    }

    /** The bundled library's {@code @OnDestroy} hook (the team's runs from FIRST's hook filter). */
    void fireDestroyHook() {
        if (!bundled) return;
        try {
            Class<?> hooks = Class.forName(HOOKS, true, loader);
            invokeStatic(hooks, "onDestroy", new Class<?>[]{android.content.Context.class},
                    AppUtil.getInstance().getApplication());
        } catch (ReflectiveOperationException | RuntimeException | LinkageError ignored) {
            // the run is ending
        }
    }

    private static Object invokeStatic(Class<?> c, String name, Class<?>[] types, Object... args)
            throws ReflectiveOperationException {
        Method m = c.getMethod(name, types);
        m.setAccessible(true);
        try {
            return m.invoke(null, args);
        } catch (InvocationTargetException e) {
            Throwable t = e.getCause();
            if (t instanceof RuntimeException) throw (RuntimeException) t;
            if (t instanceof Error) throw (Error) t;
            throw e;
        }
    }

    // ------------------------------------------------------------------------------------------------ the core

    /** The library's core (created with the class; its server runs only once the hooks started it), or null. */
    private Object core() {
        try {
            return Class.forName(CORE, true, loader).getMethod("get").invoke(null);
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            return null;
        }
    }

    /** The core's port, or -1. */
    int port() {
        Object c = core();
        try {
            return c == null ? -1 : (Integer) c.getClass().getMethod("port").invoke(c);
        } catch (ReflectiveOperationException | RuntimeException e) {
            return -1;
        }
    }

    /**
     * Marks the robot as a simulator in the app's hello message (the app shows it on the connection bar), keeping the
     * name, SDK, app, and device the library's hooks set.
     */
    void markSimulated() {
        Object c = core();
        if (c == null) return;
        try {
            Class<?> k = c.getClass();
            k.getMethod("setRobotInfo", String.class, String.class, String.class, String.class, boolean.class)
                    .invoke(c, field(c, "robotName"), field(c, "sdk"), field(c, "rcApp"), field(c, "device"), true);
        } catch (ReflectiveOperationException | RuntimeException ignored) {
            // an older library: the app still connects
        }
    }

    private static String field(Object o, String name) {
        try {
            Field f = o.getClass().getDeclaredField(name);
            f.setAccessible(true);
            Object v = f.get(o);
            return v == null ? null : String.valueOf(v);
        } catch (ReflectiveOperationException | RuntimeException e) {
            return null;
        }
    }

    /** The library's OpModeControl (the team's FtcPlatform), or null when none is attached. */
    private Object control() {
        Object c = core();
        if (c == null) return null;
        try {
            Field f = c.getClass().getDeclaredField("opModeControl");
            f.setAccessible(true);
            return f.get(c);
        } catch (ReflectiveOperationException | RuntimeException e) {
            return null;
        }
    }

    /** The library's OpMode listener (its FtcPlatform, which is also its OpModeControl), or null. */
    Object opModeListener() {
        return control();
    }

    /** {@code OpModeControl.init(name)}: false when no control is attached. */
    boolean init(String name) throws Exception {
        return call("init", new Class<?>[]{String.class}, name);
    }

    boolean start() throws Exception {
        return call("start", new Class<?>[0]);
    }

    boolean stop() throws Exception {
        return call("stop", new Class<?>[0]);
    }

    private boolean call(String method, Class<?>[] types, Object... args) throws Exception {
        Object ctl = control();
        if (ctl == null) return false;
        Class<?> oc = Class.forName("com.kinetic.core.OpModeControl", false, ctl.getClass().getClassLoader());
        try {
            oc.getMethod(method, types).invoke(ctl, args);
        } catch (InvocationTargetException e) {
            Throwable t = e.getCause();
            if (t instanceof Exception) throw (Exception) t;
            throw e;
        }
        return true;
    }

    /** Every topic value whose name starts with {@code prefix} (empty when no core runs). */
    Map<String, Object> topics(String prefix) {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        Object c = core();
        if (c == null) return out;
        try {
            Object store = c.getClass().getMethod("topics").invoke(c);
            @SuppressWarnings("unchecked")
            Map<String, Object> all = (Map<String, Object>) store.getClass().getMethod("allValues").invoke(store);
            for (Map.Entry<String, Object> e : all.entrySet()) {
                if (e.getKey().startsWith(prefix)) out.put(e.getKey(), e.getValue());
            }
        } catch (ReflectiveOperationException | RuntimeException ignored) {
            // no topics
        }
        return out;
    }

    /** Stops the core's server (the run is over; the process may live on, as in a test). */
    void stopCore() {
        Object c = core();
        if (c == null) return;
        try {
            c.getClass().getMethod("stop").invoke(c);
        } catch (ReflectiveOperationException | RuntimeException ignored) {
            // the run is ending
        }
    }

    void close() {
        if (own != null) {
            try {
                own.close();
            } catch (java.io.IOException ignored) {
                // nothing to do
            }
        }
    }
}
