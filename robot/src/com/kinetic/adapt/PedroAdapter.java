// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.KineticRoles;
import com.kinetic.adapt.AdapterShapes.Triple;

import java.lang.reflect.Method;
import java.util.concurrent.ConcurrentHashMap;

import static com.kinetic.adapt.AdapterShapes.NO_METHOD;
import static com.kinetic.adapt.AdapterShapes.nameOr;
import static com.kinetic.adapt.AdapterShapes.pose;
import static com.kinetic.adapt.AdapterShapes.velocity;

/** Pedro Pathing: the follower's pose, velocity, current path, and target pose. */
final class PedroAdapter {
    private PedroAdapter() {
    }

    /** Points sampled along a Pedro path (t = 0 .. 1) when the current path changes. */
    static final int PATH_SAMPLES = 33;

    /** Members of one Follower class. Pedro 3: pose(), velocity(), currentPath(); Pedro 1/2: getPose(), ... */
    private static final class PedroAccess {
        final Method pose, velocity, angularVelocity, path;
        /** The target pose: Pedro 3 {@code closestPose()}, Pedro 1/2 {@code getClosestPose()} (a Pose or a PathPoint). */
        final Method target;
        /** Pedro 2 {@code getClosestPointHeadingGoal()}: the heading the follower drives to at the closest point. */
        final Method targetHeading;
        final String key;

        PedroAccess(Class<?> c) {
            key = "Kinetic.pedro: " + c.getName();
            pose = Reflect.method(c, 0, "pose", "getPose");
            velocity = Reflect.method(c, 0, "velocity", "getVelocity");
            angularVelocity = Reflect.method(c, "getAngularVelocity", 0);
            path = Reflect.method(c, 0, "currentPath", "getCurrentPath");
            Method t = Reflect.method(c, 0, PEDRO_TARGET);
            target = t != null && !t.getReturnType().isPrimitive() ? t : null;
            Method th = Reflect.method(c, 0, PEDRO_TARGET_HEADING);
            targetHeading = th != null && th.getReturnType() == double.class ? th : null;
            if (pose == null) Reflect.note(key, key + " has no pose() or getPose(); nothing published");
            else if (target == null) {
                Reflect.note(key + ":target", key + " has no closestPose() or getClosestPose(); the target pose is not"
                        + " published");
            }
        }
    }

    /** Follower members probed in order for the target pose: Pedro 3, then Pedro 1.x and 2.x. */
    private static final String[] PEDRO_TARGET = {"closestPose", "getClosestPose"};
    /** Follower members probed for the heading goal at the closest point (Pedro 2.x). */
    private static final String[] PEDRO_TARGET_HEADING = {"getClosestPointHeadingGoal"};
    /** Inner pose of a closest-point object without x and y (Pedro 2.x {@code PathPoint.getPose()}); NO_METHOD = none. */
    private static final ConcurrentHashMap<Class<?>, Method> PEDRO_TARGET_POSES = new ConcurrentHashMap<Class<?>, Method>();

    /** {@code Field/<poseName>Target} (role targetPose, frame pedro) and its reused value buffer. */
    private static final class PedroTarget {
        final Out.Slot slot;
        final double[] v = new double[3];

        PedroTarget(String poseName) {
            slot = Out.arraySlot(Out.FIELD_PREFIX + poseName + "Target", "pose",
                    Out.meta("role", KineticRoles.TARGET_POSE, "group", poseName, "frame", "pedro"));
        }
    }

    static final ConcurrentHashMap<String, PedroTarget> PEDRO_TARGETS = new ConcurrentHashMap<String, PedroTarget>();

