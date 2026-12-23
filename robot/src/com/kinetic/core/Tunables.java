// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import com.kinetic.KineticTunable;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Live-tunable static fields (reflection over registered classes and their nested classes, recursively), with saved
 * overrides persisted as JSON ({id: value}) in the storage directory and applied at registration.
 *
 * <p>A public static non-final field whose type is a plain class (a {@code PARAMS}-style object) is walked too, one level
 * per call, up to {@value #MAX_OBJECT_DEPTH} levels, through its public non-static non-final fields: the object becomes
 * the group {@code Owner.FIELD} and each leaf a field ({@code MecanumDrive.PARAMS.inPerTick}). Cycles and arrays of
 * objects are skipped, and the object reference is re-read on every read and write, so a reassigned object is followed.
 * {@link #registerField} adds one field at a time (static or on an instance) with a source; every registration path
 * dedupes by field plus the object that holds it, so a field reached twice is registered once.
 *
 * <p>Fields and classes may carry {@link KineticTunable}: its label, units, range, step, description, role, and
 * whileRunning flag are published with the field, and the range and whileRunning rules are enforced here (a set, save,
 * or revert that breaks them is refused with a readable message; a saved value outside the range is ignored at start).
 *
 * <p>An OpenCV {@code Scalar} field is published as {@code double[]} and a {@code Rect} as {@code int[]} (x, y, width,
 * height), both with {@code fixedLength} 4; they are recognized by class name (Kinetic never depends on OpenCV), and a
 * write replaces the field's object. A final 1-D array field ({@code public static final
 * double[] LOWER = {0, 0, 0};}) is published with {@code fixedLength} equal to its length: a final field keeps its array
 * object, so a write lands in place and a value of another length is refused.
 */
public final class Tunables {
    public static final String FILE_NAME = "tunables.json";
    static final String FINAL_CONST_REASON =
            "static final: javac copies the value into the code; remove 'final' to tune it";
    static final String FINAL_REF_REASON = "static final: remove 'final' to tune it";
    static final String FINAL_FIELD_REASON = "final: remove 'final' to tune it";

    /** How many object levels a nested walk follows (the static field's own object is level 1). */
    public static final int MAX_OBJECT_DEPTH = 3;
    /** Source of a field Kinetic registered itself (a class walk or {@code Kinetic.tunableField}). */
    public static final String SOURCE_KINETIC = "kinetic";
    /** Source of a field found in an FTC Dashboard {@code @Config} class. */
    public static final String SOURCE_FTC_DASHBOARD = "ftcDashboard";
    /** Source of a field found through Panels' configurables. */
    public static final String SOURCE_PANELS = "panels";

    /** Callback for every value change (from the dashboard or a revert). */
    public interface Listener {
        void onChanged(String id, Object value);
    }

