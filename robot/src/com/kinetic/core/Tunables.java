// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import com.kinetic.KineticTunable;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Array;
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
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Live-tunable static fields (reflection over registered classes and their nested classes, recursively), with saved
 * overrides persisted as JSON ({id: value}) in the storage directory and applied at registration.
 *
 * <p>A public static non-final field whose type is a plain class (a {@code PARAMS}-style object) is walked too, one level
 * per call, up to {@value #MAX_OBJECT_DEPTH} levels, through its public non-static non-final fields: the object becomes
 * the group {@code Owner.FIELD} and each leaf a field ({@code MecanumDrive.PARAMS.inPerTick}). Cycles and arrays of
 * objects are skipped, and the object reference is re-read on every read and write, so a reassigned object is followed
 * (INTEROP-SPEC §4.5). {@link #registerField} adds one field at a time (static or on an instance) with a source;
 * every registration path dedupes by field plus the object that holds it, so a field reached twice is registered once.
 *
 * <p>Fields and classes may carry {@link KineticTunable}: its label, units, range, step, description, role, and
 * whileRunning flag are published with the field, and the range and whileRunning rules are enforced here (a set, save,
 * or revert that breaks them is refused with a readable message; a saved value outside the range is ignored at start).
 *
 * <p>An OpenCV {@code Scalar} field is published as {@code double[]} and a {@code Rect} as {@code int[]} (x, y, width,
 * height), both with {@code fixedLength} 4; they are recognized by class name (Kinetic never depends on OpenCV), and a
 * write replaces the field's object (VISION-TOOLS-SPEC §3.7). A final 1-D array field ({@code public static final
 * double[] LOWER = {0, 0, 0};}) is published with {@code fixedLength} equal to its length: a final field keeps its array
 * object, so a write lands in place and a value of another length is refused.
 */
public final class Tunables {
    public static final String FILE_NAME = "tunables.json";
    static final String FINAL_CONST_REASON =
            "static final: javac copies the value into the code; remove 'final' to tune it";
    static final String FINAL_REF_REASON = "static final: remove 'final' to tune it";
    static final String FINAL_FIELD_REASON = "final: remove 'final' to tune it";

    /** {@link #typeOf} for a plain class whose public fields are walked as a nested group. */
    static final String OBJECT = "object";
    /** How many object levels a nested walk follows (the static field's own object is level 1). */
    public static final int MAX_OBJECT_DEPTH = 3;
    /** Source of a field Kinetic registered itself (a class walk or {@code Kinetic.tunableField}). */
    public static final String SOURCE_KINETIC = "kinetic";
    /** Source of a field found in an FTC Dashboard {@code @Config} class. */
    public static final String SOURCE_FTC_DASHBOARD = "ftcDashboard";
    /** Source of a field found through Panels' configurables. */
    public static final String SOURCE_PANELS = "panels";
    /**
     * Packages whose classes are never walked as nested objects (the JDK, Android, Kotlin, the FTC SDK, and its vision
     * libraries). The FTC SDK's {@code org.firstinspires.ftc} packages are left out except the team's own
     * {@code org.firstinspires.ftc.teamcode}.
     */
    private static final String[] PLATFORM_PACKAGES = {"java.", "javax.", "jdk.", "sun.", "com.sun.", "android.",
            "androidx.", "dalvik.", "com.android.", "kotlin.", "kotlinx.", "com.qualcomm.", "org.opencv.",
            "org.openftc."};
    private static final String FTC_SDK_PACKAGE = "org.firstinspires.ftc.";
    private static final String TEAM_CODE_PACKAGE = "org.firstinspires.ftc.teamcode.";
    private static final Field[] NO_PATH = new Field[0];

    /** Callback for every value change (from the dashboard or a revert). */
    public interface Listener {
        void onChanged(String id, Object value);
    }

    /** Manifest version sent with the tunables ("protocol" in TunablesMsg and /api/tunables). */
    public static final String TUNING_PROTOCOL = "kinetic-tuning/1";

    /** Thrown when a value is outside a field's @KineticTunable range (a refusal, not a type error). */
    static final class OutOfRangeException extends IllegalArgumentException {
        OutOfRangeException(String msg) {
            super(msg);
        }
    }

    /** What a field's {@link KineticTunable} says, after validation. */
    static final class Annotation {
        String label = "", units = "", description = "", role = "";
        double min = Double.NEGATIVE_INFINITY, max = Double.POSITIVE_INFINITY, step = 0;
        boolean declared = true, whileRunning = true;

        boolean hasRange() {
            return hasRange(min, max);
        }

        /** True when either bound is finite (an infinite bound is open). */
        static boolean hasRange(double min, double max) {
            return min > Double.NEGATIVE_INFINITY || max < Double.POSITIVE_INFINITY;
        }
    }

    public static final class Entry {
        public final String id, group, name, className, type;
        /** Where the field was found: {@link #SOURCE_KINETIC}, {@link #SOURCE_FTC_DASHBOARD}, or {@link #SOURCE_PANELS}. */
        public final String source;
        final Field field;
        final boolean isStatic;
        /**
         * The object registered with an instance field (null for a static root). A later registration of the same field
         * path under the same id with a new object (the next OpMode's subsystem) moves the entry to that object.
         */
        Object owner;
        /** The object fields read, in order, from the owner (or a static field) to the object that holds this field. */
        final Field[] path;
        final boolean readOnly;
        final String readOnlyReason;
        final boolean finalArray;
        final String[] enumValues;
        final Object defaultValue; // deep copy captured at registration
        final String defaultJson;
        /** The field's @KineticTunable after validation; null when the field has none. */
        Annotation ann;
        String lastJson;
        boolean savedApplied;
        /** True once a second registration of this field was logged (it is logged once). */
        boolean duplicateLogged;

        Entry(String group, String name, Field f, String type, Object def, Object owner, Field[] path, String source) {
            this.group = group;
            this.name = name;
            this.id = group + "." + name;
            this.className = f.getDeclaringClass().getName();
            this.type = type;
            this.source = source;
            this.field = f;
            int mod = f.getModifiers();
            this.isStatic = Modifier.isStatic(mod);
            this.owner = isStatic ? null : owner;
            this.path = path == null ? NO_PATH : path;
            boolean fin = Modifier.isFinal(mod);
            this.finalArray = fin && f.getType().isArray();
            this.readOnly = fin && !f.getType().isArray();
            this.readOnlyReason = !readOnly ? null : !isStatic ? FINAL_FIELD_REASON
                    : (f.getType().isPrimitive() || f.getType() == String.class) ? FINAL_CONST_REASON : FINAL_REF_REASON;
            if (f.getType().isEnum()) {
                Object[] cs = f.getType().getEnumConstants();
                enumValues = new String[cs.length];
                for (int i = 0; i < cs.length; i++) enumValues[i] = ((Enum<?>) cs[i]).name();
            } else {
                enumValues = null;
            }
            this.defaultValue = def;
            this.defaultJson = Json.write(def);
            this.lastJson = defaultJson;
        }

