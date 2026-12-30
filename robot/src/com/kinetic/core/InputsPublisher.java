// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import com.kinetic.Kinetic;
import com.kinetic.KineticInput;
import com.kinetic.KineticTopic;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Publishes an inputs object (AdvantageKit style) in one call: {@code Kinetic.inputs(group, inputs)}. Every public
 * instance field becomes the topic {@code <group>/<field>}.
 *
 * <p>Supported field types: {@code double}, {@code float}, {@code long}, {@code int}, {@code short}, and {@code byte}
 * (double topics); {@code boolean}; {@code String} (null is sent as ""); enums (by {@code name()}, null as "");
 * {@code double[]}, {@code float[]}, {@code long[]}, and {@code int[]} (double[] topics); {@code boolean[]};
 * {@code String[]}; and a nested inputs object one level deep (a field whose type is a class of the team's with public
 * fields: its fields are published as {@code <group>/<field>/<nested field>}; a null nested object publishes nothing).
 * Anything else is skipped, with one Kinetic log line per class that names the skipped fields; it never throws.
 *
 * <p>Cost: the field list is built once per class (reflection on the first call), and the topic handles once per class
 * and group. A call with nothing changed reads each field, compares it with the topic's current value, and allocates
 * nothing; a changed value is put (one boxed {@code Double} for a number, one copy for an array). No-op in competition
 * mode.
 */
public final class InputsPublisher {
    private InputsPublisher() {
    }

    // field kinds
    static final int SKIP = 0, DOUBLE = 1, FLOAT = 2, LONG = 3, INT = 4, SHORT = 5, BYTE = 6, BOOLEAN = 7, STRING = 8,
            ENUM = 9, DOUBLES = 10, FLOATS = 11, LONGS = 12, INTS = 13, BOOLEANS = 14, STRINGS = 15, NESTED = 16;

    private static final ConcurrentHashMap<Class<?>, Shape> SHAPES = new ConcurrentHashMap<Class<?>, Shape>();
    /** How many classes were scanned by reflection (tests: the field list is built once per class). */
    static final AtomicInteger SCANS = new AtomicInteger();
    private static volatile boolean nullLogged;

    /**
     * Publishes every supported public field of {@code inputs} under {@code group + "/" + field name} ("Lift" and "Lift/"
     * are the same group; null or "" publishes the bare field names). Never throws; no-op in competition mode.
     */
    public static void publish(String group, Object inputs) {
        KineticCore core = KineticCore.get();
        if (core.off()) return;
        if (inputs == null) {
            if (!nullLogged) {
                nullLogged = true;
                core.logInternal("warn", "Kinetic.inputs(" + group + ", null): there is no object to publish");
            }
            return;
        }
        Shape shape = shape(inputs.getClass());
        shape.binding(group == null ? "" : group).publish(inputs, core.topics());
    }

    /** Forgets every cached class and binding (tests). */
    static void clear() {
        synchronized (SHAPES) {
            SHAPES.clear();
            SCANS.set(0);
            nullLogged = false;
        }
    }

    static Shape shape(Class<?> c) {
        Shape s = SHAPES.get(c);
        if (s != null) return s;
        synchronized (SHAPES) {
            s = SHAPES.get(c);
            if (s == null) {
                s = new Shape(c);
                SHAPES.put(c, s);
            }
            return s;
        }
    }

    /** "Lift" and "Lift/" → "Lift/"; "" → "" (the root). */
    static String prefix(String group) {
        int end = group.length();
        while (end > 0 && group.charAt(end - 1) == '/') end--;
        return end == 0 ? "" : group.substring(0, end) + "/";
    }

    /** The kind of a field type; NESTED for a class of the team's with public instance fields. */
    static int kindOf(Class<?> t) {
        if (t == double.class) return DOUBLE;
        if (t == float.class) return FLOAT;
        if (t == long.class) return LONG;
        if (t == int.class) return INT;
        if (t == short.class) return SHORT;
        if (t == byte.class) return BYTE;
        if (t == boolean.class) return BOOLEAN;
        if (t == String.class) return STRING;
        if (t.isEnum()) return ENUM;
        if (t == double[].class) return DOUBLES;
        if (t == float[].class) return FLOATS;
        if (t == long[].class) return LONGS;
        if (t == int[].class) return INTS;
        if (t == boolean[].class) return BOOLEANS;
        if (t == String[].class) return STRINGS;
        if (t.isPrimitive() || t.isArray() || t.isInterface() || t.isAnnotation()) return SKIP;
        String n = t.getName();
        if (n.startsWith("java.") || n.startsWith("javax.") || n.startsWith("android.") || n.startsWith("kotlin.")) {
            return SKIP;
        }
        for (Field f : t.getFields()) {
            if (!Modifier.isStatic(f.getModifiers())) return NESTED;
        }
        return SKIP;
    }

