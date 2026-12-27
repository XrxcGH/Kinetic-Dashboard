// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.CountDownLatch;

/**
 * The saved overrides: their file in the storage folder, and applying them to the registered fields. The methods whose
 * names end in Locked are called with the lock of {@link Tunables} held, which also guards the fields.
 *
 * <p>A save or a revert is a {@link Change}: made under the lock, written by the disk thread without it, and part of
 * {@link #saved} only once it is on the disk. So nothing waits for the disk, and nothing is called saved too early.
 * Saves that wait behind one another become one change, and so do reverts, so a slow disk cannot fill the memory.
 */
final class SavedTunables {
    /** In a change: the id is no longer saved. */
    private static final Object REMOVED = new Object();
    /** At most this many changes are on their way to the disk (saves and reverts in turn do not become one). */
    static final int MAX_PENDING = 16;

    private final KineticCore core;
    private final Tunables lock;
    private final TunableRegistry registry;
    private final LinkedHashMap<String, Tunables.Entry> entries;
    /** What the file holds: id -> JSON value. */
    final Map<String, Object> saved = new TreeMap<String, Object>();
    /** The changes on their way to the disk, oldest first. */
    private final List<Change> pending = new ArrayList<Change>();
    /** Saved ids whose object did not exist at START (each is logged once). */
    private final Set<String> missingLogged = new HashSet<String>();
    File storageDir;
    private boolean savedLoaded;

    /** {@code lock} is the {@link Tunables} that owns this. */
    SavedTunables(KineticCore core, TunableRegistry registry, Tunables lock) {
        this.core = core;
        this.registry = registry;
        this.lock = lock;
        entries = registry.entries;
    }

    /** One write for a save or a revert, and for those of its kind that joined it: the new values, and how it ended. */
    final class Change implements Runnable {
        final boolean revert;
        private final Map<String, Object> values = new LinkedHashMap<String, Object>();
        private final List<Tunables.Job> jobs = new ArrayList<Tunables.Job>();
        private final CountDownLatch done = new CountDownLatch(1);
        private volatile Throwable error;
        /** The disk thread took the values: nothing joins it anymore. */
        private boolean writing;

        Change(boolean revert) {
            this.revert = revert;
        }

        void put(String id, Object jsonValue) {
            values.put(id, jsonValue);
        }

        void remove(String id) {
            values.put(id, REMOVED);
        }

        private void applyTo(Map<String, Object> m) {
            for (Map.Entry<String, Object> e : values.entrySet()) {
                if (e.getValue() == REMOVED) m.remove(e.getKey());
                else m.put(e.getKey(), e.getValue());
            }
        }

        /** On the disk thread. A change that cannot be written is dropped: the file keeps its values. */
        @Override
        public void run() {
            try {
                Map<String, Object> next;
                File dir;
                synchronized (lock) {
                    writing = true;
                    next = new TreeMap<String, Object>(saved);
                    dir = storageDir;
                }
                applyTo(next);
                if (dir != null) write(dir, next);
            } catch (Throwable t) {
                error = t;
            }
            synchronized (lock) {
                if (error == null) applyTo(saved);
                pending.remove(this);
            }
            done.countDown();
            lock.written(jobs);
        }

        /** Waits until the change is on the disk; throws when it could not be written. */
        void await() throws IOException {
            try {
                done.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("Interrupted while the robot was saving");
            }
            check();
        }

        /** Throws when the change could not be written (call it once the change is done). */
        void check() throws IOException {
            Throwable t = error;
            if (t == null) return;
            if (t instanceof IOException) throw (IOException) t;
            throw new IOException(t.getMessage() != null ? t.getMessage() : t.toString(), t);
        }
    }

    /** The newest change, when one of this kind can still join it; else null. */
    private Change joinableLocked(boolean revert) {
        Change c = pending.isEmpty() ? null : pending.get(pending.size() - 1);
        return c != null && !c.writing && c.revert == revert ? c : null;
    }

    /** True when a save or revert would have to wait behind too many others. */
    boolean fullLocked(boolean revert) {
        return pending.size() >= MAX_PENDING && joinableLocked(revert) == null;
    }

    /**
     * Hands the job's change to the disk thread, which calls {@link Tunables#written} when it is done. The newest values
     * win: a change that still waits takes them in, and becomes the job's change.
     */
    void writeLocked(Tunables.Job j) {
        Change c = joinableLocked(j.change.revert);
        if (c != null) {
            c.values.putAll(j.change.values);
            j.change = c;
        } else {
            pending.add(j.change);
            Io.onDisk(j.change);
        }
        j.change.jobs.add(j);
    }