        /**
         * The object that holds this field now: null for a static field, else the owner, then each object field of the
         * path read in turn (re-read on every call, so a reassigned object is followed). Null when a link is null.
         */
        Object holder() throws IllegalAccessException {
            if (isStatic) return null;
            return resolve(owner, path);
        }
    }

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

    private static final class Group {
        final String name, className;
        final List<Entry> fields = new ArrayList<Entry>();
        String label = "", description = "";

        Group(String name, String className) {
            this.name = name;
            this.className = className;
        }
    }

    private final KineticCore core;
    private final LinkedHashMap<String, Group> groups = new LinkedHashMap<String, Group>();
    private final LinkedHashMap<String, Entry> entries = new LinkedHashMap<String, Entry>();
    private final Set<Class<?>> registered = new HashSet<Class<?>>();
    private final Map<String, Object> saved = new TreeMap<String, Object>(); // id -> JSON value
    /** Entries by field (Field.equals: same class, name, and type), for the dedupe of every registration path. */
    private final HashMap<Field, List<Entry>> byField = new HashMap<Field, List<Entry>>();
    /** Object fields walked as nested groups (deduped by field plus owner). */
    private final List<Root> roots = new ArrayList<Root>();
    /** Fields {@link #registerField} refused for their type (each is logged once). */
    private final Set<Field> unsupportedLogged = new HashSet<Field>();
    /** Counts entries added or moved to a new object, so a registration knows whether anything changed. */
    private int changes;
    private File storageDir;
    private boolean savedLoaded;

    Tunables(KineticCore core) {
        this.core = core;
    }

    // ------------------------------------------------------------------------------------------------ registration

    /** Registers classes (nested classes included). Saved overrides are applied now if the storage dir is known. */
    public void register(Class<?>... classes) {
        List<String> applied;
        synchronized (this) {
            boolean any = false;
            for (Class<?> c : classes) {
                if (c == null || !registered.add(c)) continue;
                any = true;
                walk(c, c);
            }
            if (!any) return;
            applied = applySavedLocked();
        }
        reportApplied(applied);
        core.onTunablesChanged();
    }

    /** Sets the storage directory, loads saved overrides, and applies them to classes registered earlier. */
    public void setStorageDir(File dir) {
        List<String> applied;
        synchronized (this) {
            storageDir = dir;
            loadLocked();
            applied = applySavedLocked();
        }
        reportApplied(applied);
        core.onTunablesChanged();
    }

    /**
     * Registers one field under {@code <group>.<name>} with a source ({@link #SOURCE_KINETIC},
     * {@link #SOURCE_FTC_DASHBOARD}, or {@link #SOURCE_PANELS}; anything else counts as Kinetic). A static field ignores
     * {@code owner}; an instance field is read from {@code owner}. Private fields are allowed. A field whose type is a
     * plain class is walked as a nested group {@code <group>.<name>} (see the class comment). An empty group or name
     * falls back to the field's class and name. Every registration path dedupes by field plus the object that holds it:
     * the first registration keeps its name, and a second one is logged once and skipped. The same instance field under
     * the same id on a new object (the next OpMode's subsystem) moves the entry to the new object. Saved overrides apply
     * now when the storage folder is known. Never throws: a field Kinetic cannot tune is logged once.
     *
     * @param group  the group (the id is {@code group + "." + name}); null or empty uses the field's class name
     * @param name   the field's name in the app; null or empty uses the Java field name
     * @param f      the field
     * @param owner  the object that holds an instance field (ignored for a static field)
     * @param source where the field was found
     */
    public void registerField(String group, String name, Field f, Object owner, String source) {
        List<String> applied;
        synchronized (this) {
            if (f == null) {
                core.logInternal("warn", "A tunable field registration named no field; it is skipped");
                return;
            }
            boolean st = Modifier.isStatic(f.getModifiers());
            Object own = st ? null : owner;
            if (!st && own == null) {
                if (unsupportedLogged.add(f)) {
                    core.logInternal("warn", fieldText(f) + " is not static, so it needs the object that holds it;"
                            + " it is skipped");
                }
                return;
            }
            if (!st && !f.getDeclaringClass().isInstance(own)) {
                if (unsupportedLogged.add(f)) {
                    core.logInternal("warn", fieldText(f) + " is not a field of " + own.getClass().getName()
                            + "; it is skipped");
                }
                return;
            }
            String type = typeOf(f.getType());
            if (type == null) {
                if (unsupportedLogged.add(f)) {
                    core.logInternal("warn", fieldText(f) + " has a type Kinetic cannot tune yet ("
                            + f.getType().getName() + "); it is skipped");
                }
                return;
            }
            String src = sourceOf(source);
            int before = changes;
            if (OBJECT.equals(type)) {
                Root r = findRootLocked(f, own);
                if (r != null) {
                    if (!r.duplicateLogged) {
                        r.duplicateLogged = true;
                        core.logInternal("info", fieldText(f) + " is already registered for live tuning; the second"
                                + " registration is skipped");
                    }
                    return;
                }
                try {
                    f.setAccessible(true);
                } catch (Throwable t) {
                    core.logInternal("warn", "Cannot read " + fieldText(f) + ": " + t);
                    return;
                }
                walkObjectLocked(groupOrClass(group, f) + "." + nameOrField(name, f), f.getType(), own,
                        new Field[]{f}, 1, src);
            } else {
                Entry same = findSameLocked(f, own);
                if (same != null) {
                    duplicateLocked(same, f);
                    return;
                }
                addEntryLocked(groupOrClass(group, f), f.getDeclaringClass().getName(), null, nameOrField(name, f), f,
                        type, own, NO_PATH, src, annotationOf(f));
            }
            if (changes == before) return;
            applied = applySavedLocked();
        }
        reportApplied(applied);
        core.onTunablesChanged();
    }

    // --- i2-tun2 --- annotation discovery: FTC Dashboard @Config classes (INTEROP-SPEC §4.5)

    /** FTC Dashboard's {@code @Config} annotation, matched by name (Kinetic never depends on FTC Dashboard). */
    public static final String FTC_DASHBOARD_CONFIG = "com.acmerobotics.dashboard.config.Config";
    /** A {@code @Config} class that also has an annotation with this simple name is skipped (the SDK's and others'). */
    static final String DISABLED_ANNOTATION = "Disabled";
    /** Name of the one background thread that searches the app's classes. */
    static final String SCAN_THREAD_NAME = "kinetic-config-scan";
    /**
     * Package prefixes the class listing skips: the JDK, Android, Kotlin, the FTC SDK, and common libraries, never team
     * code (the SDK's {@code org.firstinspires.ftc.teamcode} is listed).
     */
    private static final String[] SCAN_SKIP = {"java.", "javax.", "jdk.", "sun.", "com.sun.", "android.",
            "androidx.", "dalvik.", "kotlin.", "kotlinx.", "com.google.", "com.vuforia.", "com.qualcomm.",
            "org.firstinspires.ftc.robotcore.", "org.firstinspires.ftc.robotserver.", "org.firstinspires.inspection.",
            "org.opencv.", "org.openftc.", "org.tensorflow.", "org.intellij.", "org.jetbrains.", "org.apache.",
            "org.json.", "junit.", "org.junit.", "okhttp3.", "okio.", "fi.iki.elonen.", "com.kinetic.",
            "com.acmerobotics.dashboard."};

