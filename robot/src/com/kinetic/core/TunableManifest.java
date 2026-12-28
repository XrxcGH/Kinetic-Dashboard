// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What the app sees of the tunables: each field with its value now, the counts, and the paste-ready snapshot. Every
 * method is called with the lock of {@link Tunables} held.
 */
final class TunableManifest {
    private final LinkedHashMap<String, TunableRegistry.Group> groups;
    private final LinkedHashMap<String, Tunables.Entry> entries;
    private final Map<String, Object> saved;
    private final SavedTunables store;

    TunableManifest(TunableRegistry registry, SavedTunables store) {
        groups = registry.groups;
        entries = registry.entries;
        saved = store.saved;
        this.store = store;
    }

    /** See {@link Tunables#savedActiveCount}. */
    int savedActiveCount() {
        int n = 0;
        for (Tunables.Entry e : entries.values()) {
            if (saved.containsKey(e.id) && !Json.write(TunableValues.currentValue(e)).equals(e.defaultJson)) n++;
        }
        return n;
    }

    /** See {@link Tunables#groupsJson}. */
    List<Object> groupsJson() {
        List<Object> out = new ArrayList<Object>();
        for (TunableRegistry.Group g : groups.values()) {
            List<Object> fs = new ArrayList<Object>();
            for (Tunables.Entry e : g.fields) fs.add(fieldJsonLocked(e));
            Map<String, Object> gm = Json.obj("name", g.name, "className", g.className, "fields", fs);
            if (!g.label.isEmpty()) gm.put("label", g.label);
            if (!g.description.isEmpty()) gm.put("description", g.description);
            out.add(gm);
        }
        return out;
    }

    /** See {@link Tunables#manifestJson}. */
    Map<String, Object> manifestJson() {
        return Json.obj("groups", groupsJson(), "protocol", Tunables.TUNING_PROTOCOL, "overrides", overrideCount(),
                "snapshot", snapshotText());
    }

    /** See {@link Tunables#overrideCount}. */
    int overrideCount() {
        int n = 0;
        for (Tunables.Entry e : entries.values()) {
            if (!Json.write(TunableValues.currentValue(e)).equals(e.defaultJson)) n++;
        }
        return n;
    }

    /** See {@link Tunables#snapshotText}. */
    String snapshotText() {
        StringBuilder sb = new StringBuilder();
        for (Tunables.Entry e : entries.values()) {
            String cur = Json.write(TunableValues.currentValue(e));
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

    Map<String, Object> fieldJsonLocked(Tunables.Entry e) {
        Object cur = TunableValues.currentValue(e);
        String curJson = Json.write(cur);
        e.lastJson = curJson;
        Map<String, Object> m = Json.obj("id", e.id, "group", e.group, "name", e.name, "className", e.className,
                "type", e.type, "value", new Json.Raw(curJson), "defaultValue", new Json.Raw(e.defaultJson),
                "saved", saved.containsKey(e.id), "modified", !curJson.equals(e.defaultJson), "source", e.source);
        if (store.waitsLocked(e)) m.put("waits", true); // the value above is not the saved one yet
        if (e.enumValues != null) m.put("enumValues", e.enumValues);
        int fixed = TunableTypes.fixedLength(e.field.getType());
        if (fixed == 0) fixed = finalArrayLength(e); // a final 1-D array keeps its length
        if (fixed > 0) m.put("fixedLength", fixed);
        if (e.readOnly) {
            m.put("readOnly", true);
            m.put("readOnlyReason", e.readOnlyReason);
        }
        TunableRules a = e.ann;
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

    /**
     * The length of a final 1-D array field's array (written in place, so its length never changes), else 0 (any length:
     * not final, not an array, a table, or no array to read now). Allocates nothing.
     */
    private static int finalArrayLength(Tunables.Entry e) {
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

    /** See {@link Tunables#pollChanged}. */
    List<String> pollChanged() {
        List<String> out = null;
        for (Tunables.Entry e : entries.values()) {
            String j = Json.write(TunableValues.currentValue(e));
            if (!j.equals(e.lastJson)) {
                if (out == null) out = new ArrayList<String>();
                out.add(e.id);
            }
        }
        return out;
    }
}
