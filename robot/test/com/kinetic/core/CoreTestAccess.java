package com.kinetic.core;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Test-only access to package-private and private core internals (tests in other packages use it). */
public final class CoreTestAccess {
    private CoreTestAccess() {
    }

    /** Topics announced since the last call (names, in order, deduplicated). */
    public static List<String> drainAnnouncedNames(TopicStore s) {
        List<String> out = new ArrayList<String>();
        List<Topic> l = s.drainAnnouncements();
        if (l != null) for (Topic t : l) out.add(t.name);
        return out;
    }

    /** Removes every topic and empties the queues (a clean store for the next test). */
    public static void clear(TopicStore s) {
        for (Topic t : s.all()) s.remove(t.name);
        s.drainAnnouncements();
        s.drainUnannouncements();
        s.drainValues();
    }

    /** Runs the app's "set" command (ClientCommands.handleSet); its IllegalArgumentException or IllegalStateException is rethrown. */
    public static void set(KineticCore core, String name, Object value) {
        try {
            Method m = ClientCommands.class.getDeclaredMethod("handleSet", Map.class);
            m.setAccessible(true);
            m.invoke(core.commands, Json.obj("t", "set", "name", name, "value", value));
        } catch (InvocationTargetException e) {
            Throwable c = e.getCause();
            if (c instanceof RuntimeException) throw (RuntimeException) c;
            throw new RuntimeException(c);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /**
     * Runs the app's "hwSet" command (ClientCommands.handleHwSet) with the fields in {@code m} (name, prop, value) and
     * returns the handler's message. The core's IllegalArgumentException or IllegalStateException (or the handler's
     * runtime exception) is rethrown; a checked exception from the handler is wrapped in a RuntimeException.
     */
    public static String hwSet(KineticCore core, Map<String, Object> m) {
        try {
            Method h = ClientCommands.class.getDeclaredMethod("handleHwSet", WsClient.class, Map.class);
            h.setAccessible(true);
            return (String) h.invoke(core.commands, null, m);
        } catch (InvocationTargetException e) {
            Throwable c = e.getCause();
            if (c instanceof RuntimeException) throw (RuntimeException) c;
            throw new RuntimeException(c);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }
}