    /** Manifest version sent with the tunables ("protocol" in TunablesMsg and /api/tunables). */
    public static final String TUNING_PROTOCOL = "kinetic-tuning/1";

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
        TunableRules ann;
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
            this.path = path == null ? TunableRegistry.NO_PATH : path;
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
            return TunableRegistry.resolve(owner, path);
        }
    }

    private final KineticCore core;
    private final TunableRegistry registry;
    private final SavedTunables store;
    private final TunableManifest manifest;
    final ConfigClassScan scan;
    /** The registry's entries by id and the store's saved values, read and changed under this object's lock. */
    private final LinkedHashMap<String, Entry> entries;
    private final Map<String, Object> saved;

    Tunables(KineticCore core) {
        this.core = core;
        registry = new TunableRegistry(core);
        store = new SavedTunables(core, registry);
        manifest = new TunableManifest(registry, store);
        scan = new ConfigClassScan(core, this, registry);
        entries = registry.entries;
        saved = store.saved;
    }

    // ------------------------------------------------------------------------------------------------ registration

    /** Registers classes (nested classes included). Saved overrides are applied now if the storage dir is known. */
    public void register(Class<?>... classes) {
        List<String> applied;
        synchronized (this) {
            if (!registry.addClassesLocked(classes)) return;
            applied = store.applySavedLocked();
        }
        store.reportApplied(applied);
        core.onTunablesChanged();
    }

    /** Sets the storage directory, loads saved overrides, and applies them to classes registered earlier. */
    public void setStorageDir(File dir) {
        List<String> applied;
        synchronized (this) {
            store.storageDir = dir;
            store.loadLocked();
            applied = store.applySavedLocked();
        }
        store.reportApplied(applied);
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
            if (!registry.addFieldLocked(group, name, f, owner, source)) return;
            applied = store.applySavedLocked();
        }
        store.reportApplied(applied);
        core.onTunablesChanged();
    }

    /** FTC Dashboard's {@code @Config} annotation, matched by name (Kinetic never depends on FTC Dashboard). */
    public static final String FTC_DASHBOARD_CONFIG = "com.acmerobotics.dashboard.config.Config";

    /**
     * The app's own classes, for {@code Kinetic.tunablesFromAnnotations}. The FTC glue lists them from the app's dex
     * (FTC Dashboard's route); tests give a list. Called once, on the background search thread.
     */
    public interface AppClasses {
        /** The app's classes, loaded without running their static initializers. */
        Iterable<Class<?>> list() throws Exception;
    }

    /**
     * True for a class name the app class listing skips (a library package, never team code). Allocates nothing.
     *
     * @param className a binary class name
     */
    public static boolean scanSkips(String className) {
        return ConfigClassScan.scanSkips(className);
    }

    /**
     * Sets where the app's classes come from (the FTC glue sets it when it attaches). A search asked for earlier starts
     * now. Setting it again after the search started changes nothing.
     */
    public void setAppClasses(AppClasses source) {
        scan.setAppClasses(source);
    }

    /**
     * Asks for the one search of the app's {@code @Config} classes. It runs on a background thread as soon as the app's
     * classes can be listed; a second request does nothing and allocates nothing. Never throws.
     */
    public void scanAnnotationsAsync() {
        scan.scanAnnotationsAsync();
    }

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
        return TunableValues.currentValue(e);
    }

    /** Number of saved overrides that differ from the compiled defaults. */
    public synchronized int savedActiveCount() {
        return manifest.savedActiveCount();
    }

    /** TunablesMsg payload groups. */
    public synchronized List<Object> groupsJson() {
        return manifest.groupsJson();
    }

    /**
     * The full tunables manifest: {@code groups} (as {@link #groupsJson()}), {@code protocol} ({@link #TUNING_PROTOCOL}),
     * {@code overrides} (how many fields differ from the code), and {@code snapshot} (paste-ready text listing them).
     * Used by TunablesMsg and GET /api/tunables.
     */
    public synchronized Map<String, Object> manifestJson() {
        return manifest.manifestJson();
    }

    /** Number of fields whose current value differs from the value compiled into the code. */
    public synchronized int overrideCount() {
        return manifest.overrideCount();
    }

    /**
     * Paste-ready text: a two-line header, then one line per field whose value differs from the code,
     * {@code "<id> = <value>   (code <default>[, saved on the robot])"}. Empty when nothing differs. This is how a tuned
     * value becomes permanent: a person types it into the named constant and redeploys; Kinetic never edits Java itself.
     */
    public synchronized String snapshotText() {
        return manifest.snapshotText();
    }

    public synchronized Map<String, Object> fieldJson(String id) {
        Entry e = entries.get(id);
        return e == null ? null : manifest.fieldJsonLocked(e);
    }

    /** Ids whose value changed since last published (robot code assigned them). Called about once per second. */
    synchronized List<String> pollChanged() {
        return manifest.pollChanged();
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
            TunableValues.applyLocked(e, jsonValue);
            newValue = TunableValues.currentValue(e);
        }
        core.onTunableChanged(id, newValue);
        afterWrite(id);
    }

    /** True when the entry may not change now (whileRunning = false and an OpMode is RUNNING). */
    private boolean lockedWhileRunning(Entry e) {
        return e.ann != null && !e.ann.whileRunning && "RUNNING".equals(core.opModeState());
    }

    private static String whileRunningMessage(Entry e) {
        return e.id + " can change only while no OpMode is running";
    }

    /**
     * Saves current values (ids null = every modified field). Returns the ids saved. A field without a value to save now
     * (the object that holds it is null, or the value is not a finite number) keeps its saved value: with ids null it is
     * skipped; named in {@code ids}, every other field is saved and then an IOException names it. Any other exception
     * means that nothing was saved.
     */
    public List<String> save(Collection<String> ids) throws IOException {
        List<String> changed = new ArrayList<String>();
        List<String> failed = new ArrayList<String>();
        synchronized (this) {
            if (store.storageDir == null) throw new IOException("Kinetic has no storage folder yet");
            refuseLockedWhileRunning(ids);
            Map<String, Object> before = new LinkedHashMap<String, Object>(saved);
            try {
                saveLocked(ids, changed, failed);
                store.writeLocked();
            } catch (IOException | RuntimeException ex) {
                store.restoreLocked(before);
                throw ex;
            }
        }
        for (String id : changed) core.onTunableChanged(id, get(id));
        if (!failed.isEmpty()) {
            throw new IOException("There is no value to save now for " + KineticCore.joinList(failed)
                    + (changed.isEmpty() ? "" : "; the other values were saved"));
        }
        return changed;
    }

    /** Puts the values to save in the saved ones: ids saved go to {@code changed}, ids without a value to {@code failed}. */
    private void saveLocked(Collection<String> ids, List<String> changed, List<String> failed) throws IOException {
        if (ids == null) {
            for (Entry e : entries.values()) {
                if (e.readOnly || lockedWhileRunning(e)) continue;
                String j = Json.write(TunableValues.currentValue(e));
                if (!savable(e, j)) continue;
                if (!j.equals(e.defaultJson)) {
                    saved.put(e.id, Json.parse(j));
                    changed.add(e.id);
                } else if (saved.remove(e.id) != null) {
                    changed.add(e.id);
                }
            }
            return;
        }
        for (String id : ids) {
            Entry e = entries.get(id);
            if (e == null) throw new IOException("Unknown tunable '" + id + "'");
            if (e.readOnly) continue;
            String j = Json.write(TunableValues.currentValue(e));
            if (!savable(e, j)) {
                failed.add(id);
                continue;
            }
            if (!j.equals(e.defaultJson)) saved.put(id, Json.parse(j));
            else saved.remove(id);
            changed.add(id);
        }
    }

    /** False when {@code json} (the field's value now) is a null that could not be applied at the next start. */
    private static boolean savable(Entry e, String json) {
        if (!TunableValues.readable(e)) return false;
        return !"null".equals(json) || e.field.getType() == String.class || json.equals(e.defaultJson);
    }

    /** Refuses (before anything changes) a save or revert that names a field locked while an OpMode is RUNNING. */
    private void refuseLockedWhileRunning(Collection<String> ids) {
        if (ids == null) return;
        for (String id : ids) {
            Entry e = entries.get(id);
            if (e != null && lockedWhileRunning(e)) throw new IllegalArgumentException(whileRunningMessage(e));
        }
    }

    /**
     * Restores compiled defaults and forgets saved overrides (ids null = all). Returns the ids reverted. A field that
     * cannot be written now (the object that holds it is null) keeps its saved value: every other field is reverted and
     * published, and then an IOException names it. An unknown id is refused before anything changes.
     */
    public List<String> revert(Collection<String> ids) throws IOException {
        List<String> changed = new ArrayList<String>();
        List<String> failed = new ArrayList<String>();
        String reason = null;
        IOException notWritten = null;
        synchronized (this) {
            refuseLockedWhileRunning(ids);
            if (ids != null) {
                for (String id : ids) {
                    if (!entries.containsKey(id) && !saved.containsKey(id)) {
                        throw new IOException("Unknown tunable '" + id + "'");
                    }
                }
            }
            Map<String, Object> before = new LinkedHashMap<String, Object>(saved);
            Collection<String> targets = ids != null ? ids : new ArrayList<String>(entries.keySet());
            for (String id : targets) {
                Entry e = entries.get(id);
                if (e == null) {
                    saved.remove(id);
                    continue;
                }
                if (ids == null && lockedWhileRunning(e)) continue;
                boolean written = false;
                if (!e.readOnly && (!Json.write(TunableValues.currentValue(e)).equals(e.defaultJson)
                        || !TunableValues.readable(e))) {
                    try {
                        TunableValues.applyLocked(e, Json.parse(e.defaultJson));
                        written = true;
                    } catch (IllegalArgumentException ex) {
                        failed.add(id);
                        if (reason == null) reason = ex.getMessage();
                        continue;
                    }
                }
                boolean wasSaved = saved.remove(id) != null;
                if (written || wasSaved) changed.add(id);
            }
            try {
                if (store.storageDir != null) store.writeLocked();
            } catch (IOException ex) {
                store.restoreLocked(before); // as in the file; the app still gets the values that changed
                notWritten = ex;
            }
        }
        for (String id : changed) {
            core.onTunableChanged(id, get(id));
            afterWrite(id);
        }
        if (notWritten != null) throw notWritten;
        if (failed.size() == 1 && changed.isEmpty()) throw new IOException(reason);
        if (!failed.isEmpty()) {
            throw new IOException(KineticCore.joinList(failed) + (failed.size() == 1 ? " was" : " were")
                    + " not reverted (" + reason + ")" + (changed.isEmpty() ? "" : "; the other values were"));
        }
        return changed;
    }
}
