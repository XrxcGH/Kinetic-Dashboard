// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LimelightLink;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import com.kinetic.core.Tunables;
import com.kinetic.tuning.TuneLimits;

import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Kinetic: a live dashboard for FTC robots. Static, thread-safe, and cheap to call from OpMode loops; every method may be
 * called before the server starts, and none of them ever throws into robot code.
 *
 * <pre>
 *   Kinetic.put("Shooter/Velocity", flywheel.getVelocity());
 *   Kinetic.put("Shooter/Velocity", flywheel.getVelocity(), "ticks/s");   // with units
 *   Kinetic.pose("Robot", x, y, heading);              // or pose("Robot", x, y, heading, tagsInView)
 *   Kinetic.path("Target", xy, "ftc");                 // a frame on one topic wins over setFieldFrame
 *   Kinetic.targetPose(tx, ty, th);                    // where the robot is driving to: a dashed "Target" outline
 *   Kinetic.route("Auto").start(x0, y0, h0).drive(path).park(x1, y1, h1).send();
 *   double kP = Kinetic.number("Tuning/kP", 0.02);
 *   String route = Kinetic.chooser("Auto/Route", new String[]{"Near", "Far"}, "Near");
 *   if (Kinetic.button("Shooter/Record row")) { ... }
 *   Kinetic.tunables(MyConstants.class);
 *
 *   // structured helpers: your names, Kinetic's roles, so every app widget finds the data
 *   Kinetic.mechanism("Shooter").units("ticks/s").tolerance(40).setpoint(target).measured(velocity).send();
 *   Kinetic.vision("Limelight").valid(ok).target(tx, ty, ta).tags(ids).send();
 *   Kinetic.odometry("Robot").pose(x, y, heading).velocity(vx, vy, omega).send();
 *   Kinetic.drive("Drive").wheels(fl, fr, bl, br).send();
 *   KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1);
 *   Kinetic.controls("TeleOp").driver("left_stick", "Drive").driver("rb", "Intake").hold();
 *   Kinetic.status("warn", "Battery low");
 * </pre>
 *
 * <p><b>Cost.</b> Plain value writes ({@code put} of a number, boolean, string, or enum) allocate nothing when the value
 * is unchanged, and one boxed {@code Double} when a number changes. Handles ({@link #topic}, {@link #group},
 * {@link #mechanism}, {@link #vision}, {@link #odometry}, {@link #drive}, {@link #pidf}, {@link #controls}) are cached
 * per name: after the first call for a name, getting one is a single map lookup. {@code put} of a List, Map, or Object
 * converts (allocates); keep those out of tight loops.
 *
 * <p><b>Competition mode.</b> FTC rules R704 and R904 allow only the Driver Station on the robot's network during
 * matches. While competition mode is on ({@link #competitionMode(boolean)}, the flag file
 * {@code /sdcard/FIRST/kinetic.competition}, the app's command, or the Driver Station OpMode "Kinetic Competition Mode"),
 * the server does not run and every call here returns after one volatile read: inputs return their default, buttons
 * return false. Saved tunables still apply and logs still reach the robot's log file.
 *
 * <p><b>Overloads.</b> A boxed number ({@code Integer}, {@code Double}) resolves to {@link #put(String, Object)}, which
 * publishes it as a double topic, like a primitive number. {@code Kinetic.put(name, null)} is ambiguous: write
 * {@code Kinetic.put(name, (String) null)}.
 */
public final class Kinetic {
    private Kinetic() {
    }

    /**
     * Address of the Limelight on the Control Hub's USB network (camera proxy and port forwarding). With the default,
     * the camera and the 5800/5801 forwarders exist only while the active configuration has a Limelight 3A; another
     * address turns them on regardless, and null turns them off.
     */
    public static volatile String limelightHost = LimelightLink.DEFAULT_HOST;

    /** Same as {@link TunableListener}, for code that prefers {@code Kinetic.TunableListener}. */
    public interface TunableListener extends com.kinetic.TunableListener {
    }

    /** The frame named with setFieldFrame; null until the robot code names one. */
    private static volatile String fieldFrame = null;
    /**
     * Robot footprint (in): {width, length} from setRobotSize, or {width, length, front, rear, left, right} from
     * setRobotExtents (width = left + right, length = front + rear); null until set.
     */
    private static volatile double[] robotSize = null;
    /**
     * The value last published on {@link #ROBOT_SIZE_TOPIC} ({w, l, front, rear, left, right}); null until then. Only
     * the synchronized {@link #publishRobotSize()} reads and writes it.
     */
    private static double[] robotSizeSent = null;
    /** Meta of the Field/ topics: only what the robot code set (null = none, so the dashboard's own settings apply). */
    private static volatile Map<String, Object> frameMeta = null;
    /**
     * Per-topic frames ("Field/&lt;name&gt;" to "pedro" or "ftc") named with the frame overloads of pose, path, field, and
     * route, or by {@link #topicFrame}; such a frame wins over setFieldFrame. A call without a frame removes the entry.
     */
    private static final ConcurrentHashMap<String, String> OWN_FRAMES = new ConcurrentHashMap<String, String>();

    // handle registries (one instance per name)
    private static final ConcurrentHashMap<String, KineticTopic> TOPICS = new ConcurrentHashMap<String, KineticTopic>();
    /** targetPose topics by name: "Field/&lt;name&gt;" with role targetPose (one cached topic each, no per-loop names). */
    private static final ConcurrentHashMap<String, FieldPose> TARGETS = new ConcurrentHashMap<String, FieldPose>();
    private static final ConcurrentHashMap<String, KineticGroup> GROUPS = new ConcurrentHashMap<String, KineticGroup>();
    private static final ConcurrentHashMap<String, KineticPidf> PIDFS = new ConcurrentHashMap<String, KineticPidf>();
    private static final ConcurrentHashMap<String, KineticOdometry> ODOMETRY =
            new ConcurrentHashMap<String, KineticOdometry>();
    private static final ConcurrentHashMap<String, KineticVision> VISION = new ConcurrentHashMap<String, KineticVision>();
    private static final ConcurrentHashMap<String, KineticMechanism> MECHANISMS =
            new ConcurrentHashMap<String, KineticMechanism>();
    private static final ConcurrentHashMap<String, KineticDrive> DRIVES = new ConcurrentHashMap<String, KineticDrive>();
    private static final ConcurrentHashMap<String, KineticGains> GAINS = new ConcurrentHashMap<String, KineticGains>();
    private static final ConcurrentHashMap<String, KineticMechanismControl> MECHANISM_CONTROLS =
            new ConcurrentHashMap<String, KineticMechanismControl>();
    private static final ConcurrentHashMap<String, KineticControls> CONTROLS =
            new ConcurrentHashMap<String, KineticControls>();
    private static final ConcurrentHashMap<String, TunableState> TUNABLE_STATES =
            new ConcurrentHashMap<String, TunableState>();
    private static final ConcurrentHashMap<Class<?>, EnumInfo> ENUMS = new ConcurrentHashMap<Class<?>, EnumInfo>();
    private static final ConcurrentHashMap<String, long[]> FAILS = new ConcurrentHashMap<String, long[]>();
    private static final KineticTopic NULL_TOPIC = new KineticTopic(null);

    static final boolean[] NO_BOOLEANS = new boolean[0];
    static final String[] NO_STRINGS = new String[0];

    private static KineticCore core() {
        return KineticCore.get();
    }

    static TopicStore store() {
        return KineticCore.get().topics();
    }

    /** True while competition mode is on (one volatile read). */
    static boolean off() {
        return KineticCore.get().off();
    }

    static Map<String, Object> frameMeta() {
        return frameMeta;
    }

    /**
     * Logs a failure of a per-loop call without flooding the log: the first failure per call and topic is logged, then at
     * most one "(repeated N times)" line every 10 s. Never throws.
     */
    static void failOnce(String what, String name, Throwable t) {
        try {
            String key = what + "(" + name + ")";
            long now = System.currentTimeMillis();
            long[] st = FAILS.get(key);
            if (st == null) {
                if (FAILS.size() > 500) FAILS.clear();
                FAILS.put(key, new long[]{0, now});
                core().logInternal("error", key + " failed: " + t);
                return;
            }
            long repeated = -1;
            synchronized (st) {
                st[0]++;
                if (now - st[1] >= 10000) {
                    repeated = st[0];
                    st[0] = 0;
                    st[1] = now;
                }
            }
            if (repeated > 0) core().logInternal("error", key + " failed again (repeated " + repeated + " times): " + t);
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }

    /** Logs a message once per key (warnings about how an API is used). */
    static void logOnce(String key, String level, String msg) {
        try {
            if (FAILS.putIfAbsent("once:" + key, new long[]{0, 0}) == null) core().logInternal(level, msg);
        } catch (Throwable ignored) {
        }
    }

    static boolean sameBits(double a, double b) {
        return Double.doubleToLongBits(a) == Double.doubleToLongBits(b);
    }

    static double[] toDoubles(float[] v) {
        if (v == null) return new double[0];
        double[] d = new double[v.length];
        for (int i = 0; i < v.length; i++) d[i] = v[i];
        return d;
    }

    static double[] toDoubles(int[] v) {
        if (v == null) return new double[0];
        double[] d = new double[v.length];
        for (int i = 0; i < v.length; i++) d[i] = v[i];
        return d;
    }

    static double[] toDoubles(long[] v) {
        if (v == null) return new double[0];
        double[] d = new double[v.length];
        for (int i = 0; i < v.length; i++) d[i] = v[i];
        return d;
    }

    // ------------------------------------------------------------------------------------------------ values

    /** Publishes a number: topic type double. No allocation when the value is unchanged. */
    public static void put(String name, double v) {
        if (off()) return;
        try {
            store().putDouble(name, v);
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes a float as a double topic. */
    public static void put(String name, float v) {
        put(name, (double) v);
    }

    /** Publishes an int as a double topic (the same topic an int published before this overload existed). */
    public static void put(String name, int v) {
        put(name, (double) v);
    }

    /** Publishes a long as a double topic (exact up to 2^53). */
    public static void put(String name, long v) {
        put(name, (double) v);
    }

    /** Publishes a boolean: topic type boolean. */
    public static void put(String name, boolean v) {
        if (off()) return;
        try {
            store().put(name, Topic.BOOLEAN, v ? Boolean.TRUE : Boolean.FALSE);
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes a string: topic type string (null is sent as ""). */
    public static void put(String name, String v) {
        if (off()) return;
        try {
            store().put(name, Topic.STRING, v == null ? "" : v);
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes an enum constant's {@code name()} as a string topic (null is sent as ""). */
    public static void put(String name, Enum<?> v) {
        put(name, v == null ? "" : v.name());
    }

    /** Publishes a double array (copied: the caller may reuse its array). Null is sent as an empty array. */
    public static void put(String name, double[] v) {
        if (off()) return;
        try {
            store().put(name, Topic.DOUBLE_ARR, v == null ? new double[0] : v.clone());
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes a float array as a double array. */
    public static void put(String name, float[] v) {
        if (off()) return;
        try {
            store().put(name, Topic.DOUBLE_ARR, toDoubles(v));
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes an int array as a double array. */
    public static void put(String name, int[] v) {
        if (off()) return;
        try {
            store().put(name, Topic.DOUBLE_ARR, toDoubles(v));
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes a long array as a double array (exact up to 2^53). */
    public static void put(String name, long[] v) {
        if (off()) return;
        try {
            store().put(name, Topic.DOUBLE_ARR, toDoubles(v));
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes a boolean array: topic type boolean[]. */
    public static void put(String name, boolean[] v) {
        if (off()) return;
        try {
            store().put(name, Topic.BOOLEAN_ARR, v == null ? new boolean[0] : v.clone());
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /** Publishes a string array: topic type string[]. */
    public static void put(String name, String[] v) {
        if (off()) return;
        try {
            store().put(name, Topic.STRING_ARR, v == null ? new String[0] : v.clone());
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /**
     * Publishes a list: all numbers → double[]; all strings (CharSequence) → string[]; all booleans → boolean[];
     * anything else (mixed, nested, null elements) → a JSON array. An empty list keeps the topic's current array type
     * (double[] for a new topic). Converts on every call; not for tight loops.
     */
    public static void put(String name, List<?> v) {
        put(name, (Object) v);
    }

    /** Publishes a map as a JSON object (keys as given, values written as JSON). Converts on every call. */
    public static void put(String name, Map<String, ?> v) {
        put(name, (Object) v);
    }

    /**
     * Publishes any value: null → "" (string); Number → double; Boolean; CharSequence and Character → string; Enum →
     * its name; arrays → the matching array type (Object[] follows the List rule); Collection → the List rule; Map → JSON
     * object; JSON-writable objects → JSON; anything else → {@code String.valueOf(v)}. A RoutePlan or FieldDraw is
     * refused with a log line (publish those with their {@code send()}).
     */
    public static void put(String name, Object v) {
        if (off()) return;
        try {
            TopicStore s = store();
            Topic cur = s.get(name);
            Object[] out = new Object[1];
            String type = convert(name, v, cur == null ? null : cur.type(), out);
            if (type == null) return;
            if (Topic.DOUBLE.equals(type)) s.putDouble(name, ((Double) out[0]).doubleValue());
            else s.put(name, type, out[0]);
        } catch (Throwable t) {
            failOnce("put", name, t);
        }
    }

    /**
     * Publishes a number with its units ("ticks/s", "in", "deg", "V"); the units are sent once as {@code meta.units}
     * (re-announced only when they change). Same cost as {@link #put(String, double)} after the first call.
     */
    public static void put(String name, double v, String units) {
        if (off()) return;
        topic(name).units(units).put(v);
    }

    /**
     * Converts a value to a topic type and wire value (out[0]). Returns null when the value is refused. curType is the
     * topic's current type (an empty list keeps it).
     */
    static String convert(String name, Object v, String curType, Object[] out) {
        if (v == null) {
            out[0] = "";
            return Topic.STRING;
        }
        if (v instanceof Double) {
            out[0] = v;
            return Topic.DOUBLE;
        }
        if (v instanceof Number) {
            out[0] = Double.valueOf(((Number) v).doubleValue());
            return Topic.DOUBLE;
        }
        if (v instanceof Boolean) {
            out[0] = v;
            return Topic.BOOLEAN;
        }
        if (v instanceof CharSequence || v instanceof Character) {
            out[0] = v.toString();
            return Topic.STRING;
        }
        if (v instanceof Enum) {
            out[0] = ((Enum<?>) v).name();
            return Topic.STRING;
        }
        if (v instanceof double[]) {
            out[0] = ((double[]) v).clone();
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof float[]) {
            out[0] = toDoubles((float[]) v);
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof int[]) {
            out[0] = toDoubles((int[]) v);
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof long[]) {
            out[0] = toDoubles((long[]) v);
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof short[]) {
            short[] a = (short[]) v;
            double[] d = new double[a.length];
            for (int i = 0; i < a.length; i++) d[i] = a[i];
            out[0] = d;
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof byte[]) {
            byte[] a = (byte[]) v;
            double[] d = new double[a.length];
            for (int i = 0; i < a.length; i++) d[i] = a[i];
            out[0] = d;
            return Topic.DOUBLE_ARR;
        }
        if (v instanceof boolean[]) {
            out[0] = ((boolean[]) v).clone();
            return Topic.BOOLEAN_ARR;
        }
        if (v instanceof char[]) {
            out[0] = new String((char[]) v);
            return Topic.STRING;
        }
        if (v instanceof String[]) {
            out[0] = ((String[]) v).clone();
            return Topic.STRING_ARR;
        }
        if (v instanceof Object[]) return convertCollection(Arrays.asList((Object[]) v), curType, out);
        if (v instanceof Collection) return convertCollection((Collection<?>) v, curType, out);
        if (v instanceof Map) {
            out[0] = new Json.Raw(Json.write(v));
            return Topic.JSON;
        }
        if (v instanceof Json.Raw) {
            Json.parse(((Json.Raw) v).json);
            out[0] = v;
            return Topic.JSON;
        }
        if (v instanceof RoutePlan || v instanceof FieldDraw) {
            logOnce("put-builder:" + name, "warn", "Kinetic.put(" + name + ", " + v.getClass().getSimpleName()
                    + ") ignored: publish a " + v.getClass().getSimpleName() + " with its send()");
            return null;
        }
        if (v instanceof Json.JsonWritable) {
            out[0] = new Json.Raw(Json.write(v));
            return Topic.JSON;
        }
        out[0] = String.valueOf(v);
        return Topic.STRING;
    }

    private static String convertCollection(Collection<?> c, String curType, Object[] out) {
        int n = c.size();
        if (n == 0) {
            if (Topic.STRING_ARR.equals(curType)) {
                out[0] = new String[0];
                return Topic.STRING_ARR;
            }
            if (Topic.BOOLEAN_ARR.equals(curType)) {
                out[0] = new boolean[0];
                return Topic.BOOLEAN_ARR;
            }
            if (Topic.JSON.equals(curType)) {
                out[0] = new Json.Raw("[]");
                return Topic.JSON;
            }
            out[0] = new double[0];
            return Topic.DOUBLE_ARR;
        }
        boolean allNum = true, allStr = true, allBool = true;
        for (Object o : c) {
            if (!(o instanceof Number)) allNum = false;
            if (!(o instanceof CharSequence)) allStr = false;
            if (!(o instanceof Boolean)) allBool = false;
        }
        if (allNum) {
            double[] d = new double[n];
            int i = 0;
            for (Object o : c) {
                if (i >= n) break;
                d[i++] = ((Number) o).doubleValue();
            }
            out[0] = i == n ? d : Arrays.copyOf(d, i);
            return Topic.DOUBLE_ARR;
        }
        if (allStr) {
            String[] a = new String[n];
            int i = 0;
            for (Object o : c) {
                if (i >= n) break;
                a[i++] = o.toString();
            }
            out[0] = i == n ? a : Arrays.copyOf(a, i);
            return Topic.STRING_ARR;
        }
        if (allBool) {
            boolean[] a = new boolean[n];
            int i = 0;
            for (Object o : c) {
                if (i >= n) break;
                a[i++] = (Boolean) o;
            }
            out[0] = i == n ? a : Arrays.copyOf(a, i);
            return Topic.BOOLEAN_ARR;
        }
        out[0] = new Json.Raw(Json.write(c));
        return Topic.JSON;
    }

    /** Publishes a JSON value (must be valid JSON; invalid JSON is logged and ignored). */
    public static void putJson(String name, String json) {
        if (off()) return;
        try {
            Json.parse(json);
            store().put(name, Topic.JSON, new Json.Raw(json));
        } catch (Throwable t) {
            failOnce("putJson", name, t);
        }
    }

    /**
     * A handle on one topic: metadata (units, role, group, label, description, range) and allocation-free writes.
     * Cached: the same instance for the same name. See {@link KineticTopic}.
     */
    public static KineticTopic topic(String name) {
        if (name == null) return NULL_TOPIC;
        KineticTopic h = TOPICS.get(name);
        if (h == null) {
            KineticTopic n = new KineticTopic(name);
            h = TOPICS.putIfAbsent(name, n);
            if (h == null) h = n;
        }
        return h;
    }

    /**
     * A name prefix over the whole value and input API: {@code Kinetic.group("Shooter").put("Velocity", v)} publishes
     * "Shooter/Velocity". "Shooter" and "Shooter/" are the same group. Cached per prefix. See {@link KineticGroup}.
     */
    public static KineticGroup group(String prefix) {
        String key = prefix == null ? "" : prefix;
        KineticGroup g = GROUPS.get(key);
        if (g != null) return g;
        String norm = KineticGroup.normalize(key);
        g = GROUPS.get(norm);
        if (g == null) {
            KineticGroup n = new KineticGroup(norm);
            g = GROUPS.putIfAbsent(norm, n);
            if (g == null) g = n;
        }
        GROUPS.putIfAbsent(key, g);
        return g;
    }

    // ---- inputs objects (Kinetic.inputs)

    /**
     * Publishes an inputs object (AdvantageKit style) in one call: every public instance field of {@code inputs} becomes
     * the topic {@code group + "/" + field name} ("Lift" and "Lift/" are the same group). An optional
     * {@link KineticInput @KineticInput(role, units)} on a field sets its role and units (a field with a role also gets
     * {@code meta.group} = the group name).
     *
     * <pre>
     *   public static class LiftInputs {
     *       &#64;KineticInput(role = KineticRoles.POSITION, units = "in") public double position;
     *       &#64;KineticInput(role = KineticRoles.VELOCITY, units = "in/s") public double velocity;
     *       public boolean atBottom;
     *       public LiftState state;   // an enum, published by name
     *   }
     *   // every loop:
     *   io.updateInputs(inputs);
     *   Kinetic.inputs("Lift", inputs);   // Lift/position, Lift/velocity, Lift/atBottom, Lift/state
     * </pre>
     *
     * <p>Supported field types: {@code double}, {@code float}, {@code long}, {@code int}, {@code short}, and
     * {@code byte} (double topics); {@code boolean}; {@code String}; enums (by {@code name()}); {@code double[]},
     * {@code float[]}, {@code long[]}, and {@code int[]} (double[] topics); {@code boolean[]}; {@code String[]}; and a
     * nested inputs object one level deep ({@code group/field/nestedField}). Other fields are skipped with one log line
     * per class. Static fields are never published.
     *
     * <p>Cost: the field list is read by reflection once per class, and the topic handles are made once per class and
     * group. After that, a call with nothing changed allocates nothing, and only changed values are put. In competition
     * mode it does nothing. Never throws.
     *
     * @param group  the topic prefix (null or "" publishes the bare field names)
     * @param inputs the object whose public fields are published (null publishes nothing, logged once)
     */
    public static void inputs(String group, Object inputs) {
        if (off()) return;
        try {
            com.kinetic.core.InputsPublisher.publish(group, inputs);
        } catch (Throwable t) {
            failOnce("inputs", group == null ? "" : group, t);
        }
    }

    // ------------------------------------------------------------------------------------------------ field

    /**
     * Names the field frame of every pose, path, field, and route topic (and of route and overlay JSON):
     * "pedro" = Pedro Pathing's frame, origin in the red alliance wall / audience corner, +x toward blue, 0..144 in;
     * "ftc" = the official FTC field frame (Road Runner, SparkFun OTOS, SDK AprilTag poses), origin at the field center,
     * +y from the red wall toward blue, -72..72 in. Headings are radians, counter-clockwise, 0 = +x of that frame.
     * Without this call the topics carry no frame and the dashboard's Frame setting decides (Automatic = Pedro).
     * A frame set on one topic ({@link KineticOdometry#frame}, {@link KineticVision#frame}, or the frame overloads such
     * as {@link #pose(String, double, double, double, String)}) wins over this one. Every Field/ pose, path, field, and
     * route topic that already exists is re-announced with the new frame right away (once, and only when it changes).
     */
    public static void setFieldFrame(String frame) {
        fieldFrame = "ftc".equalsIgnoreCase(frame) ? "ftc" : "pedro";
        updateFieldMeta();
    }

    /** The frame named with {@link #setFieldFrame(String)}, or null when the robot code has not named one. */
    public static String fieldFrame() {
        return fieldFrame;
    }

    /**
     * The robot's footprint in inches (width = side to side, length = front to back), sent as {@code meta.robot} on every
     * pose topic and drawn by the dashboard's Field widgets unless a field overrides it. Without this call the dashboard
     * uses a route's robot size, its own setting, or 18 x 18 in. Field/ topics that already exist are re-announced with
     * the new size right away (once, and only when it changes). The box is centered on the pose; for a robot that turns
     * about another point, use {@link #setRobotExtents(double, double, double, double)}. The size is also published on
     * its own as {@link #ROBOT_SIZE_TOPIC}, so the dashboard knows it before the robot code sends any pose.
     */
    public static void setRobotSize(double widthIn, double lengthIn) {
        if (!(widthIn > 0) || !(lengthIn > 0) || Double.isInfinite(widthIn) || Double.isInfinite(lengthIn)) return;
        double[] cur = robotSize;
        if (cur == null || cur.length != 2 || cur[0] != widthIn || cur[1] != lengthIn) {
            robotSize = new double[]{widthIn, lengthIn};
            updateFieldMeta();
        }
        publishRobotSize();
    }

    /**
     * The robot's footprint as distances in inches from the point it turns about (the point its pose names, usually
     * the odometry or drivetrain center) to each side of the box: front, rear, left, and right. Use it when that point
     * is not the center of the box, so the Field widgets draw the box where the robot really is; for example
     * {@code setRobotExtents(10.5, 7.5, 9, 9)} for an 18 x 18 in box whose turning point is 1.5 in behind its center.
     * {@link #setRobotSize(double, double)} is the same with equal halves. Sent as {@code meta.robot} = {w, l, front,
     * rear, left, right} with w = left + right and l = front + rear, so a dashboard that does not know the extents
     * still draws a centered box of the right size. Each distance must be 0 or more and finite, and front + rear and
     * left + right must be more than 0; other values are ignored. Like setRobotSize, Field/ topics that already exist
     * are re-announced right away (once, and only when it changes), {@link #ROBOT_SIZE_TOPIC} is published, and the
     * last call of the two wins.
     */
    public static void setRobotExtents(double frontIn, double rearIn, double leftIn, double rightIn) {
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
     * The robot's size on its own, without a pose: topic "Kinetic/RobotSize" = {w, l, front, rear, left, right}
     * (double[], inches; setRobotSize sends equal halves), role {@link KineticRoles#ROBOT_SIZE}. Published by
     * setRobotSize and setRobotExtents, so a robot whose code sends no pose yet still shows its size. Like every topic,
     * it reaches each app that connects later. The Field/ topics' {@code meta.robot} is unchanged and wins over it.
     */
    public static final String ROBOT_SIZE_TOPIC = "Kinetic/RobotSize";
    private static final Map<String, Object> ROBOT_SIZE_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.ROBOT_SIZE, KineticRoles.META_UNITS, "in"));

    /**
     * Publishes {@link #ROBOT_SIZE_TOPIC} when its value changed or the topic is missing (a cleared store); otherwise
     * nothing, and nothing is allocated. Nothing in competition mode: the next setRobotSize or setRobotExtents after it
     * publishes. Never throws.
     */
    private static synchronized void publishRobotSize() {
        double[] r = robotSize;
        if (r == null || off()) return;
        try {
            double w = r[0], l = r[1];
            double front = r.length >= 6 ? r[2] : l / 2, rear = r.length >= 6 ? r[3] : l / 2;
            double left = r.length >= 6 ? r[4] : w / 2, right = r.length >= 6 ? r[5] : w / 2;
            TopicStore s = store();
            Topic t = s.get(ROBOT_SIZE_TOPIC);
            double[] sent = robotSizeSent;
            if (t != null && sent != null && sent[0] == w && sent[1] == l && sent[2] == front && sent[3] == rear
                    && sent[4] == left && sent[5] == right && t.value() != null) {
                return; // the same size: nothing to send
            }
            double[] v = {w, l, front, rear, left, right};
            if (t == null || !Topic.DOUBLE_ARR.equals(t.type()) || !TopicStore.metaEquals(ROBOT_SIZE_META, t.meta())) {
                t = s.define(ROBOT_SIZE_TOPIC, Topic.DOUBLE_ARR, null, false, ROBOT_SIZE_META, null);
            }
            s.setValue(t, v.clone(), KineticCore.now());
            robotSizeSent = v;
        } catch (Throwable e) {
            failOnce("setRobotSize", ROBOT_SIZE_TOPIC, e);
        }
    }

    private static boolean okExtent(double v) {
        return v >= 0 && !Double.isInfinite(v); // false for NaN
    }

    /** Rebuilds the global field meta; when it changed, re-announces the existing Field/ topics. */
    private static synchronized void updateFieldMeta() {
        Map<String, Object> before = frameMeta;
        Map<String, Object> after = buildFieldMeta();
        if (before != null && TopicStore.metaEquals(before, after)) return; // same values: keep it, announce nothing
        frameMeta = after;
        reannounceFieldTopics(before, after);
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
            TopicStore s = store();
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
            failOnce("fieldMeta", "Field", e);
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
     */
    static void topicFrame(String fullName, String frame) {
        if (fullName == null) return;
        String f = normFrame(frame);
        if (f == null) {
            if (!OWN_FRAMES.isEmpty()) OWN_FRAMES.remove(fullName);
        } else if (!f.equals(OWN_FRAMES.get(fullName))) {
            OWN_FRAMES.put(fullName, f);
        }
    }

    /** {@link #topicFrame} for "Field/&lt;name&gt;"; builds no name when there is nothing to record (the per-loop case). */
    private static void ownFrame(String name, String frame) {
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

    private static Topic fieldTopic(String name, String type, String kind) {
        String full = "Field/" + name;
        TopicStore s = store();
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

    /** Robot pose on the field: topic "Field/&lt;name&gt;" = [x, y, headingRad] (inches). */
    public static void pose(String name, double xIn, double yIn, double headingRad) {
        pose(name, xIn, yIn, headingRad, -1);
    }

    /**
     * Robot pose with its source: topic "Field/&lt;name&gt;" = [x, y, headingRad, tagsInView] (inches). tagsInView is the
     * number of AprilTags the pose is checked against right now: 1 or more draws the pose as a tag fix (the true
     * location), 0 as an odometry-only estimate. A negative count publishes the plain 3-element pose (source unknown).
     */
    public static void pose(String name, double xIn, double yIn, double headingRad, int tagsInView) {
        pose(name, xIn, yIn, headingRad, tagsInView, null);
    }

    /**
     * Robot pose in a named frame: like {@link #pose(String, double, double, double)}, sent with this topic's own
     * {@code meta.frame} ("pedro" or "ftc"; null = follow {@link #setFieldFrame}). The topic's frame wins over
     * setFieldFrame, so a pose computed in the FTC frame draws right whatever frame the team named. A later call
     * without a frame follows setFieldFrame again.
     */
    public static void pose(String name, double xIn, double yIn, double headingRad, String frame) {
        pose(name, xIn, yIn, headingRad, -1, frame);
    }

    /** Robot pose with its source ({@link #pose(String, double, double, double, int)}) in a named frame. */
    public static void pose(String name, double xIn, double yIn, double headingRad, int tagsInView, String frame) {
        if (off()) return;
        try {
            ownFrame(name, frame);
            Topic t = fieldTopic(name, Topic.DOUBLE_ARR, "pose");
            double[] v = tagsInView < 0 ? new double[]{xIn, yIn, headingRad}
                    : new double[]{xIn, yIn, headingRad, tagsInView};
            store().setValue(t, v, KineticCore.now());
        } catch (Throwable e) {
            failOnce("pose", name, e);
        }
    }

    /** The name of {@link #targetPose(double, double, double)}'s topic: "Field/Target". */
    public static final String TARGET_POSE_NAME = "Target";

    /**
     * Where the robot is driving to now (a path follower's target, a point-to-point goal): topic "Field/Target" = [x, y,
     * headingRad] (inches), kind pose, {@code meta.role = "targetPose"} ({@link KineticRoles#TARGET_POSE}). The Field
     * widget draws it as a long-dashed robot outline with a cross at its center, labeled Target, in the frame named with
     * {@link #setFieldFrame}. Call it every loop while the robot drives to a target, like {@link #pose}; no allocation
     * when the target did not change. Does nothing in competition mode.
     */
    public static void targetPose(double xIn, double yIn, double headingRad) {
        targetPose(TARGET_POSE_NAME, xIn, yIn, headingRad, null);
    }

    /**
     * {@link #targetPose(double, double, double)} in a named frame ("pedro" or "ftc"; null = follow
     * {@link #setFieldFrame}), which wins over setFieldFrame like the frame overloads of {@link #pose}.
     */
    public static void targetPose(double xIn, double yIn, double headingRad, String frame) {
        targetPose(TARGET_POSE_NAME, xIn, yIn, headingRad, frame);
    }

    /**
     * A named target pose: topic "Field/&lt;name&gt;", for a robot with more than one follower or goal. The Field widget
     * colors it like the pose of the same group ({@code meta.group}, else the name without a "Target" ending), so
     * {@code targetPose("RobotTarget", ...)} sits next to {@code pose("Robot", ...)}.
     */
    public static void targetPose(String name, double xIn, double yIn, double headingRad) {
        targetPose(name, xIn, yIn, headingRad, null);
    }

    /** A named target pose ({@link #targetPose(String, double, double, double)}) in a named frame. */
    public static void targetPose(String name, double xIn, double yIn, double headingRad, String frame) {
        if (off()) return;
        String n = name == null ? TARGET_POSE_NAME : name;
        try {
            FieldPose p = TARGETS.get(n);
            if (p == null) {
                FieldPose np = new FieldPose(n, KineticRoles.TARGET_POSE, null);
                p = TARGETS.putIfAbsent(n, np);
                if (p == null) p = np;
            }
            synchronized (p) {
                if (p.frame(frame)) topicFrame(p.name(), frame);
                p.send(xIn, yIn, headingRad, -1);
            }
        } catch (Throwable e) {
            failOnce("targetPose", n, e);
        }
    }

    /** Path on the field: topic "Field/&lt;name&gt;" = [x0, y0, x1, y1, ...] (inches). */
    public static void path(String name, double[] xyIn) {
        path(name, xyIn, null);
    }

    /**
     * Path in a named frame: like {@link #path(String, double[])}, sent with this topic's own {@code meta.frame}
     * ("pedro" or "ftc"; null = follow {@link #setFieldFrame}), which wins over setFieldFrame. A later call without a
     * frame follows setFieldFrame again.
     */
    public static void path(String name, double[] xyIn, String frame) {
        if (off()) return;
        try {
            ownFrame(name, frame);
            Topic t = fieldTopic(name, Topic.DOUBLE_ARR, "path");
            store().setValue(t, xyIn == null ? new double[0] : xyIn.clone(), KineticCore.now());
        } catch (Throwable e) {
            failOnce("path", name, e);
        }
    }

    /** Same as {@link #path(String, double[])} with a list of {x, y} points. */
    public static void pathPoints(String name, List<double[]> xyPoints) {
        pathPoints(name, xyPoints, null);
    }

    /** Same as {@link #path(String, double[], String)} with a list of {x, y} points. */
    public static void pathPoints(String name, List<double[]> xyPoints, String frame) {
        if (off()) return;
        try {
            int n = xyPoints == null ? 0 : xyPoints.size();
            double[] flat = new double[n * 2];
            for (int i = 0; i < n; i++) {
                double[] p = xyPoints.get(i);
                flat[2 * i] = p != null && p.length > 0 ? p[0] : 0;
                flat[2 * i + 1] = p != null && p.length > 1 ? p[1] : 0;
            }
            path(name, flat, frame);
        } catch (Throwable e) {
            failOnce("pathPoints", name, e);
        }
    }

    /** Starts a field overlay drawing; call {@link FieldDraw#send()} to publish it as topic "Field/&lt;name&gt;". */
    public static FieldDraw field(String name) {
        return field(name, null);
    }

    /**
     * Starts a field overlay drawing whose points are in a named frame ("pedro" or "ftc"; null = follow
     * {@link #setFieldFrame}): {@link FieldDraw#send()} publishes it with that {@code meta.frame}, which wins over
     * setFieldFrame. Starting a drawing of the same name without a frame follows setFieldFrame again.
     */
    public static FieldDraw field(String name, String frame) {
        ownFrame(name, frame);
        return new FieldDraw(name);
    }

    static void sendField(String name, String json) {
        if (off()) return;
        try {
            Topic t = fieldTopic(name, Topic.JSON, "field");
            store().setValue(t, new Json.Raw(jsonWithOwnFrame(name, json)), KineticCore.now());
        } catch (Throwable e) {
            failOnce("field.send", name, e);
        }
    }

    /**
     * Starts a planned autonomous route; call {@link RoutePlan#send()} to publish it as topic "Field/&lt;name&gt;" (kind
     * "route"). Send it when the route changes, not every loop.
     */
    public static RoutePlan route(String name) {
        return route(name, null);
    }

    /**
     * Starts a planned route whose points are in a named frame ("pedro" or "ftc"; null = follow {@link #setFieldFrame}):
     * {@link RoutePlan#send()} publishes it with that {@code meta.frame}, which wins over setFieldFrame. Starting a
     * route of the same name without a frame follows setFieldFrame again.
     */
    public static RoutePlan route(String name, String frame) {
        ownFrame(name, frame);
        return new RoutePlan(name);
    }

    static void sendRoute(String name, String json) {
        if (off()) return;
        try {
            Topic t = fieldTopic(name, Topic.JSON, "route");
            store().setValue(t, new Json.Raw(jsonWithOwnFrame(name, json)), KineticCore.now());
        } catch (Throwable e) {
            failOnce("route.send", name, e);
        }
    }

    /**
     * The overlay or route JSON with its top-level "frame" set to the topic's own frame (from {@link #field(String,
     * String)} or {@link #route(String, String)}), because the app reads that frame before the topic's meta. Unchanged
     * when the topic has no own frame or the JSON has no top-level "frame" that is null or a string.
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

    /**
     * Route progress: topic "Field/&lt;name&gt;Step" = index of the step of route "Field/&lt;name&gt;" the robot is doing now
     * (0-based); -1 = the route is not running. Cheap enough to call every loop.
     */
    public static void routeStep(String name, int index) {
        if (off()) return;
        try {
            store().put("Field/" + name + "Step", Topic.DOUBLE, (double) index);
        } catch (Throwable e) {
            failOnce("routeStep", name, e);
        }
    }

    /**
     * Odometry for the Field widgets and the app's speed readouts, with unit conversion: {@code pose}, {@code velocity},
     * and {@code tagsInView} published by one {@code send()} as "Field/&lt;name&gt;" (kind pose), "&lt;name&gt;/Velocity"
     * (role chassisSpeeds), and "&lt;name&gt;/HeadingDeg" (role heading). Cached per name. See {@link KineticOdometry}.
     */
    public static KineticOdometry odometry(String name) {
        String key = name == null ? "" : name;
        KineticOdometry o = ODOMETRY.get(key);
        if (o == null) {
            KineticOdometry n = new KineticOdometry(name);
            o = ODOMETRY.putIfAbsent(key, n);
            if (o == null) o = n;
        }
        return o;
    }

    /**
     * Vision readouts (valid, tx, ty, ta, tags, nearest tag, latency, fps, status, robot pose) under "&lt;name&gt;/",
     * each with its role and {@code meta.group = name}, so the app's vision card and Field widget find them. Cached per
     * name. See {@link KineticVision}.
     */
    public static KineticVision vision(String name) {
        String key = name == null ? "" : name;
        KineticVision v = VISION.get(key);
        if (v == null) {
            KineticVision n = new KineticVision(name);
            v = VISION.putIfAbsent(key, n);
            if (v == null) v = n;
        }
        return v;
    }

    /**
     * A mechanism's setpoint, measured value, output, at-target flag, error, position, velocity, and current under
     * "&lt;name&gt;/", each with its role, so the app's tuners and graphs find them. Cached per name. See
     * {@link KineticMechanism}.
     */
    public static KineticMechanism mechanism(String name) {
        String key = name == null ? "" : name;
        KineticMechanism m = MECHANISMS.get(key);
        if (m == null) {
            KineticMechanism n = new KineticMechanism(name);
            m = MECHANISMS.putIfAbsent(key, n);
            if (m == null) m = n;
        }
        return m;
    }

    /**
     * A mechanism controller (motion profile, feedforward, PID, and limits; power from volts and the battery) that
     * publishes through {@link #mechanism(String)} with the same name. Cached per name: later calls return the first
     * controller, whatever type they pass. {@code new KineticMechanismControl(name, type)} makes an uncached one. The
     * control math runs in competition mode too; only publishing stops. See {@link KineticMechanismControl}.
     *
     * <pre>
     *   KineticMechanismControl lift = Kinetic.mechanismControl("Lift", KineticMechanismControl.Type.LIFT)
     *           .units("in").ticksPerUnit(TICKS_PER_IN).softLimits(0, 30).tolerance(0.5).profile(30, 60);
     *   // every loop:
     *   motor.setPower(lift.update(motor.getCurrentPosition(), motor.getVelocity(), battery()));
     * </pre>
     */
    public static KineticMechanismControl mechanismControl(String name, KineticMechanismControl.Type type) {
        String key = name == null ? "" : name;
        KineticMechanismControl c = MECHANISM_CONTROLS.get(key);
        if (c == null) {
            KineticMechanismControl n = new KineticMechanismControl(name, type);
            c = MECHANISM_CONTROLS.putIfAbsent(key, n);
            if (c == null) c = n;
        }
        return c;
    }

    // ---- mechanism view (a Mechanism2d-style builder)

    /**
     * A Mechanism2d-style drawing for the app's mechanism view widget: roots on a canvas, ligaments with angles relative
     * to their parent, and wheels, published as "&lt;name&gt;/State" (role mechanismView; the structure once as
     * {@code meta.mech}, the live lengths, angles, and targets as one {@code double[]}). Cached per name: a later call
     * returns the same view with the new canvas size. See {@link KineticMechanismView}.
     *
     * <pre>
     *   KineticMechanismView v = Kinetic.mechanismView("Lift", 24, 40);   // canvas in inches, origin bottom left
     *   KineticMechanismView.Ligament stage = v.root("Base", 12, 2).ligament("Stage", 6, 90);
     *   // every loop:
     *   stage.length(liftIn).targetLength(liftTargetIn);
     *   v.send();
     * </pre>
     *
     * @param name   the view's name (the topic prefix and {@code meta.group})
     * @param width  canvas width in the canvas units (inches unless {@link KineticMechanismView#units(String)} says)
     * @param height canvas height in the canvas units
     */
    public static KineticMechanismView mechanismView(String name, double width, double height) {
        return KineticMechanismView.forName(name, width, height);
    }

    /**
     * Wheel powers and velocities, measured chassis speeds, and the drive command under "&lt;name&gt;/", each with its role
     * (the app's Mecanum widget reads them). Cached per name. See {@link KineticDrive}.
     */
    public static KineticDrive drive(String name) {
        String key = name == null ? "" : name;
        KineticDrive d = DRIVES.get(key);
        if (d == null) {
            KineticDrive n = new KineticDrive(name);
            d = DRIVES.putIfAbsent(key, n);
            if (d == null) d = n;
        }
        return d;
    }

    /**
     * Action labels for the gamepads (the app's Controllers page and controller sheet): {@code Kinetic.controls("TeleOp")
     * .driver("left_stick", "Drive").operator("dpad_up", "Arm up").hold()}, published as "Kinetic/Controls/&lt;name&gt;".
     * Cached per name; at most 32 maps. See {@link KineticControls}.
     */
    public static KineticControls controls(String name) {
        String key = KineticControls.mapName(name);
        KineticControls c = CONTROLS.get(key);
        if (c == null) {
            synchronized (CONTROLS) {
                c = CONTROLS.get(key);
                if (c == null) {
                    if (CONTROLS.size() >= KineticControls.MAX_MAPS) {
                        failOnce("controls", key, new IllegalStateException("more than " + KineticControls.MAX_MAPS
                                + " control maps; this one is ignored"));
                        return new KineticControls(key, true);
                    }
                    c = new KineticControls(key, false);
                    CONTROLS.put(key, c);
                    core().addCycleHook(FLUSH_CONTROLS);
                }
            }
        }
        c.flush();
        return c;
    }

    /** The map named "Default": {@code controls("Default")}. See {@link #controls(String)}. */
    public static KineticControls controls() {
        return controls(KineticControls.DEFAULT_NAME);
    }

    /** Publishes control-map changes that waited for more calls; runs before every broadcaster cycle. */
    private static final Runnable FLUSH_CONTROLS = new Runnable() {
        @Override
        public void run() {
            flushControls();
        }
    };

    static void flushControls() {
        for (KineticControls c : CONTROLS.values()) c.flush();
    }

    /** Forgets every control map (tests; the published topics stay). */
    static void clearControls() {
        CONTROLS.clear();
    }

    /**
     * Publishes a motor's (or servo's) state through reflection, so no SDK type is needed here: {@code getPower()} →
     * "&lt;name&gt;/power" (role output), {@code getCurrentPosition()} → "&lt;name&gt;/position" (role position, ticks),
     * {@code getVelocity()} → "&lt;name&gt;/velocity" (role velocity, ticks/s; DcMotorEx only). A Servo publishes
     * {@code getPosition()} as "&lt;name&gt;/position" (0..1); a CRServo its power. Lowercase leaves match the hardware
     * monitor's {@code HW/<device>/<prop>}.
     *
     * <p>Cost: each read is a hub transaction unless the team enabled bulk caching. Methods are looked up once per class.
     */
    public static void motor(String name, Object motor) {
        motor(name, motor, false);
    }

    /**
     * Same as {@link #motor(String, Object)}; with {@code current = true} also {@code getCurrent(CurrentUnit.AMPS)} →
     * "&lt;name&gt;/current" (role current, A). Current is never in bulk data: one extra hub command (about 1 to 3 ms).
     */
    public static void motor(String name, Object motor, boolean current) {
        if (off() || name == null || motor == null) return;
        KineticMotors.publish(name, motor, current);
    }

    /** Removes a camera registered with {@link #camera(String, String)}; false if none had that name. */
    public static boolean removeCamera(String name) {
        try {
            return core().removeCamera(name);
        } catch (Throwable t) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ inputs

    private static Topic input(String name, String type, String kind, Object def) {
        TopicStore s = store();
        Topic t = s.get(name);
        if (t != null && t.writable() && kind.equals(t.kind()) && type.equals(t.type())) return t;
        return s.define(name, type, kind, true, null, def);
    }

    /** A number the dashboard can edit; returns the current value (def until changed). */
    public static double number(String name, double def) {
        if (off()) return def;
        try {
            Topic t = store().get(name);
            if (t == null || !t.writable() || !"number".equals(t.kind()) || !Topic.DOUBLE.equals(t.type())) {
                t = input(name, Topic.DOUBLE, "number", Double.valueOf(def)); // boxes only when defining
            }
            Object v = t.value();
            return v instanceof Double ? (Double) v : def;
        } catch (Throwable e) {
            failOnce("number", name, e);
            return def;
        }
    }

    /**
     * A number the dashboard can edit within a range: {@code meta.min}, {@code meta.max}, and {@code meta.step} are sent
     * with it, the robot refuses a set outside {@code [min, max]} ("Shooter/kP must be between 0 and 2, not 3"), and the
     * value returned is clamped to the range (NaN returns def). Use NaN for an open end. Invalid arguments (min &gt; max,
     * infinite bounds, a negative or non-finite step) are logged once and the plain {@link #number(String, double)} is
     * used instead.
     */
    public static double number(String name, double def, double min, double max, double step) {
        if (off()) return def;
        if (name == null) return def;
        if (Double.isInfinite(min) || Double.isInfinite(max) || (!Double.isNaN(min) && !Double.isNaN(max) && min > max)
                || Double.isInfinite(step) || step < 0) {
            logOnce("number-range:" + name, "error", "Kinetic.number(" + name + "): invalid range (min " + min + ", max "
                    + max + ", step " + step + "); the range is ignored");
            return number(name, def);
        }
        return topic(name).min(min).max(max).step(step).number(def);
    }

    /** An on/off switch the dashboard can flip. */
    public static boolean toggle(String name, boolean def) {
        if (off()) return def;
        try {
            Topic t = input(name, Topic.BOOLEAN, "toggle", def);
            Object v = t.value();
            return v instanceof Boolean ? (Boolean) v : def;
        } catch (Throwable e) {
            failOnce("toggle", name, e);
            return def;
        }
    }

    /** A text field the dashboard can edit. */
    public static String text(String name, String def) {
        if (off()) return def;
        try {
            Topic t = input(name, Topic.STRING, "text", def == null ? "" : def);
            Object v = t.value();
            return v instanceof String ? (String) v : def;
        } catch (Throwable e) {
            failOnce("text", name, e);
            return def;
        }
    }

    /** A drop-down chooser (like FRC's SendableChooser); returns the selected option. */
    public static String chooser(String name, String[] options, String def) {
        if (off()) return def;
        try {
            return chooserImpl(name, options == null ? NO_STRINGS : options, def, true);
        } catch (Throwable e) {
            failOnce("chooser", name, e);
            return def;
        }
    }

    /**
     * copy: opts belongs to the caller (copied only when the topic is defined, so an unchanged chooser called every loop
     * allocates nothing); false for a private array.
     */
    private static String chooserImpl(String name, String[] opts, String def, boolean copy) {
        String d = def != null ? def : (opts.length > 0 ? opts[0] : "");
        Topic t = store().get(name);
        boolean ok = t != null && t.writable() && "chooser".equals(t.kind()) && Topic.STRING.equals(t.type());
        if (ok) {
            Map<String, Object> m = t.meta();
            Object cur = m == null ? null : m.get("options");
            ok = cur == opts || (cur instanceof String[] && Arrays.equals((String[]) cur, opts));
        }
        if (!ok) {
            String[] o = copy && opts.length > 0 ? opts.clone() : opts;
            t = store().define(name, Topic.STRING, "chooser", true, Json.obj("options", o, "default", d), d);
        }
        Object v = t.value();
        return v instanceof String ? (String) v : d;
    }

    private static final class EnumInfo {
        final Object[] constants;
        final String[] names;

        EnumInfo(Class<?> c) {
            constants = c.getEnumConstants();
            names = new String[constants.length];
            for (int i = 0; i < constants.length; i++) names[i] = ((Enum<?>) constants[i]).name();
        }
    }

    /**
     * A drop-down of an enum's constants (by {@code name()}); returns the selected constant, or def when nothing valid is
     * selected. The option list is built once per enum class. def null returns null (logged once).
     */
    @SuppressWarnings("unchecked")
    public static <E extends Enum<E>> E chooser(String name, E def) {
        if (def == null) {
            logOnce("chooser-null:" + name, "error", "Kinetic.chooser(" + name + ", null): pass a default constant");
            return null;
        }
        if (off()) return def;
        try {
            Class<E> cls = def.getDeclaringClass();
            EnumInfo info = ENUMS.get(cls);
            if (info == null) {
                info = new EnumInfo(cls);
                ENUMS.putIfAbsent(cls, info);
            }
            String sel = chooserImpl(name, info.names, def.name(), false);
            for (int i = 0; i < info.names.length; i++) {
                if (info.names[i].equals(sel)) return (E) info.constants[i];
            }
            return def;
        } catch (Throwable e) {
            failOnce("chooser", name, e);
            return def;
        }
    }

    /** True once per dashboard press (the topic is reset to false when this returns true). */
    public static boolean button(String name) {
        if (off()) return false;
        try {
            Topic t = input(name, Topic.BOOLEAN, "button", Boolean.FALSE);
            return store().consumeButton(t);
        } catch (Throwable e) {
            failOnce("button", name, e);
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ match

    /**
     * The match-wide alliance: "red", "blue", or "" while none is known (role {@link KineticRoles#MATCH_ALLIANCE}).
     * The dashboard's alliance chip writes it while no OpMode runs; see {@link #alliance()}.
     */
    public static final String ALLIANCE_TOPIC = "Match/Alliance";
    /**
     * The drive mode the robot code uses: "field" or "robot" (role {@link KineticRoles#DRIVE_MODE}); see
     * {@link #driveMode()}. Its meta names the request topic ({@code request}) and, once {@link #driveHeading(double)}
     * runs, the Reset heading button ({@code reset}).
     */
    public static final String DRIVE_MODE_TOPIC = "Drive/Mode";
    /** The dashboard's drive mode request: "field" or "robot", cleared to "" once {@link #driveMode()} applies it. */
    public static final String DRIVE_MODE_REQUEST_TOPIC = "Drive/Mode request";
    /** The dashboard's Reset heading button (defined by {@link #driveHeading(double)}). */
    public static final String RESET_HEADING_TOPIC = "Drive/Reset heading";

    /** How the team's TeleOp drives: field-centric (the stick is relative to the field) or robot-centric. */
    public enum DriveMode {
        FIELD("field"), ROBOT("robot");

        private final String wire;

        DriveMode(String wire) {
            this.wire = wire;
        }

        /** "field" or "robot": the value of {@link #DRIVE_MODE_TOPIC}. */
        public String wire() {
            return wire;
        }

        /** FIELD or ROBOT for "field" or "robot" (any case, spaces trimmed); null for anything else. */
        public static DriveMode parse(String s) {
            if (s == null) return null;
            String t = s.trim();
            if (t.equalsIgnoreCase("field")) return FIELD;
            if (t.equalsIgnoreCase("robot")) return ROBOT;
            return null;
        }
    }

    private static final Object MATCH_LOCK = new Object();
    private static final Map<String, Object> ALLIANCE_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.MATCH_ALLIANCE, KineticRoles.META_LABEL, "Alliance"));
    private static final Map<String, Object> MODE_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.DRIVE_MODE, KineticRoles.META_LABEL, "Drive mode",
                    "request", DRIVE_MODE_REQUEST_TOPIC));
    private static final Map<String, Object> MODE_META_RESET = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.DRIVE_MODE, KineticRoles.META_LABEL, "Drive mode",
                    "request", DRIVE_MODE_REQUEST_TOPIC, "reset", RESET_HEADING_TOPIC));
    private static final Map<String, Object> REQUEST_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_LABEL, "Drive mode request"));

    // all guarded by MATCH_LOCK (the volatile ones are also read without it in competition mode)
    private static volatile String matchAlliance; // "red", "blue", or null
    private static long allianceSetsSeen = -1; // the dashboard set count of ALLIANCE_TOPIC last handled
    private static volatile DriveMode chosenMode; // null until the dashboard, setDriveMode, or toggleDriveMode picks one
    private static volatile DriveMode lastMode; // the mode driveMode last returned (null = never called)
    private static boolean headingUsed; // driveHeading was called: the Reset heading button exists
    private static boolean resetPending; // resetHeading() or the dashboard's button, applied by the next driveHeading
    private static boolean hasReset;
    private static double resetHeadingRad;
    private static long resetRun = Long.MIN_VALUE; // the OpMode transition count when the reset was taken
    private static boolean resetInInit;

    /** "red" or "blue" (the same String constants every time), or null. */
    private static String normAlliance(Object a) {
        if (!(a instanceof String)) return null;
        String s = ((String) a).trim();
        if (s.equalsIgnoreCase("red")) return "red";
        if (s.equalsIgnoreCase("blue")) return "blue";
        return null;
    }

    private static boolean opModeRunning() {
        return "RUNNING".equals(core().opModeState());
    }

    /**
     * Handles the dashboard's alliance edits on the broadcaster thread too, so an edit made while no OpMode runs is taken
     * then, even when robot code first reads {@link #alliance()} after START (and one made while an OpMode runs is
     * refused at once).
     */
    static final Runnable ALLIANCE_HOOK = new Runnable() {
        @Override
        public void run() {
            if (!off() && store().get(ALLIANCE_TOPIC) != null) alliance(); // never defines the topic itself
        }
    };

    /** The match topic, defined on first use (so the dashboard can write it only once robot code reads it). */
    private static Topic allianceTopic() {
        Topic t = store().get(ALLIANCE_TOPIC);
        if (t != null && t.writable() && Topic.STRING.equals(t.type()) && t.meta() == ALLIANCE_META) return t;
        String a = matchAlliance;
        t = store().define(ALLIANCE_TOPIC, Topic.STRING, "text", true, ALLIANCE_META, a == null ? "" : a);
        core().addCycleHook(ALLIANCE_HOOK);
        return t;
    }

    /**
     * The match-wide alliance, "red" or "blue", or null while none is known. It lasts for the robot app's session, so
     * the alliance picked for AUTO is still there in TeleOp. Set it from robot code with {@link #setAlliance(String)}
     * (a gamepad picker in INIT, for example) or from the dashboard's alliance chip, which writes
     * {@link #ALLIANCE_TOPIC} while no OpMode runs: a change sent while an OpMode runs is refused and the topic goes
     * back to the current alliance. {@code KineticAuto} reads it (after its own {@code setAlliance} and
     * {@code Options.alliance}), and {@link #driveHeading(double)} uses it for field-centric "forward". In competition
     * mode only robot code sets it. No allocation.
     */
    public static String alliance() {
        if (off()) return matchAlliance;
        try {
            synchronized (MATCH_LOCK) {
                Topic t = allianceTopic();
                long sets = t.dashboardSetCount();
                if (sets != allianceSetsSeen) {
                    boolean first = allianceSetsSeen < 0;
                    allianceSetsSeen = sets;
                    String asked = normAlliance(t.value());
                    if (!first || sets > 0) {
                        if (opModeRunning()) {
                            logOnce("alliance-running", "warn",
                                    "The alliance cannot change while an OpMode runs; stop it or change it in INIT");
                        } else if (asked != null) {
                            matchAlliance = asked;
                        }
                    }
                }
                String a = matchAlliance;
                String want = a == null ? "" : a;
                if (!want.equals(t.value())) store().setValue(t, want, KineticCore.now());
                return a;
            }
        } catch (Throwable e) {
            failOnce("alliance", ALLIANCE_TOPIC, e);
            return matchAlliance;
        }
    }

    /**
     * Sets the match-wide alliance from robot code: "red" or "blue" in any case; null (or anything else) = not known.
     * Robot code may set it at any time (a gamepad picker in INIT, for example); only the dashboard is locked out while an
     * OpMode runs. Works in competition mode too (nothing is published then).
     */
    public static void setAlliance(String alliance) {
        String n = normAlliance(alliance);
        synchronized (MATCH_LOCK) {
            matchAlliance = n;
            if (off()) return;
            try {
                Topic t = allianceTopic();
                allianceSetsSeen = t.dashboardSetCount(); // robot code wins over an edit it did not read yet
                String want = n == null ? "" : n;
                if (!want.equals(t.value())) store().setValue(t, want, KineticCore.now());
            } catch (Throwable e) {
                failOnce("setAlliance", ALLIANCE_TOPIC, e);
            }
        }
    }

    /** {@link #driveMode(DriveMode)} with robot-centric as the default. */
    public static DriveMode driveMode() {
        return driveMode(DriveMode.ROBOT);
    }

    /**
     * The drive mode for the team's TeleOp: {@code def} until the dashboard's Drive mode card,
     * {@link #setDriveMode(DriveMode)}, or {@link #toggleDriveMode()} picks one; a pick lasts for the robot app's
     * session. Call it every loop: it applies the dashboard's request ({@link #DRIVE_MODE_REQUEST_TOPIC}) and publishes
     * the mode it returns on {@link #DRIVE_MODE_TOPIC}, so the dashboard always shows the mode the robot really uses.
     * Team code still does the driving; see {@link #driveHeading(double)}. In competition mode the dashboard is off and
     * only robot code switches the mode (a gamepad button). No allocation.
     *
     * <pre>
     *   if (gamepad1.back) Kinetic.resetHeading();
     *   double h = Kinetic.driveHeading(imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS));
     *   double x = -gamepad1.left_stick_y, y = -gamepad1.left_stick_x;
     *   if (Kinetic.driveMode(Kinetic.DriveMode.FIELD) == Kinetic.DriveMode.FIELD) {
     *       double c = Math.cos(-h), s = Math.sin(-h);
     *       double fx = x * c - y * s;
     *       y = x * s + y * c;
     *       x = fx;
     *   }
     * </pre>
     */
    public static DriveMode driveMode(DriveMode def) {
        if (def == null) def = DriveMode.ROBOT;
        if (off()) {
            DriveMode c = chosenMode;
            DriveMode cur = c != null ? c : def;
            lastMode = cur; // toggleDriveMode switches from the mode in use, in competition mode too
            return cur;
        }
        try {
            synchronized (MATCH_LOCK) {
                Topic req = store().get(DRIVE_MODE_REQUEST_TOPIC);
                if (req == null || !req.writable() || !Topic.STRING.equals(req.type())) {
                    req = store().define(DRIVE_MODE_REQUEST_TOPIC, Topic.STRING, "text", true, REQUEST_META, "");
                }
                Object rv = req.value();
                if (rv instanceof String && !((String) rv).isEmpty()) {
                    DriveMode m = DriveMode.parse((String) rv);
                    if (m != null) chosenMode = m;
                    else logOnce("drive-mode-request", "warn", "Drive mode request '" + rv + "' is not field or robot");
                    store().setValue(req, "", KineticCore.now());
                }
                DriveMode c = chosenMode;
                DriveMode cur = c != null ? c : def;
                lastMode = cur;
                publishMode(cur);
                return cur;
            }
        } catch (Throwable e) {
            failOnce("driveMode", DRIVE_MODE_TOPIC, e);
            DriveMode c = chosenMode;
            return c != null ? c : def;
        }
    }

    /** Picks the drive mode from robot code (a gamepad toggle, for example); null is ignored. Lasts for the session. */
    public static void setDriveMode(DriveMode mode) {
        if (mode == null) return;
        synchronized (MATCH_LOCK) {
            chosenMode = mode;
            lastMode = mode;
            if (off()) return;
            try {
                publishMode(mode);
            } catch (Throwable e) {
                failOnce("setDriveMode", DRIVE_MODE_TOPIC, e);
            }
        }
    }

    /** Switches between field-centric and robot-centric (from the mode in use) and returns the new mode. */
    public static DriveMode toggleDriveMode() {
        DriveMode cur;
        synchronized (MATCH_LOCK) {
            DriveMode c = chosenMode;
            cur = c != null ? c : (lastMode != null ? lastMode : DriveMode.ROBOT);
        }
        DriveMode next = cur == DriveMode.FIELD ? DriveMode.ROBOT : DriveMode.FIELD;
        setDriveMode(next);
        return next;
    }

    /** Caller holds MATCH_LOCK and checked off(). */
    private static void publishMode(DriveMode m) {
        Map<String, Object> meta = headingUsed ? MODE_META_RESET : MODE_META;
        Topic t = store().get(DRIVE_MODE_TOPIC);
        if (t == null || t.writable() || !Topic.STRING.equals(t.type()) || t.meta() != meta) {
            t = store().define(DRIVE_MODE_TOPIC, Topic.STRING, null, false, meta, m.wire());
        }
        if (!m.wire().equals(t.value())) store().setValue(t, m.wire(), KineticCore.now());
    }

    /**
     * Resets the field-centric heading from robot code (a gamepad button): the next {@link #driveHeading(double)} takes
     * the robot's heading at that moment as "forward". The dashboard's Reset heading button does the same.
     */
    public static void resetHeading() {
        synchronized (MATCH_LOCK) {
            resetPending = true;
        }
    }

    /** How many OpMode transitions the core has published (one per INIT, START, and STOP); -1 when unknown. */
    private static long opModeTransitions() {
        Topic t = store().get("Robot/OpModeState");
        return t == null ? -1 : t.writeCount();
    }

    /**
     * The robot's heading relative to field "forward", in radians (-pi to pi), for field-centric driving: rotate the
     * driver's stick by minus this value (see {@link #driveMode(DriveMode)}). Pass the heading the robot code drives
     * with, in radians, counter-clockwise.
     *
     * <p>"Forward" is the heading at the last reset ({@link #resetHeading()} or the dashboard's Reset heading button)
     * during this OpMode. Before a reset it is away from the team's alliance wall when {@link #alliance()} is known,
     * for a heading in the field frame ({@link #fieldFrame()}: 0 for red and pi for blue in the Pedro frame, pi/2 for
     * red and -pi/2 for blue in the FTC frame), as a pose carried over from AUTO is; else heading 0. A heading that is
     * not in the field frame (an IMU yaw zeroed when the OpMode starts) should be reset once at the start. A reset ends
     * with the OpMode. The first call defines the dashboard's Reset heading button. Works in competition mode (only robot
     * code resets then). No allocation.
     */
    public static double driveHeading(double headingRad) {
        if (Double.isNaN(headingRad) || Double.isInfinite(headingRad)) return 0;
        try {
            synchronized (MATCH_LOCK) {
                boolean live = !off();
                if (live) {
                    if (!headingUsed) {
                        headingUsed = true;
                        DriveMode m = lastMode;
                        if (m != null) publishMode(m);
                    }
                    Topic b = input(RESET_HEADING_TOPIC, Topic.BOOLEAN, "button", Boolean.FALSE);
                    if (store().consumeButton(b)) resetPending = true;
                }
                long run = opModeTransitions();
                boolean init = "INIT".equals(core().opModeState());
                if (hasReset && run != resetRun && !(resetInInit && run == resetRun + 1 && !init)) hasReset = false;
                if (resetPending) {
                    resetPending = false;
                    hasReset = true;
                    resetHeadingRad = headingRad;
                    resetRun = run;
                    resetInInit = init;
                }
                double fwd = hasReset ? resetHeadingRad : allianceForward(live ? alliance() : matchAlliance);
                return Units.wrapRadians(headingRad - fwd);
            }
        } catch (Throwable e) {
            failOnce("driveHeading", RESET_HEADING_TOPIC, e);
            return Units.wrapRadians(headingRad);
        }
    }

    /** The field heading that points away from an alliance's wall in the field frame; 0 for no alliance. */
    static double allianceForward(String alliance) {
        if (alliance == null) return 0;
        boolean red = "red".equals(alliance);
        if ("ftc".equals(fieldFrame)) return red ? Math.PI / 2 : -Math.PI / 2;
        return red ? 0 : Math.PI;
    }

    /** Forgets the match alliance, the drive mode, and the heading reset (tests). */
    static void resetMatchForTests() {
        synchronized (MATCH_LOCK) {
            matchAlliance = null;
            allianceSetsSeen = -1;
            chosenMode = null;
            lastMode = null;
            headingUsed = false;
            resetPending = false;
            hasReset = false;
            resetHeadingRad = 0;
            resetRun = Long.MIN_VALUE;
            resetInInit = false;
        }
    }

    // ------------------------------------------------------------------------------------------------ tuning

    /**
     * Four live gains under "&lt;name&gt;/" ({@code kP}, {@code kI}, {@code kD}, {@code kF}): writable numbers with role
     * gain, {@code meta.group = name}, and {@code meta.gain}, so the app's PID and flywheel tuners list them. The defaults
     * are used only when the topics are created; later calls for the same name return the cached handle. Values are
     * session-only: for values that survive a restart, use static fields with {@link #tunables(Class[])} and
     * {@code @KineticTunable(role = KineticRoles.GAIN)}.
     *
     * <pre>
     *   KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1);
     *   if (pid.changed()) controller.setPIDF(pid.p(), pid.i(), pid.d(), pid.f());
     * </pre>
     */
    public static KineticPidf pidf(String name, double kP, double kI, double kD, double kF) {
        String key = name == null ? "" : name;
        KineticPidf p = PIDFS.get(key);
        if (p == null) {
            KineticPidf n = new KineticPidf(name, kP, kI, kD, kF);
            p = PIDFS.putIfAbsent(key, n);
            if (p == null) {
                p = n;
                p.publish(); // the app lists the gains before the first p() call
            }
        }
        return p;
    }

    /**
     * Seven live volt gains under "&lt;name&gt;/" ({@code kP}, {@code kI}, {@code kD}, {@code kS}, {@code kV},
     * {@code kA}, {@code kG}): writable numbers with role gain, {@code meta.group = name}, and {@code meta.gain}, so the
     * app's tuners and Mechanisms page edit them. Returns {@code defaults} itself, bound to those topics (a copy when it
     * is already bound to another name; a new zero set when null); the topics start at its current values. Cached per
     * name: later calls return the first object and ignore their defaults. App edits are copied in by
     * {@link KineticGains#poll()}, or by {@link KineticMechanismControl#update} once the object is given to
     * {@link KineticMechanismControl#useGains(KineticGains)}. Values are session-only; for values that survive a restart,
     * keep the gains in {@code @KineticTunable(role = KineticRoles.GAIN)} static fields and call
     * {@link KineticGains#set} every loop. In competition mode the topics are not created and edits are not copied in;
     * the gains still work. Do not use the same name for {@link #pidf} (both publish "&lt;name&gt;/kP").
     *
     * <pre>
     *   KineticGains armGains = Kinetic.gains("Arm", new KineticGains().pid(0.04, 0, 0.001).feedforward(0.18, 0.021, 0, 0.95));
     *   arm.useGains(armGains);   // a KineticMechanismControl; its update() copies app edits in
     * </pre>
     */
    public static KineticGains gains(String name, KineticGains defaults) {
        if (name == null) return defaults != null ? defaults : new KineticGains();
        KineticGains g = GAINS.get(name);
        if (g == null) {
            KineticGains n = defaults == null ? new KineticGains() : defaults.bound() ? defaults.copy() : defaults;
            g = GAINS.putIfAbsent(name, n);
            if (g == null) {
                g = n;
                try {
                    g.bind(name);
                } catch (Throwable t) {
                    failOnce("gains", name, t);
                }
            }
        }
        return g;
    }

    private static final class TunableState {
        final KineticTopic handle;
        long seen;

        TunableState(KineticTopic h) {
            handle = h;
        }
    }

    /**
     * A writable number whose value the robot code owns: call it every loop. When the app set a new value since the last
     * call, {@code setter.set(v)} runs ON THE CALLING THREAD and v is returned; otherwise {@code getter.get()} is read,
     * published when it changed, and returned. No callback ever runs on a network thread. A getter or setter that throws
     * is logged once. Lambdas are fine: {@code Kinetic.tunable("Arm/kP", () -> pid.kP, v -> pid.kP = v)}.
     */
    public static double tunable(String name, KineticDoubleGetter getter, KineticDoubleSetter setter) {
        return tunableImpl(name, getter, setter, Double.NaN, Double.NaN, Double.NaN, false);
    }

    /** Same as {@link #tunable(String, KineticDoubleGetter, KineticDoubleSetter)} with a range the robot enforces. */
    public static double tunable(String name, KineticDoubleGetter getter, KineticDoubleSetter setter, double min,
            double max, double step) {
        return tunableImpl(name, getter, setter, min, max, step, true);
    }

    private static double read(String name, KineticDoubleGetter getter) {
        if (getter == null) return Double.NaN;
        try {
            return getter.get();
        } catch (Throwable t) {
            failOnce("tunable.get", name, t);
            return Double.NaN;
        }
    }

    private static double tunableImpl(String name, KineticDoubleGetter getter, KineticDoubleSetter setter, double min,
            double max, double step, boolean ranged) {
        if (off() || name == null) return read(name, getter);
        try {
            TunableState st = TUNABLE_STATES.get(name);
            if (st == null) {
                TunableState n = new TunableState(topic(name));
                st = TUNABLE_STATES.putIfAbsent(name, n);
                if (st == null) st = n;
            }
            KineticTopic h = st.handle;
            if (ranged) h.min(min).max(max).step(step);
            double g = read(name, getter);
            Topic t = h.numberTopic(g);
            synchronized (st) {
                long seq = t.dashboardSetCount();
                if (seq != st.seen) {
                    st.seen = seq;
                    Object v = t.value();
                    double nv = h.clamp(v instanceof Double ? ((Double) v).doubleValue() : g, g);
                    if (setter != null) {
                        try {
                            setter.set(nv);
                        } catch (Throwable e) {
                            failOnce("tunable.set", name, e);
                        }
                    }
                    return nv;
                }
            }
            store().setDouble(t, g, KineticCore.now());
            return g;
        } catch (Throwable e) {
            failOnce("tunable", name, e);
            return read(name, getter);
        }
    }

    /**
     * Locks (false) or unlocks (true) live tuning: while locked, the app's set, tune, save, and revert commands are
     * refused with "Live tuning is locked by the robot code" (inputs keep returning their current values). Published as
     * the read-only topic "Kinetic/LiveTuning". Default true.
     */
    public static void liveTuning(boolean enabled) {
        try {
            core().setLiveTuning(enabled);
        } catch (Throwable t) {
            failOnce("liveTuning", "", t);
        }
    }

    /** False while robot code locked live tuning with {@link #liveTuning(boolean)}. */
    public static boolean isLiveTuning() {
        return core().liveTuning();
    }

    // ------------------------------------------------------------------------------------------------ tunables

    /**
     * Registers classes (and their nested classes) for live tuning; saved overrides are applied now. Fields may carry
     * {@link KineticTunable} (label, units, a range the robot enforces, step, description, role, whileRunning). Works in
     * competition mode too (registration and saved values are local files).
     */
    public static void tunables(Class<?>... classes) {
        try {
            core().tunables().register(classes);
        } catch (Throwable e) {
            failOnce("tunables", "", e);
        }
    }

    public static void addTunableListener(final com.kinetic.TunableListener l) {
        if (l == null) return;
        core().addTunableListener(new Tunables.Listener() {
            @Override
            public void onChanged(String id, Object value) {
                l.onTunableChanged(id, value);
            }
        });
    }

    // tunableField, static fields
    /**
     * Registers one static field for live tuning as {@code <group>.<field name>}, for a field outside the classes given
     * to {@link #tunables(Class[])} (a private field works too). A field whose type is a plain class (a
     * {@code PARAMS}-style object) is walked as the nested group {@code <group>.<field name>}, its public non-final
     * fields up to three levels deep. A field registered twice (here and by a class walk, say) is registered once, under
     * its first name. Saved overrides apply now. Call it once at init; it works in competition mode too and never
     * throws (a problem is logged once).
     *
     * <pre>Kinetic.tunableField("Arm", ArmConstants.class.getDeclaredField("kP"));</pre>
     *
     * @param group the group shown in the app (null or empty: the field's class name)
     * @param field a static field
     */
    public static void tunableField(String group, java.lang.reflect.Field field) {
        try {
            core().tunables().registerField(group, null, field, null, Tunables.SOURCE_KINETIC);
        } catch (Throwable t) {
            failOnce("tunableField", group == null ? "" : group, t);
        }
    }

    // tunableField, a field on an object
    /**
     * Registers one field of {@code owner} for live tuning as {@code <group>.<field name>}: the app reads and writes
     * that field on that object. A static field ignores {@code owner}. Call it again with a new object under the same
     * group (the next OpMode's subsystem, say) and the tunable moves to the new object, with any saved value applied to
     * it. Otherwise the same as {@link #tunableField(String, java.lang.reflect.Field)}.
     *
     * <pre>Kinetic.tunableField("Lift", lift, Lift.class.getField("kG"));</pre>
     *
     * @param group the group shown in the app (null or empty: the field's class name)
     * @param owner the object that holds the field
     * @param field a field of {@code owner}'s class
     */
    public static void tunableField(String group, Object owner, java.lang.reflect.Field field) {
        try {
            core().tunables().registerField(group, null, field, owner, Tunables.SOURCE_KINETIC);
        } catch (Throwable t) {
            failOnce("tunableField", group == null ? "" : group, t);
        }
    }

    // tunablesFromAnnotations, FTC Dashboard @Config classes
    /**
     * Adds the fields of every FTC Dashboard {@code @Config} class in the app as tunables, so values a team already
     * tunes in FTC Dashboard show in Kinetic too, without registering each class. The search runs once per app
     * process, on a background thread (never the loop), and reads only the app's own classes; calling this again does
     * nothing. It matches the annotation {@code com.acmerobotics.dashboard.config.Config} by name, so Kinetic never
     * needs FTC Dashboard to build. Each class is read the way FTC Dashboard reads it: the group is the
     * {@code @Config} value or the class's simple name, its public static non-final fields become tunables, and a
     * field whose type is a plain class is walked as a nested group. A field of a type Kinetic cannot tune yet is
     * skipped with one warning. A class that also has {@code @Disabled} is skipped. Panels' {@code @Configurable}
     * classes are not searched here. A field already registered (by {@link #tunables(Class[])} or
     * {@link #tunableField(String, java.lang.reflect.Field)}) keeps its first name, and each new field records that it
     * came from FTC Dashboard (source {@code ftcDashboard}). Saved overrides apply as each field is added. FTC
     * Dashboard and Kinetic can both change the same value and the last change wins, so tune in one tool at a time.
     *
     * <p>Call it once at init (an OpMode's {@code init}, say). It works in competition mode too and never throws. On
     * the simulator nothing is listed, so register those classes with {@link #tunables(Class[])} instead.
     *
     * <p>Not yet hub-tested: how the app's classes are listed on Robot Controller SDK 11 and 12 is still to be
     * confirmed on a Control Hub. If the listing fails, one warning is logged and nothing is added.
     *
     * <pre>Kinetic.tunablesFromAnnotations();</pre>
     */
    public static void tunablesFromAnnotations() {
        try {
            core().tunables().scanAnnotationsAsync();
        } catch (Throwable t) {
            failOnce("tunablesFromAnnotations", "", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ status and power

    /** One line of robot status for the app's status bar: topic "Robot/Status" (role status). The level is unchanged. */
    public static void status(String text) {
        if (off()) return;
        try {
            topic("Robot/Status").role(KineticRoles.STATUS).put(text);
            if (store().get("Robot/StatusLevel") == null) {
                topic("Robot/StatusLevel").role(KineticRoles.STATUS_LEVEL).put("info");
            }
        } catch (Throwable t) {
            failOnce("status", "Robot/Status", t);
        }
    }

    /**
     * Status with a level that colors the app's status bar: "Robot/Status" plus "Robot/StatusLevel" (role statusLevel),
     * one of ok, info, warn, or error ("warning" → warn, "err"/"fail" → error, "good"/"success" → ok, anything else →
     * info).
     */
    public static void status(String level, String text) {
        if (off()) return;
        try {
            topic("Robot/StatusLevel").role(KineticRoles.STATUS_LEVEL).put(statusLevel(level));
            topic("Robot/Status").role(KineticRoles.STATUS).put(text);
        } catch (Throwable t) {
            failOnce("status", "Robot/Status", t);
        }
    }

    static String statusLevel(String level) {
        if (level == null) return "info";
        if (level.regionMatches(true, 0, "ok", 0, 2) || level.regionMatches(true, 0, "good", 0, 4)
                || level.regionMatches(true, 0, "success", 0, 7)) {
            return "ok";
        }
        if (level.regionMatches(true, 0, "warn", 0, 4)) return "warn";
        if (level.regionMatches(true, 0, "err", 0, 3) || level.regionMatches(true, 0, "fail", 0, 4)) return "error";
        return "info";
    }

    /**
     * Battery voltage: topic "Robot/Battery" (role batteryVolts, units V), read by the app's connection bar, status bar,
     * Test Day page, and battery widgets. On a Control Hub Kinetic already publishes the hub's voltage once a second; it
     * pauses that while robot code called this in the last 3 s, so the two never fight.
     */
    public static void battery(double volts) {
        if (off()) return;
        try {
            core().noteBatteryFromCode();
            topic("Robot/Battery").role(KineticRoles.BATTERY_VOLTS).units("V").put(volts);
        } catch (Throwable t) {
            failOnce("battery", "Robot/Battery", t);
        }
    }

    /**
     * Call once per OpMode loop for an exact loop time: topics "Robot/LoopMs" (mean, role loopTime), "Robot/LoopMsP95",
     * "Robot/LoopMsMax" (ms), and "Robot/LoopHz", published once a second while the OpMode is in INIT or running.
     * Optional: without it Kinetic times {@code telemetry.update()}, which is right only when the OpMode calls it once per
     * loop. While robot code calls this, the telemetry timing is ignored (and resumes 3 s after the last call). While
     * robot code puts "Robot/LoopMs" itself, Kinetic leaves that topic (and its role) to robot code and still publishes
     * the other three; it takes "Robot/LoopMs" back about 3 s after robot code stops putting it. Cheap enough for every
     * loop: no allocation except the once-a-second publish.
     */
    public static void loop() {
        if (off()) return;
        try {
            core().loopTick(System.nanoTime(), com.kinetic.core.LoopTimer.SOURCE_CODE);
        } catch (Throwable t) {
            failOnce("loop", "Robot/LoopMs", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ logs and misc

    public static void log(String msg) {
        core().log("info", "robot", msg);
    }

    /** level: debug, info, warn, or error. src: a short tag shown in the dashboard log. */
    public static void log(String level, String src, String msg) {
        core().log(level, src, msg);
    }

    /** Same as {@code log("info", src, msg)}. */
    public static void info(String src, String msg) {
        core().log("info", src, msg);
    }

    /** Same as {@code log("warn", src, msg)}. */
    public static void warn(String src, String msg) {
        core().log("warn", src, msg);
    }

    /** Same as {@code log("error", src, msg)}. */
    public static void error(String src, String msg) {
        core().log("error", src, msg);
    }

    /** Shows a toast notification on the dashboard (level = color: info, warn, or error). */
    public static void notify(String level, String title, String body) {
        core().log(level, "notify", (title == null ? "" : title) + "\n" + (body == null ? "" : body));
    }

    /** Switches the dashboard to the tab with this name (case-insensitive). */
    public static void selectTab(String tabName) {
        core().log("info", "selectTab", tabName == null ? "" : tabName);
    }

    // ---- recording marks (Kinetic.mark)

    /**
     * Marks this moment in the app's recordings and live graphs: a log message with source {@code mark}, which the app
     * draws as a labeled tick of kind "Robot mark" on the Logs page graphs and the live tuning graphs. Use it for events
     * the robot code knows about and the app cannot see, such as a game piece taken in, a state machine step, or a path
     * segment starting. Keep the label short (the graphs show about 32 characters).
     *
     * <pre>
     *   if (pieceJustTakenIn) Kinetic.mark("Piece in");
     *   Kinetic.mark("Shoot from the far zone");
     * </pre>
     *
     * Call it on events, not every loop: each call is one log line. In competition mode it does nothing (nothing is
     * logged or sent, and nothing is allocated).
     *
     * @param label the text shown next to the mark (null is sent as an empty label)
     */
    public static void mark(String label) {
        if (off()) return;
        core().log("info", "mark", label == null ? "" : label);
    }

    public static boolean isDashboardConnected() {
        try {
            return core().isDashboardConnected();
        } catch (Throwable t) {
            return false;
        }
    }

    /** Registers an MJPEG camera; it is proxied at /camera/&lt;lowercase name&gt; on the Kinetic port. */
    public static void camera(String name, String upstreamMjpegUrl) {
        try {
            core().camera(name, upstreamMjpegUrl);
        } catch (Throwable e) {
            failOnce("camera", name, e);
        }
    }

    // ------------------------------------------------------------------------------------------------ test settings

    // Kinetic.tuning: the team's output cap and requireHold
    /**
     * Settings for Kinetic's own tests (the Drive Tuning and Mechanism Tuning OpModes, the Device Tester) and for
     * {@link KineticTestGuard}. Set them once in an {@code @OnCreateEventLoop} method, so they apply before Kinetic's
     * tuning OpModes run (a static block or the INIT of your own OpMode runs only when that OpMode does):
     *
     * <pre>
     *   &#64;OnCreateEventLoop
     *   public static void register(Context context, FtcEventLoop eventLoop) {
     *       Kinetic.tuning.maxPower(0.8);       // no Kinetic test drives a motor above 0.8
     *       Kinetic.tuning.requireHold(true);   // every powered test runs only while the button is held in the app
     *   }
     * </pre>
     */
    public static final Tuning tuning = new Tuning();

    /** The type of {@link Kinetic#tuning}. Thread-safe; both settings also apply while competition mode is on. */
    public static final class Tuning {
        /**
         * The output cap when your code sets none (the tuning OpModes show "Output cap 0.6 (Kinetic default)"). The
         * flywheel and roller Max speed test is exempt from it: it spins in place and runs up to its mentor power.
         */
        public static final double DEFAULT_MAX_POWER = TuneLimits.KINETIC_DEFAULT_MAX_POWER;
        /** The lowest and highest output cap {@link #maxPower(double)} accepts. */
        public static final double MIN_MAX_POWER = TuneLimits.TEAM_MAX_MIN, MAX_MAX_POWER = TuneLimits.TEAM_MAX_MAX;

        Tuning() {
        }

        /**
         * Your robot's output cap for every Kinetic test: no test drives a motor above it, whatever the app asks (each
         * test's own cap can only be lower). Accepts 0.1 to 1.0; a value outside that range is clamped into it (a
         * warning goes to the robot log), and NaN is ignored. Without this call the cap is {@link #DEFAULT_MAX_POWER},
         * except for the flywheel and roller Max speed test, which runs up to its mentor power; a cap you set here
         * applies to every test, Max speed included. {@link KineticTestGuard} uses the same cap.
         */
        public Tuning maxPower(double max) {
            try {
                if (Double.isNaN(max)) {
                    logOnce("tuning.maxPower.nan", "warn", "Kinetic.tuning.maxPower(NaN) was ignored.");
                    return this;
                }
                double v = TuneLimits.setTeamMax(max);
                if (v != max) {
                    logOnce("tuning.maxPower.range", "warn", "Kinetic.tuning.maxPower takes 0.1 to 1.0, so "
                            + max + " was set as " + v + ".");
                }
            } catch (Throwable t) {
                failOnce("tuning.maxPower", "", t);
            }
            return this;
        }

        /**
         * The output cap in effect: the value from {@link #maxPower(double)}, or {@link #DEFAULT_MAX_POWER} (which the
         * Max speed test is exempt from).
         */
        public double maxPower() {
            return TuneLimits.teamMax();
        }

        /**
         * True: every powered Kinetic test runs only while the person holds the button in the app (no countdown
         * start), and the robot refuses a test the app starts any other way, including every powered test from an app
         * too old to say how it started one. The app reads it when it connects.
         */
        public Tuning requireHold(boolean on) {
            try {
                core().setSoloRequireHold(on);
            } catch (Throwable t) {
                failOnce("tuning.requireHold", "", t);
            }
            return this;
        }

        /** The value from {@link #requireHold(boolean)} (false by default). */
        public boolean requireHold() {
            return core().soloRequireHold();
        }

        /** The tuning OpModes' INIT line: "Output cap 0.8", or "Output cap 0.6 (Kinetic default)" with no call. */
        public String outputCapLine() {
            return TuneLimits.outputCapLine();
        }
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    /**
     * Turns competition mode on or off from robot code. On: a running Kinetic server tells the app, then stops within a
     * quarter second, and every Kinetic call becomes a no-op (inputs return their defaults). {@code competitionMode(false)}
     * clears only the code's own request: the flag file ({@code /sdcard/FIRST/kinetic.competition}) or the app's command
     * keep it on until the file is deleted (Driver Station OpMode "Kinetic Competition Mode", or
     * {@code adb shell rm /sdcard/FIRST/kinetic.competition}). When nothing asks for it any more, the server starts again.
     *
     * <p>Why: FTC Competition Manual rules R704 and R904 allow only the Driver Station on the robot's network during
     * matches, and no third-party telemetry.
     */
    public static void competitionMode(boolean on) {
        try {
            core().setCompetitionVote(KineticCore.VOTE_CODE, on);
        } catch (Throwable t) {
            failOnce("competitionMode", "", t);
        }
    }

    /** True while competition mode is on, from any source (code, flag file, or the app). */
    public static boolean isCompetitionMode() {
        return off();
    }

    /**
     * True while the laptop gamepad is turned on for this gamepad (1 or 2) and its values arrive. For code that checks
     * whether a gamepad is connected: {@code gamepad1.getGamepadId()} is only about the Driver Station's gamepad, so it
     * says {@code ID_UNASSOCIATED} when only the laptop drives. False soon after the laptop gamepad is turned off or its
     * connection is lost (0.5 s), and always in competition mode. It stays true while a Driver Station gamepad in use
     * overrides the laptop's.
     */
    public static boolean laptopGamepadActive(int gamepad) {
        try {
            return core().laptopGamepadActive(gamepad);
        } catch (Throwable t) {
            failOnce("laptopGamepadActive", "", t);
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ units

    /**
     * Unit helpers. Kinetic's wire units for anything drawn on the field are inches and radians; the builders convert
     * from the team's units ({@link KineticOdometry#inMeters()}, {@link KineticVision#inMillimeters()}, ...).
     */
    public static final class Units {
        public static final double IN_PER_M = 39.37007874015748;
        public static final double IN_PER_CM = 0.3937007874015748;
        public static final double IN_PER_MM = 0.03937007874015748;
        public static final double IN_PER_FT = 12.0;

        private Units() {
        }

        public static double metersToInches(double m) {
            return m * IN_PER_M;
        }

        public static double millimetersToInches(double mm) {
            return mm * IN_PER_MM;
        }

        public static double inchesToMeters(double in) {
            return in / IN_PER_M;
        }

        /** Same as Math.toRadians, for symmetry. */
        public static double degreesToRadians(double deg) {
            return Math.toRadians(deg);
        }

        public static double radiansToDegrees(double rad) {
            return Math.toDegrees(rad);
        }

        /** An angle wrapped to (-pi, pi]. NaN and infinities stay NaN. */
        public static double wrapRadians(double rad) {
            if (Double.isNaN(rad) || Double.isInfinite(rad)) return Double.NaN;
            double a = rad % (2 * Math.PI);
            if (a <= -Math.PI) a += 2 * Math.PI;
            else if (a > Math.PI) a -= 2 * Math.PI;
            return a;
        }
    }
}
