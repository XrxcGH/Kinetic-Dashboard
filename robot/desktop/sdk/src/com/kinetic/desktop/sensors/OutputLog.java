package com.kinetic.desktop.sensors;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The robot's light outputs as the code sets them (FTC-SIM-SPEC §4.4: LED and Blinkin outputs recorded and shown): each
 * change is kept here in order, and published as a Kinetic topic ({@link #TOPIC_PREFIX} + kind + "/" + device name), so
 * the app can show it. A Blinkin's topic is its pattern's name (FIRST's {@code BlinkinPattern}), an LED's is on or off,
 * and a plain digital device's, used as an output, is the state the code writes (a Boolean).
 * Topics go through the Kinetic library the team's code runs, found by name on first use; without it they are only
 * recorded here.
 */
public final class OutputLog {
    /** Every output topic starts with this. */
    public static final String TOPIC_PREFIX = "Sim/";
    public static final String BLINKIN = "Blinkin";
    public static final String LED = "LED";
    /** A plain digital device the code uses as an output: the state it writes (true is high). */
    public static final String DIGITAL = "Digital";

    /** One change: the topic and its new value (a String or a Boolean). */
    public static final class Change {
        public final String topic;
        public final Object value;

        Change(String topic, Object value) {
            this.topic = topic;
            this.value = value;
        }

        @Override
        public String toString() {
            return topic + " = " + value;
        }
    }

    /** Where changes are published (besides this log). */
    public interface Sink {
        void publish(String topic, Object value);
    }

    /** Publishes nothing. */
    public static final Sink NONE = new Sink() {
        @Override
        public void publish(String topic, Object value) {
        }
    };

    private final List<Change> changes = new ArrayList<Change>();
    private final Map<String, Object> latest = new LinkedHashMap<String, Object>();
    private volatile Sink sink = NONE;

    public void setSink(Sink s) {
        sink = s == null ? NONE : s;
    }

    /** Records a new value; a repeat of the topic's current value is not a change. */
    public void record(String kind, String device, Object value) {
        String topic = TOPIC_PREFIX + kind + "/" + device;
        synchronized (this) {
            Object was = latest.get(topic);
            if (was != null && was.equals(value)) return;
            latest.put(topic, value);
            changes.add(new Change(topic, value));
        }
        try {
            sink.publish(topic, value);
        } catch (RuntimeException ignored) {
            // a library mismatch never stops the OpMode
        }
    }

    /** Every change so far, in order. */
    public synchronized List<Change> changes() {
        return Collections.unmodifiableList(new ArrayList<Change>(changes));
    }

    /** The current value of a topic, or null. */
    public synchronized Object latest(String kind, String device) {
        return latest.get(TOPIC_PREFIX + kind + "/" + device);
    }

    /**
     * Publishes through {@code com.kinetic.Kinetic.put(String, String)} of the Kinetic library {@code loader} finds (the
     * team code's loader), looked up on the first change; {@link #NONE} when that library is not there.
     */
    public static Sink kinetic(final ClassLoader loader) {
        return new Sink() {
            private Method put;
            private boolean looked;

            @Override
            public void publish(String topic, Object value) {
                Method m;
                synchronized (this) {
                    if (!looked) {
                        looked = true;
                        try {
                            Class<?> k = Class.forName("com.kinetic.Kinetic", false, loader);
                            put = k.getMethod("put", String.class, String.class);
                        } catch (Exception | LinkageError e) {
                            put = null;
                        }
                    }
                    m = put;
                }
                if (m == null) return;
                try {
                    m.invoke(null, topic, String.valueOf(value));
                } catch (Exception ignored) {
                    // Kinetic.put never throws on its own; a failure here is a library mismatch
                }
            }
        };
    }
}
