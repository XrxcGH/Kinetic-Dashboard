// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import com.kinetic.KineticTunable;

import java.lang.reflect.AnnotatedElement;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;

/**
 * The registered tunables: walks classes and objects for fields, adds each field once, and moves an instance field to
 * its newest object. Every method that uses this state is called with the lock of {@link Tunables} held.
 */
final class TunableRegistry {
    static final Field[] NO_PATH = new Field[0];

    /**
     * An object field walked as a nested group, with its group and the object it was read from (null for a static
     * field; a new object registered under the same group replaces it).
     */
    private static final class Root {
        final Field field;
        final String group;
        Object owner;
        boolean duplicateLogged;

        Root(Field field, String group, Object owner) {
            this.field = field;
            this.group = group;
            this.owner = owner;
        }
    }

    /** An object that was null when its class was registered, with what walking it needs. */
    private static final class Missing {
        final Class<?> type;
        final Object owner;
        final Field[] path;
        final int depth;
        final String source;

        Missing(Class<?> type, Object owner, Field[] path, int depth, String source) {
            this.type = type;
            this.owner = owner;
            this.path = path;
            this.depth = depth;
            this.source = source;
        }
    }

    static final class Group {
        final String name, className;
        final List<Tunables.Entry> fields = new ArrayList<Tunables.Entry>();
        String label = "", description = "";

        Group(String name, String className) {
            this.name = name;
            this.className = className;
        }
    }

    private final KineticCore core;
    final LinkedHashMap<String, Group> groups = new LinkedHashMap<String, Group>();
    final LinkedHashMap<String, Tunables.Entry> entries = new LinkedHashMap<String, Tunables.Entry>();
    final Set<Class<?>> registered = new HashSet<Class<?>>();
    /** Entries by field (Field.equals: same class, name, and type), for the dedupe of every registration path. */
    private final HashMap<Field, List<Tunables.Entry>> byField = new HashMap<Field, List<Tunables.Entry>>();
    /** Object fields walked as nested groups (deduped by field plus owner). */
    private final List<Root> roots = new ArrayList<Root>();
    /** Fields {@link #addFieldLocked} refused for their type (each is logged once). */
    private final Set<Field> unsupportedLogged = new HashSet<Field>();
    /** Objects that were null, by the group they would become. */
    private final LinkedHashMap<String, Missing> missing = new LinkedHashMap<String, Missing>();
    /** Counts entries added or moved to a new object, so a registration knows whether anything changed. */
    private int changes;
    /** The entries added now are {@link Tunables.Entry#foundLate}. */
    private boolean findingLate;

    TunableRegistry(KineticCore core) {
        this.core = core;
    }

    /** The registration of {@link Tunables#register}, with the lock held. True when a class was new. */
    boolean addClassesLocked(Class<?>[] classes) {
        boolean any = false;
        for (Class<?> c : classes) {
            if (c == null || !registered.add(c)) continue;
            any = true;
            walk(c, c);
        }
        return any;
    }

    /**
     * The registration of {@link Tunables#registerField}, with the lock held. True when a field was added or moved to a
     * new object.
     */
    boolean addFieldLocked(String group, String name, Field f, Object owner, String source) {
        if (f == null) {
            core.logInternal("warn", "A tunable field registration named no field; it is skipped");
            return false;
        }
        boolean st = Modifier.isStatic(f.getModifiers());
        Object own = st ? null : owner;
        if (!st && own == null) {
            if (unsupportedLogged.add(f)) {
                core.logInternal("warn", fieldText(f) + " is not static, so it needs the object that holds it;"
                        + " it is skipped");
            }
            return false;
        }
        if (!st && !f.getDeclaringClass().isInstance(own)) {
            if (unsupportedLogged.add(f)) {
                core.logInternal("warn", fieldText(f) + " is not a field of " + own.getClass().getName()
                        + "; it is skipped");
            }
            return false;
        }
        String type = TunableTypes.typeOf(f.getType());
        if (type == null) {
            if (unsupportedLogged.add(f)) {
                core.logInternal("warn", fieldText(f) + " has a type Kinetic cannot tune yet ("
                        + f.getType().getName() + "); it is skipped");
            }
            return false;
        }
        String src = sourceOf(source);
        int before = changes;
        if (TunableTypes.OBJECT.equals(type)) {
            Root r = findRootLocked(f, own);
            if (r != null) {
                if (!r.duplicateLogged) {
                    r.duplicateLogged = true;
                    core.logInternal("info", fieldText(f) + " is already registered for live tuning; the second"
                            + " registration is skipped");
                }
                return false;
            }
            try {
                f.setAccessible(true);
            } catch (Throwable t) {
                core.logInternal("warn", "Cannot read " + fieldText(f) + ": " + t);
                return false;
            }
            walkObjectLocked(groupOrClass(group, f) + "." + nameOrField(name, f), f.getType(), own,
                    new Field[]{f}, 1, src);
        } else {
            Tunables.Entry same = findSameLocked(f, own);
            if (same != null) {
                duplicateLocked(same, f);
                return false;
            }
            addEntryLocked(groupOrClass(group, f), f.getDeclaringClass().getName(), null, nameOrField(name, f), f,
                    type, own, NO_PATH, src, annotationOf(f));
        }
        return changes != before;
    }

