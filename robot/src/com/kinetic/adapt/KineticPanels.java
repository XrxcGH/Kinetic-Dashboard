// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Tunables;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Panels adapter (INTEROP-SPEC §4.6): the fields a team already tunes in Panels ({@code @Configurable} classes) show
 * in Kinetic's Tunables page too, one tunable per field, with the source {@code panels}.
 *
 * <p>Call {@link #configurables()} once from an OpMode's {@code init}, after Panels has started:
 *
 * <pre>
 *   public void init() {
 *       KineticPanels.configurables();   // Panels' @Configurable fields become Kinetic tunables
 *   }
 * </pre>
 *
 * <p><b>Rules.</b> Reflection only (nothing from Panels is imported, and its members are read by name), never throws
 * (a missing class or member logs once and returns), and it returns at once in competition mode. Panels and Kinetic can
 * both change the same value; the last change wins, so tune in one tool at a time.
 *
 * <p>Not yet hub-tested: Panels' class and member names ({@code GlobalConfigurables}, {@code getJvmFields},
 * {@code getReference}, and {@code refreshClass}) and when Panels finishes its own search are still to be confirmed on
 * a Control Hub.
 */
public final class KineticPanels {
    private KineticPanels() {
    }

    /**
     * Panels' global configurables object (a Kotlin object with a static {@code INSTANCE}). UNVERIFIED: the package is
     * to be confirmed on a hub (H1); members are matched by name, so only this constant may need to change.
     */
    static final String GLOBAL_CONFIGURABLES = "com.bylazar.configurables.GlobalConfigurables";

    /** Log keys. */
    private static final String KEY = "KineticPanels.configurables";

    /** The configurables object {@link #REFRESH} calls {@code refreshClass} on (the last one read). */
    private static volatile Object lastInstance;

    /** Tells Panels to re-read a class after Kinetic writes one of its fields (added once per Tunables). */
    private static final Tunables.AfterWrite REFRESH = new Tunables.AfterWrite() {
        @Override
        public void afterWrite(String id, String source, Class<?> rootClass) {
            if (!Tunables.SOURCE_PANELS.equals(source)) return;
            refresh(lastInstance, rootClass);
        }
    };

    /**
     * Adds every field Panels lists in {@code GlobalConfigurables.INSTANCE.getJvmFields()} as a Kinetic tunable, one by
     * one: the group is the field's class's simple name and the id is {@code <SimpleClass>.<field>} (for example
     * {@code ArmConstants.kP}), private fields included. A field whose type is a plain class is added as a nested
     * group.
     * A field Kinetic cannot tune yet (a boxed number, a {@code List}, a {@code Map}, or a library object) is skipped
     * with one warning per field. A field already registered (by {@code Kinetic.tunables},
     * {@code Kinetic.tunableField}, or {@code Kinetic.tunablesFromAnnotations}) keeps its first name, so it is listed
     * once. When the app changes one of these values, Kinetic asks Panels to re-read that class so Panels shows the
     * new value too.
     *
     * <p>Call it from an OpMode's {@code init} (not from a static block or a hook), so Panels has found its classes
     * first; calling it again adds only fields that are new. It returns at once in competition mode and never throws.
     *
     * <p>Not yet hub-tested: Panels' member names and the time its search finishes are still to be confirmed on a
     * Control Hub. If they differ, one warning is logged and nothing is added.
     *
     * <pre>KineticPanels.configurables();</pre>
     */
    public static void configurables() {
        try {
            KineticCore core = KineticCore.get();
            if (core.off()) return;
            Class<?> c = Reflect.findClass(GLOBAL_CONFIGURABLES);
            if (c == null) {
                Reflect.note(KEY + ".absent", "Panels' configurables are not in this app, so"
                        + " KineticPanels.configurables() adds nothing");
                return;
            }
            Field f = Reflect.field(c, "INSTANCE");
            Object instance = null;
            if (f != null && Modifier.isStatic(f.getModifiers())) instance = f.get(null);
            if (instance == null) {
                Reflect.note(KEY + ".instance", "Cannot read Panels' configurables (" + c.getName()
                        + ".INSTANCE), so KineticPanels.configurables() adds nothing");
                return;
            }
            configurables(core, instance);
        } catch (Throwable t) {
            Reflect.fail(KEY, t);
        }
    }