    /**
     * Publishes the follower's target pose (the closest point on its current path) as {@code Field/<poseName>Target}.
     * Called only while the follower has a path. A closest-point object without x and y is read through its own
     * {@code getPose()} or {@code pose()}; the heading is Pedro 2's heading goal when the follower has one, else the
     * target's own heading. Allocates nothing when the target did not move (the follower's own getters may).
     */
    private static void publishPedroTarget(Object follower, PedroAccess a, String poseName) {
        Object r = Reflect.invoke(follower, a.target, Reflect.NO_ARGS, a.key);
        if (r == null) return;
        Triple t = pose(r.getClass());
        if (!t.hasXY()) {
            Class<?> rc = r.getClass();
            Method inner = PEDRO_TARGET_POSES.get(rc);
            if (inner == null) {
                inner = Reflect.method(rc, 0, "getPose", "pose");
                if (inner == null || inner.getReturnType().isPrimitive()) {
                    inner = NO_METHOD;
                    Reflect.note(a.key + ":target-pose", a.key + ": " + rc.getName() + " has no x, y, getPose(), or"
                            + " pose(); the target pose is not published");
                }
                PEDRO_TARGET_POSES.putIfAbsent(rc, inner);
            }
            if (inner == NO_METHOD) return;
            r = Reflect.invoke(r, inner, Reflect.NO_ARGS, a.key);
            if (r == null) return;
            t = pose(r.getClass());
            if (!t.hasXY()) return;
        }
        double x = t.x(r), y = t.y(r);
        double h = a.targetHeading != null ? Reflect.invokeDouble(follower, a.targetHeading, a.key) : t.h(r);
        if (Double.isNaN(x) || Double.isNaN(y) || Double.isNaN(h)) return;
        PedroTarget out = PEDRO_TARGETS.get(poseName);
        if (out == null) {
            PedroTarget n = new PedroTarget(poseName);
            out = PEDRO_TARGETS.putIfAbsent(poseName, n);
            if (out == null) out = n;
        }
        out.v[0] = x;
        out.v[1] = y;
        out.v[2] = h;
        out.slot.put(out.v, 3);
    }

    private static final ConcurrentHashMap<Class<?>, PedroAccess> PEDRO = new ConcurrentHashMap<Class<?>, PedroAccess>();
    /** Pedro paths: Pedro 3 {@code get(double t)}, Pedro 1/2 {@code getPoint(double t)}. */
    private static final ConcurrentHashMap<Class<?>, Method[]> PEDRO_PATHS = new ConcurrentHashMap<Class<?>, Method[]>();

    /** See {@link KineticAdapters#pedro(Object, String, String)}. */
    static void publish(Object follower, String poseName, String pathName) {
        if (Reflect.off()) return;
        try {
            if (follower == null) {
                Reflect.note("pedro:null", "Kinetic.pedro: the follower is null; nothing published");
                return;
            }
            Class<?> c = follower.getClass();
            PedroAccess a = PEDRO.get(c);
            if (a == null) {
                a = new PedroAccess(c);
                PEDRO.putIfAbsent(c, a);
            }
            if (a.pose == null) return;
            Out.Odom o = Out.odom(nameOr(poseName, "Robot"));

            Object p = Reflect.invoke(follower, a.pose, Reflect.NO_ARGS, a.key);
            if (p != null) {
                Triple t = pose(p.getClass());
                o.pose(t.x(p), t.y(p), t.h(p), -1, "pedro", true);
            }

            if (a.velocity != null) {
                Object v = Reflect.invoke(follower, a.velocity, Reflect.NO_ARGS, a.key);
                if (v != null) {
                    Triple t = velocity(v.getClass());
                    if (t.hasXY()) {
                        double w = t.hasH() ? t.h(v) : Reflect.invokeDouble(follower, a.angularVelocity, a.key);
                        o.velocity(t.x(v), t.y(v), w, true);
                    }
                }
            }

            if (a.path != null && (pathName != null || a.target != null)) {
                Object path = Reflect.invoke(follower, a.path, Reflect.NO_ARGS, a.key);
                if (pathName != null && path != null && path != o.lastPath) {
                    o.lastPath = path;
                    publishPedroPath(path, pathName);
                }
                if (path != null && a.target != null) publishPedroTarget(follower, a, o.name);
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.pedro", t);
        }
    }

    private static void publishPedroPath(Object path, String pathName) {
        Class<?> c = path.getClass();
        Method[] m = PEDRO_PATHS.get(c);
        if (m == null) {
            Method get = Reflect.doubleArgMethod(c, "get", 1);
            if (get == null) get = Reflect.doubleArgMethod(c, "getPoint", 1);
            m = new Method[]{get};
            PEDRO_PATHS.putIfAbsent(c, m);
            if (get == null) {
                Reflect.note("pedro-path:" + c.getName(),
                        "Kinetic.pedro: path class " + c.getName() + " has no get(double) or getPoint(double); path not drawn");
            }
        }
        if (m[0] == null) return;
        String key = "Kinetic.pedro: " + c.getName() + ".get";
        double[] xy = new double[PATH_SAMPLES * 2];
        int n = 0;
        for (int i = 0; i < PATH_SAMPLES; i++) {
            Object pt = Reflect.invoke(path, m[0], new Object[]{(double) i / (PATH_SAMPLES - 1)}, key);
            if (pt == null) continue;
            Triple t = pose(pt.getClass());
            double x = t.x(pt), y = t.y(pt);
            if (Double.isNaN(x) || Double.isNaN(y)) continue;
            xy[n++] = x;
            xy[n++] = y;
        }
        if (n >= 4) Out.path(pathName, xy, n, "pedro");
    }
}
