// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * The saved overrides: their file in the storage folder, and applying them to the registered fields. The methods whose
 * names end in Locked are called with the lock of {@link Tunables} held, which also guards the fields.
 */
final class SavedTunables {
    private final KineticCore core;
    private final LinkedHashMap<String, Tunables.Entry> entries;
    final Map<String, Object> saved = new TreeMap<String, Object>(); // id -> JSON value
    File storageDir;
    private boolean savedLoaded;

    SavedTunables(KineticCore core, TunableRegistry registry) {
        this.core = core;
        entries = registry.entries;
    }

    void loadLocked() {
        if (savedLoaded || storageDir == null) return;
        savedLoaded = true;
        File f = new File(storageDir, Tunables.FILE_NAME);
        if (!f.exists()) return;
        try {
            String text = Io.readFile(f);
            Map<String, Object> m = Json.parseObject(text);
            saved.putAll(m);
        } catch (Exception e) {
            core.logInternal("error", "Cannot read " + f + ": " + e.getMessage() + " (saved tuned values ignored)");
        }
    }

    List<String> applySavedLocked() {
        List<String> applied = new ArrayList<String>();
        if (storageDir == null) return applied;
        for (Tunables.Entry e : entries.values()) {
            if (e.savedApplied || !saved.containsKey(e.id)) continue;
            e.savedApplied = true;
            Object v = saved.get(e.id);
            if (e.readOnly) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + e.readOnlyReason);
                continue;
            }
            try {
                TunableValues.applyLocked(e, v);
                applied.add(e.id + " = " + Json.write(v));
            } catch (TunableRules.OutOfRangeException ex) {
                core.logInternal("warn", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            } catch (Exception ex) {
                core.logInternal("error", "Saved value for " + e.id + " ignored: " + ex.getMessage());
            }
        }
        return applied;
    }

    void reportApplied(List<String> applied) {
        if (applied == null || applied.isEmpty()) return;
        core.logInternal("warn", "Applied " + applied.size() + " saved tuned "
                + (applied.size() == 1 ? "value that overrides" : "values that override") + " the code: "
                + KineticCore.joinList(applied));
    }

    void writeLocked() throws IOException {
        if (storageDir == null) return;
        if (!storageDir.isDirectory() && !storageDir.mkdirs()) throw new IOException("Cannot create " + storageDir);
        File f = new File(storageDir, Tunables.FILE_NAME);
        File tmp = new File(storageDir, Tunables.FILE_NAME + ".tmp");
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
}