    /**
     * The test seam behind {@link #configurables()}: registers the fields {@code instance.getJvmFields()} lists with
     * {@code core}'s tunables. Returns how many tunables were added (0 in competition mode). Never throws.
     */
    static int configurables(KineticCore core, Object instance) {
        try {
            if (core == null || instance == null || core.off()) return 0;
            Tunables t = core.tunables();
            Method getJvmFields = Reflect.method(instance.getClass(), "getJvmFields", 0);
            if (getJvmFields == null) {
                Reflect.note(KEY + ".getJvmFields", "Panels' configurables have no getJvmFields(), so"
                        + " KineticPanels.configurables() adds nothing");
                return 0;
            }
            Object list = Reflect.invoke(instance, getJvmFields, Reflect.NO_ARGS, KEY + ".getJvmFields");
            List<Field> fields = referencedFields(list);
            lastInstance = instance;
            t.addAfterWrite(REFRESH);
            int before = t.size();
            Set<Class<?>> classes = new LinkedHashSet<Class<?>>();
            for (int i = 0; i < fields.size(); i++) {
                Field f = fields.get(i);
                Class<?> owner = f.getDeclaringClass();
                t.registerField(simpleName(owner), f.getName(), f, null, Tunables.SOURCE_PANELS);
                classes.add(owner);
            }
            int added = t.size() - before;
            // a saved value applied just now is a Kinetic write too: Panels re-reads each class once
            if (added > 0) {
                for (Class<?> owner : classes) refresh(instance, owner);
            }
            core.logInternal("info", "Panels: added " + added + (added == 1 ? " tunable" : " tunables") + " from "
                    + fields.size() + (fields.size() == 1 ? " configurable field" : " configurable fields"));
            return added;
        } catch (Throwable t) {
            Reflect.fail(KEY, t);
            return 0;
        }
    }

    /**
     * The {@code java.lang.reflect.Field} of each entry of Panels' list ({@code getReference()} of each
     * {@code GenericField}), in order; entries without one are logged once and skipped.
     */
    private static List<Field> referencedFields(Object list) {
        List<Field> out = new ArrayList<Field>();
        if (list == null) return out;
        Iterable<?> items;
        if (list instanceof Iterable) {
            items = (Iterable<?>) list;
        } else if (list instanceof Object[]) {
            List<Object> l = new ArrayList<Object>();
            for (Object o : (Object[]) list) l.add(o);
            items = l;
        } else {
            Reflect.note(KEY + ".list", "Panels' getJvmFields() returned " + Reflect.nameOf(list)
                    + ", not a list, so KineticPanels.configurables() adds nothing");
            return out;
        }
        for (Object item : items) {
            if (item == null) continue;
            Object ref = item instanceof Field ? item : Reflect.invoke(item,
                    Reflect.method(item.getClass(), "getReference", 0), Reflect.NO_ARGS, KEY + ".getReference");
            if (ref instanceof Field) {
                out.add((Field) ref);
            } else {
                Reflect.note(KEY + ".reference." + item.getClass().getName(), "A Panels configurable ("
                        + item.getClass().getName() + ") has no field Kinetic can read; it is skipped");
            }
        }
        return out;
    }

    /** The class's simple name, or its binary name after the package when it has none. */
    private static String simpleName(Class<?> c) {
        String s = c.getSimpleName();
        if (s != null && !s.isEmpty()) return s;
        String n = c.getName();
        return n.substring(n.lastIndexOf('.') + 1);
    }

    /**
     * Calls Panels' {@code refreshClass(Class)} on {@code instance} so Panels re-reads {@code c}'s values. A missing
     * method is logged once. Never throws.
     */
    static void refresh(Object instance, Class<?> c) {
        if (instance == null || c == null) return;
        Method m = refreshMethod(instance.getClass());
        if (m == null) {
            Reflect.note(KEY + ".refreshClass", "Panels' configurables have no refreshClass(Class), so Panels shows"
                    + " a value Kinetic changed only after Panels reloads");
            return;
        }
        Reflect.invoke(instance, m, new Object[]{c}, KEY + ".refreshClass");
    }

    /**
     * The public one-argument {@code refreshClass} method that takes a {@code Class}, or null. Looked up here rather
     * than through {@code Reflect.method}, which skips methods that return nothing.
     */
    private static Method refreshMethod(Class<?> k) {
        try {
            for (Method m : k.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals("refreshClass") && p.length == 1 && p[0].isAssignableFrom(Class.class)) {
                    try {
                        m.setAccessible(true);
                    } catch (Throwable ignored) {
                        // a public method of a public class works without it
                    }
                    return m;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }
}
