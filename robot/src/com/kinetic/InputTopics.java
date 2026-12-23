// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Topics the dashboard writes and robot code reads: numbers (also ones whose value the robot code owns), switches,
 * text, choosers, and buttons.
 */
final class InputTopics {
    private static final ConcurrentHashMap<String, TunableState> TUNABLE_STATES =
            new ConcurrentHashMap<String, TunableState>();
    private static final ConcurrentHashMap<Class<?>, EnumInfo> ENUMS = new ConcurrentHashMap<Class<?>, EnumInfo>();

    private InputTopics() {
    }

    static Topic input(String name, String type, String kind, Object def) {
        TopicStore s = Kinetic.store();
        Topic t = s.get(name);
        if (t != null && t.writable() && kind.equals(t.kind()) && type.equals(t.type())) return t;
        return s.define(name, type, kind, true, null, def);
    }

    /** See {@link Kinetic#number(String, double)}. */
    static double number(String name, double def) {
        if (Kinetic.off()) return def;
        try {
            Topic t = Kinetic.store().get(name);
            if (t == null || !t.writable() || !"number".equals(t.kind()) || !Topic.DOUBLE.equals(t.type())) {
                t = input(name, Topic.DOUBLE, "number", Double.valueOf(def)); // boxes only when defining
            }
            Object v = t.value();
            return v instanceof Double ? (Double) v : def;
        } catch (Throwable e) {
            Kinetic.failOnce("number", name, e);
            return def;
        }
    }

    /** See {@link Kinetic#number(String, double, double, double, double)}. */
    static double number(String name, double def, double min, double max, double step) {
        if (Kinetic.off()) return def;
        if (name == null) return def;
        if (Double.isInfinite(min) || Double.isInfinite(max) || (!Double.isNaN(min) && !Double.isNaN(max) && min > max)
                || Double.isInfinite(step) || step < 0) {
            Kinetic.logOnce("number-range:" + name, "error", "Kinetic.number(" + name + "): invalid range (min "
                    + min + ", max " + max + ", step " + step + "); the range is ignored");
            return number(name, def);
        }
        return Kinetic.topic(name).min(min).max(max).step(step).number(def);
    }

    /** See {@link Kinetic#toggle}. */
    static boolean toggle(String name, boolean def) {
        if (Kinetic.off()) return def;
        try {
            Topic t = input(name, Topic.BOOLEAN, "toggle", def);
            Object v = t.value();
            return v instanceof Boolean ? (Boolean) v : def;
        } catch (Throwable e) {
            Kinetic.failOnce("toggle", name, e);
            return def;
        }
    }

    /** See {@link Kinetic#text}. */
    static String text(String name, String def) {
        if (Kinetic.off()) return def;
        try {
            Topic t = input(name, Topic.STRING, "text", def == null ? "" : def);
            Object v = t.value();
            return v instanceof String ? (String) v : def;
        } catch (Throwable e) {
            Kinetic.failOnce("text", name, e);
            return def;
        }
    }

    /** See {@link Kinetic#chooser(String, String[], String)}. */
    static String chooser(String name, String[] options, String def) {
        if (Kinetic.off()) return def;
        try {
            return chooserImpl(name, options == null ? TopicValues.NO_STRINGS : options, def, true);
        } catch (Throwable e) {
            Kinetic.failOnce("chooser", name, e);
            return def;
        }
    }

    /**
     * copy: opts belongs to the caller (copied only when the topic is defined, so an unchanged chooser called every loop
     * allocates nothing); false for a private array.
     */
    private static String chooserImpl(String name, String[] opts, String def, boolean copy) {
        String d = def != null ? def : (opts.length > 0 ? opts[0] : "");
        Topic t = Kinetic.store().get(name);
        boolean ok = t != null && t.writable() && "chooser".equals(t.kind()) && Topic.STRING.equals(t.type());
        if (ok) {
            Map<String, Object> m = t.meta();
            Object cur = m == null ? null : m.get("options");
            ok = cur == opts || (cur instanceof String[] && Arrays.equals((String[]) cur, opts));
        }
        if (!ok) {
            String[] o = copy && opts.length > 0 ? opts.clone() : opts;
            t = Kinetic.store().define(name, Topic.STRING, "chooser", true, Json.obj("options", o, "default", d), d);
        }
        Object v = t.value();
        return v instanceof String ? (String) v : d;
    }