    /**
     * The app's own classes, for {@code Kinetic.tunablesFromAnnotations}. The FTC glue lists them from the app's dex
     * (FTC Dashboard's route); tests give a list. Called once, on the background search thread.
     */
    public interface AppClasses {
        /** The app's classes, loaded without running their static initializers. */
        Iterable<Class<?>> list() throws Exception;
    }

    private AppClasses appClasses;
    private String configAnnotation = FTC_DASHBOARD_CONFIG;
    /** True once the search was asked for (read without the lock, so a repeated request allocates nothing). */
    private volatile boolean scanRequested;
    private boolean scanStarted;
    private Thread scanThread;

    /**
     * True for a class name the app class listing skips (a library package, never team code). Allocates nothing.
     *
     * @param className a binary class name
     */
    public static boolean scanSkips(String className) {
        if (className == null) return true;
        for (String p : SCAN_SKIP) {
            if (className.startsWith(p)) return true;
        }
        return false;
    }

    /**
     * Sets where the app's classes come from (the FTC glue sets it when it attaches). A search asked for earlier starts
     * now. Setting it again after the search started changes nothing.
     */
    public void setAppClasses(AppClasses source) {
        boolean start;
        synchronized (this) {
            appClasses = source;
            start = source != null && scanRequested && !scanStarted;
            if (start) scanStarted = true;
        }
        if (start) startScan(source);
    }

    /** Tests: the annotation that marks a class to register (FTC Dashboard's {@code @Config} by default). */
    synchronized void useConfigAnnotation(String name) {
        configAnnotation = name;
    }

    /** Tests: the search thread, or null before it starts. */
    synchronized Thread scanThread() {
        return scanThread;
    }

    /**
     * Asks for the one search of the app's {@code @Config} classes. It runs on a background thread as soon as the app's
     * classes can be listed; a second request does nothing and allocates nothing. Never throws.
     */
    public void scanAnnotationsAsync() {
        if (scanRequested) return;
        AppClasses src;
        synchronized (this) {
            if (scanRequested) return;
            scanRequested = true;
            src = appClasses;
            if (src != null) scanStarted = true;
        }
        if (src == null) {
            core.logInternal("info", "FTC Dashboard @Config classes are added once the Robot Controller app lists the"
                    + " app's classes (on the robot only)");
            return;
        }
        startScan(src);
    }

