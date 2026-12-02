package com.kinetic.core;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Thread-safe topic table. Robot threads call put/define (cheap: one map lookup and one short lock); the broadcaster thread
 * drains announcements and changed values every 20 ms.
 */
public final class TopicStore {
    private final ConcurrentHashMap<String, Topic> topics = new ConcurrentHashMap<String, Topic>();
    private final ConcurrentLinkedQueue<Topic> dirty = new ConcurrentLinkedQueue<Topic>();
    private final ConcurrentLinkedQueue<Topic> announce = new ConcurrentLinkedQueue<Topic>();
    private final ConcurrentLinkedQueue<String> unannounce = new ConcurrentLinkedQueue<String>();

    public Topic get(String name) {
        return topics.get(name);
    }

    public int size() {
        return topics.size();
    }

    /** Snapshot of every topic, sorted by name. */
    public List<Topic> all() {
        List<Topic> l = new ArrayList<Topic>(topics.values());
        Collections.sort(l, new Comparator<Topic>() {
            @Override
            public int compare(Topic a, Topic b) {
                return a.name.compareTo(b.name);
            }
        });
        return l;
    }

    /** Current value of every topic (for the initial sync and /api/topics). */
    public Map<String, Object> allValues() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        for (Topic t : all()) {
            Object v = t.value();
            if (v != null) m.put(t.name, v);
        }
        return m;
    }

    /**
     * Plain value write from robot code. If the topic already exists, its kind, meta, and writable flag are kept (a chooser
     * written with put() stays a chooser); only a type change is re-announced.
     */
    public void put(String name, String type, Object value) {
        put(name, type, null, value);
    }

    /** Like {@link #put(String, String, Object)} but creates the topic with the given kind (only used on creation). */
    public void put(String name, String type, String kindOnCreate, Object value) {
        Topic t = topics.get(name);
        if (t == null) {
            Topic nt = new Topic(name, type, kindOnCreate, false, null);
            t = topics.putIfAbsent(name, nt);
            if (t == null) {
                t = nt;
                announce.add(t);
            }
        }
        if (!type.equals(t.type)) {
            t.type = type;
            announce.add(t);
        }
        setValue(t, value, KineticCore.now());
    }

    /**
     * Declares a topic with full metadata (dashboard inputs, pose/path/field, telemetry). Creates it with initialValue if
     * missing, otherwise updates the declaration (re-announcing only if something changed) and keeps the current value
     * unless its type no longer matches.
     */
    public Topic define(String name, String type, String kind, boolean writable, Map<String, Object> meta,
            Object initialValue) {
        Topic t = topics.get(name);
        if (t == null) {
            Topic nt = new Topic(name, type, kind, writable, meta);
            t = topics.putIfAbsent(name, nt);
            if (t == null) {
                t = nt;
                announce.add(t);
                if (initialValue != null) setValue(t, initialValue, KineticCore.now());
                return t;
            }
        }
        boolean changed = false;
        if (!type.equals(t.type)) {
            t.type = type;
            changed = true;
            synchronized (t) {
                if (initialValue != null) {
                    t.value = null; // force the new typed value below
                }
            }
            if (initialValue != null) setValue(t, initialValue, KineticCore.now());
        }
        if (kind != null && !kind.equals(t.kind)) {
            t.kind = kind;
            changed = true;
        }
        if (writable != t.writable) {
            t.writable = writable;
            changed = true;
        }
        if (meta != null && !metaEquals(meta, t.meta)) {
            t.meta = meta;
            changed = true;
        }
        if (changed) announce.add(t);
        synchronized (t) {
            if (t.value == null && initialValue != null) setValue(t, initialValue, KineticCore.now());
        }
        return t;
    }

    /** Returns true (and resets the value to false) if a dashboard pressed this button topic. */
    public boolean consumeButton(Topic t) {
        synchronized (t) {
            if (Boolean.TRUE.equals(t.value)) {
                setValue(t, Boolean.FALSE, KineticCore.now());
                return true;
            }
            return false;
        }
    }

    /** Removes topics (sends unannounce). */
    public void remove(String name) {
        if (topics.remove(name) != null) unannounce.add(name);
    }

    /**
     * Double value write from robot code without boxing an unchanged value: like {@code put(name, "double", v)}, but the
     * new value is compared as a primitive under the topic lock and boxed only when it changed. Creates the topic (kind
     * "value") when missing; an existing topic keeps its kind, meta, and writable flag, and a type change is re-announced.
     */
    public void putDouble(String name, double v) {
        Topic t = topics.get(name);
        if (t == null) {
            Topic nt = new Topic(name, Topic.DOUBLE, null, false, null);
            t = topics.putIfAbsent(name, nt);
            if (t == null) {
                t = nt;
                announce.add(t);
            }
        }
        if (!Topic.DOUBLE.equals(t.type)) {
            t.type = Topic.DOUBLE;
            announce.add(t);
        }
        setDouble(t, v, KineticCore.now());
    }

    /**
     * Same as {@link #setValue(Topic, Object, double)} for a double, without allocating when the value is unchanged
     * (bit-for-bit, so NaN equals NaN). A repeated value while the topic waits for the next batch is still recorded as a
     * sample, as {@code setValue} does.
     */
    public void setDouble(Topic t, double v, double ts) {
        synchronized (t) {
            Object cur = t.value;
            if (cur instanceof Double
                    && Double.doubleToLongBits(((Double) cur).doubleValue()) == Double.doubleToLongBits(v)) {
                if (!t.dirty) return;
                t.addSample(ts, v);
                return;
            }
            t.value = Double.valueOf(v);
            t.addSample(ts, v);
            if (!t.dirty) {
                t.dirty = true;
                dirty.add(t);
            }
        }
    }

    /**
     * True when two topic meta maps are equal (arrays compared element by element). Public so topic handles can compare
     * their meta at configuration time.
     */
    public static boolean metaEquals(Map<String, Object> a, Map<String, Object> b) {
        if (a == b) return true;
        if (a == null || b == null) return false;
        if (a.size() != b.size()) return false;
        for (Map.Entry<String, Object> e : a.entrySet()) {
            Object o = b.get(e.getKey());
            Object v = e.getValue();
            if (v instanceof Object[] && o instanceof Object[]) {
                if (!Arrays.equals((Object[]) v, (Object[]) o)) return false;
            } else if (!Topic.sameValue(v, o)) {
                return false;
            }
        }
        return true;
    }

    /** Sets a value, records numeric samples, and queues the topic for the next batch if the value changed. */
    public void setValue(Topic t, Object value, double ts) {
        synchronized (t) {
            if (!t.dirty && Topic.sameValue(t.value, value)) return;
            t.value = value;
            if (value instanceof Double) t.addSample(ts, (Double) value);
            if (!t.dirty) {
                t.dirty = true;
                dirty.add(t);
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ broadcaster side

    /** Topics whose declaration is new or changed since the last call (deduplicated). */
    List<Topic> drainAnnouncements() {
        List<Topic> out = null;
        Topic t;
        while ((t = announce.poll()) != null) {
            if (out == null) out = new ArrayList<Topic>();
            if (!out.contains(t) && topics.get(t.name) == t) out.add(t);
        }
        return out;
    }

    List<String> drainUnannouncements() {
        List<String> out = null;
        String n;
        while ((n = unannounce.poll()) != null) {
            if (out == null) out = new ArrayList<String>();
            out.add(n);
        }
        return out;
    }

    /** One batch of changed values. */
    static final class Batch {
        final List<String> names = new ArrayList<String>();
        final List<Object> values = new ArrayList<Object>();
        final List<Topic.Samples> samples = new ArrayList<Topic.Samples>(); // null entries for non-numeric topics

        boolean isEmpty() {
            return names.isEmpty();
        }
    }

    Batch drainValues() {
        Batch b = new Batch();
        Topic t;
        while ((t = dirty.poll()) != null) {
            Object v;
            Topic.Samples s = null;
            synchronized (t) {
                if (!t.dirty) continue;
                t.dirty = false;
                v = t.value;
                if (t.sampleCount > 0) {
                    s = new Topic.Samples(t.sampleTs, t.sampleV, t.sampleCount);
                    t.sampleTs = new double[4];
                    t.sampleV = new double[4];
                    t.sampleCount = 0;
                }
            }
            if (topics.get(t.name) != t) continue;
            b.names.add(t.name);
            b.values.add(v);
            b.samples.add(v instanceof Double ? s : null);
        }
        return b;
    }
}