    private static final class EnumInfo {
        final Object[] constants;
        final String[] names;

        EnumInfo(Class<?> c) {
            constants = c.getEnumConstants();
            names = new String[constants.length];
            for (int i = 0; i < constants.length; i++) names[i] = ((Enum<?>) constants[i]).name();
        }
    }

    /** See {@link Kinetic#chooser(String, Enum)}. */
    @SuppressWarnings("unchecked")
    static <E extends Enum<E>> E chooser(String name, E def) {
        if (def == null) {
            Kinetic.logOnce("chooser-null:" + name, "error",
                    "Kinetic.chooser(" + name + ", null): pass a default constant");
            return null;
        }
        if (Kinetic.off()) return def;
        try {
            Class<E> cls = def.getDeclaringClass();
            EnumInfo info = ENUMS.get(cls);
            if (info == null) {
                info = new EnumInfo(cls);
                ENUMS.putIfAbsent(cls, info);
            }
            String sel = chooserImpl(name, info.names, def.name(), false);
            for (int i = 0; i < info.names.length; i++) {
                if (info.names[i].equals(sel)) return (E) info.constants[i];
            }
            return def;
        } catch (Throwable e) {
            Kinetic.failOnce("chooser", name, e);
            return def;
        }
    }

    /** See {@link Kinetic#button}. */
    static boolean button(String name) {
        if (Kinetic.off()) return false;
        try {
            Topic t = input(name, Topic.BOOLEAN, "button", Boolean.FALSE);
            return Kinetic.store().consumeButton(t);
        } catch (Throwable e) {
            Kinetic.failOnce("button", name, e);
            return false;
        }
    }

    private static final class TunableState {
        final KineticTopic handle;
        long seen;

        TunableState(KineticTopic h) {
            handle = h;
        }
    }

    private static double read(String name, KineticDoubleGetter getter) {
        if (getter == null) return Double.NaN;
        try {
            return getter.get();
        } catch (Throwable t) {
            Kinetic.failOnce("tunable.get", name, t);
            return Double.NaN;
        }
    }

    /** See {@link Kinetic#tunable(String, KineticDoubleGetter, KineticDoubleSetter)}; ranged = min, max, and step apply. */
    static double tunable(String name, KineticDoubleGetter getter, KineticDoubleSetter setter, double min,
            double max, double step, boolean ranged) {
        if (Kinetic.off() || name == null) return read(name, getter);
        try {
            TunableState st = TUNABLE_STATES.get(name);
            if (st == null) {
                TunableState n = new TunableState(Kinetic.topic(name));
                st = TUNABLE_STATES.putIfAbsent(name, n);
                if (st == null) st = n;
            }
            KineticTopic h = st.handle;
            if (ranged) h.min(min).max(max).step(step);
            double g = read(name, getter);
            Topic t = h.numberTopic(g);
            synchronized (st) {
                long seq = t.dashboardSetCount();
                if (seq != st.seen) {
                    st.seen = seq;
                    Object v = t.value();
                    double nv = h.clamp(v instanceof Double ? ((Double) v).doubleValue() : g, g);
                    if (setter != null) {
                        try {
                            setter.set(nv);
                        } catch (Throwable e) {
                            Kinetic.failOnce("tunable.set", name, e);
                        }
                    }
                    return nv;
                }
            }
            Kinetic.store().setDouble(t, g, KineticCore.now());
            return g;
        } catch (Throwable e) {
            Kinetic.failOnce("tunable", name, e);
            return read(name, getter);
        }
    }
}