    /** The cached field list of one class (built by reflection once). */
    static final class Shape {
        final Class<?> type;
        final Field[] fields;
        final int[] kinds;
        final String[] roles;
        final String[] units;
        /** Fields of NESTED kind, by name, for the "more than one level" log line. */
        final String deepNames;
        private final ConcurrentHashMap<String, Binding> bindings = new ConcurrentHashMap<String, Binding>();
        private volatile boolean deepLogged;

        Shape(Class<?> c) {
            SCANS.incrementAndGet();
            type = c;
            List<Field> fl = new ArrayList<Field>();
            List<Integer> kl = new ArrayList<Integer>();
            StringBuilder skipped = new StringBuilder();
            StringBuilder deep = new StringBuilder();
            Field[] all;
            try {
                all = c.getFields();
            } catch (Throwable t) {
                all = new Field[0];
                log("error", "Kinetic.inputs cannot read the fields of " + c.getName() + ": " + t);
            }
            for (Field f : all) {
                if (Modifier.isStatic(f.getModifiers()) || f.isSynthetic()) continue;
                int k;
                try {
                    k = kindOf(f.getType());
                } catch (Throwable t) {
                    k = SKIP;
                }
                if (k == SKIP) {
                    if (skipped.length() > 0) skipped.append(", ");
                    skipped.append(f.getName()).append(" (").append(f.getType().getSimpleName()).append(')');
                    continue;
                }
                try {
                    f.setAccessible(true); // a public field of a class that is not public (fails soft below)
                } catch (Throwable ignored) {
                }
                if (k == NESTED) {
                    if (deep.length() > 0) deep.append(", ");
                    deep.append(f.getName());
                }
                fl.add(f);
                kl.add(k);
            }
            int n = fl.size();
            fields = fl.toArray(new Field[n]);
            kinds = new int[n];
            roles = new String[n];
            units = new String[n];
            for (int i = 0; i < n; i++) {
                kinds[i] = kl.get(i);
                KineticInput a = null;
                try {
                    a = fields[i].getAnnotation(KineticInput.class);
                } catch (Throwable ignored) {
                }
                roles[i] = a == null || a.role().length() == 0 ? null : a.role();
                units[i] = a == null || a.units().length() == 0 ? null : a.units();
            }
            deepNames = deep.toString();
            if (skipped.length() > 0) {
                log("warn", "Kinetic.inputs skips these fields of " + c.getSimpleName()
                        + " because their type is not supported: " + skipped);
            } else if (n == 0) {
                log("warn", "Kinetic.inputs found no public fields to publish in " + c.getSimpleName());
            }
        }

        Binding binding(String group) {
            Binding b = bindings.get(group);
            if (b != null) return b;
            synchronized (this) {
                b = bindings.get(group);
                if (b == null) {
                    b = new Binding(this, prefix(group), 0);
                    bindings.put(group, b);
                }
                return b;
            }
        }

        /** Logs once per class that its nested fields are past the one-level limit. */
        void logDeep(String outer) {
            if (deepLogged || deepNames.length() == 0) return;
            deepLogged = true;
            log("warn", "Kinetic.inputs publishes nested inputs objects one level deep, so these fields of "
                    + type.getSimpleName() + " (inside " + outer + ") are skipped: " + deepNames);
        }
    }

    /** One class under one group: the topic handles of every field, and the nested bindings (one level). */
    static final class Binding {
        final Shape shape;
        final String[] names;
        final KineticTopic[] topics;
        final Binding[] nested;
        /** True until the slot's first put (the first call always puts, so the metadata is announced). */
        final boolean[] first;
        /** True once a slot's failure was logged (one line per slot). */
        final boolean[] failed;

