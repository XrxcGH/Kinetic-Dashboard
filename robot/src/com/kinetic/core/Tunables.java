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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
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

    /** Callback for every value change (from the dashboard, a revert, or a saved value). */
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
        /**
         * The object the saved value was applied to, or looked for, or that got a value from the app or a revert since
         * (this entry for a static field); null = none yet, or a registration moved the entry to a new object.
         */
        Object savedFor;
        /** How often the app or a revert wrote it. */
        int writes;
        /** Found while an OpMode ran, when robot code registered something else: its saved value waits for the INIT. */
        boolean foundLate;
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
    /** The registry's entries by id, read and changed under this object's lock, like the store's saved values. */
    private final LinkedHashMap<String, Entry> entries;

    Tunables(KineticCore core) {
        this.core = core;
        registry = new TunableRegistry(core);
        store = new SavedTunables(core, registry, this);
        manifest = new TunableManifest(registry, store);
        scan = new ConfigClassScan(core, this, registry);
        entries = registry.entries;
    }

    // ------------------------------------------------------------------------------------------------ registration

    /**
     * Registers classes (nested classes included). Saved overrides are applied now if the storage dir is known; while
     * an OpMode runs, only to the new fields of these classes: every other one waits for the next INIT.
     */
    public void register(Class<?>... classes) {
        Map<String, Object> applied;
        synchronized (this) {
            boolean running = "RUNNING".equals(core.opModeState());
            boolean added = registry.addClassesLocked(classes);
            // robot code may have created an object since
            added |= registry.findMissingLocked(store.saved.keySet(), running);
            applied = store.applySavedLocked(running);
            if (!added && applied.isEmpty()) return;
        }
        tellApplied(applied);
    }

    /** Tells the log, the apps, the listeners, and the after-write hooks about applied saved values (outside the lock). */
    private void tellApplied(Map<String, Object> applied) {
        store.reportApplied(applied);
        core.onTunablesChanged();
        for (String id : applied.keySet()) {
            core.tellTunableListeners(id, get(id));
            afterWrite(id);
        }
    }

    /**
     * Looks again for saved values whose object did not exist, or was another one, when its class was registered (an
     * object that robot code creates in init()). Called before an OpMode's init() and before its start(), never while it
     * runs: a value must not jump while the robot moves. Never throws.
     */
    void lookAgain(boolean starting) {
        try {
            Map<String, Object> applied;
            synchronized (this) {
                boolean added = registry.findMissingLocked(store.saved.keySet(), false);
                applied = store.applySavedLocked(false);
                if (starting) store.logMissingLocked();
                if (!added && applied.isEmpty()) return;
            }
            tellApplied(applied);
        } catch (Throwable t) {
            core.logInternal("error", "Cannot apply the saved tuned values: " + t);
        }
    }

    /** Sets the storage directory, loads saved overrides, and applies them to classes registered earlier. */
    public void setStorageDir(File dir) {
        Map<String, Object> applied;
        synchronized (this) {
            store.storageDir = dir;
            store.loadLocked();
            applied = store.applySavedLocked(false);
        }
        tellApplied(applied);
    }

    /**
     * Registers one field under {@code <group>.<name>} with a source ({@link #SOURCE_KINETIC},
     * {@link #SOURCE_FTC_DASHBOARD}, or {@link #SOURCE_PANELS}; anything else counts as Kinetic). A static field ignores
     * {@code owner}; an instance field is read from {@code owner}. Private fields are allowed. A field whose type is a
     * plain class is walked as a nested group {@code <group>.<name>} (see the class comment). An empty group or name
     * falls back to the field's class and name. Every registration path dedupes by field plus the object that holds it:
     * the first registration keeps its name, and a second one is logged once and skipped. The same instance field under
     * the same id on a new object (the next OpMode's subsystem) moves the entry to the new object. Saved overrides apply
     * now when the storage folder is known; while an OpMode runs, only to fields that are new or that moved to a new
     * object. Never throws: a field Kinetic cannot tune is logged once.
     *
     * @param group  the group (the id is {@code group + "." + name}); null or empty uses the field's class name
     * @param name   the field's name in the app; null or empty uses the Java field name
     * @param f      the field
     * @param owner  the object that holds an instance field (ignored for a static field)
     * @param source where the field was found
     */
    public void registerField(String group, String name, Field f, Object owner, String source) {
        Map<String, Object> applied;
        synchronized (this) {
            if (!registry.addFieldLocked(group, name, f, owner, source)) return;
            applied = store.applySavedLocked("RUNNING".equals(core.opModeState()));
        }
        tellApplied(applied);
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
     * Told after Kinetic writes a tunable's value (a set, a revert, or a saved value), so an adapter can refresh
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
        write(id, jsonValue);
        tell(id);
    }

    /** {@link #set} without {@link #tell}: calls no robot code, so a caller may hold a lock. */
    synchronized void write(String id, Object jsonValue) {
        Entry e = entries.get(id);
        if (e == null) throw new IllegalArgumentException("Unknown tunable '" + id + "'");
        if (e.readOnly) throw new IllegalArgumentException(e.id + " is read-only (" + e.readOnlyReason + ")");
        if (lockedWhileRunning(e)) throw new IllegalArgumentException(whileRunningMessage(e));
        TunableValues.applyLocked(e, jsonValue);
        e.writes++;
    }

    /**
     * Tells the apps and robot code's listeners the value of a written field. It calls robot code, which can take long,
     * so never hold a lock here. When another write came meanwhile, it tells that value too: the last one that a listener
     * hears is never an old speed after a stop.
     */
    void tell(String id) {
        int told;
        do {
            Object value;
            synchronized (this) {
                Entry e = entries.get(id);
                if (e == null) return;
                told = e.writes;
                value = TunableValues.currentValue(e);
            }
            core.onTunableChanged(id, value);
        } while (told != writes(id));
        afterWrite(id);
    }

    private synchronized int writes(String id) {
        Entry e = entries.get(id);
        return e == null ? 0 : e.writes;
    }

    /** True when the entry may not change now (whileRunning = false and an OpMode is RUNNING). */
    private boolean lockedWhileRunning(Entry e) {
        return e.ann != null && !e.ann.whileRunning && "RUNNING".equals(core.opModeState());
    }

    private static String whileRunningMessage(Entry e) {
        return e.id + " can change only while no OpMode is running";
    }

    /** Told on the disk thread how a save or revert ended: the ids, or the error (then ids is null). */
    interface Written {
        void done(List<String> ids, Throwable error);
    }

    /** A save or revert whose values are taken: how it ended, once its change is on the disk. */
    abstract static class Job {
        final List<String> changed = new ArrayList<String>();
        final List<String> failed = new ArrayList<String>();
        /** The one it was written with, which may hold other saves (or reverts) too. */
        SavedTunables.Change change;
        /** Told on the disk thread; null when a caller waits instead. */
        final Written told;

        Job(Written told) {
            this.told = told;
        }

        /** The ids whose saved state the apps must hear of. */
        abstract List<String> toPublish();

        abstract void publish(String id);

        /** The ids for the caller; throws when some or all of them failed. */
        abstract List<String> result() throws IOException;

        /** For a caller that waited for the change. */
        final List<String> finish() throws IOException {
            change.check();
            for (String id : toPublish()) publish(id);
            return result();
        }
    }

    /**
     * On the disk thread: the jobs of one change ended. The apps, the listeners, and the log hear of each field once,
     * however many saves the change holds; then every sender gets its own answer.
     */
    void written(List<Job> jobs) {
        Set<String> publish = new LinkedHashSet<String>(), log = new LinkedHashSet<String>();
        IOException[] errors = new IOException[jobs.size()];
        for (int i = 0; i < errors.length; i++) {
            Job j = jobs.get(i);
            if (j.told == null) continue;
            try {
                j.change.check();
                publish.addAll(j.toPublish());
                log.addAll(j.result());
            } catch (IOException e) {
                errors[i] = e;
            }
        }
        for (String id : publish) jobs.get(0).publish(id);
        if (!log.isEmpty()) {
            core.logInternal("info", (jobs.get(0).change.revert ? "Reverted" : "Saved") + " tuned values: "
                    + KineticCore.joinList(new ArrayList<String>(log)));
        }
        for (int i = 0; i < errors.length; i++) {
            Job j = jobs.get(i);
            if (j.told != null) j.told.done(errors[i] == null ? j.changed : null, errors[i]);
        }
    }

    /** Refuses a command (before anything changes) when too many others wait for the disk; robot code waits instead. */
    private void refuseWhenFull(boolean revert, Written w) throws IOException {
        if (w != null && store.fullLocked(revert)) throw new IOException(ClientCommands.BUSY);
    }

    /**
     * Saves current values (ids null = every modified field) and waits until they are on the disk. Returns the ids
     * saved. A field without a value to save now (the object that holds it is null, or the value is not a finite number)
     * keeps its saved value: with ids null it is skipped; named in {@code ids}, every other field is saved and then an
     * IOException names it. Any other exception means that nothing was saved.
     */
    public List<String> save(Collection<String> ids) throws IOException {
        Job j = startSave(ids, null);
        j.change.await();
        return j.finish();
    }

    /**
     * Like {@link #save}, without waiting for the disk: the values are the ones at this call, and {@code w} is told once
     * they are on the disk or could not be written. A refused save throws here, and {@code w} is not told.
     */
    void saveThen(Collection<String> ids, Written w) throws IOException {
        startSave(ids, w);
    }

    private Job startSave(Collection<String> ids, Written w) throws IOException {
        Job j = new Job(w) {
            @Override
            List<String> toPublish() {
                return changed;
            }

            @Override
            void publish(String id) {
                core.onTunableChanged(id, get(id));
            }

            @Override
            List<String> result() throws IOException {
                if (!failed.isEmpty()) {
                    throw new IOException("There is no value to save now for " + KineticCore.joinList(failed)
                            + (changed.isEmpty() ? "" : "; the other values were saved"));
                }
                return changed;
            }
        };
        synchronized (this) {
            if (store.storageDir == null) throw new IOException("Kinetic has no storage folder yet");
            refuseLockedWhileRunning(ids);
            refuseWhenFull(false, w);
            j.change = store.new Change(false);
            saveLocked(ids == null ? null : new LinkedHashSet<String>(ids), j);
            store.writeLocked(j);
        }
        return j;
    }

    /** Puts the values to save in the change: ids saved go to {@code changed}, ids without a value to {@code failed}. */
    private void saveLocked(Collection<String> ids, Job j) throws IOException {
        if (ids == null) {
            for (Entry e : entries.values()) {
                if (e.readOnly || lockedWhileRunning(e)) continue;
                String json = Json.write(TunableValues.currentValue(e));
                if (!savable(e, json)) continue;
                if (!json.equals(e.defaultJson)) {
                    j.change.put(e.id, Json.parse(json));
                    j.changed.add(e.id);
                } else if (store.hasLocked(e.id) && !store.waitsLocked(e)) { // else it has the code's value until INIT
                    j.change.remove(e.id);
                    j.changed.add(e.id);
                }
            }
            return;
        }
        for (String id : ids) {
            Entry e = entries.get(id);
            if (e == null) throw new IOException("Unknown tunable '" + id + "'");
            if (e.readOnly) continue;
            String json = Json.write(TunableValues.currentValue(e));
            if (!savable(e, json)) {
                j.failed.add(id);
                continue;
            }
            if (!json.equals(e.defaultJson)) j.change.put(id, Json.parse(json));
            else j.change.remove(id);
            j.changed.add(id);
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
     * Restores compiled defaults, forgets saved overrides (ids null = all), and waits until that is on the disk. Returns
     * the ids reverted. A field that cannot be written now (the object that holds it is null) keeps its saved value:
     * every other field is reverted and published, and then an IOException names it. An unknown id is refused before
     * anything changes.
     */
    public List<String> revert(Collection<String> ids) throws IOException {
        Job j = startRevert(ids, null);
        for (String id : j.changed) tell(id);
        j.change.await();
        return j.finish();
    }

    /**
     * Like {@link #revert}, without waiting for the disk: the fields have their defaults when this returns, and
     * {@code w} is told once the saved values are gone from the disk too, or could not be. A refused revert throws here,
     * and {@code w} is not told. Calls no robot code: the caller must {@link #tell} each of the returned ids.
     */
    List<String> revertThen(Collection<String> ids, Written w) throws IOException {
        return startRevert(ids, w).changed;
    }

    private Job startRevert(Collection<String> ids, Written w) throws IOException {
        final List<String> wasSaved = new ArrayList<String>();
        final String[] reason = new String[1];
        Job j = new Job(w) {
            @Override
            List<String> toPublish() {
                return wasSaved;
            }

            @Override
            void publish(String id) {
                core.sendTunable(id); // no longer saved
            }

            @Override
            List<String> result() throws IOException {
                if (failed.size() == 1 && changed.isEmpty()) throw new IOException(reason[0]);
                if (!failed.isEmpty()) {
                    throw new IOException(KineticCore.joinList(failed) + (failed.size() == 1 ? " was" : " were")
                            + " not reverted (" + reason[0] + ")" + (changed.isEmpty() ? "" : "; the other values were"));
                }
                return changed;
            }
        };
        synchronized (this) {
            refuseLockedWhileRunning(ids);
            if (ids != null) {
                for (String id : ids) {
                    if (!entries.containsKey(id) && !store.hasLocked(id)) {
                        throw new IOException("Unknown tunable '" + id + "'");
                    }
                }
            }
            refuseWhenFull(true, w);
            j.change = store.new Change(true);
            Collection<String> targets = ids != null ? new LinkedHashSet<String>(ids)
                    : new ArrayList<String>(entries.keySet());
            for (String id : targets) {
                Entry e = entries.get(id);
                if (e == null) {
                    j.change.remove(id);
                    continue;
                }
                if (ids == null && lockedWhileRunning(e)) continue;
                boolean written = false;
                if (!e.readOnly && (!Json.write(TunableValues.currentValue(e)).equals(e.defaultJson)
                        || !TunableValues.readable(e))) {
                    try {
                        TunableValues.applyLocked(e, Json.parse(e.defaultJson));
                        e.writes++;
                        written = true;
                    } catch (IllegalArgumentException ex) {
                        j.failed.add(id);
                        if (reason[0] == null) reason[0] = ex.getMessage();
                        continue;
                    }
                }
                if (store.hasLocked(id)) {
                    j.change.remove(id);
                    wasSaved.add(id);
                    j.changed.add(id);
                } else if (written) {
                    j.changed.add(id);
                }
            }
            store.writeLocked(j);
        }
        return j;
    }
}