    private void walk(Class<?> c, Class<?> top) {
        if (c.isEnum() || c.isAnnotation() || c.isAnonymousClass() || c.isLocalClass() || c.isSynthetic()) return;
        KineticTunable classAnn = annotationOf(c);
        if (classAnn != null && classAnn.exclude()) return;
        String group = groupName(c, top);
        Field[] fs;
        try {
            fs = c.getDeclaredFields();
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot read the fields of " + c.getName() + ": " + t);
            return;
        }
        for (Field f : fs) {
            int mod = f.getModifiers();
            if (!Modifier.isStatic(mod) || !Modifier.isPublic(mod) || f.isSynthetic()) continue;
            String type = TunableTypes.typeOf(f.getType());
            if (type == null) continue;
            // only a non-final object field is walked
            if (TunableTypes.OBJECT.equals(type) && Modifier.isFinal(mod)) continue;
            KineticTunable fieldAnn = annotationOf(f);
            if (fieldAnn != null && fieldAnn.exclude()) continue;
            if (TunableTypes.OBJECT.equals(type)) {
                try {
                    f.setAccessible(true);
                } catch (Throwable t) {
                    core.logInternal("warn", "Cannot read " + c.getName() + "." + f.getName() + ": " + t);
                    continue;
                }
                walkObjectLocked(group + "." + f.getName(), f.getType(), null, new Field[]{f}, 1,
                        Tunables.SOURCE_KINETIC);
                continue;
            }
            addEntryLocked(group, c.getName(), classAnn, f.getName(), f, type, null, NO_PATH,
                    Tunables.SOURCE_KINETIC, fieldAnn);
        }
        Class<?>[] nested;
        try {
            nested = c.getDeclaredClasses();
        } catch (Throwable t) {
            return;
        }
        // getDeclaredClasses() order is unspecified; sort by the order of appearance in the binary name for stability
        Arrays.sort(nested, new Comparator<Class<?>>() {
            @Override
            public int compare(Class<?> a, Class<?> b) {
                return a.getName().compareTo(b.getName());
            }
        });
        for (Class<?> n : nested) {
            if (Modifier.isStatic(n.getModifiers())) walk(n, top);
        }
    }

    /**
     * Walks one object level: the object at the end of {@code path} (read from {@code owner}) becomes the group
     * {@code group}, its public non-static non-final fields of a supported type become fields, and each object field is
     * walked one level deeper, up to {@link Tunables#MAX_OBJECT_DEPTH}. A type already on the path (a cycle) and a null
     * object are skipped.
     */
    private void walkObjectLocked(String group, Class<?> type, Object owner, Field[] path, int depth, String source) {
        if (depth > Tunables.MAX_OBJECT_DEPTH) return;
        for (int i = 0; i < path.length - 1; i++) {
            if (path[i].getType() == type) return; // a cycle: this class already holds the path
        }
        Object holder;
        try {
            holder = resolve(owner, path);
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot read " + group + ": " + t);
            return;
        }
        if (holder == null) { // nothing to tune yet (findMissingLocked or a later registerField can add it)
            missing.put(group, new Missing(type, owner, path, depth, source));
            return;
        }
        missing.remove(group);
        if (depth == 1) {
            Root r = findRootLocked(path[0], owner);
            if (r != null) {
                if (!r.duplicateLogged) {
                    r.duplicateLogged = true;
                    core.logInternal("info", fieldText(path[0]) + " is already registered for live tuning; the second"
                            + " registration is skipped");
                }
                return;
            }
            Root moved = null;
            for (int i = 0; i < roots.size() && moved == null; i++) {
                Root o = roots.get(i);
                if (o.owner != null && owner != null && o.group.equals(group) && o.field.equals(path[0])) moved = o;
            }
            if (moved != null) moved.owner = owner; // the same group on a new object: its entries move below
            else roots.add(new Root(path[0], group, owner));
        }
        KineticTunable classAnn = annotationOf(type);
        if (classAnn != null && classAnn.exclude()) return;
        Field[] fs;
        try {
            fs = type.getFields();
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot read the fields of " + type.getName() + ": " + t);
            return;
        }
        for (Field f : fs) {
            int mod = f.getModifiers();
            if (Modifier.isStatic(mod) || Modifier.isFinal(mod) || f.isSynthetic()) continue;
            String t = TunableTypes.typeOf(f.getType());
            if (t == null) continue;
            KineticTunable fieldAnn = annotationOf(f);
            if (fieldAnn != null && fieldAnn.exclude()) continue;
            if (TunableTypes.OBJECT.equals(t)) {
                try {
                    f.setAccessible(true);
                } catch (Throwable ex) {
                    continue;
                }
                Field[] next = Arrays.copyOf(path, path.length + 1);
                next[path.length] = f;
                walkObjectLocked(group + "." + f.getName(), f.getType(), owner, next, depth + 1, source);
            } else {
                addEntryLocked(group, type.getName(), classAnn, f.getName(), f, t, owner, path, source, fieldAnn);
            }
        }
    }

