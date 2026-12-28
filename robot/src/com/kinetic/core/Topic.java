// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;

/** One dashboard topic. Value and sample buffer are guarded by {@code this}. */
public final class Topic implements Json.JsonWritable {
    public static final String DOUBLE = "double", BOOLEAN = "boolean", STRING = "string", DOUBLE_ARR = "double[]",
            STRING_ARR = "string[]", BOOLEAN_ARR = "boolean[]", JSON = "json";

    static final int MAX_SAMPLES = 4096;

    public final String name;
    volatile String type;
    volatile String kind; // null = "value"
    volatile boolean writable;
    volatile Map<String, Object> meta; // immutable snapshot, may be null

    // guarded by this
    Object value;
    boolean dirty;
    double[] sampleTs = new double[4];
    double[] sampleV = new double[4];
    int sampleCount;
    long lastSetByDashboardSeq; // incremented on every dashboard "set"
    long lastSetByDashboardNanos; // System.nanoTime() of the last one
    long writes; // every value write (TopicStore.setValue and setDouble), an unchanged value included

    Topic(String name, String type, String kind, boolean writable, Map<String, Object> meta) {
        this.name = name;
        this.type = type;
        this.kind = kind;
        this.writable = writable;
        this.meta = meta;
    }

    public String type() {
        return type;
    }

    public String kind() {
        return kind == null ? "value" : kind;
    }

    public boolean writable() {
        return writable;
    }

    public Map<String, Object> meta() {
        return meta;
    }

    public synchronized Object value() {
        return value;
    }

    /**
     * How many times a dashboard has set this topic (a "set" command) since it was created. Robot code compares it with
     * the count it saw last to tell an edit from the app apart from its own writes.
     */
    public synchronized long dashboardSetCount() {
        return lastSetByDashboardSeq;
    }

    /** System.nanoTime() when a dashboard last set this topic (0 = never), to tell which of two topics was set later. */
    public synchronized long dashboardSetNanos() {
        return lastSetByDashboardNanos;
    }

    /**
     * How many times the topic's value was written since it was created, by anyone (robot code, the core, or a dashboard
     * "set"), an unchanged value included. The core compares it with its own writes to tell when robot code also writes a
     * topic it publishes ({@link CodeWriterWatch}).
     */
    public synchronized long writeCount() {
        return writes;
    }

    /** Appends a numeric sample; caller holds the lock. */
    void addSample(double ts, double v) {
        if (sampleCount == sampleTs.length) {
            if (sampleCount >= MAX_SAMPLES) {
                sampleTs[sampleCount - 1] = ts; // overwrite the newest slot rather than grow without bound
                sampleV[sampleCount - 1] = v;
                return;
            }
            sampleTs = Arrays.copyOf(sampleTs, sampleCount * 2);
            sampleV = Arrays.copyOf(sampleV, sampleCount * 2);
        }
        sampleTs[sampleCount] = ts;
        sampleV[sampleCount] = v;
        sampleCount++;
    }

    @Override
    public void writeJson(StringBuilder sb) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("name", name);
        m.put("type", type);
        m.put("writable", writable);
        m.put("kind", kind());
        Map<String, Object> mt = meta;
        if (mt != null && !mt.isEmpty()) m.put("meta", mt);
        Json.write(sb, m);
    }

    static boolean sameValue(Object a, Object b) {
        if (a == b) return true;
        if (a == null || b == null) return false;
        if (a instanceof double[] && b instanceof double[]) return Arrays.equals((double[]) a, (double[]) b);
        if (a instanceof Object[] && b instanceof Object[]) return Arrays.equals((Object[]) a, (Object[]) b);
        if (a instanceof boolean[] && b instanceof boolean[]) return Arrays.equals((boolean[]) a, (boolean[]) b);
        return a.equals(b);
    }

    /** Sample list for the "h" field of a values message. */
    public static final class Samples {
        public double[] ts;
        public double[] v;
        public int n;

        Samples(double[] ts, double[] v, int n) {
            this.ts = ts;
            this.v = v;
            this.n = n;
        }

        void append(Samples o) {
            for (int i = 0; i < o.n; i++) {
                if (n == ts.length) {
                    if (n >= MAX_SAMPLES) {
                        ts[n - 1] = o.ts[i];
                        v[n - 1] = o.v[i];
                        continue;
                    }
                    ts = Arrays.copyOf(ts, Math.max(4, n * 2));
                    v = Arrays.copyOf(v, Math.max(4, n * 2));
                }
                ts[n] = o.ts[i];
                v[n] = o.v[i];
                n++;
            }
        }

        Samples copy() {
            return new Samples(Arrays.copyOf(ts, Math.max(n, 1)), Arrays.copyOf(v, Math.max(n, 1)), n);
        }
    }
}