    private void startScan(final AppClasses src) {
        final String annotation;
        synchronized (this) {
            annotation = configAnnotation;
        }
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                Iterable<Class<?>> classes;
                try {
                    classes = src.list();
                } catch (Throwable e) {
                    core.logInternal("warn", "Cannot list the app's classes to find FTC Dashboard @Config classes: "
                            + e);
                    return;
                }
                registerConfigClasses(classes, annotation);
            }
        }, SCAN_THREAD_NAME);
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        synchronized (this) {
            scanThread = t;
        }
        t.start();
    }

    /**
     * Registers the classes annotated with {@code annotation} (matched by its full name) with source
     * {@link #SOURCE_FTC_DASHBOARD}, the way FTC Dashboard reads them: the group is the annotation's {@code value} or
     * the class's simple name, and each public static non-final field is registered through {@link #registerField} (a
     * plain-class field as a nested group). A class that also has an annotation named {@code Disabled} is skipped, and
     * so is a class already walked by {@link #register} (given to it, or nested in a class given to it). Never throws.
     *
     * @return the number of classes registered
     */
    int registerConfigClasses(Iterable<Class<?>> classes, String annotation) {
        if (classes == null || annotation == null) return 0;
        int found = 0, before = size();
        try {
            for (Class<?> c : classes) {
                if (c == null) continue;
                java.lang.annotation.Annotation cfg = annotationNamed(c, annotation, false);
                if (cfg == null || annotationNamed(c, DISABLED_ANNOTATION, true) != null) continue;
                if (alreadyWalked(c)) {
                    core.logInternal("info", c.getName() + " is already registered with Kinetic.tunables; its @Config"
                            + " fields keep their Kinetic names");
                    continue;
                }
                Field[] fs;
                try {
                    fs = c.getFields();
                } catch (Throwable t) {
                    core.logInternal("warn", "Cannot read the fields of " + c.getName() + ": " + t);
                    continue;
                }
                String group = configGroup(c, cfg);
                found++;
                for (Field f : fs) {
                    int mod = f.getModifiers();
                    if (!Modifier.isStatic(mod) || Modifier.isFinal(mod) || f.isSynthetic()) continue;
                    registerField(group, f.getName(), f, null, SOURCE_FTC_DASHBOARD);
                }
            }
        } catch (Throwable t) {
            core.logInternal("warn", "The search for FTC Dashboard @Config classes stopped: " + t);
        }
        int added = size() - before;
        core.logInternal("info", found == 0 ? "Found no FTC Dashboard @Config classes"
                : "Found " + found + (found == 1 ? " FTC Dashboard @Config class" : " FTC Dashboard @Config classes")
                + " and added " + added + (added == 1 ? " tunable" : " tunables"));
        return found;
    }

    /**
     * True when {@link #register} already walked {@code c}: it was given to it, or it is a static nested class of one
     * that was (the class walk covers static nested classes), so its fields keep their Kinetic names.
     */
    private synchronized boolean alreadyWalked(Class<?> c) {
        try {
            for (Class<?> k = c; k != null; k = Modifier.isStatic(k.getModifiers()) ? k.getEnclosingClass() : null) {
                if (registered.contains(k)) return true;
            }
        } catch (Throwable ignored) {
            // an enclosing class that cannot load: only the class itself counts
        }
        return registered.contains(c);
    }

    /**
     * The annotation on {@code c} whose type has the full name (or, with {@code simple}, the simple name)
     * {@code name}; null when there is none or the annotations cannot be read.
     */
    private static java.lang.annotation.Annotation annotationNamed(Class<?> c, String name, boolean simple) {
        try {
            for (java.lang.annotation.Annotation a : c.getDeclaredAnnotations()) {
                Class<?> t = a.annotationType();
                if (name.equals(simple ? t.getSimpleName() : t.getName())) return a;
            }
        } catch (Throwable ignored) {
            // an annotation whose class is missing: treat the class as unannotated
        }
        return null;
    }

    /** FTC Dashboard's group name: the annotation's non-empty {@code value}, else the class's simple name. */
    private static String configGroup(Class<?> c, java.lang.annotation.Annotation cfg) {
        try {
            Object v = cfg.annotationType().getMethod("value").invoke(cfg);
            if (v instanceof String && !((String) v).trim().isEmpty()) return ((String) v).trim();
        } catch (Throwable ignored) {
            // no value: the class name below
        }
        String s = c.getSimpleName();
        return s == null || s.isEmpty() ? groupName(c, c) : s;
    }
    // --- end i2-tun2 ---

    // --- i2-tun3 --- after-write hook (INTEROP-SPEC §4.6): lets an adapter refresh another tool's view of a value

    /**
     * Told after Kinetic writes a tunable's value at the app's request (a set or a revert), so an adapter can refresh
     * another tool's view of it (Panels' {@code refreshClass}). Runs on the writer's thread, outside Kinetic's lock; a
     * hook that throws is logged and the write still stands.
     */
    public interface AfterWrite {
        /**
         * Called once per written tunable.
         *
         * @param id        the tunable's id
         * @param source    where it was found ({@link #SOURCE_KINETIC}, {@link #SOURCE_FTC_DASHBOARD}, or
         *                  {@link #SOURCE_PANELS})
         * @param rootClass the class that declares the registered field (for a nested group, the class that declares
         *                  its top object field)
         */
        void afterWrite(String id, String source, Class<?> rootClass);
    }

    private final CopyOnWriteArrayList<AfterWrite> afterWrites = new CopyOnWriteArrayList<AfterWrite>();

    /**
     * Adds a hook told after every Kinetic write; the same hook added twice is kept once, and null is ignored. Never
     * throws.
     *
     * @param hook the hook
     */
    public void addAfterWrite(AfterWrite hook) {
        if (hook != null) afterWrites.addIfAbsent(hook);
    }

    /** Tells every after-write hook that {@code id} was written (outside the lock). Never throws. */
    private void afterWrite(String id) {
        if (afterWrites.isEmpty()) return;
        String source;
        Class<?> root;
        synchronized (this) {
            Entry e = entries.get(id);
            if (e == null) return;
            source = e.source;
            root = e.path.length > 0 ? e.path[0].getDeclaringClass() : e.field.getDeclaringClass();
        }
        for (AfterWrite h : afterWrites) {
            try {
                h.afterWrite(id, source, root);
            } catch (Throwable t) {
                core.logInternal("warn", "A hook after the write of " + id + " failed: " + t);
            }
        }
    }
    // --- end i2-tun3 ---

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
            String type = typeOf(f.getType());
            if (type == null) continue;
            if (OBJECT.equals(type) && Modifier.isFinal(mod)) continue; // only a non-final object field is walked
            KineticTunable fieldAnn = annotationOf(f);
            if (fieldAnn != null && fieldAnn.exclude()) continue;
            if (OBJECT.equals(type)) {
                try {
                    f.setAccessible(true);
                } catch (Throwable t) {
                    core.logInternal("warn", "Cannot read " + c.getName() + "." + f.getName() + ": " + t);
                    continue;
                }
                walkObjectLocked(group + "." + f.getName(), f.getType(), null, new Field[]{f}, 1, SOURCE_KINETIC);
                continue;
            }
            addEntryLocked(group, c.getName(), classAnn, f.getName(), f, type, null, NO_PATH, SOURCE_KINETIC, fieldAnn);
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
     * walked one level deeper, up to {@link #MAX_OBJECT_DEPTH}. A type already on the path (a cycle) and a null object
     * are skipped.
     */
    private void walkObjectLocked(String group, Class<?> type, Object owner, Field[] path, int depth, String source) {
        if (depth > MAX_OBJECT_DEPTH) return;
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
        if (holder == null) return; // nothing to tune yet (a later registerField can add it)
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
            String t = typeOf(f.getType());
            if (t == null) continue;
            KineticTunable fieldAnn = annotationOf(f);
            if (fieldAnn != null && fieldAnn.exclude()) continue;
            if (OBJECT.equals(t)) {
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
            Entry same = findSameLocked(f, holder);
            if (same != null) {
                duplicateLocked(same, f);
                return;
            }
            String id = group + "." + name;
            Entry taken = entries.get(id);
            if (taken != null && !st && taken.owner != null && owner != null && taken.owner != owner
                    && taken.field.equals(f) && samePath(taken.path, path)) {
                // the same field under the same id on a new object (the next OpMode's subsystem): follow the new one
                taken.owner = owner;
                taken.savedApplied = false; // a saved value applies to the new object too
                changes++;
                return;
            }
            if (taken != null) {
                core.logInternal("warn", id + " already names " + taken.className + "." + taken.field.getName() + "; "
                        + fieldText(f) + " is skipped");
                return;
            }
            Object v = f.get(holder);
            Entry e = new Entry(group, name, f, type, deepCopy(v), owner, path, source);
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
            List<Entry> same2 = byField.get(f);
            if (same2 == null) {
                same2 = new ArrayList<Entry>(1);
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
    private Entry findSameLocked(Field f, Object holder) {
        List<Entry> list = byField.get(f);
        if (list == null) return null;
        for (int i = 0; i < list.size(); i++) {
            Entry e = list.get(i);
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
    private void duplicateLocked(Entry same, Field f) {
        if (same.duplicateLogged) return;
        same.duplicateLogged = true;
        core.logInternal("info", fieldText(f) + " is already the tunable " + same.id
                + "; the second registration is skipped");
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

    private static KineticTunable annotationOf(java.lang.reflect.AnnotatedElement el) {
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

    /** The source key for a registration: a known source as given, anything else {@link #SOURCE_KINETIC}. */
    static String sourceOf(String source) {
        if (SOURCE_FTC_DASHBOARD.equals(source) || SOURCE_PANELS.equals(source)) return source;
        return SOURCE_KINETIC;
    }

    static String groupName(Class<?> c, Class<?> top) {
        String topName = top.getName();
        int dot = topName.lastIndexOf('.');
        String rel = dot >= 0 ? c.getName().substring(dot + 1) : c.getName();
        return rel.replace('$', '.');
    }

    static String typeOf(Class<?> t) {
        if (t == double.class) return "double";
        if (t == float.class) return "float";
        if (t == int.class) return "int";
        if (t == long.class) return "long";
        if (t == short.class) return "short";
        if (t == byte.class) return "byte";
        if (t == boolean.class) return "boolean";
        if (t == char.class) return "char";
        if (t == String.class) return "string";
        if (t.isEnum()) return "enum";
        if (t == double[].class) return "double[]";
        if (t == float[].class) return "float[]";
        if (t == int[].class) return "int[]";
        if (t == long[].class) return "long[]";
        if (t == boolean[].class) return "boolean[]";
        if (t == String[].class) return "string[]";
        if (t == double[][].class) return "double[][]";
        if (t == int[][].class) return "int[][]";
        // --- v2-ocv --- OpenCV Scalar and Rect, by class name, before the platform skip of isPlainClass (C10)
        String n = t.getName();
        if (OPENCV_SCALAR.equals(n)) return "double[]";
        if (OPENCV_RECT.equals(n)) return "int[]";
        // --- end v2-ocv ---
        if (isPlainClass(t)) return OBJECT;
        return null;
    }

    // --- v2-ocv --- OpenCV Scalar and Rect tunables (VISION-TOOLS-SPEC §3.7): edited as fixed-length arrays
    /** OpenCV's {@code Scalar}, matched by name (Kinetic never depends on OpenCV): edited as its {@code val}. */
    static final String OPENCV_SCALAR = "org.opencv.core.Scalar";
    /** OpenCV's {@code Rect}, matched by name: edited as {@code int[]} x, y, width, and height. */
    static final String OPENCV_RECT = "org.opencv.core.Rect";
    /** How many values a Scalar or a Rect has. */
    static final int OPENCV_LENGTH = 4;

    /**
     * The fixed array length a field of type {@code t} is edited with: {@value #OPENCV_LENGTH} for an OpenCV Scalar or
     * Rect, else 0 (any length). Allocates nothing.
     */
    static int fixedLength(Class<?> t) {
        if (t == null) return 0;
        String n = t.getName();
        return OPENCV_SCALAR.equals(n) || OPENCV_RECT.equals(n) ? OPENCV_LENGTH : 0;
    }

    /**
     * The length of a final 1-D array field's array (written in place, so its length never changes), else 0 (any length:
     * not final, not an array, a table, or no array to read now). Allocates nothing.
     */
    private static int finalArrayLength(Entry e) {
        if (!e.finalArray || e.field.getType().getComponentType().isArray()) return 0;
        try {
            Object h = e.holder();
            if (h == null && !e.isStatic) return 0;
            Object a = e.field.get(h);
            return a == null ? 0 : Array.getLength(a);
        } catch (Throwable t) {
            return 0;
        }
    }

    /**
     * An OpenCV Scalar or Rect as the array it is edited as: a copy of the Scalar's {@code val}, or the Rect's
     * {@code {x, y, width, height}}. Null when a member cannot be read.
     */
    private static Object openCvToArray(Object v) {
        try {
            Class<?> c = v.getClass();
            if (OPENCV_SCALAR.equals(c.getName())) {
                Object val = c.getField("val").get(v);
                return val instanceof double[] ? ((double[]) val).clone() : null;
            }
            return new int[]{c.getField("x").getInt(v), c.getField("y").getInt(v), c.getField("width").getInt(v),
                    c.getField("height").getInt(v)};
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Converts a JSON array to a new OpenCV Scalar or Rect (the write replaces the field's object). A length other than
     * {@value #OPENCV_LENGTH} is refused. Throws IllegalArgumentException with a readable message.
     */
    private static Object openCvFromJson(Class<?> t, Object v, String id) {
        boolean scalar = OPENCV_SCALAR.equals(t.getName());
        if (!(v instanceof List)) throw new IllegalArgumentException(id + " needs an array, not " + describe(v));
        int n = ((List<?>) v).size();
        if (n != OPENCV_LENGTH) {
            throw new IllegalArgumentException(id + " needs exactly " + OPENCV_LENGTH + " values ("
                    + (scalar ? "an OpenCV Scalar" : "x, y, width, and height of an OpenCV Rect") + "), not " + n);
        }
        Object arr = convert(scalar ? double[].class : int[].class, v, id);
        try {
            Object o;
            if (scalar) {
                o = t.getConstructor(double[].class).newInstance(new Object[]{arr}); // copies the 4 values into val
            } else {
                int[] a = (int[]) arr;
                o = t.getConstructor().newInstance();
                t.getField("x").setInt(o, a[0]);
                t.getField("y").setInt(o, a[1]);
                t.getField("width").setInt(o, a[2]);
                t.getField("height").setInt(o, a[3]);
            }
            return o;
        } catch (Throwable ex) {
            throw new IllegalArgumentException("Cannot write " + id + ": " + ex);
        }
    }
    // --- end v2-ocv ---

    /**
     * True for a class whose public fields can be walked as a nested group: not a primitive, array, enum, interface,
     * annotation, boxed number, or String, and not a JDK, Android, Kotlin, FTC SDK, or vision library class (a class in
     * {@code org.firstinspires.ftc.teamcode} counts as plain).
     */
    static boolean isPlainClass(Class<?> t) {
        if (t == null || t.isPrimitive() || t.isArray() || t.isEnum() || t.isInterface() || t.isAnnotation()) return false;
        String n = t.getName();
        for (String p : PLATFORM_PACKAGES) {
            if (n.startsWith(p)) return false;
        }
        return !n.startsWith(FTC_SDK_PACKAGE) || n.startsWith(TEAM_CODE_PACKAGE);
    }

    /** True for the types a numeric range applies to (numbers and arrays or tables of numbers). */
    static boolean isNumericType(String type) {
        return "double".equals(type) || "float".equals(type) || "int".equals(type) || "long".equals(type)
                || "short".equals(type) || "byte".equals(type) || "double[]".equals(type) || "float[]".equals(type)
                || "int[]".equals(type) || "long[]".equals(type) || "double[][]".equals(type) || "int[][]".equals(type);
    }

    /**
     * Validates a field's annotation. Never throws: a problem is logged once and the field is published as undeclared
     * ({@code declared: false}) without a range.
     */
    private Annotation readAnnotation(String id, String type, Object codeValue, KineticTunable a) {
        Annotation m = new Annotation();
        try {
            m.label = a.label() == null ? "" : a.label();
            m.units = a.units() == null ? "" : a.units();
            m.description = a.description() == null ? "" : a.description();
            m.role = a.role() == null ? "" : a.role();
            m.whileRunning = a.whileRunning();
            double min = a.min(), max = a.max(), step = a.step();
            String problem = null;
            if (Double.isNaN(step) || Double.isInfinite(step) || step < 0) {
                problem = "step must be a finite number of 0 or more, not " + fmt(step);
                step = 0;
            }
            m.step = step;
            boolean hasRange = Annotation.hasRange(min, max);
            if (problem == null && (Double.isNaN(min) || Double.isNaN(max))) {
                problem = "min and max must be numbers";
            } else if (problem == null && min > max) {
                problem = "min " + fmt(min) + " is greater than max " + fmt(max);
            } else if (problem == null && hasRange && !isNumericType(type)) {
                problem = "a range applies only to number fields";
            } else if (problem == null && hasRange) {
                String bad = firstOutside(codeValue, min, max);
                if (bad != null) problem = "the code value " + bad + " is outside " + rangeText(min, max);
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

    /** The first number in v (a number or a nested array of numbers) outside [min, max], formatted; null if none. */
    static String firstOutside(Object v, double min, double max) {
        if (v == null) return null;
        if (fixedLength(v.getClass()) > 0) return firstOutside(openCvToArray(v), min, max); // v2-ocv
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            return d < min || d > max ? fmt(d) : null;
        }
        if (v.getClass().isArray()) {
            int n = Array.getLength(v);
            for (int i = 0; i < n; i++) {
                String s = firstOutside(Array.get(v, i), min, max);
                if (s != null) return s;
            }
        }
        return null;
    }

    static String rangeText(double min, double max) {
        if (min > Double.NEGATIVE_INFINITY && max < Double.POSITIVE_INFINITY) return fmt(min) + ".." + fmt(max);
        if (min > Double.NEGATIVE_INFINITY) return "the minimum " + fmt(min);
        return "the maximum " + fmt(max);
    }

    static String fmt(double d) {
        StringBuilder sb = new StringBuilder();
        if (Double.isNaN(d) || Double.isInfinite(d)) return String.valueOf(d);
        Json.writeDouble(sb, d);
        return sb.toString();
    }

    /**
     * "between min and max", "at least min", or "at most max". Each caller decides which bounds count: a field's range
     * by finiteness, a topic's meta by key presence (so an infinite bound there still reads "between").
     */
    static String ruleText(boolean hasMin, double min, boolean hasMax, double max) {
        if (hasMin && hasMax) return "between " + fmt(min) + " and " + fmt(max);
        return hasMin ? "at least " + fmt(min) : "at most " + fmt(max);
    }

    /** Refuses a converted value outside the entry's range (every element of an array). */
    private static void checkRange(Entry e, Object v) {
        Annotation a = e.ann;
        if (a == null || !a.hasRange()) return;
        String bad = firstOutside(v, a.min, a.max);
        if (bad == null) return;
        String rule = ruleText(a.min > Double.NEGATIVE_INFINITY, a.min, a.max < Double.POSITIVE_INFINITY, a.max);
        String what = e.type.endsWith("]") ? "Every value of " + e.id : e.id;
        throw new OutOfRangeException(what + " must be " + rule + ", not " + bad);
    }

    /** True when the entry may not change now (whileRunning = false and an OpMode is RUNNING). */
    private boolean lockedWhileRunning(Entry e) {
        return e.ann != null && !e.ann.whileRunning && "RUNNING".equals(core.opModeState());
    }

    private static String whileRunningMessage(Entry e) {
        return e.id + " can change only while no OpMode is running";
    }

    static Object deepCopy(Object v) {
        if (v != null && fixedLength(v.getClass()) > 0) return openCvToArray(v); // v2-ocv: as its array
        if (v == null || !v.getClass().isArray()) return v;
        int n = Array.getLength(v);
        Object out = Array.newInstance(v.getClass().getComponentType(), n);
        for (int i = 0; i < n; i++) Array.set(out, i, deepCopy(Array.get(v, i)));
        return out;
    }

    // ------------------------------------------------------------------------------------------------ queries

    public synchronized Entry entry(String id) {
        return entries.get(id);
    }

    public synchronized int size() {
        return entries.size();
    }

    /** Current value (deep copy). */
    public synchronized Object get(String id) {
        Entry e = entries.get(id);
        if (e == null) return null;
        return currentValue(e);
    }

    /** The field's value now (deep copy), read through its current holder; null when the holder is null. */
    private Object currentValue(Entry e) {
        try {
            Object h = e.holder();
            if (h == null && !e.isStatic) return null;
            return deepCopy(e.field.get(h));
        } catch (Exception ex) {
            return null;
        }
    }

    /** Number of saved overrides that differ from the compiled defaults. */
    public synchronized int savedActiveCount() {
        int n = 0;
        for (Entry e : entries.values()) {
            if (saved.containsKey(e.id) && !Json.write(currentValue(e)).equals(e.defaultJson)) n++;
        }
        return n;
    }

    /** TunablesMsg payload groups. */
    public synchronized List<Object> groupsJson() {
        List<Object> out = new ArrayList<Object>();
        for (Group g : groups.values()) {
            List<Object> fs = new ArrayList<Object>();
            for (Entry e : g.fields) fs.add(fieldJsonLocked(e));
            Map<String, Object> gm = Json.obj("name", g.name, "className", g.className, "fields", fs);
            if (!g.label.isEmpty()) gm.put("label", g.label);
            if (!g.description.isEmpty()) gm.put("description", g.description);
            out.add(gm);
        }
        return out;
    }

    /**
     * The full tunables manifest: {@code groups} (as {@link #groupsJson()}), {@code protocol} ({@link #TUNING_PROTOCOL}),
     * {@code overrides} (how many fields differ from the code), and {@code snapshot} (paste-ready text listing them).
     * Used by TunablesMsg and GET /api/tunables.
     */
    public synchronized Map<String, Object> manifestJson() {
        return Json.obj("groups", groupsJson(), "protocol", TUNING_PROTOCOL, "overrides", overrideCount(),
                "snapshot", snapshotText());
    }

    /** Number of fields whose current value differs from the value compiled into the code. */
    public synchronized int overrideCount() {
        int n = 0;
        for (Entry e : entries.values()) {
            if (!Json.write(currentValue(e)).equals(e.defaultJson)) n++;
        }
        return n;
    }

    /**
     * Paste-ready text: a two-line header, then one line per field whose value differs from the code,
     * {@code "<id> = <value>   (code <default>[, saved on the robot])"}. Empty when nothing differs. This is how a tuned
     * value becomes permanent: a person types it into the named constant and redeploys; Kinetic never edits Java itself.
     */
    public synchronized String snapshotText() {
        StringBuilder sb = new StringBuilder();
        for (Entry e : entries.values()) {
            String cur = Json.write(currentValue(e));
            if (cur.equals(e.defaultJson)) continue;
            if (sb.length() == 0) {
                sb.append("# Kinetic tuning snapshot: values on the robot that differ from the code.\n");
                sb.append("# Type each one into the named constant and redeploy. Kinetic never edits your Java on its own.\n");
            }
            sb.append(e.id).append(" = ").append(cur).append("   (code ").append(e.defaultJson);
            if (saved.containsKey(e.id)) sb.append(", saved on the robot");
            sb.append(")\n");
        }
        return sb.toString();
    }

    public synchronized Map<String, Object> fieldJson(String id) {
        Entry e = entries.get(id);
        return e == null ? null : fieldJsonLocked(e);
    }

    private Map<String, Object> fieldJsonLocked(Entry e) {
        Object cur = currentValue(e);
        String curJson = Json.write(cur);
        e.lastJson = curJson;
        Map<String, Object> m = Json.obj("id", e.id, "group", e.group, "name", e.name, "className", e.className,
                "type", e.type, "value", new Json.Raw(curJson), "defaultValue", new Json.Raw(e.defaultJson),
                "saved", saved.containsKey(e.id), "modified", !curJson.equals(e.defaultJson), "source", e.source);
        if (e.enumValues != null) m.put("enumValues", e.enumValues);
        int fixed = fixedLength(e.field.getType()); // v2-ocv
        if (fixed == 0) fixed = finalArrayLength(e); // v2-fcard: a final 1-D array keeps its length
        if (fixed > 0) m.put("fixedLength", fixed);
        if (e.readOnly) {
            m.put("readOnly", true);
            m.put("readOnlyReason", e.readOnlyReason);
        }
        Annotation a = e.ann;
        if (a != null) {
            if (!a.label.isEmpty()) m.put("label", a.label);
            if (!a.units.isEmpty()) m.put("units", a.units);
            if (a.min > Double.NEGATIVE_INFINITY) m.put("min", a.min);
            if (a.max < Double.POSITIVE_INFINITY) m.put("max", a.max);
            if (a.step > 0) m.put("step", a.step);
            if (!a.description.isEmpty()) m.put("description", a.description);
            if (!a.role.isEmpty()) m.put("role", a.role);
            m.put("declared", a.declared);
            m.put("whileRunning", a.whileRunning);
        }
        return m;
    }

    /** Ids whose value changed since last published (robot code assigned them). Called about once per second. */
    synchronized List<String> pollChanged() {
        List<String> out = null;
        for (Entry e : entries.values()) {
            String j = Json.write(currentValue(e));
            if (!j.equals(e.lastJson)) {
                if (out == null) out = new ArrayList<String>();
                out.add(e.id);
            }
        }
        return out;
    }

    // ------------------------------------------------------------------------------------------------ changes

    /** Sets a field from a JSON value. Throws IllegalArgumentException with a readable message. */
    public void set(String id, Object jsonValue) {
        Object newValue;
        synchronized (this) {
            Entry e = entries.get(id);
            if (e == null) throw new IllegalArgumentException("Unknown tunable '" + id + "'");
            if (e.readOnly) throw new IllegalArgumentException(e.id + " is read-only (" + e.readOnlyReason + ")");
            if (lockedWhileRunning(e)) throw new IllegalArgumentException(whileRunningMessage(e));
            applyLocked(e, jsonValue);
            newValue = currentValue(e);
        }
        core.onTunableChanged(id, newValue);
        afterWrite(id); // i2-tun3
    }

    private void applyLocked(Entry e, Object jsonValue) {
        Class<?> t = e.field.getType();
        Object v = convert(t, jsonValue, e.id);
        checkRange(e, v);
        try {
            Object h = e.holder();
            if (h == null && !e.isStatic) {
                throw new IllegalArgumentException(e.id + " cannot be set now: the object that holds it is null");
            }
            if (e.finalArray) {
                Object target = e.field.get(h);
                if (target == null) throw new IllegalArgumentException(e.id + " is null and final; it cannot be set");
                copyInPlace(target, v, e.id);
            } else {
                e.field.set(h, v);
            }
        } catch (IllegalAccessException ex) {
            throw new IllegalArgumentException("Cannot write " + e.id + ": " + ex.getMessage());
        }
    }

    private static void copyInPlace(Object target, Object src, String id) {
        int n = Array.getLength(target);
        if (Array.getLength(src) != n) {
            throw new IllegalArgumentException(id + " is a final array of length " + n + "; the new value has length "
                    + Array.getLength(src) + " (remove 'final' to change its size)");
        }
        if (target.getClass().getComponentType().isArray()) {
            for (int i = 0; i < n; i++) {
                Object row = Array.get(target, i);
                Object srow = Array.get(src, i);
                if (row == null || Array.getLength(row) != Array.getLength(srow)) {
                    throw new IllegalArgumentException(id + "[" + i + "] has a different length; remove 'final' to"
                            + " change the table shape");
                }
            }
            for (int i = 0; i < n; i++) copyInPlace(Array.get(target, i), Array.get(src, i), id + "[" + i + "]");
        } else {
            System.arraycopy(src, 0, target, 0, n);
        }
    }

    /** Converts a parsed JSON value to an instance of t. Throws IllegalArgumentException with a readable message. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    static Object convert(Class<?> t, Object v, String id) {
        if (t == double.class || t == Double.class) return num(v, id).doubleValue();
        if (t == float.class || t == Float.class) return (float) num(v, id).doubleValue();
        if (t == int.class || t == Integer.class) return (int) integral(v, id, Integer.MIN_VALUE, Integer.MAX_VALUE);
        if (t == long.class || t == Long.class) return integral(v, id, Long.MIN_VALUE, Long.MAX_VALUE);
        if (t == short.class || t == Short.class) return (short) integral(v, id, Short.MIN_VALUE, Short.MAX_VALUE);
        if (t == byte.class || t == Byte.class) return (byte) integral(v, id, Byte.MIN_VALUE, Byte.MAX_VALUE);
        if (t == boolean.class || t == Boolean.class) {
            if (v instanceof Boolean) return v;
            if ("true".equals(v)) return Boolean.TRUE;
            if ("false".equals(v)) return Boolean.FALSE;
            throw new IllegalArgumentException(id + " needs true or false, not " + describe(v));
        }
        if (t == char.class || t == Character.class) {
            if (v instanceof String && ((String) v).length() == 1) return ((String) v).charAt(0);
            throw new IllegalArgumentException(id + " needs a single character, not " + describe(v));
        }
        if (t == String.class) {
            if (v instanceof String) return v;
            if (v == null) return null;
            if (v instanceof Number || v instanceof Boolean) return String.valueOf(v);
            throw new IllegalArgumentException(id + " needs a string, not " + describe(v));
        }
        if (t.isEnum()) {
            if (v instanceof String) {
                for (Object c : t.getEnumConstants()) {
                    if (((Enum) c).name().equals(v)) return c;
                }
            }
            StringBuilder names = new StringBuilder();
            Object[] cs = t.getEnumConstants();
            for (int i = 0; i < cs.length; i++) {
                if (i > 0) names.append(i == cs.length - 1 ? (cs.length > 2 ? ", or " : " or ") : ", ");
                names.append(((Enum) cs[i]).name());
            }
            throw new IllegalArgumentException(id + " needs one of " + names + ", not " + describe(v));
        }
        if (fixedLength(t) > 0) return openCvFromJson(t, v, id); // v2-ocv: a new Scalar or Rect
        if (t.isArray()) {
            if (!(v instanceof List)) throw new IllegalArgumentException(id + " needs an array, not " + describe(v));
            List<Object> l = (List<Object>) v;
            Class<?> ct = t.getComponentType();
            Object out = Array.newInstance(ct, l.size());
            for (int i = 0; i < l.size(); i++) {
                Object el = l.get(i);
                if (el == null && ct.isPrimitive()) throw new IllegalArgumentException(id + "[" + i + "] is null");
                Array.set(out, i, convert(ct, el, id + "[" + i + "]"));
            }
            return out;
        }
        throw new IllegalArgumentException(id + " has an unsupported type");
    }

    private static Number num(Object v, String id) {
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) throw new IllegalArgumentException(id + " must be finite");
            return (Number) v;
        }
        throw new IllegalArgumentException(id + " needs a number, not " + describe(v));
    }

    private static long integral(Object v, String id, long min, long max) {
        Number n = num(v, id);
        long l;
        if (n instanceof Long || n instanceof Integer || n instanceof Short || n instanceof Byte) {
            l = n.longValue();
        } else {
            double d = n.doubleValue();
            if (d != Math.rint(d)) throw new IllegalArgumentException(id + " needs a whole number, not " + d);
            if (d < -9.2e18 || d > 9.2e18) throw new IllegalArgumentException(id + " is out of range");
            l = (long) d;
        }
        if (l < min || l > max) {
            throw new IllegalArgumentException(id + " must be between " + min + " and " + max + ", not " + l);
        }
        return l;
    }

    private static String describe(Object v) {
        if (v == null) return "null";
        if (v instanceof String) return "\"" + v + "\"";
        if (v instanceof List) return "an array";
        if (v instanceof Map) return "an object";
        return String.valueOf(v);
    }

    /** Saves current values (ids null = every modified field). Returns the ids saved. */
    public List<String> save(Collection<String> ids) throws IOException {
        List<String> changed = new ArrayList<String>();
        synchronized (this) {
            if (storageDir == null) throw new IOException("Kinetic has no storage folder yet");
            refuseLockedWhileRunning(ids);
            if (ids == null) {
                for (Entry e : entries.values()) {
                    if (e.readOnly || lockedWhileRunning(e)) continue;
                    Object cur = currentValue(e);
                    String j = Json.write(cur);
                    if (!j.equals(e.defaultJson)) {
                        saved.put(e.id, Json.parse(j));
                        changed.add(e.id);
                    } else if (saved.remove(e.id) != null) {
                        changed.add(e.id);
                    }
                }
            } else {
                for (String id : ids) {
                    Entry e = entries.get(id);
                    if (e == null) throw new IOException("Unknown tunable '" + id + "'");
                    if (e.readOnly) continue;
                    String j = Json.write(currentValue(e));
                    if (!j.equals(e.defaultJson)) saved.put(id, Json.parse(j));
                    else saved.remove(id);
                    changed.add(id);
                }
            }
            writeLocked();
        }
        for (String id : changed) core.onTunableChanged(id, get(id));
        return changed;
    }

    /** Refuses (before anything changes) a save or revert that names a field locked while an OpMode is RUNNING. */
    private void refuseLockedWhileRunning(Collection<String> ids) {
        if (ids == null) return;
        for (String id : ids) {
            Entry e = entries.get(id);
            if (e != null && lockedWhileRunning(e)) throw new IllegalArgumentException(whileRunningMessage(e));
        }
    }

    /** Restores compiled defaults and forgets saved overrides (ids null = all). Returns the ids reverted. */
    public List<String> revert(Collection<String> ids) throws IOException {
        List<String> changed = new ArrayList<String>();
        synchronized (this) {
            refuseLockedWhileRunning(ids);
            Collection<String> targets = ids != null ? ids : new ArrayList<String>(entries.keySet());
            for (String id : targets) {
                Entry e = entries.get(id);
                if (e == null) {
                    if (ids != null && saved.remove(id) == null) throw new IOException("Unknown tunable '" + id + "'");
                    continue;
                }
                if (ids == null && lockedWhileRunning(e)) continue;
                boolean wasSaved = saved.remove(id) != null;
                String cur = Json.write(currentValue(e));
                if (!e.readOnly && !cur.equals(e.defaultJson)) {
                    applyLocked(e, Json.parse(e.defaultJson));
                    changed.add(id);
                } else if (wasSaved) {
                    changed.add(id);
                }
            }
            if (storageDir != null) writeLocked();
        }
        for (String id : changed) {
            core.onTunableChanged(id, get(id));
            afterWrite(id); // i2-tun3
        }
        return changed;
    }

    // ------------------------------------------------------------------------------------------------ persistence

    private void loadLocked() {
        if (savedLoaded || storageDir == null) return;
        savedLoaded = true;
        File f = new File(storageDir, FILE_NAME);
        if (!f.exists()) return;
        try {
            String text = readFile(f);
            Map<String, Object> m = Json.parseObject(text);
            saved.putAll(m);
        } catch (Exception e) {
            core.logInternal("error", "Cannot read " + f + ": " + e.getMessage() + " (saved tuned values ignored)");
        }
    }

    private List<String> applySavedLocked() {
        List<String> applied = new ArrayList<String>();
        if (storageDir == null) return applied;
        for (Entry e : entries.values()) {
            if (e.savedApplied || !saved.containsKey(e.id)) continue;
            e.savedApplied = true;
            Object v = saved.get(e.id);
            if (e.readOnly) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + e.readOnlyReason);
                continue;
            }
            try {
                applyLocked(e, v);
                applied.add(e.id + " = " + Json.write(v));
            } catch (OutOfRangeException ex) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            } catch (Exception ex) {
                core.logInternal("error", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            }
        }
        return applied;
    }

    private void reportApplied(List<String> applied) {
        if (applied == null || applied.isEmpty()) return;
        core.logInternal("warn", "Applied " + applied.size() + " saved tuned "
                + (applied.size() == 1 ? "value that overrides" : "values that override") + " the code: "
                + KineticCore.joinList(applied));
    }

    private void writeLocked() throws IOException {
        if (storageDir == null) return;
        if (!storageDir.isDirectory() && !storageDir.mkdirs()) throw new IOException("Cannot create " + storageDir);
        File f = new File(storageDir, FILE_NAME);
        File tmp = new File(storageDir, FILE_NAME + ".tmp");
        StringBuilder sb = new StringBuilder("{\n");
        boolean first = true;
        for (Map.Entry<String, Object> e : saved.entrySet()) {
            if (!first) sb.append(",\n");
            first = false;
            sb.append("  ");
            Json.writeString(sb, e.getKey());
            sb.append(": ");
            Json.write(sb, e.getValue());
        }
        sb.append("\n}\n");
        OutputStream out = new FileOutputStream(tmp);
        try {
            out.write(sb.toString().getBytes(WsCodec.UTF8));
        } finally {
            out.close();
        }
        if (f.exists() && !f.delete()) throw new IOException("Cannot replace " + f);
        if (!tmp.renameTo(f)) throw new IOException("Cannot rename " + tmp + " to " + f);
    }

    static String readFile(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            return new String(Io.readAll(in), WsCodec.UTF8);
        } finally {
            in.close();
        }
    }
}