    /**
     * Walks the objects that were null at registration and exist now, but only those one of {@code ids} belongs to: a
     * class may hold any number of objects that are no parameters (a drive, a camera). {@code running}: their saved
     * values wait for the next INIT. True when a field was added.
     */
    boolean findMissingLocked(Collection<String> ids, boolean running) {
        int before = changes;
        findingLate = running;
        try {
            for (String group : new ArrayList<String>(missing.keySet())) {
                Missing m = missing.get(group);
                if (m == null || !anyIn(group, ids)) continue;
                if (m.depth == 1 && findRootLocked(m.path[0], m.owner) != null) {
                    missing.remove(group); // registered since, under another group
                    continue;
                }
                walkObjectLocked(group, m.type, m.owner, m.path, m.depth, m.source);
            }
        } finally {
            findingLate = false;
        }
        return changes != before;
    }

    private static boolean anyIn(String group, Collection<String> ids) {
        for (String id : ids) if (id.startsWith(group + ".")) return true;
        return false;
    }

    /** The group of the null object that {@code id} would be a field of, or null. */
    String missingGroupLocked(String id) {
        for (String group : missing.keySet()) if (id.startsWith(group + ".")) return group;
        return null;
    }

    /**
     * Adds one entry (and its group) unless the same field on the same object is already registered (logged once) or
     * the id is taken by another field (logged). Never throws.
     */
    private void addEntryLocked(String group, String groupClass, KineticTunable groupAnn, String name, Field f,
            String type, Object owner, Field[] path, String source, KineticTunable fieldAnn) {
        try {
            f.setAccessible(true);
            boolean st = Modifier.isStatic(f.getModifiers());
            Object holder = st ? null : resolve(owner, path);
            if (!st && holder == null) return;
            Tunables.Entry same = findSameLocked(f, holder);
            if (same != null) {
                duplicateLocked(same, f);
                return;
            }
            String id = group + "." + name;
            Tunables.Entry taken = entries.get(id);
            if (taken != null && !st && taken.owner != null && owner != null && taken.owner != owner
                    && taken.field.equals(f) && samePath(taken.path, path)) {
                // the same field under the same id on a new object (the next OpMode's subsystem): follow the new one
                taken.owner = owner;
                if (taken.savedFor != holder) taken.savedFor = null; // its saved value applies now, also in a run
                taken.foundLate = false;
                changes++;
                return;
            }
            if (taken != null) {
                core.logInternal("warn", id + " already names " + taken.className + "." + taken.field.getName() + "; "
                        + fieldText(f) + " is skipped");
                return;
            }
            Object v = f.get(holder);
            Tunables.Entry e = new Tunables.Entry(group, name, f, type, TunableValues.deepCopy(v), owner, path, source);
            e.foundLate = findingLate;
            if (fieldAnn != null) e.ann = readAnnotation(e.id, type, v, fieldAnn);
            Group g = groups.get(group);
            if (g == null) {
                g = new Group(group, groupClass);
                if (groupAnn != null) {
                    g.label = groupAnn.label() == null ? "" : groupAnn.label();
                    g.description = groupAnn.description() == null ? "" : groupAnn.description();
                }
                groups.put(group, g);
            }
            g.fields.add(e);
            entries.put(e.id, e);
            List<Tunables.Entry> same2 = byField.get(f);
            if (same2 == null) {
                same2 = new ArrayList<Tunables.Entry>(1);
                byField.put(f, same2);
            }
            same2.add(e);
            changes++;
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot read " + fieldText(f) + ": " + t);
        }
    }

    /**
     * The entry already registered for {@code f} on {@code holder} (any entry of a static field), or null. Allocates
     * nothing.
     */
    private Tunables.Entry findSameLocked(Field f, Object holder) {
        List<Tunables.Entry> list = byField.get(f);
        if (list == null) return null;
        for (int i = 0; i < list.size(); i++) {
            Tunables.Entry e = list.get(i);
            if (e.isStatic) return e;
            try {
                if (holder != null && e.holder() == holder) return e;
            } catch (Throwable ignored) {
                // an unreadable path holds nothing
            }
        }
        return null;
    }

