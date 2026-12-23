// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.KineticRoles;
import com.kinetic.adapt.AdapterShapes.Triple;
import com.kinetic.adapt.DashboardAdapter.PacketAccess;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterShapes.HEADING;
import static com.kinetic.adapt.AdapterShapes.X;
import static com.kinetic.adapt.AdapterShapes.Y;
import static com.kinetic.adapt.AdapterShapes.nameOr;
import static com.kinetic.adapt.AdapterShapes.pose;
import static com.kinetic.adapt.AdapterShapes.publicNumberField;

/** Road Runner: poses, velocities, and the keys of its {@code FollowTrajectoryAction} packet. */
final class RoadRunnerAdapter {
    private RoadRunnerAdapter() {
    }

    /** How a Road Runner object yields a pose (decided once per class). */
    private static final class RrAccess {
        static final int NONE = 0, POSE2D = 1, XYH = 2, VIA_METHOD = 3, VIA_FIELD = 4;
        final int mode;
        // POSE2D: position (Vector2d) and heading (Rotation2d), by field or getter
        final Field position, heading;
        final Method getPosition, getHeading;
        // XYH (Road Runner 0.5 Pose2d): getX(), getY(), getHeading() returning double
        final Triple xyh;
        // VIA_METHOD: getPose() / getPoseEstimate(); VIA_FIELD: localizer / pose
        final Method via;
        final Field viaField;
        final String key;

        RrAccess(Class<?> c) {
            key = "Kinetic.roadRunner: " + c.getName();
            Field pf = Reflect.field(c, "position");
            Field hf = Reflect.field(c, "heading");
            if (pf != null && !pf.getType().isPrimitive() && hf != null && !hf.getType().isPrimitive()) {
                mode = POSE2D;
                position = pf;
                heading = hf;
                getPosition = null;
                getHeading = null;
                xyh = null;
                via = null;
                viaField = null;
                return;
            }
            Method gp = Reflect.method(c, "getPosition", 0);
            Method gh = Reflect.method(c, "getHeading", 0);
            position = null;
            heading = null;
            if (gp != null && gh != null && !gp.getReturnType().isPrimitive() && !gh.getReturnType().isPrimitive()
                    && gh.getReturnType() != Double.class) {
                mode = POSE2D;
                getPosition = gp;
                getHeading = gh;
                xyh = null;
                via = null;
                viaField = null;
                return;
            }
            getPosition = null;
            getHeading = null;
            Method gx = Reflect.method(c, "getX", 0);
            if (gx != null && gh != null && Reflect.method(c, "getY", 0) != null
                    && (gh.getReturnType() == double.class || gh.getReturnType() == Double.class)) {
                mode = XYH;
                xyh = new Triple(c, key, X, Y, HEADING);
                via = null;
                viaField = null;
                return;
            }
            xyh = null;
            Method v = Reflect.method(c, 0, "getPose", "getPoseEstimate");
            if (v != null && !v.getReturnType().isPrimitive()) {
                mode = VIA_METHOD;
                via = v;
                viaField = null;
                return;
            }
            via = null;
            Field vf = Reflect.field(c, "localizer");
            if (vf == null || vf.getType().isPrimitive()) vf = Reflect.field(c, "pose");
            if (vf != null && !vf.getType().isPrimitive()) {
                mode = VIA_FIELD;
                viaField = vf;
                return;
            }
            viaField = null;
            mode = NONE;
        }
    }

    private static final ConcurrentHashMap<Class<?>, RrAccess> RR = new ConcurrentHashMap<Class<?>, RrAccess>();

    private static RrAccess rr(Class<?> c) {
        RrAccess a = RR.get(c);
        if (a == null) {
            a = new RrAccess(c);
            RR.putIfAbsent(c, a);
        }
        return a;
    }

    /** Rotation2d: fields {@code real}/{@code imag} (heading = atan2(imag, real)), else {@code toDouble()}. */
    private static final class RotAccess {
        final Field real, imag;
        final Method toDouble, getReal, getImag;
        final String key;

        RotAccess(Class<?> c) {
            key = "Kinetic.roadRunner: " + c.getName();
            real = publicNumberField(c, new String[]{"real"});
            imag = publicNumberField(c, new String[]{"imag"});
            toDouble = Reflect.method(c, "toDouble", 0);
            getReal = Reflect.method(c, "getReal", 0);
            getImag = Reflect.method(c, "getImag", 0);
        }

        double radians(Object r) {
            if (r instanceof Number) return ((Number) r).doubleValue();
            if (real != null && imag != null) {
                return Math.atan2(Reflect.getDouble(r, imag, key), Reflect.getDouble(r, real, key));
            }
            if (toDouble != null) return Reflect.invokeDouble(r, toDouble, key);
            if (getReal != null && getImag != null) {
                return Math.atan2(Reflect.invokeDouble(r, getImag, key), Reflect.invokeDouble(r, getReal, key));
            }
            return Double.NaN;
        }
    }

