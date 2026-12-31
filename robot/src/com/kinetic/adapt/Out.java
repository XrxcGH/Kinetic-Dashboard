// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The adapters' publishing side (package-private): named topic slots with fixed metadata ({@code role}, {@code group},
 * {@code units}, {@code frame}, {@code relative}) and grouped leaves for one odometry source or one camera.
 *
 * <p>Wire shapes mirror the {@code KineticOdometry} and {@code KineticVision} builders: odometry publishes
 * {@code Field/<name>} (kind {@code pose}), {@code <name>/Velocity} (role {@code chassisSpeeds}) and
 * {@code <name>/HeadingDeg} (role {@code heading}); vision publishes {@code <name>/valid}, {@code tx}, {@code ty},
 * {@code ta}, {@code tags}, {@code tagCount}, {@code tagId}, {@code rangeIn}, {@code bearingDeg}, {@code yawDeg},
 * {@code latencyMs}, {@code fps}, {@code status}, and {@code Field/<name>} (role {@code visionPose}).
 *
 * <p>Cost: a slot caches its {@link Topic}; a write compares with the current value under the topic's lock and boxes
 * (or copies an array) only when the value changed, so an unchanged value allocates nothing. Groups are cached per
 * name in a {@link ConcurrentHashMap} (one lookup, no allocation). Thread safety: the slot and group maps are
 * thread-safe; a group's scratch arrays and per-source state belong to the one thread that drives that source.
 */
final class Out {
    private Out() {
    }

    static final String FIELD_PREFIX = "Field/";

    static TopicStore store() {
        return KineticCore.get().topics();
    }

