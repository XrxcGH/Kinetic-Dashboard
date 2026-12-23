// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * One pose topic "Field/&lt;name&gt;" (kind pose) written by a builder (odometry, vision) or Kinetic.targetPose: the
 * global field meta (setFieldFrame, setRobotSize, setRobotExtents) plus an optional per-topic frame, role, and group.
 * Re-defined only when that meta changes; a write allocates one array only when the pose changed. One thread per
 * instance (the builder's; targetPose locks it).
 */
final class FieldPose {
    private final String role, group;
    private String full;
    private String frame;
    private Topic topic;
    private Map<String, Object> globalSeen;
    private boolean dirty = true;

    FieldPose(String leafName, String role, String group) {
        this.full = "Field/" + leafName;
        this.role = role;
        this.group = group;
    }

    String name() {
        return full;
    }

    /** Renames the topic ("Field/" + leaf); the old topic stays as it was. */
    void rename(String leafName) {
        String f = "Field/" + leafName;
        if (!f.equals(full)) {
            full = f;
            topic = null;
            dirty = true;
        }
    }

    /** Per-topic frame ("pedro" or "ftc"); null follows setFieldFrame. True when it changed. */
    boolean frame(String f) {
        String nf = f == null ? null : ("ftc".equalsIgnoreCase(f) ? "ftc" : "pedro");
        if (nf == null ? frame != null : !nf.equals(frame)) {
            frame = nf;
            dirty = true;
            return true;
        }
        return false;
    }

    /** Defines the topic again at the next send: something else changed its frame. */
    void redefine() {
        dirty = true;
    }

    /** Writes [x, y, h] (tags &lt; 0) or [x, y, h, tags]; no allocation when unchanged. */
    void send(double x, double y, double h, int tags) {
        TopicStore s = Kinetic.store();
        Map<String, Object> global = FieldMeta.frameMeta();
        Topic t = topic;
        if (t == null || dirty || global != globalSeen || s.get(full) != t || !Topic.DOUBLE_ARR.equals(t.type())
                || !"pose".equals(t.kind())) {
            t = define(s, global);
        }
        int n = tags < 0 ? 3 : 4;
        Object cur = t.value();
        if (cur instanceof double[]) {
            double[] c = (double[]) cur;
            if (c.length == n && Kinetic.sameBits(c[0], x) && Kinetic.sameBits(c[1], y) && Kinetic.sameBits(c[2], h)
                    && (n == 3 || Kinetic.sameBits(c[3], tags))) {
                return;
            }
        }
        s.setValue(t, n == 3 ? new double[]{x, y, h} : new double[]{x, y, h, tags}, KineticCore.now());
    }

    private Topic define(TopicStore s, Map<String, Object> global) {
        Topic existing = s.get(full);
        LinkedHashMap<String, Object> m = new LinkedHashMap<String, Object>();
        if (existing != null && existing.meta() != null) {
            for (Map.Entry<String, Object> e : existing.meta().entrySet()) {
                String k = e.getKey();
                // role and group are replaced only when this pose sets them (a target pose keeps a group set elsewhere)
                if (!"frame".equals(k) && !"robot".equals(k) && !("role".equals(k) && role != null)
                        && !("group".equals(k) && group != null)) {
                    m.put(k, e.getValue());
                }
            }
        }
        if (global != null) m.putAll(global);
        if (frame != null) m.put("frame", frame);
        if (role != null) m.put("role", role);
        if (group != null) m.put("group", group);
        Topic t = s.define(full, Topic.DOUBLE_ARR, "pose", false, Collections.unmodifiableMap(m), null);
        topic = t;
        globalSeen = global;
        dirty = false;
        return t;
    }
}