    private Root findRootLocked(Field f, Object owner) {
        for (int i = 0; i < roots.size(); i++) {
            Root r = roots.get(i);
            if (r.owner == owner && r.field.equals(f)) return r;
        }
        return null;
    }

    /** True when both paths read the same fields in the same order. */
    private static boolean samePath(Field[] a, Field[] b) {
        if (a.length != b.length) return false;
        for (int i = 0; i < a.length; i++) {
            if (!a[i].equals(b[i])) return false;
        }
        return true;
    }

    /** Logs a second registration of an entry's field once; later ones are silent. */
    private void duplicateLocked(Tunables.Entry same, Field f) {
        if (same.duplicateLogged) return;
        same.duplicateLogged = true;
        core.logInternal("info", fieldText(f) + " is already the tunable " + same.id
                + "; the second registration is skipped");
    }

    /**
     * Validates a field's annotation. Never throws: a problem is logged once and the field is published as undeclared
     * ({@code declared: false}) without a range.
     */
    private TunableRules readAnnotation(String id, String type, Object codeValue, KineticTunable a) {
        TunableRules m = new TunableRules();
        try {
            m.label = a.label() == null ? "" : a.label();
            m.units = a.units() == null ? "" : a.units();
            m.description = a.description() == null ? "" : a.description();
            m.role = a.role() == null ? "" : a.role();
            m.whileRunning = a.whileRunning();
            double min = a.min(), max = a.max(), step = a.step();
            String problem = null;
            if (Double.isNaN(step) || Double.isInfinite(step) || step < 0) {
                problem = "step must be a finite number of 0 or more, not " + TunableRules.fmt(step);
                step = 0;
            }
            m.step = step;
            boolean hasRange = TunableRules.hasRange(min, max);
            if (problem == null && (Double.isNaN(min) || Double.isNaN(max))) {
                problem = "min and max must be numbers";
            } else if (problem == null && min > max) {
                problem = "min " + TunableRules.fmt(min) + " is greater than max " + TunableRules.fmt(max);
            } else if (problem == null && hasRange && !TunableTypes.isNumericType(type)) {
                problem = "a range applies only to number fields";
            } else if (problem == null && hasRange) {
                String bad = TunableRules.firstOutside(codeValue, min, max);
                if (bad != null) problem = "the code value " + bad + " is outside " + TunableRules.rangeText(min, max);
            }
            if (problem != null) {
                m.declared = false;
                core.logInternal("error", id + ": " + problem + "; its range is ignored (@KineticTunable)");
            } else {
                m.min = min;
                m.max = max;
            }
        } catch (Throwable t) {
            m.declared = false;
            m.min = Double.NEGATIVE_INFINITY;
            m.max = Double.POSITIVE_INFINITY;
            core.logInternal("error", id + ": cannot read @KineticTunable: " + t);
        }
        return m;
    }

    /** Reads each object field of {@code path} in turn, starting from {@code owner}; null when a link is null. */
    static Object resolve(Object owner, Field[] path) throws IllegalAccessException {
        Object o = owner;
        for (int i = 0; i < path.length; i++) {
            o = path[i].get(o);
            if (o == null) return null;
        }
        return o;
    }

    static KineticTunable annotationOf(AnnotatedElement el) {
        try {
            return el.getAnnotation(KineticTunable.class);
        } catch (Throwable ignored) {
            return null; // unreadable annotation: treat it as unannotated
        }
    }

    private static String fieldText(Field f) {
        return f.getDeclaringClass().getName() + "." + f.getName();
    }

    private static String groupOrClass(String group, Field f) {
        if (group != null && !group.trim().isEmpty()) return group.trim();
        return groupName(f.getDeclaringClass(), f.getDeclaringClass());
    }

    private static String nameOrField(String name, Field f) {
        return name != null && !name.trim().isEmpty() ? name.trim() : f.getName();
    }

    /** The source key for a registration: a known source as given, anything else {@link Tunables#SOURCE_KINETIC}. */
    static String sourceOf(String source) {
        if (Tunables.SOURCE_FTC_DASHBOARD.equals(source) || Tunables.SOURCE_PANELS.equals(source)) return source;
        return Tunables.SOURCE_KINETIC;
    }

    static String groupName(Class<?> c, Class<?> top) {
        String topName = top.getName();
        int dot = topName.lastIndexOf('.');
        String rel = dot >= 0 ? c.getName().substring(dot + 1) : c.getName();
        return rel.replace('$', '.');
    }
}
