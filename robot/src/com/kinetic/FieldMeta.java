// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The frame and robot size that every "Field/" topic carries in its meta: the ones for all topics (setFieldFrame,
 * setRobotSize, and setRobotExtents) and the frames of single topics. Changes are made under the lock of
 * {@code Kinetic.class}.
 */
final class FieldMeta {
    /** The frame named with setFieldFrame; null until the robot code names one. */
    static volatile String fieldFrame = null;
    /**
     * Robot footprint (in): {width, length} from setRobotSize, or {width, length, front, rear, left, right} from
     * setRobotExtents (width = left + right, length = front + rear); null until set.
     */
    private static volatile double[] robotSize = null;
    /**
     * The value last published on {@link Kinetic#ROBOT_SIZE_TOPIC} ({w, l, front, rear, left, right}); null until
     * then. Only {@link #publishRobotSize()} reads and writes it, under the lock.
     */
    private static double[] robotSizeSent = null;
    /** Meta of the Field/ topics: only what the robot code set (null = none, so the dashboard's own settings apply). */
    private static volatile Map<String, Object> frameMeta = null;
    /**
     * Per-topic frames ("Field/&lt;name&gt;" to "pedro" or "ftc") named with the frame overloads of pose, path, field,
     * and route, or by {@link #topicFrame}; such a frame wins over setFieldFrame. A call without a frame removes the entry.
     */
    private static final ConcurrentHashMap<String, String> OWN_FRAMES = new ConcurrentHashMap<String, String>();
    private static final Map<String, Object> ROBOT_SIZE_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.ROBOT_SIZE, KineticRoles.META_UNITS, "in"));

    private FieldMeta() {
    }

    static Map<String, Object> frameMeta() {
        return frameMeta;
    }

    /** See {@link Kinetic#setFieldFrame}. */
    static void setFieldFrame(String frame) {
        fieldFrame = "ftc".equalsIgnoreCase(frame) ? "ftc" : "pedro";
        updateFieldMeta();
    }

    /** See {@link Kinetic#fieldFrame()}. */
    static String fieldFrame() {
        return fieldFrame;
    }

    /** See {@link Kinetic#setRobotSize}. */
    static void setRobotSize(double widthIn, double lengthIn) {
        if (!(widthIn > 0) || !(lengthIn > 0) || Double.isInfinite(widthIn) || Double.isInfinite(lengthIn)) return;
        double[] cur = robotSize;
        if (cur == null || cur.length != 2 || cur[0] != widthIn || cur[1] != lengthIn) {
            robotSize = new double[]{widthIn, lengthIn};
            updateFieldMeta();
        }
        publishRobotSize();
    }

    /** See {@link Kinetic#setRobotExtents}. */
    static void setRobotExtents(double frontIn, double rearIn, double leftIn, double rightIn) {
        if (!okExtent(frontIn) || !okExtent(rearIn) || !okExtent(leftIn) || !okExtent(rightIn)) return;
        double w = leftIn + rightIn, l = frontIn + rearIn;
        if (!(w > 0) || !(l > 0) || Double.isInfinite(w) || Double.isInfinite(l)) return;
        double[] cur = robotSize;
        if (cur == null || cur.length != 6 || cur[2] != frontIn || cur[3] != rearIn || cur[4] != leftIn
                || cur[5] != rightIn) {
            robotSize = new double[]{w, l, frontIn, rearIn, leftIn, rightIn};
            updateFieldMeta();
        }
        publishRobotSize();
    }

    /**
     * Publishes {@link Kinetic#ROBOT_SIZE_TOPIC} when its value changed or the topic is missing (a cleared store);
     * otherwise nothing, and nothing is allocated. Nothing in competition mode: the next setRobotSize or
     * setRobotExtents after it publishes. Never throws.
     */
    private static void publishRobotSize() {
        synchronized (Kinetic.class) {
            double[] r = robotSize;
            if (r == null || Kinetic.off()) return;
            try {
                double w = r[0], l = r[1];
                double front = r.length >= 6 ? r[2] : l / 2, rear = r.length >= 6 ? r[3] : l / 2;
                double left = r.length >= 6 ? r[4] : w / 2, right = r.length >= 6 ? r[5] : w / 2;
                TopicStore s = Kinetic.store();
                Topic t = s.get(Kinetic.ROBOT_SIZE_TOPIC);
                double[] sent = robotSizeSent;
                if (t != null && sent != null && sent[0] == w && sent[1] == l && sent[2] == front && sent[3] == rear
                        && sent[4] == left && sent[5] == right && t.value() != null) {
                    return; // the same size: nothing to send
                }
                double[] v = {w, l, front, rear, left, right};
                if (t == null || !Topic.DOUBLE_ARR.equals(t.type())
                        || !TopicStore.metaEquals(ROBOT_SIZE_META, t.meta())) {
                    t = s.define(Kinetic.ROBOT_SIZE_TOPIC, Topic.DOUBLE_ARR, null, false, ROBOT_SIZE_META, null);
                }
                s.setValue(t, v.clone(), KineticCore.now());
                robotSizeSent = v;
            } catch (Throwable e) {
                Kinetic.failOnce("setRobotSize", Kinetic.ROBOT_SIZE_TOPIC, e);
            }
        }
    }

    private static boolean okExtent(double v) {
        return v >= 0 && !Double.isInfinite(v); // false for NaN
    }

    /** Rebuilds the global field meta; when it changed, re-announces the existing Field/ topics. */
    private static void updateFieldMeta() {
        synchronized (Kinetic.class) {
            Map<String, Object> before = frameMeta;
            Map<String, Object> after = buildFieldMeta();
            // same values: keep it, announce nothing
            if (before != null && TopicStore.metaEquals(before, after)) return;
            frameMeta = after;
            reannounceFieldTopics(before, after);
        }
    }

    /**
     * Re-defines every existing "Field/" topic of kind pose, path, field, or route with the new frame and robot size, so
     * a path or route sent once (and not on every loop) follows a later setFieldFrame or setRobotSize. A topic keeps
     * its own frame: one named with a frame overload or {@link #topicFrame}, or one whose frame is not the one the
     * previous global meta set (an adapter's or a builder's {@code frame(...)}; remembered from then on). Other meta keys
     * (role, group) stay. Never throws.
     */
    private static void reannounceFieldTopics(Map<String, Object> before, Map<String, Object> after) {
        try {
            Object beforeFrame = before == null ? null : before.get("frame");
            TopicStore s = Kinetic.store();
            for (Topic t : s.all()) {
                String name = t.name;
                if (!name.startsWith("Field/") || !isFieldKind(t.kind())) continue;
                Map<String, Object> m = t.meta();
                String own = OWN_FRAMES.get(name);
                if (own == null) {
                    Object cur = m == null ? null : m.get("frame");
                    if (cur != null && !cur.equals(beforeFrame)) {
                        // set by its own writer: remember it, so a later change back to this frame keeps it too
                        own = normFrame(String.valueOf(cur));
                        OWN_FRAMES.put(name, own);
                    }
                }
                Map<String, Object> next = withFieldMeta(m, after, own);
                if (next != null && !TopicStore.metaEquals(next, m)) {
                    s.define(name, t.type(), t.kind(), t.writable(), next, null);
                }
            }
        } catch (Throwable e) {
            Kinetic.failOnce("fieldMeta", "Field", e);
        }
    }

    private static boolean isFieldKind(String kind) {
        return "pose".equals(kind) || "path".equals(kind) || "field".equals(kind) || "route".equals(kind);
    }

    /** "pedro" or "ftc" for a frame name; null for null (follow setFieldFrame). */
    private static String normFrame(String frame) {
        return frame == null ? null : ("ftc".equalsIgnoreCase(frame) ? "ftc" : "pedro");
    }

    /**
     * Records the frame of one "Field/&lt;name&gt;" topic (null = follow setFieldFrame), so setFieldFrame keeps it. For
     * library code that defines its own field topics (builders and adapters); the public frame overloads call it too.
     * True when the record changed.
     */
    static boolean topicFrame(String fullName, String frame) {
        if (fullName == null) return false;
        String f = normFrame(frame);
        if (f == null) return !OWN_FRAMES.isEmpty() && OWN_FRAMES.remove(fullName) != null;
        if (f.equals(OWN_FRAMES.get(fullName))) return false;
        OWN_FRAMES.put(fullName, f);
        return true;
    }

    /** {@link #topicFrame} for "Field/&lt;name&gt;"; builds no name when there is nothing to record (the per-loop case). */
    static void ownFrame(String name, String frame) {
        if (frame == null && OWN_FRAMES.isEmpty()) return;
        topicFrame("Field/" + name, frame);
    }

    private static Map<String, Object> buildFieldMeta() {
        String f = fieldFrame;
        double[] r = robotSize;
        if (f == null && r == null) return null;
        Map<String, Object> m = Json.obj();
        if (f != null) m.put("frame", f);
        if (r != null && r.length >= 6) {
            m.put("robot", Json.obj("w", r[0], "l", r[1], "front", r[2], "rear", r[3], "left", r[4], "right", r[5]));
        } else if (r != null) {
            m.put("robot", Json.obj("w", r[0], "l", r[1]));
        }
        return m;
    }

    /** The topic "Field/&lt;name&gt;", defined again when its type, kind, frame, or robot size is not the current one. */
    static Topic fieldTopic(String name, String type, String kind) {
        String full = "Field/" + name;
        TopicStore s = Kinetic.store();
        Topic t = s.get(full);
        Map<String, Object> meta = frameMeta;
        String own = OWN_FRAMES.isEmpty() ? null : OWN_FRAMES.get(full);
        if (t == null || !type.equals(t.type()) || !kind.equals(t.kind()) || !fieldMetaMatches(t, meta, own)) {
            t = s.define(full, type, kind, false, withFieldMeta(t == null ? null : t.meta(), meta, own), null);
        }
        return t;
    }

    /**
     * Compares only the keys setFieldFrame and setRobotSize own (frame, robot), with the topic's own frame (when set) in
     * place of the global one; role and group set by helpers stay.
     */
    private static boolean fieldMetaMatches(Topic t, Map<String, Object> meta, String own) {
        Map<String, Object> m = t.meta();
        if (m == meta && own == null) return true;
        Object f = own != null ? own : meta == null ? null : meta.get("frame");
        Object mf = m == null ? null : m.get("frame");
        if (f == null ? mf != null : !f.equals(mf)) return false;
        Object r = meta == null ? null : meta.get("robot");
        Object mr = m == null ? null : m.get("robot");
        return r == mr || (r != null && r.equals(mr));
    }

    /** The topic's meta with frame and robot replaced by the global ones (other keys kept). */
    private static Map<String, Object> mergeFieldMeta(Map<String, Object> existing, Map<String, Object> global) {
        if (existing == null || existing.isEmpty()) return global;
        Map<String, Object> out = new LinkedHashMap<String, Object>(existing);
        out.remove("frame");
        out.remove("robot");
        if (global != null) out.putAll(global);
        return out;
    }

    /** Like {@link #mergeFieldMeta}, then the topic's own frame (when not null) in place of the global one. */
    private static Map<String, Object> withFieldMeta(Map<String, Object> existing, Map<String, Object> global,
            String own) {
        if (own == null) return mergeFieldMeta(existing, global);
        Map<String, Object> out = existing == null ? new LinkedHashMap<String, Object>()
                : new LinkedHashMap<String, Object>(existing);
        out.remove("frame");
        out.remove("robot");
        if (global != null) out.putAll(global);
        out.put("frame", own);
        return out;
    }

    /**
     * The overlay or route JSON with its top-level "frame" set to the topic's own frame (from
     * {@link Kinetic#field(String, String)} or {@link Kinetic#route(String, String)}), because the app reads that frame
     * before the topic's meta. Unchanged when the topic has no own frame or the JSON has no top-level "frame" that is
     * null or a string.
     */
    static String jsonWithOwnFrame(String name, String json) {
        String own = OWN_FRAMES.isEmpty() || json == null ? null : OWN_FRAMES.get("Field/" + name);
        if (own == null) return json;
        int depth = 0;
        int n = json.length();
        for (int i = 0; i < n; i++) {
            char c = json.charAt(i);
            if (c == '"') {
                if (depth == 1 && json.startsWith("\"frame\":", i)) {
                    int v = i + 8;
                    int end = -1;
                    if (json.startsWith("null", v)) {
                        end = v + 4;
                    } else if (v < n && json.charAt(v) == '"') {
                        end = stringEnd(json, v);
                    }
                    if (end < 0) return json;
                    return json.substring(0, v) + '"' + own + '"' + json.substring(end);
                }
                int e = stringEnd(json, i);
                if (e < 0) return json;
                i = e - 1;
            } else if (c == '{' || c == '[') {
                depth++;
            } else if (c == '}' || c == ']') {
                depth--;
            }
        }
        return json;
    }

    /** The index just past the JSON string literal that starts at {@code start} (a quote), or -1 when it never ends. */
    private static int stringEnd(String s, int start) {
        for (int i = start + 1; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\') i++;
            else if (c == '"') return i + 1;
        }
        return -1;
    }
}
