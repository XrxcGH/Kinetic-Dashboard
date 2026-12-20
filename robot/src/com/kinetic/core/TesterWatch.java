// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * The Robot Check's sensor watch (DIAGNOSTICS-SPEC §4.11): which sensors the Device Tester reads, how often, and for how
 * long. Pure (no SDK types), so the robot's Device Tester and the simulator share it and the library tests cover it.
 *
 * <p>The app sends {@code hwSet {name, prop: "watch", value: 1}} for each watched sensor every 500 ms and value 0 to end
 * it. While a sensor is watched, {@link #step} reads it at most {@link #RATE_HZ} times a second through the
 * {@link Reader} of its kind and publishes {@code Tester/Sensor/<name>/<field>} ({@link #topic}). At most {@link #MAX}
 * sensors at once (another one is refused with a message that names the limit); a watch ends {@link #TTL_MS} after its
 * last resend, on value 0 ({@link #unwatch}), and when the OpMode stops ({@link #clear}). A field the SDK does not report
 * is never published: the first time a reader says so, {@link Sink#note} gets {@link #NOT_REPORTED} once per watch.
 *
 * <p>Threads: {@link #watch}, {@link #refresh}, and {@link #unwatch} run on the server thread (the hwSet handler);
 * {@link #step} and {@link #clear} on the OpMode thread, which is the only thread that reads a sensor. Every method is
 * synchronized. The slots and the read buffer are allocated once; a loop with nothing due allocates nothing. This class
 * reads sensors only: it never commands a motor or a servo.
 */
public final class TesterWatch {
    /** The most sensors watched at once (protocol.ts TESTER_WATCH_MAX). */
    public static final int MAX = 4;
    /** A watch ends this long after the app's last resend, in ms (protocol.ts TESTER_WATCH_TTL_MS). */
    public static final long TTL_MS = 2000;
    /** The most reads per second of one sensor. */
    public static final int RATE_HZ = 10;
    /** The shortest time between two reads of one sensor, in ms. */
    public static final long PERIOD_MS = 1000 / RATE_HZ;
    /** Prefix of the sensor topics (protocol.ts TESTER_SENSOR_PREFIX). */
    public static final String PREFIX = "Tester/Sensor/";
    /** What a field the SDK does not report shows. */
    public static final String NOT_REPORTED = "Not reported by this SDK";

    // the fields (protocol.ts TesterSensorField), indexes into a reader's out array
    /** IMU yaw, degrees. */
    public static final int YAW = 0;
    /** IMU yaw rate, degrees per second. */
    public static final int ANGULAR_VELOCITY = 1;
    /** Distance sensor reading, mm. */
    public static final int DISTANCE = 2;
    /** Touch sensor pressed, or digital channel high: 1 or 0, published as a boolean. */
    public static final int STATE = 3;
    /** Normalized color sensor channels, 0 to 1. */
    public static final int RED = 4, GREEN = 5, BLUE = 6, ALPHA = 7;
    /** The number of fields (the length of a reader's out array). */
    public static final int FIELDS = 8;
    private static final String[] FIELD_NAMES = {"yaw", "angularVelocity", "distance", "state", "red", "green", "blue",
            "alpha"};
    private static final String[] UNITS = {"deg", "deg/s", "mm", "", "", "", "", ""};

    // the sensor kinds, as bits: one device can be more than one (a color sensor that also measures distance)
    /** An IMU: yaw and angularVelocity. */
    public static final int KIND_IMU = 1;
    /** A distance sensor: distance. */
    public static final int KIND_DISTANCE = 2;
    /** A touch sensor or a digital channel: state. */
    public static final int KIND_SWITCH = 4;
    /** A normalized color sensor: red, green, blue, and alpha. */
    public static final int KIND_COLOR = 8;
    private static final int[] KINDS = {KIND_IMU, KIND_DISTANCE, KIND_SWITCH, KIND_COLOR};
    private static final int[] KIND_FIELDS = {bit(YAW) | bit(ANGULAR_VELOCITY), bit(DISTANCE), bit(STATE),
            bit(RED) | bit(GREEN) | bit(BLUE) | bit(ALPHA)};

    /** Reads one kind of sensor. Called on the OpMode thread only, at most {@link #RATE_HZ} times a second per sensor. */
    public interface Reader {
        /**
         * Reads {@code device} into {@code out} (indexed by field; only this kind's fields; each starts as NaN). Returns
         * the fields this SDK does not report as bits ({@code 1 << field}), 0 when it reports them all. Throws when the
         * read itself fails (nothing of this kind is published then).
         */
        int read(Object device, double[] out) throws Exception;
    }

    /** Where the readings go. Called on the OpMode thread only, from {@link #step}. */
    public interface Sink {
        /** A number field ({@code units} empty for none). */
        void number(String topic, double value, String units);

        /** The state field. */
        void state(String topic, boolean value);

        /** A one-time note about a watched sensor (a field this SDK does not report, or a read that failed). */
        void note(String name, String text);
    }

    /** Turns the device found by the handler into the one to read, on the OpMode thread before its first read. */
    public interface Resolver {
        /** Returns the device to read (null when it is gone); may throw. */
        Object resolve(String name, Object found) throws Exception;
    }

    private static final class Slot {
        String name; // null: free
        int kinds;
        Object found, device;
        boolean resolved;
        long seenMs, readMs;
        boolean read;
        /** Fields already noted as not reported, and whether a failed read was noted (once per watch each). */
        int notedMissing;
        boolean notedError;
        final String[] topics = new String[FIELDS];
    }

    private final Slot[] slots = new Slot[MAX];
    private final Reader[] readers = new Reader[KINDS.length];
    private final double[] buf = new double[FIELDS];
    private Resolver resolver;

    public TesterWatch() {
        for (int i = 0; i < MAX; i++) slots[i] = new Slot();
    }

    private static int bit(int field) {
        return 1 << field;
    }

    /** Sets the reader of one kind ({@link #KIND_IMU} and the others); a kind without one reports no field. */
    public synchronized TesterWatch reader(int kind, Reader r) {
        int i = kindIndex(kind);
        if (i >= 0) readers[i] = r;
        return this;
    }

    /** Sets the resolver (none: the device found by the handler is read as it is). */
    public synchronized TesterWatch resolver(Resolver r) {
        resolver = r;
        return this;
    }

    private static int kindIndex(int kind) {
        for (int i = 0; i < KINDS.length; i++) if (KINDS[i] == kind) return i;
        return -1;
    }

    /** The topic of one watched sensor field, e.g. {@code topic("imu", YAW)} = {@code "Tester/Sensor/imu/yaw"}. */
    public static String topic(String name, int field) {
        return PREFIX + name + "/" + FIELD_NAMES[field];
    }

    /** The units of a field ({@code ""} for none). */
    public static String units(int field) {
        return UNITS[field];
    }

    /** The fields of some kinds, as bits. */
    public static int fieldsOf(int kinds) {
        int f = 0;
        for (int i = 0; i < KINDS.length; i++) if ((kinds & KINDS[i]) != 0) f |= KIND_FIELDS[i];
        return f;
    }

    /** The refusal for a name that is no device of the active configuration. */
    public static String noSensor(String name) {
        return "No sensor named '" + name + "' in the active configuration";
    }

    /** The refusal for a device the Robot Check cannot read. */
    public static String notASensor(String name) {
        return "'" + name + "' is not a sensor the Robot Check reads (an IMU, a distance sensor, a touch sensor, a"
                + " digital channel, or a color sensor)";
    }

    /** The refusal for a watch value other than 1 or 0. */
    public static String badValue(double value) {
        boolean whole = value == Math.rint(value) && Math.abs(value) < 1e9;
        String v = whole ? String.valueOf((long) value) : String.valueOf(value);
        return "watch needs 1 (start or keep watching) or 0 (stop), not " + v;
    }

    private boolean live(Slot s, long nowMs) {
        return s.name != null && nowMs - s.seenMs < TTL_MS;
    }

    private Slot find(String name) {
        for (Slot s : slots) if (name.equals(s.name)) return s;
        return null;
    }

    /**
     * Keeps watching {@code name} when it is watched now (a resend): true. False when it is not (the caller then looks
     * the device up and calls {@link #watch}).
     */
    public synchronized boolean refresh(String name, long nowMs) {
        Slot s = name == null ? null : find(name);
        if (s == null || !live(s, nowMs)) return false;
        s.seenMs = nowMs;
        return true;
    }

    /**
     * Starts or keeps watching {@code name}: {@code kinds} are its {@code KIND_*} bits and {@code found} the device to
     * read (see {@link Resolver}). Returns the reply text. Throws with a plain message for a device that is no sensor it
     * reads, and when {@link #MAX} other sensors are watched.
     */
    public synchronized String watch(String name, int kinds, Object found, long nowMs) {
        if (name == null || name.isEmpty()) throw new IllegalArgumentException("watch needs a sensor name");
        if (fieldsOf(kinds) == 0) throw new IllegalArgumentException(notASensor(name));
        Slot s = find(name);
        if (s != null && live(s, nowMs) && s.kinds == kinds && same(s.found, found)) {
            s.seenMs = nowMs;
            return "Watching " + name;
        }
        if (s != null) free(s); // expired, or another device under this name now: a new watch
        Slot slot = null;
        for (Slot x : slots) {
            if (x.name != null && !live(x, nowMs)) free(x); // expired since the last step
            if (x.name == null && slot == null) slot = x;
        }
        if (slot == null) {
            throw new IllegalStateException("At most " + MAX + " sensors can be watched at once; stop watching one"
                    + " first (now watching " + watchedList() + ")");
        }
        slot.name = name;
        slot.kinds = kinds;
        slot.found = found;
        slot.device = null;
        slot.resolved = false;
        slot.seenMs = nowMs;
        slot.read = false;
        slot.notedMissing = 0;
        slot.notedError = false;
        int fields = fieldsOf(kinds);
        StringBuilder list = new StringBuilder();
        for (int f = 0; f < FIELDS; f++) {
            slot.topics[f] = (fields & bit(f)) != 0 ? topic(name, f) : null;
            if ((fields & bit(f)) == 0) continue;
            if (list.length() > 0) list.append(", ");
            list.append(FIELD_NAMES[f]);
        }
        return "Watching " + name + " (" + list + ")";
    }

    /** Ends the watch of {@code name} (value 0). Returns the reply text. */
    public synchronized String unwatch(String name) {
        Slot s = name == null ? null : find(name);
        if (s == null) return (name == null ? "That sensor" : name) + " was not being watched";
        free(s);
        return "Stopped watching " + name;
    }

    /** Ends every watch (the OpMode stopped, or competition mode is on). */
    public synchronized void clear() {
        for (Slot s : slots) free(s);
    }

    private static boolean same(Object a, Object b) {
        return a == null ? b == null : a.equals(b);
    }

    private static void free(Slot s) {
        s.name = null;
        s.found = null;
        s.device = null;
        s.resolved = false;
        for (int f = 0; f < FIELDS; f++) s.topics[f] = null;
    }

    /** The number of sensors watched at {@code nowMs}. */
    public synchronized int count(long nowMs) {
        int n = 0;
        for (Slot s : slots) if (live(s, nowMs)) n++;
        return n;
    }

    /** True while {@code name} is watched at {@code nowMs}. */
    public synchronized boolean watching(String name, long nowMs) {
        Slot s = name == null ? null : find(name);
        return s != null && live(s, nowMs);
    }

    /** The watched names, in slot order, joined in a plain list ("imu, touch, and distance"); "" for none. */
    public synchronized String watchedList() {
        int n = 0;
        for (Slot s : slots) if (s.name != null) n++;
        StringBuilder sb = new StringBuilder();
        int i = 0;
        for (Slot s : slots) {
            if (s.name == null) continue;
            if (i > 0) sb.append(n == 2 ? " and " : i == n - 1 ? ", and " : ", ");
            sb.append(s.name);
            i++;
        }
        return sb.toString();
    }

    /**
     * One OpMode loop: ends the watches with no resend for {@link #TTL_MS}, then reads each sensor that is due (at most
     * {@link #RATE_HZ} times a second) and publishes its fields to {@code sink}. Never throws.
     */
    public synchronized void step(long nowMs, Sink sink) {
        for (Slot s : slots) {
            if (s.name == null) continue;
            if (!live(s, nowMs)) {
                free(s);
                continue;
            }
            if (s.read && nowMs - s.readMs < PERIOD_MS) continue;
            s.read = true;
            s.readMs = nowMs;
            try {
                read(s, sink);
            } catch (Throwable t) {
                noteError(s, sink, t);
            }
        }
    }

    private void read(Slot s, Sink sink) throws Exception {
        if (!s.resolved) {
            s.resolved = true;
            Resolver r = resolver;
            s.device = r == null ? s.found : r.resolve(s.name, s.found);
        }
        if (s.device == null) throw new IllegalStateException("it is no longer in the active configuration");
        for (int k = 0; k < KINDS.length; k++) {
            if ((s.kinds & KINDS[k]) == 0) continue;
            int fields = KIND_FIELDS[k];
            for (int f = 0; f < FIELDS; f++) buf[f] = Double.NaN;
            Reader reader = readers[k];
            int missing;
            if (reader == null) {
                missing = fields;
            } else {
                try {
                    missing = reader.read(s.device, buf) & fields;
                } catch (Throwable t) {
                    noteError(s, sink, t);
                    continue;
                }
            }
            for (int f = 0; f < FIELDS; f++) {
                int b = bit(f);
                if ((fields & b) == 0 || (missing & b) != 0) continue;
                if (f == STATE) {
                    if (!Double.isNaN(buf[f])) sink.state(s.topics[f], buf[f] != 0);
                } else {
                    sink.number(s.topics[f], buf[f], UNITS[f]);
                }
            }
            int fresh = missing & ~s.notedMissing;
            if (fresh != 0) {
                s.notedMissing |= fresh;
                sink.note(s.name, missingText(fresh));
            }
        }
    }

    private static void noteError(Slot s, Sink sink, Throwable t) {
        if (s.notedError) return;
        s.notedError = true;
        String why = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
        try {
            sink.note(s.name, "could not be read: " + why);
        } catch (Throwable ignored) {
            // a note is best effort
        }
    }

    /** "yaw: Not reported by this SDK", or "red, green, blue, and alpha: Not reported by this SDK". */
    static String missingText(int fields) {
        int n = Integer.bitCount(fields);
        StringBuilder sb = new StringBuilder();
        int i = 0;
        for (int f = 0; f < FIELDS; f++) {
            if ((fields & bit(f)) == 0) continue;
            if (i > 0) sb.append(n == 2 ? " and " : i == n - 1 ? ", and " : ", ");
            sb.append(FIELD_NAMES[f]);
            i++;
        }
        return sb.append(": ").append(NOT_REPORTED).toString();
    }
}