    private static final ConcurrentHashMap<Class<?>, RotAccess> ROTS = new ConcurrentHashMap<Class<?>, RotAccess>();

    private static RotAccess rot(Class<?> c) {
        RotAccess a = ROTS.get(c);
        if (a == null) {
            a = new RotAccess(c);
            ROTS.putIfAbsent(c, a);
        }
        return a;
    }

    /** PoseVelocity2d: {@code linearVel} (Vector2d) and {@code angVel}, by field or getter. */
    private static final class RrVelAccess {
        final Field linear, ang;
        final Method getLinear, getAng;
        final Triple xyh;
        final String key;

        RrVelAccess(Class<?> c) {
            key = "Kinetic.roadRunner: " + c.getName();
            Field lf = Reflect.field(c, "linearVel");
            linear = lf != null && !lf.getType().isPrimitive() ? lf : null;
            ang = publicNumberField(c, new String[]{"angVel"});
            getLinear = linear != null ? null : Reflect.method(c, "getLinearVel", 0);
            getAng = ang != null ? null : Reflect.method(c, "getAngVel", 0);
            // Road Runner 0.5: a Pose2d velocity with getX(), getY(), getHeading()
            xyh = linear == null && getLinear == null ? new Triple(c, key, X, Y, HEADING) : null;
        }
    }

    private static final ConcurrentHashMap<Class<?>, RrVelAccess> RR_VELS = new ConcurrentHashMap<Class<?>, RrVelAccess>();

    /** See {@link KineticAdapters#roadRunner(Object, Object, String)}. */
    static void publish(Object poseSource, Object poseVelocity, String poseName) {
        if (Reflect.off()) return;
        try {
            if (poseSource == null) {
                Reflect.note("roadRunner:null", "Kinetic.roadRunner: the pose source is null; nothing published");
                return;
            }
            Out.Odom o = Out.odom(nameOr(poseName, "Robot"));
            Object p = poseSource;
            for (int depth = 0; depth < 4 && p != null; depth++) {
                RrAccess a = rr(p.getClass());
                if (a.mode == RrAccess.POSE2D) {
                    Object pos = a.position != null ? Reflect.get(p, a.position, a.key)
                            : Reflect.invoke(p, a.getPosition, Reflect.NO_ARGS, a.key);
                    Object hd = a.heading != null ? Reflect.get(p, a.heading, a.key)
                            : Reflect.invoke(p, a.getHeading, Reflect.NO_ARGS, a.key);
                    if (pos == null || hd == null) return;
                    Triple v = pose(pos.getClass());
                    o.pose(v.x(pos), v.y(pos), rot(hd.getClass()).radians(hd), -1, "ftc", true);
                    break;
                } else if (a.mode == RrAccess.XYH) {
                    o.pose(a.xyh.x(p), a.xyh.y(p), a.xyh.h(p), -1, "ftc", true);
                    break;
                } else if (a.mode == RrAccess.VIA_METHOD) {
                    p = Reflect.invoke(p, a.via, Reflect.NO_ARGS, a.key);
                } else if (a.mode == RrAccess.VIA_FIELD) {
                    p = Reflect.get(p, a.viaField, a.key);
                } else {
                    Reflect.note(a.key, a.key + " is not a Pose2d and has no getPose(), localizer, or pose; nothing published");
                    return;
                }
            }
            if (poseVelocity != null) publishRrVelocity(o, poseVelocity);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.roadRunner", t);
        }
    }

    private static void publishRrVelocity(Out.Odom o, Object vel) {
        Class<?> c = vel.getClass();
        RrVelAccess a = RR_VELS.get(c);
        if (a == null) {
            a = new RrVelAccess(c);
            RR_VELS.putIfAbsent(c, a);
        }
        if (a.xyh != null) {
            if (a.xyh.hasXY()) o.velocity(a.xyh.x(vel), a.xyh.y(vel), a.xyh.h(vel), false);
            else Reflect.note(a.key, a.key + " has no linearVel or getX(); velocity not published");
            return;
        }
        Object lin = a.linear != null ? Reflect.get(vel, a.linear, a.key)
                : Reflect.invoke(vel, a.getLinear, Reflect.NO_ARGS, a.key);
        double w = a.ang != null ? Reflect.getDouble(vel, a.ang, a.key) : Reflect.invokeDouble(vel, a.getAng, a.key);
        if (lin == null) return;
        Triple t = pose(lin.getClass());
        o.velocity(t.x(lin), t.y(lin), w, false);
    }

    /** The keys Road Runner 1.0's quickstart {@code FollowTrajectoryAction} puts into its packet each loop. */
    static final String RR_X = "x", RR_Y = "y", RR_HEADING_DEG = "heading (deg)", RR_X_ERROR = "xError",
            RR_Y_ERROR = "yError", RR_HEADING_ERROR_DEG = "headingError (deg)";