    /** The saved value of {@code id} with the changes on their way to the disk, or {@link #REMOVED} for none. */
    private Object latestLocked(String id) {
        for (int i = pending.size() - 1; i >= 0; i--) {
            Map<String, Object> v = pending.get(i).values;
            if (v.containsKey(id)) return v.get(id);
        }
        return saved.containsKey(id) ? saved.get(id) : REMOVED;
    }

    /** True when {@code id} is saved, or is about to be. */
    boolean hasLocked(String id) {
        return latestLocked(id) != REMOVED;
    }

    void loadLocked() {
        if (savedLoaded || storageDir == null) return;
        savedLoaded = true;
        File f = new File(storageDir, Tunables.FILE_NAME);
        try {
            String text = Io.readSaved(f, core);
            if (text == null) return;
            Map<String, Object> m = Json.parseObject(text);
            saved.putAll(m);
        } catch (Exception e) {
            core.logInternal("error", "Cannot read " + f + ": " + e.getMessage() + " (saved tuned values ignored)");
        }
    }

    /**
     * Applies the saved values, once to each object that holds a field: again when robot code replaced the object, and
     * never over a value that was changed since on the same object. {@code running}: only to fields that a registration
     * of their own just added or moved, because a value must not jump while the robot moves; the next INIT does the
     * others. Returns the applied ones, id -> JSON value.
     */
    Map<String, Object> applySavedLocked(boolean running) {
        Map<String, Object> applied = new LinkedHashMap<String, Object>();
        if (storageDir == null) return applied;
        for (Tunables.Entry e : entries.values()) {
            if (running && (e.savedFor != null || e.foundLate)) continue;
            Object target;
            try {
                target = e.isStatic ? e : e.holder();
            } catch (Throwable t) {
                continue;
            }
            if (target == null || e.savedFor == target) continue;
            e.savedFor = target;
            Object v = latestLocked(e.id);
            if (v == REMOVED) continue;
            if (e.readOnly) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + e.readOnlyReason);
                continue;
            }
            try {
                TunableValues.applyLocked(e, v);
                applied.put(e.id, v);
                e.lastJson = Json.write(TunableValues.currentValue(e)); // told by the caller, not again by the poll
            } catch (TunableRules.OutOfRangeException ex) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            } catch (Exception ex) {
                core.logInternal("error", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            }
        }
        return applied;
    }

    /** True when {@code e} has a saved value that its object did not get yet: the next INIT applies it. */
    boolean waitsLocked(Tunables.Entry e) {
        if (!hasLocked(e.id)) return false;
        try {
            return e.savedFor != (e.isStatic ? e : e.holder());
        } catch (Throwable t) {
            return false;
        }
    }

    /** Logs each saved value (once) whose object still does not exist. */
    void logMissingLocked() {
        for (String id : saved.keySet()) {
            if (entries.containsKey(id)) continue;
            String group = registry.missingGroupLocked(id);
            if (group == null || !missingLogged.add(id)) continue;
            core.logInternal("warn", "Saved value for " + id + " not applied: " + group + " did not exist yet when the"
                    + " OpMode started. Kinetic looks again at every INIT and START");
        }
    }

    void reportApplied(Map<String, Object> applied) {
        if (applied.isEmpty()) return;
        List<String> lines = new ArrayList<String>();
        for (Map.Entry<String, Object> e : applied.entrySet()) lines.add(e.getKey() + " = " + Json.write(e.getValue()));
        core.logInternal("warn", "Applied " + applied.size() + " saved tuned "
                + (applied.size() == 1 ? "value that overrides" : "values that override") + " the code: "
                + KineticCore.joinList(lines));
    }

    private static void write(File dir, Map<String, Object> values) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
        StringBuilder sb = new StringBuilder("{\n");
        boolean first = true;
        for (Map.Entry<String, Object> e : values.entrySet()) {
            if (!first) sb.append(",\n");
            first = false;
            sb.append("  ");
            Json.writeString(sb, e.getKey());
            sb.append(": ");
            Json.write(sb, e.getValue());
        }
        sb.append("\n}\n");
        Io.writeSaved(new File(dir, Tunables.FILE_NAME), sb.toString());
    }
}