    /** An immutable meta map from key/value pairs, skipping null values (built at configuration time only). */
    static Map<String, Object> meta(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            if (kv[i + 1] != null) m.put(String.valueOf(kv[i]), kv[i + 1]);
        }
        return Collections.unmodifiableMap(m);
    }

    // ------------------------------------------------------------------------------------------------ one topic

    /** One read-only topic with fixed type, kind, and metadata. */
    static final class Slot {
        final String name;
        final String type;
        final String kind;
        private volatile Map<String, Object> meta;
        private volatile Topic topic;
        /** The meta instance the store kept at the last define (define keeps the old instance when equal). */
        private volatile Map<String, Object> metaSeen;
        /** The meta this slot asked for at the last define (a {@link #meta(Map)} change forces one define). */
        private volatile Map<String, Object> metaWanted;

        Slot(String name, String type, String kind, Map<String, Object> meta) {
            this.name = name;
            this.type = type;
            this.kind = kind;
            this.meta = meta;
        }

        /** Replaces the metadata (re-announced once at the next write when it differs). */
        void meta(Map<String, Object> m) {
            if (m != meta) meta = m;
        }

        Map<String, Object> meta() {
            return meta;
        }

        /** The cached topic, defined again when it was removed, retyped, or its metadata changed. */
        Topic topic() {
            TopicStore s = store();
            Topic t = topic;
            Map<String, Object> m = meta;
            if (t != null && s.get(name) == t && t.meta() == metaSeen && m == metaWanted
                    && type.equals(t.type()) && kind.equals(t.kind()) && !t.writable()) {
                return t;
            }
            t = s.define(name, type, kind, false, m, null);
            topic = t;
            metaWanted = m;
            metaSeen = t.meta();
            return t;
        }

        void put(double v) {
            try {
                Topic t = topic();
                Object cur = t.value();
                if (cur instanceof Double && Double.doubleToLongBits((Double) cur) == Double.doubleToLongBits(v)) return;
                store().setValue(t, v, KineticCore.now());
            } catch (Throwable e) {
                Reflect.fail("Kinetic adapter put(" + name + ")", e);
            }
        }

        void put(boolean v) {
            try {
                store().setValue(topic(), v, KineticCore.now());
            } catch (Throwable e) {
                Reflect.fail("Kinetic adapter put(" + name + ")", e);
            }
        }

        void put(String v) {
            try {
                store().setValue(topic(), v == null ? "" : v, KineticCore.now());
            } catch (Throwable e) {
                Reflect.fail("Kinetic adapter put(" + name + ")", e);
            }
        }

        /** Publishes the first {@code n} entries of {@code src}; copies only when they differ from the current value. */
        void put(double[] src, int n) {
            try {
                Topic t = topic();
                Object cur = t.value();
                if (cur instanceof double[] && same((double[]) cur, src, n)) return;
                double[] copy = new double[n];
                System.arraycopy(src, 0, copy, 0, n);
                store().setValue(t, copy, KineticCore.now());
            } catch (Throwable e) {
                Reflect.fail("Kinetic adapter put(" + name + ")", e);
            }
        }

        private static boolean same(double[] cur, double[] src, int n) {
            if (cur.length != n) return false;
            for (int i = 0; i < n; i++) {
                if (Double.doubleToLongBits(cur[i]) != Double.doubleToLongBits(src[i])) return false;
            }
            return true;
        }
    }

    static Slot doubleSlot(String name, Map<String, Object> meta) {
        return new Slot(name, Topic.DOUBLE, "value", meta);
    }

    static Slot boolSlot(String name, Map<String, Object> meta) {
        return new Slot(name, Topic.BOOLEAN, "value", meta);
    }

    static Slot stringSlot(String name, Map<String, Object> meta) {
        return new Slot(name, Topic.STRING, "value", meta);
    }

    static Slot arraySlot(String name, String kind, Map<String, Object> meta) {
        return new Slot(name, Topic.DOUBLE_ARR, kind, meta);
    }

    // ------------------------------------------------------------------------------------------------ odometry group

    /**
     * One pose source ({@code Kinetic.odometry(name)} wire shape): {@code Field/<name>}, {@code <name>/Velocity},
     * {@code <name>/HeadingDeg}, and an optional {@code <name>/Status}. Also holds the per-source state some adapters
     * keep (the last Pedro path, the OTOS buffers and units).
     */
    static final class Odom {
        final String name;
        private final Slot velocity;
        private final Slot heading;
        private Slot status;
        private Slot pose;
        private String poseFrame;
        /** "Field/" + name, built once. */
        private final String poseName;
        /** The team-frame pose topic and the meta instance last seen with {@code group = name} (skips the check). */
        private Topic groupedTopic;
        private Map<String, Object> groupedMeta;
        private final double[] scratch = new double[4];

        private final Map<String, Object> fieldVel;
        private final Map<String, Object> robotVel;

        // adapter state (one thread per source)
        Object lastPath;
        Object[] otosBuffers;
        Class<?> otosBufferType;
        double otosInchesPer = Double.NaN;
        double otosRadiansPer = Double.NaN;

        Odom(String name) {
            this.name = name;
            poseName = FIELD_PREFIX + name;
            fieldVel = meta("role", KineticRoles.CHASSIS_SPEEDS, "group", name, "units", "in/s, in/s, rad/s",
                    "relative", "field");
            robotVel = meta("role", KineticRoles.CHASSIS_SPEEDS, "group", name, "units", "in/s, in/s, rad/s",
                    "relative", "robot");
            velocity = arraySlot(name + "/Velocity", "value", fieldVel);
            heading = doubleSlot(name + "/HeadingDeg", meta("role", KineticRoles.HEADING, "group", name,
                    "units", "deg"));
        }

        /**
         * Publishes the pose (inches, radians) as {@code Field/<name>} with {@code meta.group = name} (as
         * {@code KineticOdometry} does, so the app ranks it as the odometry pose of the group that owns
         * {@code <name>/HeadingDeg} and {@code <name>/Velocity}). {@code frame} null = the team's
         * {@code Kinetic.setFieldFrame} (published through {@link Kinetic#pose}, so {@code setRobotSize} applies too;
         * the group is added to that topic's meta once and kept by later frame or size changes). A frame that differs
         * from the team's is set as this topic's own {@code meta.frame}. {@code tags} &lt; 0 = a 3-element pose. Also
         * publishes {@code <name>/HeadingDeg} when {@code publishHeading}.
         */
        void pose(double x, double y, double h, int tags, String frame, boolean publishHeading) {
            if (Double.isNaN(x) || Double.isNaN(y) || Double.isNaN(h)) return;
            String teamFrame = Kinetic.fieldFrame();
            if (frame == null || frame.equals(teamFrame)) {
                if (tags < 0) Kinetic.pose(name, x, y, h);
                else Kinetic.pose(name, x, y, h, tags);
                groupTeamFramePose();
            } else {
                if (pose == null || !frame.equals(poseFrame)) {
                    pose = arraySlot(poseName, "pose", meta("frame", frame, "group", name));
                    poseFrame = frame;
                }
                scratch[0] = x;
                scratch[1] = y;
                scratch[2] = h;
                scratch[3] = tags;
                pose.put(scratch, tags < 0 ? 3 : 4);
            }
            if (publishHeading) heading.put(Math.toDegrees(h));
        }

        /**
         * Adds {@code meta.group = name} to the topic {@link Kinetic#pose} wrote (other keys kept). Kinetic's field meta
         * updates ({@code setFieldFrame}, {@code setRobotSize}, a topic frame) replace only {@code frame} and
         * {@code robot}, so the group stays. Per loop: one map lookup and two reference compares; the meta is copied
         * only when the topic was (re)defined without the group. Does nothing when no topic exists (competition mode).
         */
        private void groupTeamFramePose() {
            try {
                TopicStore s = store();
                Topic t = s.get(poseName);
                if (t == null) return;
                Map<String, Object> m = t.meta();
                if (t == groupedTopic && m == groupedMeta) return;
                if (m == null || !name.equals(m.get("group"))) {
                    Map<String, Object> next = m == null ? new LinkedHashMap<String, Object>()
                            : new LinkedHashMap<String, Object>(m);
                    next.put("group", name);
                    t = s.define(poseName, t.type(), t.kind(), t.writable(), Collections.unmodifiableMap(next), null);
                    m = t.meta();
                }
                groupedTopic = t;
                groupedMeta = m;
            } catch (Throwable e) {
                Reflect.fail("Kinetic adapter pose group(" + name + ")", e);
            }
        }

        /** Publishes {@code [vx, vy, omega]} (in/s, rad/s); {@code fieldRelative} sets {@code meta.relative}. */
        void velocity(double vx, double vy, double omega, boolean fieldRelative) {
            if (Double.isNaN(vx) && Double.isNaN(vy)) return;
            velocity.meta(fieldRelative ? fieldVel : robotVel);
            scratch[0] = vx;
            scratch[1] = vy;
            scratch[2] = omega;
            velocity.put(scratch, 3);
        }

        /** Publishes {@code <name>/Status} (for example the Pinpoint's device status). */
        void status(String s) {
            if (s == null) return;
            if (status == null) status = stringSlot(name + "/Status", meta("group", name));
            status.put(s);
        }
    }

    private static final ConcurrentHashMap<String, Odom> ODOMS = new ConcurrentHashMap<String, Odom>();

    /** The odometry group for {@code name}, cached (one map lookup after the first call). */
    static Odom odom(String name) {
        Odom o = ODOMS.get(name);
        if (o == null) {
            Odom n = new Odom(name);
            o = ODOMS.putIfAbsent(name, n);
            if (o == null) o = n;
        }
        return o;
    }

    // ------------------------------------------------------------------------------------------------ vision group

    /** One camera ({@code Kinetic.vision(name)} wire shape). Also counts frames for {@code fps}. */
    static final class Vision {
        final String name;
        final Slot valid, tx, ty, ta, tags, tagCount, tagId, rangeIn, bearingDeg, yawDeg, latencyMs, fps, status;
        private final Slot robotPose, headingAgeMs, headingNotTaken;
        private boolean headingSent;
        private final double[] pose = new double[4];
        /** Reused tag-id buffer; grows only when more tags are in view than ever before. */
        double[] ids = new double[8];

        // fps: distinct frame stamps per window
        private long lastStamp = Long.MIN_VALUE;
        private long windowStartNs;
        private int frames;
        private double fpsValue = Double.NaN;

        Vision(String name) {
            this.name = name;
            valid = boolSlot(name + "/valid", meta("role", KineticRoles.VISION_VALID, "group", name));
            tx = doubleSlot(name + "/tx", meta("role", KineticRoles.TX, "group", name, "units", "deg"));
            ty = doubleSlot(name + "/ty", meta("role", KineticRoles.TY, "group", name, "units", "deg"));
            ta = doubleSlot(name + "/ta", meta("role", KineticRoles.TA, "group", name, "units", "%"));
            tags = arraySlot(name + "/tags", "value", meta("role", KineticRoles.TAG_IDS, "group", name));
            tagCount = doubleSlot(name + "/tagCount", meta("role", KineticRoles.TAG_COUNT, "group", name));
            tagId = doubleSlot(name + "/tagId", meta("role", KineticRoles.TAG_ID, "group", name));
            rangeIn = doubleSlot(name + "/rangeIn", meta("role", KineticRoles.TARGET_RANGE, "group", name,
                    "units", "in"));
            bearingDeg = doubleSlot(name + "/bearingDeg", meta("role", KineticRoles.BEARING, "group", name,
                    "units", "deg"));
            yawDeg = doubleSlot(name + "/yawDeg", meta("role", KineticRoles.TAG_YAW, "group", name, "units", "deg"));
            latencyMs = doubleSlot(name + "/latencyMs", meta("role", KineticRoles.LATENCY_MS, "group", name,
                    "units", "ms"));
            fps = doubleSlot(name + "/fps", meta("role", KineticRoles.FPS, "group", name, "units", "Hz"));
            status = stringSlot(name + "/status", meta("role", KineticRoles.VISION_STATUS, "group", name));
            headingAgeMs = doubleSlot(name + "/headingAgeMs", meta("group", name, "units", "ms"));
            headingNotTaken = boolSlot(name + "/headingNotTaken", meta("group", name));
            robotPose = arraySlot(FIELD_PREFIX + name, "pose",
                    meta("role", KineticRoles.VISION_POSE, "group", name, "frame", "ftc"));
        }

        /** Publishes the first {@code n} ids of {@link #ids} and the count {@code count}. */
        void tags(int n, int count) {
            tags.put(ids, n);
            tagCount.put(count);
        }

        /** The age of the heading for MegaTag 2: no topic before the first heading, and NaN while none is sent. */
        void headingAge(double ms, boolean notTaken) {
            if (Double.isNaN(ms) && !headingSent) return;
            headingSent = true;
            headingAgeMs.put(ms);
            headingNotTaken.put(notTaken);
        }

        /** Grows {@link #ids} to hold at least {@code n} entries (rare). */
        void ensureIds(int n) {
            if (ids.length < n) ids = new double[Math.max(n, ids.length * 2)];
        }

        /** Robot pose from this camera (inches, radians, FTC frame) as {@code Field/<name>} with role visionPose. */
        void robotPose(double x, double y, double h, int tagsInView) {
            if (Double.isNaN(x) || Double.isNaN(y) || Double.isNaN(h)) return;
            pose[0] = x;
            pose[1] = y;
            pose[2] = h;
            pose[3] = tagsInView;
            robotPose.put(pose, 4);
        }

        /**
         * Counts one frame stamp (a new value = a new frame) and returns frames per second over the last window of
         * at least one second; NaN until the first window completes.
         */
        double frame(long stamp, long nowNs) {
            if (windowStartNs == 0) windowStartNs = nowNs;
            if (stamp != lastStamp) {
                lastStamp = stamp;
                frames++;
            }
            long el = nowNs - windowStartNs;
            if (el >= 1_000_000_000L) {
                fpsValue = frames * 1e9 / el;
                frames = 0;
                windowStartNs = nowNs;
            }
            return fpsValue;
        }
    }

    private static final ConcurrentHashMap<String, Vision> VISIONS = new ConcurrentHashMap<String, Vision>();

    /** The vision group for {@code name}, cached. */
    static Vision vision(String name) {
        Vision v = VISIONS.get(name);
        if (v == null) {
            Vision n = new Vision(name);
            v = VISIONS.putIfAbsent(name, n);
            if (v == null) v = n;
        }
        return v;
    }

    /** Drops every cached group (tests only: a test that removes topics starts from fresh groups). */
    static void resetForTests() {
        ODOMS.clear();
        VISIONS.clear();
        MOTORS.clear();
        PATHS.clear();
    }

    // ------------------------------------------------------------------------------------------------ motors

    /** {@code <name>/power}, {@code position}, {@code velocity}, {@code current} (lowercase, like the hardware monitor). */
    static final class Motor {
        final Slot power, position, servoPosition, velocity, current;

        Motor(String name) {
            power = doubleSlot(name + "/power", meta("role", KineticRoles.OUTPUT, "group", name, "units", "power"));
            position = doubleSlot(name + "/position", meta("role", KineticRoles.POSITION, "group", name,
                    "units", "ticks"));
            servoPosition = doubleSlot(name + "/position", meta("role", KineticRoles.POSITION, "group", name,
                    "units", "0..1"));
            velocity = doubleSlot(name + "/velocity", meta("role", KineticRoles.VELOCITY, "group", name,
                    "units", "ticks/s"));
            current = doubleSlot(name + "/current", meta("role", KineticRoles.CURRENT, "group", name, "units", "A"));
        }
    }

    private static final ConcurrentHashMap<String, Motor> MOTORS = new ConcurrentHashMap<String, Motor>();

    static Motor motor(String name) {
        Motor m = MOTORS.get(name);
        if (m == null) {
            Motor n = new Motor(name);
            m = MOTORS.putIfAbsent(name, n);
            if (m == null) m = n;
        }
        return m;
    }

    // ------------------------------------------------------------------------------------------------ paths

    private static final ConcurrentHashMap<String, Slot[]> PATHS = new ConcurrentHashMap<String, Slot[]>();

    /**
     * Publishes a path {@code Field/<name>} = [x0, y0, x1, y1, ...] (inches) in {@code frame}: through
     * {@link Kinetic#path} when the frame is the team's (or null), else with this topic's own {@code meta.frame}.
     * Called only when the path changes, so the copy here is not per loop.
     */
    static void path(String name, double[] xy, int n, String frame) {
        String teamFrame = Kinetic.fieldFrame();
        if (frame == null || frame.equals(teamFrame)) {
            double[] copy = new double[n];
            System.arraycopy(xy, 0, copy, 0, n);
            Kinetic.path(name, copy);
            return;
        }
        Slot[] holder = PATHS.get(name);
        if (holder == null) {
            Slot[] h = new Slot[1];
            holder = PATHS.putIfAbsent(name, h);
            if (holder == null) holder = h;
        }
        Slot s = holder[0];
        if (s == null || !frame.equals(s.meta().get("frame"))) {
            s = arraySlot(FIELD_PREFIX + name, "path", meta("frame", frame));
            holder[0] = s;
        }
        s.put(xy, n);
    }
}