        Binding(Shape shape, String prefix, int depth) {
            this.shape = shape;
            int n = shape.fields.length;
            names = new String[n];
            topics = new KineticTopic[n];
            nested = new Binding[n];
            first = new boolean[n];
            failed = new boolean[n];
            String group = prefix.length() == 0 ? null : prefix.substring(0, prefix.length() - 1);
            for (int i = 0; i < n; i++) {
                String name = prefix + shape.fields[i].getName();
                names[i] = name;
                first[i] = true;
                if (shape.kinds[i] == NESTED) {
                    if (depth == 0) {
                        Shape inner = shape(shape.fields[i].getType());
                        inner.logDeep(shape.type.getSimpleName());
                        nested[i] = new Binding(inner, name + "/", depth + 1);
                    }
                    continue;
                }
                KineticTopic h = Kinetic.topic(name);
                if (shape.units[i] != null) h.units(shape.units[i]);
                if (shape.roles[i] != null) {
                    h.role(shape.roles[i]);
                    if (group != null) h.group(group);
                }
                topics[i] = h;
            }
        }

        void publish(Object obj, TopicStore s) {
            int[] kinds = shape.kinds;
            Field[] fields = shape.fields;
            for (int i = 0; i < kinds.length; i++) {
                try {
                    Field f = fields[i];
                    switch (kinds[i]) {
                        case DOUBLE:
                            number(i, s, f.getDouble(obj));
                            break;
                        case FLOAT:
                            number(i, s, f.getFloat(obj));
                            break;
                        case LONG:
                            number(i, s, (double) f.getLong(obj));
                            break;
                        case INT:
                            number(i, s, f.getInt(obj));
                            break;
                        case SHORT:
                            number(i, s, f.getShort(obj));
                            break;
                        case BYTE:
                            number(i, s, f.getByte(obj));
                            break;
                        case BOOLEAN:
                            bool(i, s, f.getBoolean(obj));
                            break;
                        case STRING: {
                            Object v = f.get(obj);
                            text(i, s, v == null ? "" : (String) v);
                            break;
                        }
                        case ENUM: {
                            Object v = f.get(obj);
                            text(i, s, v == null ? "" : ((Enum<?>) v).name());
                            break;
                        }
                        case DOUBLES:
                            topics[i].put((double[]) f.get(obj)); // compares with the current value; no allocation
                            break;
                        case FLOATS:
                            topics[i].put((float[]) f.get(obj));
                            break;
                        case LONGS:
                            topics[i].put((long[]) f.get(obj));
                            break;
                        case INTS:
                            topics[i].put((int[]) f.get(obj));
                            break;
                        case BOOLEANS:
                            topics[i].put((boolean[]) f.get(obj));
                            break;
                        case STRINGS:
                            topics[i].put((String[]) f.get(obj));
                            break;
                        case NESTED: {
                            Binding b = nested[i];
                            if (b == null) break; // past the one-level limit
                            Object v = f.get(obj);
                            if (v != null) b.publish(v, s);
                            break;
                        }
                        default:
                            break;
                    }
                } catch (Throwable t) {
                    if (!failed[i]) {
                        failed[i] = true;
                        log("error", "Kinetic.inputs cannot publish " + names[i] + ": " + t);
                    }
                }
            }
        }

        private void number(int i, TopicStore s, double v) {
            if (!first[i]) {
                Topic t = s.get(names[i]);
                if (t != null && Topic.DOUBLE.equals(t.type())) {
                    Object cur = t.value();
                    if (cur instanceof Double
                            && Double.doubleToLongBits(((Double) cur).doubleValue()) == Double.doubleToLongBits(v)) {
                        return;
                    }
                }
            }
            first[i] = false;
            topics[i].put(v);
        }

        private void bool(int i, TopicStore s, boolean v) {
            if (!first[i]) {
                Topic t = s.get(names[i]);
                if (t != null && Topic.BOOLEAN.equals(t.type())) {
                    Object cur = t.value();
                    if (cur instanceof Boolean && ((Boolean) cur).booleanValue() == v) return;
                }
            }
            first[i] = false;
            topics[i].put(v);
        }

        private void text(int i, TopicStore s, String v) {
            if (!first[i]) {
                Topic t = s.get(names[i]);
                if (t != null && Topic.STRING.equals(t.type()) && v.equals(t.value())) return;
            }
            first[i] = false;
            topics[i].put(v);
        }
    }

    static void log(String level, String msg) {
        try {
            KineticCore.get().logInternal(level, msg);
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }
}