    /** One prefix's Road Runner topics and reused value buffers. */
    private static final class RrKeys {
        final Out.Slot pose, error, target;
        final double[] p = new double[3], e = new double[3], t = new double[3];

        RrKeys(String group) {
            pose = Out.arraySlot(Out.FIELD_PREFIX + group + "/Pose", "pose", Out.meta("frame", "ftc", "group", group));
            error = Out.arraySlot(group + "/Error", "value", Out.meta("role", KineticRoles.POSE_ERROR,
                    "group", group, "units", "in, in, rad", "relative", "robot"));
            target = Out.arraySlot(Out.FIELD_PREFIX + group + "/Target", "pose", Out.meta("role",
                    KineticRoles.TARGET_POSE, "group", group, "frame", "ftc"));
        }
    }

    /** Road Runner topics by the prefix as passed (null = ""): one lookup, no allocation per call. */
    static final ConcurrentHashMap<String, RrKeys> RR_KEYS = new ConcurrentHashMap<String, RrKeys>();

    /** See {@link KineticAdapters#roadRunnerPacket(Object, String)}. */
    static void publishPacket(Object telemetryPacket, String prefix) {
        if (Reflect.off()) return;
        try {
            if (telemetryPacket == null) {
                Reflect.note("rrPacket:null", "Kinetic.roadRunnerPacket: the packet is null; nothing published");
                return;
            }
            Class<?> c = telemetryPacket.getClass();
            PacketAccess a = DashboardAdapter.PACKETS.get(c);
            if (a == null) {
                a = new PacketAccess(c);
                DashboardAdapter.PACKETS.putIfAbsent(c, a);
            }
            Object data = a.data != null ? Reflect.get(telemetryPacket, a.data, a.key)
                    : Reflect.invoke(telemetryPacket, a.getData, Reflect.NO_ARGS, a.key);
            if (data instanceof Map) roadRunnerKeys((Map<?, ?>) data, prefix);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.roadRunnerPacket", t);
        }
    }

    /**
     * The Road Runner key mapping of {@link KineticAdapters#roadRunnerPacket(Object, String)} on a packet's data map,
     * shared with {@code ftcDashboardPacket}. Never throws.
     */
    static void roadRunnerKeys(Map<?, ?> data, String prefix) {
        try {
            double x = rrNum(data.get(RR_X)), y = rrNum(data.get(RR_Y)), hDeg = rrNum(data.get(RR_HEADING_DEG));
            if (!finite(x) || !finite(y) || !finite(hDeg)) return;
            String px = prefix == null ? "" : prefix;
            RrKeys k = RR_KEYS.get(px);
            if (k == null) {
                String g = px.endsWith("/") ? px.substring(0, px.length() - 1) : px;
                RrKeys n = new RrKeys(g.isEmpty() ? "Dash" : g);
                k = RR_KEYS.putIfAbsent(px, n);
                if (k == null) k = n;
            }
            double h = Math.toRadians(hDeg);
            k.p[0] = x;
            k.p[1] = y;
            k.p[2] = h;
            k.pose.put(k.p, 3);

            double ex = rrNum(data.get(RR_X_ERROR)), ey = rrNum(data.get(RR_Y_ERROR));
            double ehDeg = rrNum(data.get(RR_HEADING_ERROR_DEG));
            if (!finite(ex) || !finite(ey) || !finite(ehDeg)) return;
            double eh = Math.toRadians(ehDeg);
            k.e[0] = ex;
            k.e[1] = ey;
            k.e[2] = eh;
            k.error.put(k.e, 3);
            rrTarget(x, y, h, ex, ey, eh, k.t);
            k.target.put(k.t, 3);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.roadRunnerPacket", t);
        }
    }

    /**
     * The target pose from Road Runner's error ({@code error = target.minusExp(pose) = pose.inverse() * target}, the
     * target in the robot's frame): {@code target = pose * error}. The heading is wrapped to (-pi, pi].
     */
    static void rrTarget(double x, double y, double h, double ex, double ey, double eh, double[] out) {
        double c = Math.cos(h), s = Math.sin(h);
        out[0] = x + c * ex - s * ey;
        out[1] = y + s * ex + c * ey;
        double th = h + eh;
        th = Math.IEEEremainder(th, 2 * Math.PI);
        if (th <= -Math.PI) th += 2 * Math.PI;
        out[2] = th;
    }

    /** A packet value as a number: a Number as is, text through {@code parseNumber}, anything else NaN. */
    private static double rrNum(Object v) {
        if (v instanceof Number) return ((Number) v).doubleValue();
        if (v instanceof String) return DashboardAdapter.parseNumber((String) v);
        return Double.NaN;
    }

    private static boolean finite(double d) {
        return !Double.isNaN(d) && !Double.isInfinite(d);
    }
}
