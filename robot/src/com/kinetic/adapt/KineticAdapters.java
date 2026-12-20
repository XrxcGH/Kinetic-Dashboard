// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * One-line publishers for the libraries FTC teams already use: Pedro Pathing (including Ivy), Road Runner, the goBILDA
 * Pinpoint, the SparkFun OTOS, the Limelight 3A, VisionPortal AprilTags, FTC Dashboard's {@code TelemetryPacket}, and
 * any motor or servo. Call one per loop after the team's own {@code update()}:
 *
 * <pre>
 *   follower.update();
 *   KineticAdapters.pedro(follower);                    // Field/Robot, Robot/Velocity, Robot/HeadingDeg, Field/Path
 *   KineticAdapters.limelight(limelight, "Limelight");  // Limelight/valid, tx, ty, ta, tags, ... and Field/Limelight
 *   KineticAdapters.motor("Shooter", flywheel, false);  // Shooter/power, Shooter/position, Shooter/velocity
 * </pre>
 *
 * <h2>Rules every adapter follows</h2>
 * <ul>
 *   <li><b>Reflection only.</b> This class imports nothing from Pedro Pathing, Road Runner, FTC Dashboard, or the FTC
 *   SDK, so it compiles everywhere the rest of Kinetic does (Android Studio and OnBot Java) whether or not a team has
 *   those libraries. Members are found by name and parameter list, never by package. Unit arguments such as
 *   {@code DistanceUnit.INCH} or {@code AngleUnit.RADIANS} are found through the method's own parameter type.</li>
 *   <li><b>Never throws.</b> A null argument, or an object without the expected members, returns quietly and logs one
 *   warning per adapter and class to the Kinetic log ("Kinetic.pedro: com.example.Foo has no pose() or getPose();
 *   nothing published"). A member that throws is logged once, then at most once per 10 seconds; a value that cannot be
 *   read is skipped, never guessed.</li>
 *   <li><b>No side effects.</b> Adapters only read. They never call {@code update()}, {@code follow()},
 *   {@code setPose()}, {@code start()}, {@code pipelineSwitch()}, {@code getFreshDetections()}, or the Limelight's
 *   {@code getStatus()} (an HTTP request to the camera on every call). Keep calling your own {@code update()}.</li>
 *   <li><b>Cheap per loop.</b> Members are looked up once per class and cached; topics are cached per name; a value
 *   that did not change allocates nothing. Reflection boxes each primitive a method returns (a few small objects per
 *   call), and the vendor's own getters may allocate (for example {@code getDetections()} copies its list).</li>
 *   <li><b>Threading.</b> Any thread may call any adapter, but drive each source (one follower, one camera, one
 *   name) from one thread, normally the OpMode thread: a source's small scratch buffers are not shared.</li>
 *   <li><b>Competition mode.</b> When the core has competition mode on, every adapter returns at once.</li>
 * </ul>
 *
 * <h2>Wire shape</h2>
 * Field values are inches and radians. An odometry source named {@code N} publishes {@code Field/N} (kind
 * {@code pose}, {@code [x, y, heading]}), {@code N/Velocity} ({@code [vx, vy, omega]}, role {@code chassisSpeeds},
 * {@code meta.relative} = {@code field} or {@code robot}), and {@code N/HeadingDeg} (role {@code heading}). A camera
 * named {@code N} publishes {@code N/valid}, {@code tx}, {@code ty}, {@code ta}, {@code tags}, {@code tagCount},
 * {@code tagId}, {@code rangeIn}, {@code bearingDeg}, {@code yawDeg}, {@code latencyMs}, {@code fps}, {@code status},
 * and its robot pose as {@code Field/N} (role {@code visionPose}). Each topic carries {@code meta.role} and
 * {@code meta.group = N}, so the dashboard's widgets find them without typing names.
 *
 * <h2>Field frames</h2>
 * Pedro poses and paths carry {@code meta.frame = "pedro"}; Road Runner, Limelight, and AprilTag poses carry
 * {@code "ftc"}. When that frame is the one named with {@code Kinetic.setFieldFrame}, the pose goes through
 * {@code Kinetic.pose} so {@code Kinetic.setRobotSize} applies too; otherwise the topic gets its own frame and the
 * dashboard's robot size setting. Pinpoint and OTOS poses are in whatever frame the team set the sensor up in, so they
 * follow {@code Kinetic.setFieldFrame}.
 */
public final class KineticAdapters {
    private KineticAdapters() {
    }

    private static final Object[] NO_ARGS = Reflect.NO_ARGS;
    /** Points sampled along a Pedro path (t = 0 .. 1) when the current path changes. */
    static final int PATH_SAMPLES = 33;

    // ================================================================================================ shared shapes

    /**
     * Reads x, y, and a third value (heading or omega) from a small value object, by public field first (no boxing),
     * then by method. One instance per (shape, class), built once.
     */
    private static final class Triple {
        final Field fx, fy, fh;
        final Method mx, my, mh;
        final String key;

        Triple(Class<?> c, String key, String[] xNames, String[] yNames, String[] hNames) {
            this.key = key;
            fx = publicNumberField(c, xNames);
            fy = publicNumberField(c, yNames);
            fh = publicNumberField(c, hNames);
            mx = fx != null ? null : Reflect.method(c, 0, xNames);
            my = fy != null ? null : Reflect.method(c, 0, yNames);
            mh = fh != null ? null : Reflect.method(c, 0, hNames);
        }

        boolean hasXY() {
            return (fx != null || mx != null) && (fy != null || my != null);
        }

        boolean hasH() {
            return fh != null || mh != null;
        }

        double x(Object o) {
            return fx != null ? Reflect.getDouble(o, fx, key) : Reflect.invokeDouble(o, mx, key);
        }

        double y(Object o) {
            return fy != null ? Reflect.getDouble(o, fy, key) : Reflect.invokeDouble(o, my, key);
        }

        double h(Object o) {
            if (fh != null) return Reflect.getDouble(o, fh, key);
            return mh != null ? Reflect.invokeDouble(o, mh, key) : Double.NaN;
        }
    }

    private static Field publicNumberField(Class<?> c, String[] names) {
        for (String n : names) {
            try {
                Field f = c.getField(n);
                Class<?> t = f.getType();
                if (t == double.class || t == float.class || t == int.class || t == long.class) {
                    try {
                        f.setAccessible(true);
                    } catch (Throwable ignored) {
                    }
                    return f;
                }
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private static final String[] X = {"x", "getX"};
    private static final String[] Y = {"y", "getY"};
    private static final String[] HEADING = {"heading", "getHeading", "h"};
    private static final String[] VX = {"vx", "getXComponent", "getX", "x"};
    private static final String[] VY = {"vy", "getYComponent", "getY", "y"};
    private static final String[] OMEGA = {"omega", "getOmega"};

    /** Pose-like objects: Pedro 3 {@code x()/y()/heading()}, Pedro 1/2 {@code getX()/getY()/getHeading()}, points. */
    private static final ConcurrentHashMap<Class<?>, Triple> POSES = new ConcurrentHashMap<Class<?>, Triple>();
    /** Velocity-like objects: Pedro 3 {@code Velocity} fields {@code vx/vy/omega}, Pedro 1/2 {@code Vector}. */
    private static final ConcurrentHashMap<Class<?>, Triple> VELOCITIES = new ConcurrentHashMap<Class<?>, Triple>();

    private static Triple pose(Class<?> c) {
        Triple t = POSES.get(c);
        if (t == null) {
            t = new Triple(c, "Kinetic adapter: reading " + c.getName(), X, Y, HEADING);
            POSES.putIfAbsent(c, t);
        }
        return t;
    }

    private static Triple velocity(Class<?> c) {
        Triple t = VELOCITIES.get(c);
        if (t == null) {
            t = new Triple(c, "Kinetic adapter: reading " + c.getName(), VX, VY, OMEGA);
            VELOCITIES.putIfAbsent(c, t);
        }
        return t;
    }

    private static String nameOr(String name, String def) {
        return name == null || name.isEmpty() ? def : name;
    }

    // ================================================================================================ Pedro Pathing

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

    // --- i2-dash2 --- Pedro target pose (INTEROP-SPEC §4.4)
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
                    Out.meta("role", com.kinetic.KineticRoles.TARGET_POSE, "group", poseName, "frame", "pedro"));
        }
    }

    private static final ConcurrentHashMap<String, PedroTarget> PEDRO_TARGETS = new ConcurrentHashMap<String, PedroTarget>();

    /**
     * Publishes the follower's target pose (the closest point on its current path) as {@code Field/<poseName>Target}.
     * Called only while the follower has a path. A closest-point object without x and y is read through its own
     * {@code getPose()} or {@code pose()}; the heading is Pedro 2's heading goal when the follower has one, else the
     * target's own heading. Allocates nothing when the target did not move (the follower's own getters may).
     */
    private static void publishPedroTarget(Object follower, PedroAccess a, String poseName) {
        Object r = Reflect.invoke(follower, a.target, NO_ARGS, a.key);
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
            r = Reflect.invoke(r, inner, NO_ARGS, a.key);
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
    // --- end i2-dash2 ---

    private static final ConcurrentHashMap<Class<?>, PedroAccess> PEDRO = new ConcurrentHashMap<Class<?>, PedroAccess>();
    /** Pedro paths: Pedro 3 {@code get(double t)}, Pedro 1/2 {@code getPoint(double t)}. */
    private static final ConcurrentHashMap<Class<?>, Method[]> PEDRO_PATHS = new ConcurrentHashMap<Class<?>, Method[]>();

    /**
     * Publishes a Pedro Pathing {@code Follower} as pose {@code "Robot"} and its current path as {@code "Path"}.
     * Same as {@code pedro(follower, "Robot", "Path")}.
     *
     * @param follower the team's {@code Follower} (Pedro 3.x, 2.x, or 1.x). Ivy teams pass the same Follower they give
     *                 {@code PedroCommands.follow}; Ivy has no pose API of its own.
     */
    public static void pedro(Object follower) {
        pedro(follower, "Robot", "Path");
    }

    /**
     * Publishes a Pedro Pathing {@code Follower}: {@code Field/<poseName>} (inches, radians, {@code meta.frame =
     * "pedro"}), {@code <poseName>/Velocity} ({@code [vx, vy, omega]}, field-relative), {@code <poseName>/HeadingDeg},
     * and, when {@code pathName} is not null, the current path as {@code Field/<pathName>} (33 points sampled from
     * t = 0 to 1, published again only when the follower switches to a different path object; the last path stays
     * drawn when the follower is idle).
     *
     * <p>Members read (the Pedro 3 name first, then the 1.x/2.x name): {@code pose()} / {@code getPose()} with
     * {@code x()}, {@code y()}, {@code heading()} or {@code getX()}, {@code getY()}, {@code getHeading()};
     * {@code velocity()} (fields {@code vx}, {@code vy}, {@code omega}) / {@code getVelocity()} ({@code getXComponent()},
     * {@code getYComponent()}, with {@code getAngularVelocity()} on 2.x); {@code currentPath()} with {@code get(t)} /
     * {@code getCurrentPath()} with {@code getPoint(t)}. Velocity is published as field-relative: true for Pedro 3 with
     * the Pinpoint localizer; other localizers are assumed to match. Never calls {@code update()}.
     *
     * <p><b>Target pose.</b> While the follower has a current path, the point it drives toward (the closest point on
     * the path) is published as {@code Field/<poseName>Target} (kind {@code pose}, {@code meta.role = "targetPose"},
     * {@code meta.group = <poseName>}, {@code meta.frame = "pedro"}), which the dashboard draws as a dashed outline
     * labeled "Target". Members read: {@code closestPose()} (Pedro 3) or {@code getClosestPose()} (Pedro 1.x and 2.x;
     * a 2.x {@code PathPoint} is read through its {@code getPose()}), with the heading from
     * {@code getClosestPointHeadingGoal()} when the follower has it. A follower without these members logs once and
     * publishes no target; the last target stays drawn when the follower is idle.
     *
     * @param follower the team's Follower; null logs once and returns
     * @param poseName odometry name (null = "Robot")
     * @param pathName path topic leaf under {@code Field/}, or null for no path
     */
    public static void pedro(Object follower, String poseName, String pathName) {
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

            Object p = Reflect.invoke(follower, a.pose, NO_ARGS, a.key);
            if (p != null) {
                Triple t = pose(p.getClass());
                o.pose(t.x(p), t.y(p), t.h(p), -1, "pedro", true);
            }

            if (a.velocity != null) {
                Object v = Reflect.invoke(follower, a.velocity, NO_ARGS, a.key);
                if (v != null) {
                    Triple t = velocity(v.getClass());
                    if (t.hasXY()) {
                        double w = t.hasH() ? t.h(v) : Reflect.invokeDouble(follower, a.angularVelocity, a.key);
                        o.velocity(t.x(v), t.y(v), w, true);
                    }
                }
            }

            if (a.path != null && (pathName != null || a.target != null)) {
                Object path = Reflect.invoke(follower, a.path, NO_ARGS, a.key);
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

    // ================================================================================================ Road Runner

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

    /**
     * Publishes a Road Runner pose as {@code "Robot"}. Same as {@code roadRunner(poseSource, null, "Robot")}.
     *
     * @param poseSource a {@code Pose2d}, a localizer with {@code getPose()}, or a drive ({@code MecanumDrive},
     *                   {@code TankDrive}) with a {@code localizer} or {@code pose} field
     */
    public static void roadRunner(Object poseSource) {
        roadRunner(poseSource, null, "Robot");
    }

    /**
     * Publishes a Road Runner pose: {@code Field/<poseName>} (inches, radians, {@code meta.frame = "ftc"}),
     * {@code <poseName>/HeadingDeg}, and, when {@code poseVelocity} is given, {@code <poseName>/Velocity} as
     * robot-relative {@code [vx, vy, omega]}.
     *
     * <p>{@code poseSource} may be a Road Runner 1.0 {@code Pose2d} (fields {@code position} → {@code Vector2d} with
     * {@code x}, {@code y}; {@code heading} → {@code Rotation2d} with {@code real}, {@code imag}, read as
     * {@code atan2(imag, real)}, the same as {@code toDouble()}), a localizer with {@code getPose()}, a drive with a
     * {@code localizer} field (2024 quickstart) or a public {@code pose} field (older quickstart), or a Road Runner 0.5
     * {@code Pose2d} ({@code getX()}, {@code getY()}, {@code getHeading()}) or drive ({@code getPoseEstimate()}). Kotlin
     * properties without {@code @JvmField} are read through their getters.
     *
     * <p>{@code poseVelocity} is the {@code PoseVelocity2d} the team's own {@code updatePoseEstimate()} or
     * {@code localizer.update()} returned (fields {@code linearVel}, {@code angVel}); this adapter never calls those
     * methods itself. Road Runner 1.0 names come from its published sources (the jar was not on the machine that
     * verified the other adapters); a wrong name only skips that value.
     *
     * @param poseSource   pose, localizer, or drive; null logs once and returns
     * @param poseVelocity the latest {@code PoseVelocity2d}, or null for no velocity
     * @param poseName     odometry name (null = "Robot")
     */
    public static void roadRunner(Object poseSource, Object poseVelocity, String poseName) {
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
                            : Reflect.invoke(p, a.getPosition, NO_ARGS, a.key);
                    Object hd = a.heading != null ? Reflect.get(p, a.heading, a.key)
                            : Reflect.invoke(p, a.getHeading, NO_ARGS, a.key);
                    if (pos == null || hd == null) return;
                    Triple v = pose(pos.getClass());
                    o.pose(v.x(pos), v.y(pos), rot(hd.getClass()).radians(hd), -1, "ftc", true);
                    break;
                } else if (a.mode == RrAccess.XYH) {
                    o.pose(a.xyh.x(p), a.xyh.y(p), a.xyh.h(p), -1, "ftc", true);
                    break;
                } else if (a.mode == RrAccess.VIA_METHOD) {
                    p = Reflect.invoke(p, a.via, NO_ARGS, a.key);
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
        Object lin = a.linear != null ? Reflect.get(vel, a.linear, a.key) : Reflect.invoke(vel, a.getLinear, NO_ARGS, a.key);
        double w = a.ang != null ? Reflect.getDouble(vel, a.ang, a.key) : Reflect.invokeDouble(vel, a.getAng, a.key);
        if (lin == null) return;
        Triple t = pose(lin.getClass());
        o.velocity(t.x(lin), t.y(lin), w, false);
    }

    // --- i2-dash2 --- Road Runner FollowTrajectoryAction keys (INTEROP-SPEC §4.4)

    /** The keys Road Runner 1.0's quickstart {@code FollowTrajectoryAction} puts into its packet each loop. */
    static final String RR_X = "x", RR_Y = "y", RR_HEADING_DEG = "heading (deg)", RR_X_ERROR = "xError",
            RR_Y_ERROR = "yError", RR_HEADING_ERROR_DEG = "headingError (deg)";

    /** One prefix's Road Runner topics and reused value buffers. */
    private static final class RrKeys {
        final Out.Slot pose, error, target;
        final double[] p = new double[3], e = new double[3], t = new double[3];

        RrKeys(String group) {
            pose = Out.arraySlot(Out.FIELD_PREFIX + group + "/Pose", "pose", Out.meta("frame", "ftc", "group", group));
            error = Out.arraySlot(group + "/Error", "value", Out.meta("role", com.kinetic.KineticRoles.POSE_ERROR,
                    "group", group, "units", "in, in, rad", "relative", "robot"));
            target = Out.arraySlot(Out.FIELD_PREFIX + group + "/Target", "pose", Out.meta("role",
                    com.kinetic.KineticRoles.TARGET_POSE, "group", group, "frame", "ftc"));
        }
    }

    /** Road Runner topics by the prefix as passed (null = ""): one lookup, no allocation per call. */
    private static final ConcurrentHashMap<String, RrKeys> RR_KEYS = new ConcurrentHashMap<String, RrKeys>();

    /**
     * Publishes the pose, error, and target of a Road Runner 1.0 trajectory from the team's FTC Dashboard
     * {@code TelemetryPacket}. Same as {@code roadRunnerPacket(telemetryPacket, null)}: the topics use the group
     * {@code Dash}, the same group as {@code ftcDashboardPacket}'s field drawing.
     *
     * @param telemetryPacket the packet the team passed to its action's {@code run}; null logs once and returns
     */
    public static void roadRunnerPacket(Object telemetryPacket) {
        roadRunnerPacket(telemetryPacket, null);
    }

    /**
     * Publishes the pose, error, and target of a Road Runner 1.0 trajectory from the team's FTC Dashboard
     * {@code TelemetryPacket}, so the dashboard can draw where the robot is and where it is trying to be. Call it each
     * loop after the action's {@code run(packet)}, next to (or instead of) {@code ftcDashboardPacket}:
     *
     * <pre>
     *   TelemetryPacket packet = new TelemetryPacket();
     *   boolean running = action.run(packet);
     *   KineticAdapters.roadRunnerPacket(packet, "Drive");
     * </pre>
     *
     * <p>The quickstart's {@code FollowTrajectoryAction} puts {@code x}, {@code y}, and {@code heading (deg)} (the
     * localizer's current pose) and {@code xError}, {@code yError}, and {@code headingError (deg)} (the trajectory's
     * target as seen from the robot: target minus pose, in the robot's frame). From those keys this publishes
     * <ul>
     *   <li>{@code Field/<group>/Pose}: {@code [x, y, heading]} (kind {@code pose}, inches and radians,
     *   {@code meta.frame = "ftc"}), when the three pose keys are present;</li>
     *   <li>{@code <group>/Error}: {@code [xError, yError, headingError]} (inches, inches, radians,
     *   {@code meta.role = "poseError"}), when the three error keys are present too;</li>
     *   <li>{@code Field/<group>/Target}: the pose composed with that error (kind {@code pose},
     *   {@code meta.role = "targetPose"}), which the dashboard draws as a dashed outline labeled "Target".</li>
     * </ul>
     * Each topic carries {@code meta.group = <group>}. A packet without these keys (a turn, or no trajectory running)
     * publishes nothing, so the last values stay. Values may be text (what {@code put} stores) or numbers.
     *
     * <p>Reads only the packet's private {@code data} map (or {@code getData()}); calls nothing on the packet and never
     * sends it. Cost: six map lookups and up to six number parses per call; an unchanged value allocates nothing in
     * Kinetic. Does nothing in competition mode.
     *
     * @param telemetryPacket the packet the team passed to its action's {@code run}; null logs once and returns
     * @param prefix          the group (for example "Drive"); null or empty = "Dash"; a trailing "/" is ignored
     */
    public static void roadRunnerPacket(Object telemetryPacket, String prefix) {
        if (Reflect.off()) return;
        try {
            if (telemetryPacket == null) {
                Reflect.note("rrPacket:null", "Kinetic.roadRunnerPacket: the packet is null; nothing published");
                return;
            }
            Class<?> c = telemetryPacket.getClass();
            PacketAccess a = PACKETS.get(c);
            if (a == null) {
                a = new PacketAccess(c);
                PACKETS.putIfAbsent(c, a);
            }
            Object data = a.data != null ? Reflect.get(telemetryPacket, a.data, a.key)
                    : Reflect.invoke(telemetryPacket, a.getData, NO_ARGS, a.key);
            if (data instanceof Map) roadRunnerKeys((Map<?, ?>) data, prefix);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.roadRunnerPacket", t);
        }
    }

    /**
     * The Road Runner key mapping of {@link #roadRunnerPacket(Object, String)} on a packet's data map (package-private,
     * so {@code ftcDashboardPacket} can share it). Never throws.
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
        if (v instanceof String) return parseNumber((String) v);
        return Double.NaN;
    }

    private static boolean finite(double d) {
        return !Double.isNaN(d) && !Double.isInfinite(d);
    }
    // --- end i2-dash2 ---

    // ================================================================================================ goBILDA Pinpoint

    /** Members of one Pinpoint driver class: SDK 10+ unit-argument getters, else the older no-argument (mm) getters. */
    private static final class PinpointAccess {
        final Reflect.Call posX, posY, heading, velX, velY, headingVel;
        final Method lPosX, lPosY, lHeading, lVelX, lVelY, lHeadingVel, status;
        final boolean modern, legacy;
        final String key;

        PinpointAccess(Class<?> c) {
            key = "Kinetic.pinpoint: " + c.getName();
            posX = Reflect.enumMethod(c, "getPosX", "INCH", "DistanceUnit");
            posY = Reflect.enumMethod(c, "getPosY", "INCH", "DistanceUnit");
            heading = Reflect.enumMethod(c, "getHeading", "RADIANS", "AngleUnit");
            velX = Reflect.enumMethod(c, "getVelX", "INCH", "DistanceUnit");
            velY = Reflect.enumMethod(c, "getVelY", "INCH", "DistanceUnit");
            headingVel = Reflect.enumMethod(c, "getHeadingVelocity", "RADIANS", "UnnormalizedAngleUnit");
            lPosX = Reflect.method(c, "getPosX", 0);
            lPosY = Reflect.method(c, "getPosY", 0);
            lHeading = Reflect.method(c, "getHeading", 0);
            lVelX = Reflect.method(c, "getVelX", 0);
            lVelY = Reflect.method(c, "getVelY", 0);
            lHeadingVel = Reflect.method(c, "getHeadingVelocity", 0);
            status = Reflect.method(c, "getDeviceStatus", 0);
            modern = posX != null && posY != null && heading != null;
            legacy = !modern && lPosX != null && lPosY != null && lHeading != null;
            if (!modern && !legacy) {
                Reflect.note(key, key + " has no getPosX(DistanceUnit) or getPosX(); nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, PinpointAccess> PINPOINT = new ConcurrentHashMap<Class<?>, PinpointAccess>();

    /** Publishes a goBILDA Pinpoint as pose {@code "Pinpoint"}. Same as {@code pinpoint(driver, "Pinpoint")}. */
    public static void pinpoint(Object driver) {
        pinpoint(driver, "Pinpoint");
    }

    /**
     * Publishes a goBILDA Pinpoint ({@code GoBildaPinpointDriver}): {@code Field/<poseName>} (inches, radians, in the
     * frame named with {@code Kinetic.setFieldFrame}), {@code <poseName>/Velocity} (field-relative in/s and rad/s),
     * {@code <poseName>/HeadingDeg}, and {@code <poseName>/Status} (the device status name, for example {@code READY}).
     *
     * <p>Reads the values the team's own {@code update()} fetched, so it adds no I2C traffic: SDK 10+ (verified against
     * SDK 12.0.0) {@code getPosX(DistanceUnit.INCH)}, {@code getPosY(INCH)}, {@code getHeading(AngleUnit.RADIANS)},
     * {@code getVelX(INCH)}, {@code getVelY(INCH)}, {@code getHeadingVelocity(UnnormalizedAngleUnit.RADIANS)},
     * {@code getDeviceStatus()}; the older goBILDA driver's no-argument getters (millimeters and radians) otherwise.
     *
     * @param driver   the Pinpoint driver; null logs once and returns
     * @param poseName odometry name (null = "Pinpoint")
     */
    public static void pinpoint(Object driver, String poseName) {
        if (Reflect.off()) return;
        try {
            if (driver == null) {
                Reflect.note("pinpoint:null", "Kinetic.pinpoint: the driver is null; nothing published");
                return;
            }
            Class<?> c = driver.getClass();
            PinpointAccess a = PINPOINT.get(c);
            if (a == null) {
                a = new PinpointAccess(c);
                PINPOINT.putIfAbsent(c, a);
            }
            if (!a.modern && !a.legacy) return;
            Out.Odom o = Out.odom(nameOr(poseName, "Pinpoint"));
            double x, y, h, vx, vy, w;
            if (a.modern) {
                x = Reflect.invokeDouble(driver, a.posX, a.key);
                y = Reflect.invokeDouble(driver, a.posY, a.key);
                h = Reflect.invokeDouble(driver, a.heading, a.key);
                vx = Reflect.invokeDouble(driver, a.velX, a.key);
                vy = Reflect.invokeDouble(driver, a.velY, a.key);
                w = Reflect.invokeDouble(driver, a.headingVel, a.key);
            } else {
                x = Reflect.invokeDouble(driver, a.lPosX, a.key) * Kinetic.Units.IN_PER_MM;
                y = Reflect.invokeDouble(driver, a.lPosY, a.key) * Kinetic.Units.IN_PER_MM;
                h = Reflect.invokeDouble(driver, a.lHeading, a.key);
                vx = Reflect.invokeDouble(driver, a.lVelX, a.key) * Kinetic.Units.IN_PER_MM;
                vy = Reflect.invokeDouble(driver, a.lVelY, a.key) * Kinetic.Units.IN_PER_MM;
                w = Reflect.invokeDouble(driver, a.lHeadingVel, a.key);
            }
            o.pose(x, y, h, -1, null, true);
            o.velocity(vx, vy, w, true);
            if (a.status != null) o.status(Reflect.enumName(Reflect.invoke(driver, a.status, NO_ARGS, a.key)));
        } catch (Throwable t) {
            Reflect.fail("Kinetic.pinpoint", t);
        }
    }

    // ================================================================================================ SparkFun OTOS

    /** Members of one OTOS class: {@code getPosVelAcc(Pose2D, Pose2D, Pose2D)}, else getPosition()/getVelocity(). */
    private static final class OtosAccess {
        final Method posVelAcc, getPosition, getVelocity, linearUnit, angularUnit;
        final Class<?> bufferType;
        final Triple buffer;
        final String key;

        OtosAccess(Class<?> c) {
            key = "Kinetic.otos: " + c.getName();
            Method pva = null;
            Class<?> bt = null;
            try {
                for (Method m : c.getMethods()) {
                    Class<?>[] p = m.getParameterTypes();
                    if (m.getName().equals("getPosVelAcc") && p.length == 3 && p[0] == p[1] && p[1] == p[2]
                            && !p[0].isPrimitive()) {
                        try {
                            m.setAccessible(true);
                        } catch (Throwable ignored) {
                        }
                        pva = m;
                        bt = p[0];
                        break;
                    }
                }
            } catch (Throwable ignored) {
            }
            Triple t = bt == null ? null : new Triple(bt, key, new String[]{"x"}, new String[]{"y"}, new String[]{"h"});
            if (t != null && (!t.hasXY() || !t.hasH())) {
                pva = null;
                bt = null;
                t = null;
            }
            posVelAcc = pva;
            bufferType = bt;
            buffer = t;
            getPosition = Reflect.method(c, "getPosition", 0);
            getVelocity = Reflect.method(c, "getVelocity", 0);
            linearUnit = Reflect.method(c, "getLinearUnit", 0);
            angularUnit = Reflect.method(c, "getAngularUnit", 0);
            if (posVelAcc == null && getPosition == null) {
                Reflect.note(key, key + " has no getPosVelAcc(...) or getPosition(); nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, OtosAccess> OTOS = new ConcurrentHashMap<Class<?>, OtosAccess>();

    /** Publishes a SparkFun OTOS as pose {@code "OTOS"}. Same as {@code otos(sensor, "OTOS")}. */
    public static void otos(Object sensor) {
        otos(sensor, "OTOS");
    }

    /**
     * Publishes a SparkFun OTOS ({@code SparkFunOTOS}): {@code Field/<poseName>} (inches, radians, in the frame named
     * with {@code Kinetic.setFieldFrame}), {@code <poseName>/Velocity} (field-relative), and
     * {@code <poseName>/HeadingDeg}.
     *
     * <p>Reads position and velocity with one {@code getPosVelAcc(Pose2D, Pose2D, Pose2D)} burst into three buffers
     * this adapter creates once per sensor (public fields {@code x}, {@code y}, {@code h}); without that method, with
     * {@code getPosition()} and {@code getVelocity()}. Units come from {@code getLinearUnit()} and
     * {@code getAngularUnit()} (driver-side settings, no I2C), read on the first call; the SDK's defaults, inches and
     * degrees, are assumed when they cannot be read. Cost: one I2C read of about 1 ms per call, so call it once per
     * loop. Verified against FTC SDK 12.0.0.
     *
     * @param sensor   the OTOS; null logs once and returns
     * @param poseName odometry name (null = "OTOS")
     */
    public static void otos(Object sensor, String poseName) {
        if (Reflect.off()) return;
        try {
            if (sensor == null) {
                Reflect.note("otos:null", "Kinetic.otos: the sensor is null; nothing published");
                return;
            }
            Class<?> c = sensor.getClass();
            OtosAccess a = OTOS.get(c);
            if (a == null) {
                a = new OtosAccess(c);
                OTOS.putIfAbsent(c, a);
            }
            if (a.posVelAcc == null && a.getPosition == null) return;
            Out.Odom o = Out.odom(nameOr(poseName, "OTOS"));
            if (Double.isNaN(o.otosInchesPer)) {
                double lin = a.linearUnit == null ? Double.NaN
                        : Reflect.inchesPer(Reflect.enumName(Reflect.invoke(sensor, a.linearUnit, NO_ARGS, a.key)));
                double ang = a.angularUnit == null ? Double.NaN
                        : Reflect.radiansPer(Reflect.enumName(Reflect.invoke(sensor, a.angularUnit, NO_ARGS, a.key)));
                o.otosRadiansPer = Double.isNaN(ang) ? Math.PI / 180.0 : ang;
                o.otosInchesPer = Double.isNaN(lin) ? 1.0 : lin;
            }
            double k = o.otosInchesPer, r = o.otosRadiansPer;

            if (a.posVelAcc != null) {
                if (o.otosBuffers == null || o.otosBufferType != a.bufferType) {
                    Object p = Reflect.newInstance(a.bufferType), v = Reflect.newInstance(a.bufferType),
                            acc = Reflect.newInstance(a.bufferType);
                    o.otosBuffers = p != null && v != null && acc != null ? new Object[]{p, v, acc} : null;
                    o.otosBufferType = a.bufferType;
                }
                Object[] b = o.otosBuffers;
                if (b != null) {
                    Reflect.invoke(sensor, a.posVelAcc, b, a.key);
                    Triple t = a.buffer;
                    o.pose(t.x(b[0]) * k, t.y(b[0]) * k, t.h(b[0]) * r, -1, null, true);
                    o.velocity(t.x(b[1]) * k, t.y(b[1]) * k, t.h(b[1]) * r, true);
                    return;
                }
            }
            Object p = Reflect.invoke(sensor, a.getPosition, NO_ARGS, a.key);
            if (p != null) {
                Triple t = otosPose(p.getClass(), a.key);
                o.pose(t.x(p) * k, t.y(p) * k, t.h(p) * r, -1, null, true);
            }
            Object v = Reflect.invoke(sensor, a.getVelocity, NO_ARGS, a.key);
            if (v != null) {
                Triple t = otosPose(v.getClass(), a.key);
                o.velocity(t.x(v) * k, t.y(v) * k, t.h(v) * r, true);
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.otos", t);
        }
    }

    private static final ConcurrentHashMap<Class<?>, Triple> OTOS_POSES = new ConcurrentHashMap<Class<?>, Triple>();

    private static Triple otosPose(Class<?> c, String key) {
        Triple t = OTOS_POSES.get(c);
        if (t == null) {
            t = new Triple(c, key, new String[]{"x"}, new String[]{"y"}, new String[]{"h"});
            OTOS_POSES.putIfAbsent(c, t);
        }
        return t;
    }

    // ================================================================================================ Pose3D (SDK navigation)

    /**
     * SDK {@code Pose3D}: {@code getPosition()} → {@code Position} (public {@code x}, {@code y}, {@code z},
     * {@code unit}); {@code getOrientation()} → {@code YawPitchRollAngles} with {@code getYaw(AngleUnit)}.
     */
    private static final class Pose3dAccess {
        final Method position, orientation;
        final String key;

        Pose3dAccess(Class<?> c) {
            key = "Kinetic adapter: reading " + c.getName();
            position = Reflect.method(c, "getPosition", 0);
            orientation = Reflect.method(c, "getOrientation", 0);
        }
    }

    private static final class PositionAccess {
        final Field x, y, z, unit;
        final String key;

        PositionAccess(Class<?> c) {
            key = "Kinetic adapter: reading " + c.getName();
            x = publicNumberField(c, new String[]{"x"});
            y = publicNumberField(c, new String[]{"y"});
            z = publicNumberField(c, new String[]{"z"});
            Field u = null;
            try {
                u = c.getField("unit");
            } catch (Throwable ignored) {
            }
            unit = u;
        }

        /** Inches per unit of this position (its {@code unit} field; meters when absent, the Limelight's unit). */
        double inchesPer(Object p, double def) {
            double k = Reflect.inchesPer(Reflect.enumName(Reflect.get(p, unit, key)));
            return Double.isNaN(k) ? def : k;
        }
    }

    /** YawPitchRollAngles: {@code getYaw(AngleUnit.RADIANS)} and {@code getYaw(AngleUnit.DEGREES)}. */
    private static final class YawAccess {
        final Reflect.Call rad, deg;
        final String key;

        YawAccess(Class<?> c) {
            key = "Kinetic adapter: reading " + c.getName();
            rad = Reflect.enumMethod(c, "getYaw", "RADIANS", "AngleUnit");
            deg = Reflect.enumMethod(c, "getYaw", "DEGREES", "AngleUnit");
        }
    }

    private static final ConcurrentHashMap<Class<?>, Pose3dAccess> POSE3D = new ConcurrentHashMap<Class<?>, Pose3dAccess>();
    private static final ConcurrentHashMap<Class<?>, PositionAccess> POSITIONS = new ConcurrentHashMap<Class<?>, PositionAccess>();
    private static final ConcurrentHashMap<Class<?>, YawAccess> YAWS = new ConcurrentHashMap<Class<?>, YawAccess>();

    private static Pose3dAccess pose3d(Class<?> c) {
        Pose3dAccess a = POSE3D.get(c);
        if (a == null) {
            a = new Pose3dAccess(c);
            POSE3D.putIfAbsent(c, a);
        }
        return a;
    }

    private static PositionAccess position(Class<?> c) {
        PositionAccess a = POSITIONS.get(c);
        if (a == null) {
            a = new PositionAccess(c);
            POSITIONS.putIfAbsent(c, a);
        }
        return a;
    }

    private static YawAccess yaw(Class<?> c) {
        YawAccess a = YAWS.get(c);
        if (a == null) {
            a = new YawAccess(c);
            YAWS.putIfAbsent(c, a);
        }
        return a;
    }

    /** Scratch for one Pose3D read: x, y, z in inches, yaw in radians. */
    private static final class P3 {
        double x, y, z, yawRad, yawDeg;
    }

    /**
     * Reads a Pose3D into {@code out} (inches, radians and degrees). {@code defInchesPer} is used when the position has
     * no readable unit. Returns false when the pose or its position cannot be read.
     */
    private static boolean readPose3d(Object pose, P3 out, double defInchesPer) {
        if (pose == null) return false;
        Pose3dAccess a = pose3d(pose.getClass());
        Object pos = Reflect.invoke(pose, a.position, NO_ARGS, a.key);
        if (pos == null) return false;
        PositionAccess pa = position(pos.getClass());
        double k = pa.inchesPer(pos, defInchesPer);
        out.x = Reflect.getDouble(pos, pa.x, pa.key) * k;
        out.y = Reflect.getDouble(pos, pa.y, pa.key) * k;
        out.z = Reflect.getDouble(pos, pa.z, pa.key) * k;
        Object o = Reflect.invoke(pose, a.orientation, NO_ARGS, a.key);
        if (o != null) {
            YawAccess ya = yaw(o.getClass());
            out.yawRad = Reflect.invokeDouble(o, ya.rad, ya.key);
            out.yawDeg = Reflect.invokeDouble(o, ya.deg, ya.key);
            if (Double.isNaN(out.yawDeg) && !Double.isNaN(out.yawRad)) out.yawDeg = Math.toDegrees(out.yawRad);
        } else {
            out.yawRad = Double.NaN;
            out.yawDeg = Double.NaN;
        }
        return !Double.isNaN(out.x) && !Double.isNaN(out.y);
    }

    // ================================================================================================ Limelight 3A

    private static final class LimelightAccess {
        final Method latest, connected, running;
        final String key;

        LimelightAccess(Class<?> c) {
            key = "Kinetic.limelight: " + c.getName();
            latest = Reflect.method(c, "getLatestResult", 0);
            connected = Reflect.method(c, "isConnected", 0);
            running = Reflect.method(c, "isRunning", 0);
            if (latest == null) Reflect.note(key, key + " has no getLatestResult(); nothing published");
        }
    }

    private static final class LLResultAccess {
        final Method valid, tx, ty, ta, fiducials, captureLatency, targetingLatency, staleness, stamp, botposeTagCount,
                botpose, botposeMt2, stddevMt1, stddevMt2, pipelineIndex;
        final String key;

        LLResultAccess(Class<?> c) {
            key = "Kinetic.limelight: " + c.getName();
            valid = Reflect.method(c, "isValid", 0);
            tx = Reflect.method(c, "getTx", 0);
            ty = Reflect.method(c, "getTy", 0);
            ta = Reflect.method(c, "getTa", 0);
            fiducials = Reflect.method(c, "getFiducialResults", 0);
            captureLatency = Reflect.method(c, "getCaptureLatency", 0);
            targetingLatency = Reflect.method(c, "getTargetingLatency", 0);
            staleness = Reflect.method(c, "getStaleness", 0);
            stamp = Reflect.method(c, "getControlHubTimeStamp", 0);
            botposeTagCount = Reflect.method(c, "getBotposeTagCount", 0);
            botpose = Reflect.method(c, "getBotpose", 0);
            botposeMt2 = Reflect.method(c, "getBotpose_MT2", 0);
            stddevMt1 = Reflect.method(c, "getStddevMt1", 0);
            stddevMt2 = Reflect.method(c, "getStddevMt2", 0);
            pipelineIndex = Reflect.method(c, "getPipelineIndex", 0);
        }
    }

    private static final class FiducialAccess {
        final Method id, targetPoseRobotSpace, txDeg;
        final String key;

        FiducialAccess(Class<?> c) {
            key = "Kinetic.limelight: " + c.getName();
            id = Reflect.method(c, "getFiducialId", 0);
            targetPoseRobotSpace = Reflect.method(c, "getTargetPoseRobotSpace", 0);
            txDeg = Reflect.method(c, "getTargetXDegrees", 0);
        }
    }

    private static final ConcurrentHashMap<Class<?>, LimelightAccess> LL = new ConcurrentHashMap<Class<?>, LimelightAccess>();
    private static final ConcurrentHashMap<Class<?>, LLResultAccess> LL_RESULTS = new ConcurrentHashMap<Class<?>, LLResultAccess>();
    private static final ConcurrentHashMap<Class<?>, FiducialAccess> LL_FIDUCIALS = new ConcurrentHashMap<Class<?>, FiducialAccess>();
    /** Scratch Pose3D reads, one per thread-owned call (the adapters run on one thread per source). */
    private static final ThreadLocal<P3[]> P3S = new ThreadLocal<P3[]>() {
        @Override
        protected P3[] initialValue() {
            return new P3[]{new P3(), new P3()};
        }
    };

    /** Limelight status after this many milliseconds without a new result. */
    static final double LIMELIGHT_STALE_MS = 1000;

    /** Publishes a Limelight 3A with MegaTag 1 robot poses. Same as {@code limelight(limelight3A, name, false)}. */
    public static void limelight(Object limelight3A, String name) {
        limelight(limelight3A, name, false);
    }

    /**
     * Publishes a Limelight 3A ({@code Limelight3A}) as camera {@code name} (null = "Limelight"):
     * <ul>
     *   <li>{@code valid}, {@code tx}, {@code ty} (degrees, + = target right and up), {@code ta} (% of the image);</li>
     *   <li>{@code tags} (AprilTag ids in view) and {@code tagCount};</li>
     *   <li>the nearest tag: {@code tagId}, {@code rangeIn} (straight-line distance from the robot origin to the tag,
     *   from {@code getTargetPoseRobotSpace()}), {@code bearingDeg} (+ = left, so {@code -getTargetXDegrees()}), and
     *   {@code yawDeg} (the tag pose's yaw in robot space);</li>
     *   <li>{@code latencyMs} = capture + targeting latency + staleness; {@code fps} = distinct
     *   {@code getControlHubTimeStamp()} values per second (counted here);</li>
     *   <li>{@code status}: {@code OK}, {@code STALE} (no new result for 1 s), {@code NO_RESULT}, {@code DISCONNECTED}
     *   ({@code isConnected()} false), or {@code STOPPED} ({@code isRunning()} false);</li>
     *   <li>when {@code getBotposeTagCount() > 0}: the robot pose {@code getBotpose()} (or {@code getBotpose_MT2()} with
     *   {@code megaTag2}) as {@code Field/<name>} (inches, radians, frame {@code ftc}, role {@code visionPose}), so the
     *   Field widget can draw it next to odometry.</li>
     * </ul>
     * Through {@code Kinetic.vision(name)} (see {@link com.kinetic.KineticVision}; the adapter sets that handle to
     * inches, radian pose headings, and frame {@code ftc} on every call, so leave its units alone) it also publishes:
     * <ul>
     *   <li>{@code pipeline}: {@code getPipelineIndex()};</li>
     *   <li>{@code captureAgeMs}: {@code getStaleness() + getCaptureLatency() + getTargetingLatency()} in milliseconds,
     *   so the capture time is {@code System.nanoTime()} minus that age ({@code getControlHubTimeStampNanos()} is
     *   wall-clock time and is not used);</li>
     *   <li>with the robot pose: the other MegaTag pose as {@code Field/<name> MT2} (or {@code Field/<name> MT1} with
     *   {@code megaTag2}; role {@code visionPoseAlt}, inches, radians, frame {@code ftc}; skipped while it is all zero,
     *   which the Limelight reports when it did not compute it), and {@code stdDevs} (role
     *   {@code visionStdDevs}): the selected pose's {@code getStddevMt1()} or {@code getStddevMt2()} x and y (meters,
     *   published in inches) and yaw (degrees, published in radians).</li>
     * </ul>
     * A null result publishes {@code valid = false} and the status only. Never calls {@code getStatus()} (an HTTP request
     * to the camera on every call), {@code start()}, or {@code pipelineSwitch()}. Verified against FTC SDK 12.0.0.
     *
     * @param limelight3A the Limelight; null logs once and returns
     * @param name        camera name (null = "Limelight")
     * @param megaTag2    true to publish {@code getBotpose_MT2()} (needs {@code updateRobotOrientation} each loop)
     */
    public static void limelight(Object limelight3A, String name, boolean megaTag2) {
        if (Reflect.off()) return;
        com.kinetic.KineticVision kv = null;
        try {
            if (limelight3A == null) {
                Reflect.note("limelight:null", "Kinetic.limelight: the Limelight is null; nothing published");
                return;
            }
            Class<?> c = limelight3A.getClass();
            LimelightAccess a = LL.get(c);
            if (a == null) {
                a = new LimelightAccess(c);
                LL.putIfAbsent(c, a);
            }
            if (a.latest == null) return;
            String vname = nameOr(name, "Limelight");
            Out.Vision v = Out.vision(vname);
            boolean running = a.running == null || Reflect.invokeBool(limelight3A, a.running, a.key, true);
            boolean connected = a.connected == null || Reflect.invokeBool(limelight3A, a.connected, a.key, true);
            Object r = Reflect.invoke(limelight3A, a.latest, NO_ARGS, a.key);
            if (r == null) {
                v.valid.put(false);
                v.status.put(!running ? "STOPPED" : !connected ? "DISCONNECTED" : "NO_RESULT");
                return;
            }
            Class<?> rc = r.getClass();
            LLResultAccess ra = LL_RESULTS.get(rc);
            if (ra == null) {
                ra = new LLResultAccess(rc);
                LL_RESULTS.putIfAbsent(rc, ra);
            }
            kv = visionHandle(vname);
            boolean valid = Reflect.invokeBool(r, ra.valid, ra.key, false);
            v.valid.put(valid);
            double pipe = Reflect.invokeDouble(r, ra.pipelineIndex, ra.key);
            if (!Double.isNaN(pipe)) kv.pipeline((int) pipe);
            if (valid) {
                v.tx.put(Reflect.invokeDouble(r, ra.tx, ra.key));
                v.ty.put(Reflect.invokeDouble(r, ra.ty, ra.key));
                v.ta.put(Reflect.invokeDouble(r, ra.ta, ra.key));
            }

            // fiducials: ids, count, nearest tag
            Object fl = Reflect.invoke(r, ra.fiducials, NO_ARGS, ra.key);
            if (fl instanceof List) {
                List<?> list = (List<?>) fl;
                int n = list.size();
                v.ensureIds(n);
                P3 p3 = P3S.get()[0];
                double best = Double.POSITIVE_INFINITY, bestId = Double.NaN, bestBearing = Double.NaN, bestYaw = Double.NaN;
                int k = 0;
                for (int i = 0; i < n; i++) {
                    Object f = list.get(i);
                    if (f == null) continue;
                    Class<?> fc = f.getClass();
                    FiducialAccess fa = LL_FIDUCIALS.get(fc);
                    if (fa == null) {
                        fa = new FiducialAccess(fc);
                        LL_FIDUCIALS.putIfAbsent(fc, fa);
                    }
                    double id = Reflect.invokeDouble(f, fa.id, fa.key);
                    if (!Double.isNaN(id)) v.ids[k++] = id;
                    Object tagPose = Reflect.invoke(f, fa.targetPoseRobotSpace, NO_ARGS, fa.key);
                    if (readPose3d(tagPose, p3, Kinetic.Units.IN_PER_M)) {
                        double range = Math.sqrt(p3.x * p3.x + p3.y * p3.y + p3.z * p3.z);
                        if (range < best) {
                            best = range;
                            bestId = id;
                            bestBearing = -Reflect.invokeDouble(f, fa.txDeg, fa.key);
                            bestYaw = p3.yawDeg;
                        }
                    }
                }
                v.tags(k, n);
                if (best < Double.POSITIVE_INFINITY) {
                    v.tagId.put(bestId);
                    v.rangeIn.put(best);
                    v.bearingDeg.put(bestBearing);
                    v.yawDeg.put(bestYaw);
                }
            }

            double stale = Reflect.invokeDouble(r, ra.staleness, ra.key);
            double lat = Reflect.invokeDouble(r, ra.captureLatency, ra.key)
                    + Reflect.invokeDouble(r, ra.targetingLatency, ra.key) + (Double.isNaN(stale) ? 0 : stale);
            if (!Double.isNaN(lat)) v.latencyMs.put(lat);
            // A6: the frame's age from the Limelight's own latencies (never the wall-clock hub timestamp)
            if (!Double.isNaN(lat) && !Double.isNaN(stale)) kv.captureAgeMs(lat);
            Object stamp = Reflect.invoke(r, ra.stamp, NO_ARGS, ra.key);
            if (stamp instanceof Number) {
                double fps = v.frame(((Number) stamp).longValue(), System.nanoTime());
                if (!Double.isNaN(fps)) v.fps.put(fps);
            }
            v.status.put(!running ? "STOPPED" : !connected ? "DISCONNECTED"
                    : stale > LIMELIGHT_STALE_MS ? "STALE" : "OK");

            double tagCount = Reflect.invokeDouble(r, ra.botposeTagCount, ra.key);
            if (tagCount > 0) {
                boolean mt2 = megaTag2 && ra.botposeMt2 != null;
                Method bp = mt2 ? ra.botposeMt2 : ra.botpose;
                P3 p3 = P3S.get()[1];
                if (readPose3d(Reflect.invoke(r, bp, NO_ARGS, ra.key), p3, Kinetic.Units.IN_PER_M)
                        && !Double.isNaN(p3.yawRad)) {
                    v.robotPose(p3.x, p3.y, p3.yawRad, (int) tagCount);
                    stageStdDevs(kv, Reflect.invoke(r, mt2 ? ra.stddevMt2 : ra.stddevMt1, NO_ARGS, ra.key));
                }
                // A5: the MegaTag pose that was not selected (all zero = not computed, for example MegaTag 2 without
                // updateRobotOrientation)
                Method alt = mt2 ? ra.botpose : ra.botposeMt2;
                P3 alt3 = P3S.get()[0];
                if (alt != null && readPose3d(Reflect.invoke(r, alt, NO_ARGS, ra.key), alt3, Kinetic.Units.IN_PER_M)
                        && !Double.isNaN(alt3.yawRad) && !(alt3.x == 0 && alt3.y == 0 && alt3.yawRad == 0)) {
                    altPoseName(kv, vname, mt2);
                    kv.robotPoseAlt(alt3.x, alt3.y, alt3.yawRad);
                }
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.limelight", t);
        } finally {
            if (kv != null) kv.send();
        }
    }

    // ================================================================================================ VisionPortal AprilTags

    /**
     * One AprilTag detection class. SDK 12 keeps {@code id}, {@code decisionMargin}, and {@code metadata}
     * ({@code AprilTagMetadata}) on AprilTagSingleDetection, and {@code percentClusterFound} and {@code metadata}
     * ({@code AprilTagClusterMetadata}) on AprilTagClusterDetection (verified with javap against 12.0.0). Older SDKs
     * have no clusters and keep {@code id}, {@code decisionMargin}, and {@code metadata} on AprilTagDetection itself,
     * where {@code getField} finds them too. A detection class with no {@code metadata} field is read as before. Every
     * SDK keeps {@code rawPose} ({@code AprilTagPoseRaw}: public {@code x}, {@code y}, {@code z} in the detection's
     * {@code distanceUnit}) on AprilTagDetection.
     */
    private static final class DetectionAccess {
        final Field id, ftcPose, rawPose, robotPose, stamp, distanceUnit, metadata, margin, percent;
        /** A cluster detection (it has {@code percentClusterFound}). */
        final boolean cluster;
        final String key;

        DetectionAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            id = publicNumberField(c, new String[]{"id"});
            ftcPose = publicField(c, "ftcPose");
            rawPose = publicField(c, "rawPose");
            robotPose = publicField(c, "robotPose");
            distanceUnit = publicField(c, "distanceUnit");
            metadata = publicField(c, "metadata");
            stamp = publicNumberField(c, new String[]{"frameAcquisitionNanoTime"});
            margin = publicNumberField(c, new String[]{"decisionMargin"});
            percent = publicNumberField(c, new String[]{"percentClusterFound"});
            cluster = percent != null;
        }
    }

    /** {@code c.getField(name)} made accessible, or null. */
    private static Field publicField(Class<?> c, String name) {
        try {
            Field f = c.getField(name);
            try {
                f.setAccessible(true);
            } catch (Throwable ignored) {
            }
            return f;
        } catch (Throwable ignored) {
            return null;
        }
    }

    /**
     * Tag or cluster metadata ({@code AprilTagMetadata}, {@code AprilTagClusterMetadata}): public {@code fieldPosition}
     * ({@code VectorF}) and {@code fieldOrientation} ({@code Quaternion}); a cluster's members are the package-private
     * {@code clusterMembers} list or the protected {@code getMemberIds()}, both read with setAccessible.
     */
    private static final class TagMetaAccess {
        final Field position, orientation, members;
        final Method memberIds;
        final String key;
        /** The "no readable member list" note was written (it is logged once per class). */
        volatile boolean membersNoted;

        TagMetaAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            position = publicField(c, "fieldPosition");
            orientation = publicField(c, "fieldOrientation");
            members = Reflect.field(c, "clusterMembers");
            memberIds = members != null ? null : declaredMethod(c, "getMemberIds");
        }
    }

    /** {@code VectorF}: {@code getData()} returns its float components. */
    private static final class VectorAccess {
        final Method data;
        final String key;

        VectorAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            data = Reflect.method(c, "getData", 0);
        }
    }

    /** {@code Quaternion}: public float {@code w, x, y, z}. */
    private static final class QuatAccess {
        final Field w, x, y, z;
        final String key;

        QuatAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            w = publicNumberField(c, new String[]{"w"});
            x = publicNumberField(c, new String[]{"x"});
            y = publicNumberField(c, new String[]{"y"});
            z = publicNumberField(c, new String[]{"z"});
        }
    }

    /** A no-argument method declared on {@code c} or a superclass, any access, made accessible; null when absent. */
    private static Method declaredMethod(Class<?> c, String name) {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            try {
                Method m = k.getDeclaredMethod(name);
                m.setAccessible(true);
                return m;
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private static final ConcurrentHashMap<Class<?>, TagMetaAccess> TAG_METAS = new ConcurrentHashMap<Class<?>, TagMetaAccess>();
    private static final ConcurrentHashMap<Class<?>, VectorAccess> VECTORS = new ConcurrentHashMap<Class<?>, VectorAccess>();
    private static final ConcurrentHashMap<Class<?>, QuatAccess> QUATS = new ConcurrentHashMap<Class<?>, QuatAccess>();
    /** Below this, a field position component is zero and a quaternion component is 0 or 1. */
    private static final double META_EPS = 1e-6;

    private static TagMetaAccess tagMeta(Class<?> c) {
        TagMetaAccess a = TAG_METAS.get(c);
        if (a == null) {
            a = new TagMetaAccess(c);
            TAG_METAS.putIfAbsent(c, a);
        }
        return a;
    }

    /**
     * A1: true when the tag or cluster metadata places it on the field. The SDK gives a tag that its library has no field
     * position for a position of zero and an identity orientation (or null), which makes {@code robotPose} relative to
     * the tag; such a detection is not used for the robot pose. Null metadata has no field pose. Metadata of an unknown
     * shape (neither field present) counts as placed, so nothing is dropped that could not be checked.
     */
    static boolean hasFieldPose(Object meta) {
        if (meta == null) return false;
        TagMetaAccess ma = tagMeta(meta.getClass());
        if (ma.position == null && ma.orientation == null) return true;
        Object pos = Reflect.get(meta, ma.position, ma.key);
        Object rot = Reflect.get(meta, ma.orientation, ma.key);
        return !isZeroVector(pos) || !isIdentity(rot);
    }

    /** Null, or every component within {@link #META_EPS} of 0. An unreadable vector is not zero. */
    private static boolean isZeroVector(Object v) {
        if (v == null) return true;
        Class<?> c = v.getClass();
        VectorAccess va = VECTORS.get(c);
        if (va == null) {
            va = new VectorAccess(c);
            VECTORS.putIfAbsent(c, va);
        }
        Object data = Reflect.invoke(v, va.data, NO_ARGS, va.key);
        if (!(data instanceof float[])) return false;
        for (float f : (float[]) data) if (!(Math.abs(f) <= META_EPS)) return false;
        return true;
    }

    /** Null, the identity (w = ±1, x = y = z = 0), or all zero (unset). An unreadable quaternion is not identity. */
    private static boolean isIdentity(Object q) {
        if (q == null) return true;
        Class<?> c = q.getClass();
        QuatAccess qa = QUATS.get(c);
        if (qa == null) {
            qa = new QuatAccess(c);
            QUATS.putIfAbsent(c, qa);
        }
        double w = Reflect.getDouble(q, qa.w, qa.key), x = Reflect.getDouble(q, qa.x, qa.key),
                y = Reflect.getDouble(q, qa.y, qa.key), z = Reflect.getDouble(q, qa.z, qa.key);
        if (!(Math.abs(x) <= META_EPS) || !(Math.abs(y) <= META_EPS) || !(Math.abs(z) <= META_EPS)) return false;
        return Math.abs(Math.abs(w) - 1) <= META_EPS || Math.abs(w) <= META_EPS;
    }

    /**
     * A3: the number of member tags of a cluster's metadata, or -1 when it cannot be read (no metadata, or the member
     * list is not accessible: logged once per class).
     */
    static int clusterMembers(Object meta) {
        if (meta == null) return -1;
        TagMetaAccess ma = tagMeta(meta.getClass());
        Object list = ma.members != null ? Reflect.get(meta, ma.members, ma.key)
                : Reflect.invoke(meta, ma.memberIds, NO_ARGS, ma.key);
        if (list instanceof java.util.Collection) return ((java.util.Collection<?>) list).size();
        if (!ma.membersNoted) {
            ma.membersNoted = true;
            Reflect.note("aprilTags:members:" + meta.getClass().getName(), ma.key
                    + " has no readable member list; each cluster counts as 1 tag");
        }
        return -1;
    }

    /**
     * A3: the tags of a cluster detection seen in this frame: its member count times {@code percentClusterFound}
     * percent, rounded, at least 1 and at most the member count; the member count when the percent is missing; 1 when
     * the members cannot be read.
     */
    static int clusterTagsFound(int members, double percent) {
        if (members <= 0) return 1;
        if (Double.isNaN(percent)) return members;
        long found = Math.round(members * percent / 100.0);
        return (int) Math.max(1, Math.min(members, found));
    }

    /**
     * A2: true when detection A should give the robot pose rather than detection B. The order is a constant: (1) a
     * cluster before a single tag, and among clusters the one with more tags found; (2) the smaller
     * {@code ftcPose.range} (a missing range is farthest); (3) among single tags, the larger decision margin (clusters
     * have none). A full tie keeps B (the earlier detection).
     */
    static boolean betterPose(boolean aCluster, int aFound, double aRange, double aMargin, boolean bCluster, int bFound,
            double bRange, double bMargin) {
        if (aCluster != bCluster) return aCluster;
        if (aCluster && aFound != bFound) return aFound > bFound;
        double ar = Double.isNaN(aRange) ? Double.POSITIVE_INFINITY : aRange;
        double br = Double.isNaN(bRange) ? Double.POSITIVE_INFINITY : bRange;
        if (ar != br) return ar < br;
        if (!aCluster) {
            double am = Double.isNaN(aMargin) ? Double.NEGATIVE_INFINITY : aMargin;
            double bm = Double.isNaN(bMargin) ? Double.NEGATIVE_INFINITY : bMargin;
            if (am != bm) return am > bm;
        }
        return false;
    }

    /** AprilTagPoseFtc: public fields {@code x, y, z, yaw, pitch, roll, range, bearing, elevation}. */
    private static final class FtcPoseAccess {
        final Field range, bearing, elevation, yaw;
        final String key;

        FtcPoseAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            range = publicNumberField(c, new String[]{"range"});
            bearing = publicNumberField(c, new String[]{"bearing"});
            elevation = publicNumberField(c, new String[]{"elevation"});
            yaw = publicNumberField(c, new String[]{"yaw"});
        }
    }

    private static final ConcurrentHashMap<Class<?>, Method> TAG_SOURCES = new ConcurrentHashMap<Class<?>, Method>();
    private static final ConcurrentHashMap<Class<?>, DetectionAccess> DETECTIONS = new ConcurrentHashMap<Class<?>, DetectionAccess>();
    private static final ConcurrentHashMap<Class<?>, FtcPoseAccess> FTC_POSES = new ConcurrentHashMap<Class<?>, FtcPoseAccess>();
    private static final ConcurrentHashMap<Class<?>, Method[]> PORTALS = new ConcurrentHashMap<Class<?>, Method[]>();
    /** Marker for "this class has no getDetections()" in {@link #TAG_SOURCES}. */
    private static final Method NO_METHOD = Reflect.method(Object.class, "toString", 0);

    /** Publishes VisionPortal AprilTags with angles in degrees. Same as {@code aprilTags(source, name, false, null)}. */
    public static void aprilTags(Object processorOrDetections, String name) {
        aprilTags(processorOrDetections, name, false, null);
    }

    /** Same as {@code aprilTags(source, name, anglesInRadians, null)}. */
    public static void aprilTags(Object processorOrDetections, String name, boolean anglesInRadians) {
        aprilTags(processorOrDetections, name, anglesInRadians, null);
    }

    /**
     * Publishes VisionPortal AprilTag detections as camera {@code name} (null = "AprilTags"):
     * <ul>
     *   <li>{@code valid} (any detection), {@code tags} (ids; cluster detections have none), {@code tagCount} (every
     *   tag in view: a cluster counts the members found, its member count from the metadata times
     *   {@code percentClusterFound}, or 1 when the metadata cannot be read);</li>
     *   <li>the nearest tag with an {@code ftcPose}: {@code tagId} (NaN for a cluster), {@code rangeIn},
     *   {@code bearingDeg} (+ = left, the SDK convention), {@code yawDeg}, {@code tx = -bearing} (+ = right, the
     *   Limelight convention), and {@code ty = elevation};</li>
     *   <li>{@code latencyMs} from the newest {@code frameAcquisitionNanoTime} to now;</li>
     *   <li>{@code fps} and {@code status} from {@code visionPortal} when given ({@code getFps()},
     *   {@code getCameraState()} name); otherwise fps counted from distinct frame times while tags are in view, and
     *   status {@code OK} or {@code NO_TAGS};</li>
     *   <li>the robot pose when a detection has {@code robotPose} (SDK 10.1+ with a camera pose set) as
     *   {@code Field/<name>} (inches, radians, frame {@code ftc}, role {@code visionPose}), with the tags behind every
     *   usable pose as the tag count. A detection whose metadata has no field pose (position zero and orientation
     *   identity, or null, such as DECODE's obelisk tags) is never used for it, though its {@code ftcPose} leaves are
     *   still published. Among the rest the pose comes from, in this fixed order: a cluster before a single tag (the
     *   cluster with the most tags found first), then the smallest {@code ftcPose.range}, then (single tags) the larger
     *   {@code decisionMargin}.</li>
     * </ul>
     * Through {@code Kinetic.vision(name)} (see {@link com.kinetic.KineticVision}; the adapter sets that handle to
     * inches, radian pose headings, and frame {@code ftc} on every call, so leave its units alone) it also publishes:
     * <ul>
     *   <li>per detection, for the first {@value com.kinetic.KineticVision#MAX_DETECTIONS} in list order, the parallel
     *   arrays under {@code <name>/det/}: {@code id} (-1 for a cluster, which has no id), {@code x}, {@code y}, and
     *   {@code z} (the {@code rawPose} translation in inches, in the SDK's camera frame: x right, y down, z forward),
     *   {@code yaw}, {@code pitch}, and {@code roll} (the {@code ftcPose} angles in degrees), and {@code margin} (the
     *   decision margin; NaN for a cluster); plus {@code rx}, {@code ry}, and {@code rh} (that detection's own
     *   {@code robotPose} in inches and degrees, frame {@code ftc}), which are NaN for a detection with no
     *   {@code robotPose} or no field pose (the same rule as the robot pose above);</li>
     *   <li>{@code cluster} and {@code clusterPct}: the name ({@code AprilTagClusterMetadata.name}, else its
     *   {@code shortName}, else empty) and {@code percentClusterFound} of the cluster detection with the most tags
     *   found (then the nearest);</li>
     *   <li>{@code captureAgeMs}: the age of the newest frame, now minus {@code frameAcquisitionNanoTime} (the
     *   {@code System.nanoTime()} clock for UVC webcams).</li>
     * </ul>
     * When nothing is in view the {@code det/} arrays keep their last values; read {@code valid} first.
     *
     * <p>Reads {@code getDetections()} (never {@code getFreshDetections()}, which would take fresh frames away from the
     * team's code). Distances use the detection's {@code distanceUnit} (inches by default); angles are degrees unless
     * the processor was built with radians ({@code anglesInRadians}). Verified against FTC SDK 12.0.0, where {@code id}
     * moved from {@code AprilTagDetection} to {@code AprilTagSingleDetection}; older SDKs are read the same way.
     *
     * @param processorOrDetections an {@code AprilTagProcessor} or a {@code List} of {@code AprilTagDetection}; null
     *                              logs once and returns
     * @param name                  camera name (null = "AprilTags")
     * @param anglesInRadians       true when the processor reports angles in radians
     * @param visionPortal          the {@code VisionPortal}, for fps and camera state, or null
     */
    public static void aprilTags(Object processorOrDetections, String name, boolean anglesInRadians, Object visionPortal) {
        if (Reflect.off()) return;
        com.kinetic.KineticVision kv = null;
        try {
            if (processorOrDetections == null) {
                Reflect.note("aprilTags:null", "Kinetic.aprilTags: the processor is null; nothing published");
                return;
            }
            List<?> list;
            if (processorOrDetections instanceof List) {
                list = (List<?>) processorOrDetections;
            } else {
                Class<?> c = processorOrDetections.getClass();
                Method m = TAG_SOURCES.get(c);
                if (m == null) {
                    Method found = Reflect.method(c, "getDetections", 0);
                    m = found == null ? NO_METHOD : found;
                    TAG_SOURCES.putIfAbsent(c, m);
                    if (found == null) {
                        Reflect.note("aprilTags:" + c.getName(), "Kinetic.aprilTags: " + c.getName()
                                + " has no getDetections() and is not a List; nothing published");
                    }
                }
                if (m == NO_METHOD) return;
                Object o = Reflect.invoke(processorOrDetections, m, NO_ARGS, "Kinetic.aprilTags: getDetections");
                list = o instanceof List ? (List<?>) o : null;
            }
            String vname = nameOr(name, "AprilTags");
            Out.Vision v = Out.vision(vname);
            kv = visionHandle(vname);
            int n = list == null ? 0 : list.size();
            v.ensureIds(n);
            double angScale = anglesInRadians ? 180.0 / Math.PI : 1.0;
            // A3 and A4: per-detection arrays (up to KineticVision's cap) and the cluster with the most tags found
            int staged = 0;
            boolean haveCluster = false;
            Object clusterMeta = null;
            int clusterFound = 0;
            double clusterPct = Double.NaN, clusterRange = Double.NaN;
            double best = Double.POSITIVE_INFINITY, bestId = Double.NaN, bestBearing = Double.NaN,
                    bestElev = Double.NaN, bestYaw = Double.NaN;
            long newest = 0;
            int k = 0;
            int tagCount = 0;
            // the robot pose: the best detection with a usable pose (A1, A2) and the tags behind every usable pose
            Object robotPose = null;
            int poseTags = 0;
            boolean poseCluster = false;
            int poseFound = 0;
            double poseRange = Double.NaN, poseMargin = Double.NaN;
            for (int i = 0; i < n; i++) {
                Object d = list.get(i);
                if (d == null) continue;
                Class<?> dc = d.getClass();
                DetectionAccess da = DETECTIONS.get(dc);
                if (da == null) {
                    da = new DetectionAccess(dc);
                    DETECTIONS.putIfAbsent(dc, da);
                }
                double id = da.id == null ? Double.NaN : Reflect.getDouble(d, da.id, da.key);
                if (!Double.isNaN(id)) v.ids[k++] = id;
                if (da.stamp != null) {
                    long s = (long) Reflect.getDouble(d, da.stamp, da.key);
                    if (s > newest) newest = s;
                }
                Object meta = da.metadata == null ? null : Reflect.get(d, da.metadata, da.key);
                // A3: a cluster counts the tags of it found in this frame
                double pct = da.cluster ? Reflect.getDouble(d, da.percent, da.key) : Double.NaN;
                int tags = da.cluster ? clusterTagsFound(clusterMembers(meta), pct) : 1;
                tagCount += tags;
                Object fp = Reflect.get(d, da.ftcPose, da.key);
                FtcPoseAccess fa = null;
                double range = Double.NaN;
                double unit = Reflect.inchesPer(Reflect.enumName(Reflect.get(d, da.distanceUnit, da.key)));
                if (Double.isNaN(unit)) unit = 1.0;
                if (fp != null) {
                    fa = FTC_POSES.get(fp.getClass());
                    if (fa == null) {
                        fa = new FtcPoseAccess(fp.getClass());
                        FTC_POSES.putIfAbsent(fp.getClass(), fa);
                    }
                    range = Reflect.getDouble(fp, fa.range, fa.key) * unit;
                }
                // A1: a tag with no field pose (zero position, identity orientation) gives a tag-relative robotPose
                Object rp = Reflect.get(d, da.robotPose, da.key);
                boolean usable = rp != null && (da.metadata == null || hasFieldPose(meta));
                if (staged < com.kinetic.KineticVision.MAX_DETECTIONS) {
                    stageDetection(kv, d, da, fp, id, unit, angScale, usable ? rp : null);
                    staged++;
                }
                if (da.cluster && (!haveCluster || tags > clusterFound || (tags == clusterFound
                        && (Double.isNaN(clusterRange) ? !Double.isNaN(range) : range < clusterRange)))) {
                    haveCluster = true;
                    clusterMeta = meta;
                    clusterFound = tags;
                    clusterPct = pct;
                    clusterRange = range;
                }
                if (usable) {
                    poseTags += tags;
                    double margin = da.margin == null ? Double.NaN : Reflect.getDouble(d, da.margin, da.key);
                    if (robotPose == null || betterPose(da.cluster, tags, range, margin, poseCluster, poseFound,
                            poseRange, poseMargin)) {
                        robotPose = rp;
                        poseCluster = da.cluster;
                        poseFound = tags;
                        poseRange = range;
                        poseMargin = margin;
                    }
                }
                // the nearest detection's ftcPose leaves, with or without a field pose
                if (fa != null && range < best) {
                    best = range;
                    bestId = id;
                    bestBearing = Reflect.getDouble(fp, fa.bearing, fa.key) * angScale;
                    bestElev = Reflect.getDouble(fp, fa.elevation, fa.key) * angScale;
                    bestYaw = Reflect.getDouble(fp, fa.yaw, fa.key) * angScale;
                }
            }
            v.valid.put(n > 0);
            v.tags(k, tagCount);
            if (best < Double.POSITIVE_INFINITY) {
                v.tagId.put(bestId);
                v.rangeIn.put(best);
                v.bearingDeg.put(bestBearing);
                v.yawDeg.put(bestYaw);
                v.tx.put(-bestBearing);
                v.ty.put(bestElev);
            }
            long now = System.nanoTime();
            if (newest > 0) {
                v.latencyMs.put((now - newest) / 1e6);
                kv.captureAgeMs((now - newest) / 1e6);
            }
            if (haveCluster) kv.cluster(clusterName(clusterMeta), clusterPct);

            Method[] pm = null;
            if (visionPortal != null) {
                Class<?> pc = visionPortal.getClass();
                pm = PORTALS.get(pc);
                if (pm == null) {
                    pm = new Method[]{Reflect.method(pc, "getFps", 0), Reflect.method(pc, "getCameraState", 0)};
                    PORTALS.putIfAbsent(pc, pm);
                }
            }
            double fps = pm != null && pm[0] != null ? Reflect.invokeDouble(visionPortal, pm[0], "Kinetic.aprilTags: getFps")
                    : newest > 0 ? v.frame(newest, now) : Double.NaN;
            if (!Double.isNaN(fps)) v.fps.put(fps);
            String state = pm != null && pm[1] != null
                    ? Reflect.enumName(Reflect.invoke(visionPortal, pm[1], NO_ARGS, "Kinetic.aprilTags: getCameraState"))
                    : null;
            v.status.put(state != null ? state : n > 0 ? "OK" : "NO_TAGS");

            if (robotPose != null) {
                P3 p3 = P3S.get()[1];
                if (readPose3d(robotPose, p3, 1.0) && !Double.isNaN(p3.yawRad)) {
                    v.robotPose(p3.x, p3.y, p3.yawRad, poseTags);
                }
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.aprilTags", t);
        } finally {
            if (kv != null) kv.send();
        }
    }

    // --- v1-adapt --- (7c S6: KineticVision leaves for AprilTags and the Limelight, and color blobs)

    /**
     * The {@code Kinetic.vision(name)} handle an adapter stages its extra leaves on, set to the units the adapters pass:
     * inches, radian pose headings, and frame {@code ftc} (each setter is a no-op when nothing changed).
     */
    private static com.kinetic.KineticVision visionHandle(String name) {
        return Kinetic.vision(name).inInches().poseDegrees(false).frame("ftc");
    }

    /** {@code AprilTagPoseRaw}: public {@code x}, {@code y}, {@code z} in the detection's {@code distanceUnit}. */
    private static final class RawPoseAccess {
        final Field x, y, z;
        final String key;

        RawPoseAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            x = publicNumberField(c, new String[]{"x"});
            y = publicNumberField(c, new String[]{"y"});
            z = publicNumberField(c, new String[]{"z"});
        }
    }

    /** {@code AprilTagPoseFtc} angles: public {@code yaw}, {@code pitch}, {@code roll}. */
    private static final class FtcAnglesAccess {
        final Field yaw, pitch, roll;
        final String key;

        FtcAnglesAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            yaw = publicNumberField(c, new String[]{"yaw"});
            pitch = publicNumberField(c, new String[]{"pitch"});
            roll = publicNumberField(c, new String[]{"roll"});
        }
    }

    /** {@code AprilTagClusterMetadata}: public {@code name} and {@code shortName}. */
    private static final class ClusterNameAccess {
        final Field name, shortName;
        final String key;

        ClusterNameAccess(Class<?> c) {
            key = "Kinetic.aprilTags: " + c.getName();
            name = publicField(c, "name");
            shortName = publicField(c, "shortName");
        }
    }

    private static final ConcurrentHashMap<Class<?>, RawPoseAccess> RAW_POSES = new ConcurrentHashMap<Class<?>, RawPoseAccess>();
    private static final ConcurrentHashMap<Class<?>, FtcAnglesAccess> FTC_ANGLES = new ConcurrentHashMap<Class<?>, FtcAnglesAccess>();
    private static final ConcurrentHashMap<Class<?>, ClusterNameAccess> CLUSTER_NAMES = new ConcurrentHashMap<Class<?>, ClusterNameAccess>();

    /** The id {@code det/id} carries for a detection without one (an SDK 12 cluster detection). */
    static final int NO_DETECTION_ID = -1;

    /**
     * A4: stages one detection on {@code kv}: the {@code rawPose} translation in inches ({@code inPer} inches per
     * {@code distanceUnit}), the {@code ftcPose} angles in degrees ({@code angScale} degrees per reported unit), the
     * decision margin (NaN for a cluster), and, when {@code usablePose} is not null, that detection's robot pose.
     */
    private static void stageDetection(com.kinetic.KineticVision kv, Object d, DetectionAccess da, Object fp, double id,
            double inPer, double angScale, Object usablePose) {
        double x = Double.NaN, y = Double.NaN, z = Double.NaN;
        Object raw = Reflect.get(d, da.rawPose, da.key);
        if (raw != null) {
            Class<?> rc = raw.getClass();
            RawPoseAccess ra = RAW_POSES.get(rc);
            if (ra == null) {
                ra = new RawPoseAccess(rc);
                RAW_POSES.putIfAbsent(rc, ra);
            }
            x = Reflect.getDouble(raw, ra.x, ra.key) * inPer;
            y = Reflect.getDouble(raw, ra.y, ra.key) * inPer;
            z = Reflect.getDouble(raw, ra.z, ra.key) * inPer;
        }
        double yaw = Double.NaN, pitch = Double.NaN, roll = Double.NaN;
        if (fp != null) {
            Class<?> fc = fp.getClass();
            FtcAnglesAccess aa = FTC_ANGLES.get(fc);
            if (aa == null) {
                aa = new FtcAnglesAccess(fc);
                FTC_ANGLES.putIfAbsent(fc, aa);
            }
            yaw = Reflect.getDouble(fp, aa.yaw, aa.key) * angScale;
            pitch = Reflect.getDouble(fp, aa.pitch, aa.key) * angScale;
            roll = Reflect.getDouble(fp, aa.roll, aa.key) * angScale;
        }
        double margin = da.cluster || da.margin == null ? Double.NaN : Reflect.getDouble(d, da.margin, da.key);
        kv.detection(Double.isNaN(id) ? NO_DETECTION_ID : (int) id, x, y, z, yaw, pitch, roll, margin);
        if (usablePose != null) {
            P3 p3 = P3S.get()[0];
            if (readPose3d(usablePose, p3, 1.0) && !Double.isNaN(p3.yawDeg)) {
                kv.detectionRobotPose(p3.x, p3.y, p3.yawDeg);
            }
        }
    }

    /** A3: a cluster's {@code name}, else its {@code shortName}, else empty (no metadata or neither field). */
    private static String clusterName(Object meta) {
        if (meta == null) return "";
        Class<?> c = meta.getClass();
        ClusterNameAccess a = CLUSTER_NAMES.get(c);
        if (a == null) {
            a = new ClusterNameAccess(c);
            CLUSTER_NAMES.putIfAbsent(c, a);
        }
        Object n = Reflect.get(meta, a.name, a.key);
        if (!(n instanceof String) || ((String) n).isEmpty()) n = Reflect.get(meta, a.shortName, a.key);
        return n instanceof String ? (String) n : "";
    }

    /**
     * A5: the Limelight's MegaTag standard deviations ({@code double[6]}: x, y, z in meters, then roll, pitch, yaw in
     * degrees) staged as {@code stdDevs}: x and y in inches, yaw in radians. Anything shorter or not finite is skipped.
     */
    private static void stageStdDevs(com.kinetic.KineticVision kv, Object stddev) {
        if (!(stddev instanceof double[])) return;
        double[] s = (double[]) stddev;
        if (s.length < 6) return;
        double x = s[0] * Kinetic.Units.IN_PER_M, y = s[1] * Kinetic.Units.IN_PER_M, h = Math.toRadians(s[5]);
        if (Double.isNaN(x) || Double.isNaN(y) || Double.isNaN(h)) return;
        kv.stdDevs(x, y, h);
    }

    /** The two alternate pose names of one Limelight, built once, and which one its handle has now. */
    private static final class AltNames {
        final String mt1, mt2;
        /** 0 = never set, 1 = "MT1", 2 = "MT2". */
        volatile int applied;

        AltNames(String name) {
            mt1 = name + " MT1";
            mt2 = name + " MT2";
        }
    }

    private static final ConcurrentHashMap<String, AltNames> ALT_NAMES = new ConcurrentHashMap<String, AltNames>();

    /**
     * A5: names the handle's alternate pose after the MegaTag that was not selected ({@code Field/<name> MT1} when the
     * main pose is MegaTag 2, else {@code Field/<name> MT2}); renames only when that changes.
     */
    private static void altPoseName(com.kinetic.KineticVision kv, String name, boolean mainIsMt2) {
        AltNames a = ALT_NAMES.get(name);
        if (a == null) {
            AltNames n = new AltNames(name);
            a = ALT_NAMES.putIfAbsent(name, n);
            if (a == null) a = n;
        }
        int want = mainIsMt2 ? 1 : 2;
        if (a.applied != want) {
            kv.leaf(com.kinetic.KineticRoles.VISION_POSE_ALT, want == 1 ? a.mt1 : a.mt2);
            a.applied = want;
        }
    }

    // color blobs (A8)

    /**
     * SDK 12 {@code ColorBlobLocatorProcessor.Blob}: {@code getBoxFit()} returns an OpenCV {@code RotatedRect}. The
     * method is looked up on the nearest public class (the public abstract {@code Blob}; the SDK's
     * {@code BlobImpl} is package-private). A class without it is logged once.
     */
    private static final class BlobAccess {
        final Method boxFit;
        final String key;

        BlobAccess(Class<?> c) {
            Class<?> pub = publicType(c);
            key = "Kinetic.colorBlobs: " + pub.getName();
            boxFit = Reflect.method(pub, "getBoxFit", 0);
            if (boxFit == null) Reflect.note("colorBlobs:boxFit:" + pub.getName(), key
                    + " has no getBoxFit(); its blobs publish no box");
        }
    }

    /**
     * OpenCV {@code RotatedRect}: public {@code center} ({@code Point}), {@code size} ({@code Size}), and
     * {@code angle} (degrees), read as fields. A class missing one is logged once and gives no box.
     */
    private static final class RotatedRectAccess {
        final Field center, size, angle;
        final boolean ok;
        final String key;

        RotatedRectAccess(Class<?> c) {
            key = "Kinetic.colorBlobs: " + c.getName();
            center = publicField(c, "center");
            size = publicField(c, "size");
            angle = publicNumberField(c, new String[]{"angle"});
            ok = center != null && size != null && angle != null;
            if (!ok) Reflect.note("colorBlobs:rect:" + c.getName(), key
                    + " has no public center, size, and angle fields; no box published");
        }
    }

    /** Two public number fields of a small value class: OpenCV {@code Point} (x, y) or {@code Size} (width, height). */
    private static final class PairAccess {
        final Field a, b;
        final String key;

        PairAccess(Class<?> c, String an, String bn) {
            key = "Kinetic.colorBlobs: " + c.getName();
            a = publicNumberField(c, new String[]{an});
            b = publicNumberField(c, new String[]{bn});
            if (a == null || b == null) Reflect.note("colorBlobs:pair:" + c.getName(), key + " has no public " + an
                    + " and " + bn + " number fields; no box published");
        }
    }

    private static final ConcurrentHashMap<Class<?>, BlobAccess> BLOBS = new ConcurrentHashMap<Class<?>, BlobAccess>();
    private static final ConcurrentHashMap<Class<?>, RotatedRectAccess> ROTATED_RECTS = new ConcurrentHashMap<Class<?>, RotatedRectAccess>();
    private static final ConcurrentHashMap<Class<?>, PairAccess> CV_POINTS = new ConcurrentHashMap<Class<?>, PairAccess>();
    private static final ConcurrentHashMap<Class<?>, PairAccess> CV_SIZES = new ConcurrentHashMap<Class<?>, PairAccess>();
    /** Argument classes already logged as "not a List" by {@link #colorBlobs}. */
    private static final ConcurrentHashMap<Class<?>, Boolean> NOT_BLOB_LISTS = new ConcurrentHashMap<Class<?>, Boolean>();

    /** {@code c} or its nearest superclass that is public (and whose enclosing classes are public); else {@code c}. */
    private static Class<?> publicType(Class<?> c) {
        for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
            boolean pub = true;
            for (Class<?> e = k; e != null && pub; e = e.getEnclosingClass()) {
                pub = java.lang.reflect.Modifier.isPublic(e.getModifiers());
            }
            if (pub) return k;
        }
        return c;
    }

    private static PairAccess pair(ConcurrentHashMap<Class<?>, PairAccess> map, Class<?> c, String an, String bn) {
        PairAccess p = map.get(c);
        if (p == null) {
            p = new PairAccess(c, an, bn);
            map.putIfAbsent(c, p);
        }
        return p;
    }

    /**
     * Publishes the color blobs of an FTC SDK 12 {@code ColorBlobLocatorProcessor} as camera {@code name} (null =
     * "ColorBlobs") through {@code Kinetic.vision(name)} (see {@link com.kinetic.KineticVision}):
     * <ul>
     *   <li>{@code valid}: true when at least one blob gave a box this loop (blobs without a readable box do not
     *   count, so {@code valid} never vouches for last loop's boxes);</li>
     *   <li>per blob, for the first {@value com.kinetic.KineticVision#MAX_DETECTIONS} in list order (sort or
     *   filter the list first to choose which ones), the parallel arrays under
     *   {@code <name>/box/}: {@code cx}, {@code cy}, {@code w}, {@code h} (pixels), and {@code angle} (degrees) from
     *   {@code getBoxFit()} (an OpenCV {@code RotatedRect}: {@code center}, {@code size}, {@code angle}).</li>
     * </ul>
     * The blob list carries no frame size, so call {@code Kinetic.vision(name).imageSize(width, height)} once with the
     * camera resolution; the app needs it to scale the boxes over the camera stream. When no blob is in view the
     * {@code box/} arrays keep their last values; read {@code valid} first. A blob class without {@code getBoxFit()}, or
     * a box without public {@code center}, {@code size}, and {@code angle} fields, is skipped and logged once. Use a
     * name of its own (not the name of an AprilTag or Limelight camera), since {@code valid} would be shared.
     *
     * <pre>
     *   List&lt;ColorBlobLocatorProcessor.Blob&gt; blobs = colorLocator.getBlobs();
     *   KineticAdapters.colorBlobs(blobs, "ColorBlobs");
     * </pre>
     * Reads only; never calls anything that changes the processor. Verified against FTC SDK 12.0.0.
     *
     * @param blobList a {@code List} of {@code ColorBlobLocatorProcessor.Blob} (from {@code getBlobs()}); null logs once
     *                 and returns
     * @param name     camera name (null = "ColorBlobs")
     */
    public static void colorBlobs(Object blobList, String name) {
        if (Reflect.off()) return;
        com.kinetic.KineticVision kv = null;
        try {
            if (blobList == null) {
                Reflect.note("colorBlobs:null", "Kinetic.colorBlobs: the blob list is null; nothing published");
                return;
            }
            if (!(blobList instanceof List)) {
                Class<?> c = blobList.getClass();
                if (NOT_BLOB_LISTS.putIfAbsent(c, Boolean.TRUE) == null) {
                    Reflect.warn("Kinetic.colorBlobs: " + c.getName() + " is not a List of blobs; nothing published");
                }
                return;
            }
            List<?> list = (List<?>) blobList;
            kv = visionHandle(nameOr(name, "ColorBlobs"));
            int n = list.size();
            int boxes = 0;
            for (int i = 0; i < n && boxes < com.kinetic.KineticVision.MAX_DETECTIONS; i++) {
                Object b = list.get(i);
                if (b == null) continue;
                Class<?> bc = b.getClass();
                BlobAccess ba = BLOBS.get(bc);
                if (ba == null) {
                    ba = new BlobAccess(bc);
                    BLOBS.putIfAbsent(bc, ba);
                }
                if (ba.boxFit == null) continue;
                Object rr = Reflect.invoke(b, ba.boxFit, NO_ARGS, ba.key);
                if (rr == null) continue;
                Class<?> rc = rr.getClass();
                RotatedRectAccess ra = ROTATED_RECTS.get(rc);
                if (ra == null) {
                    ra = new RotatedRectAccess(rc);
                    ROTATED_RECTS.putIfAbsent(rc, ra);
                }
                if (!ra.ok) continue;
                Object center = Reflect.get(rr, ra.center, ra.key);
                Object size = Reflect.get(rr, ra.size, ra.key);
                if (center == null || size == null) continue;
                PairAccess pa = pair(CV_POINTS, center.getClass(), "x", "y");
                PairAccess sa = pair(CV_SIZES, size.getClass(), "width", "height");
                double cx = Reflect.getDouble(center, pa.a, pa.key), cy = Reflect.getDouble(center, pa.b, pa.key);
                double w = Reflect.getDouble(size, sa.a, sa.key), h = Reflect.getDouble(size, sa.b, sa.key);
                double angle = Reflect.getDouble(rr, ra.angle, ra.key);
                if (Double.isNaN(cx) || Double.isNaN(cy) || Double.isNaN(w) || Double.isNaN(h) || Double.isNaN(angle)) {
                    continue;
                }
                kv.box(cx, cy, w, h, angle);
                boxes++;
            }
            // valid only when this loop's box arrays are fresh: a loop with no box leaves the last arrays in place
            kv.valid(boxes > 0);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.colorBlobs", t);
        } finally {
            if (kv != null) kv.send();
        }
    }

    // --- v1-adapt --- end

    // ================================================================================================ FTC Dashboard packet

    /**
     * One TelemetryPacket class: private {@code data} map (or {@code getData()}), {@code log} list, and the two canvases
     * ({@code field}, then {@code fieldOverlay}).
     */
    private static final class PacketAccess {
        final Field data, log, overlay, fieldCanvas;
        final Method getData;
        final String key;

        PacketAccess(Class<?> c) {
            key = "Kinetic.ftcDashboardPacket: " + c.getName();
            Field d = Reflect.field(c, "data");
            data = d != null && Map.class.isAssignableFrom(d.getType()) ? d : null;
            getData = data != null ? null : Reflect.method(c, "getData", 0);
            Field l = Reflect.field(c, "log");
            log = l != null && List.class.isAssignableFrom(l.getType()) ? l : null;
            overlay = Reflect.field(c, "fieldOverlay");
            fieldCanvas = Reflect.field(c, "field");
            if (data == null && getData == null) {
                Reflect.note(key, key + " has no data map; nothing published");
            }
        }
    }

    /** Per-prefix state: key to topic name cache, the last log lines seen, and the overlay mirror's state. */
    private static final class PacketState {
        final String prefix;
        final ConcurrentHashMap<String, String> names = new ConcurrentHashMap<String, String>();
        List<String> lastLog = new ArrayList<String>();
        /** The overlay's group: the prefix without its trailing "/", or "Dash" when there is none. */
        final String group;
        /** {@code Field/<group>/Overlay}, made at the first non-empty overlay. */
        Out.Slot overlaySlot;
        /** When the overlay was last converted ({@code overlayNowNs()}), and whether it ever was. */
        long overlayAtNs;
        boolean overlayDone;
        /** The reused JSON builder and the value last published from it. */
        final StringBuilder overlayJson = new StringBuilder(512);
        com.kinetic.core.Json.Raw overlayLast;

        PacketState(String prefix) {
            this.prefix = prefix;
            String g = prefix.isEmpty() ? "" : prefix.substring(0, prefix.length() - 1);
            group = g.isEmpty() ? "Dash" : g;
        }

        String name(String key) {
            if (prefix.isEmpty()) return key;
            String n = names.get(key);
            if (n == null) {
                n = prefix + key;
                names.putIfAbsent(key, n);
            }
            return n;
        }
    }

    private static final ConcurrentHashMap<Class<?>, PacketAccess> PACKETS = new ConcurrentHashMap<Class<?>, PacketAccess>();
    /** Packet state by the prefix as passed (one lookup, no allocation per call). */
    private static final ConcurrentHashMap<String, PacketState> PACKET_STATES = new ConcurrentHashMap<String, PacketState>();
    /** Packet state by normalized prefix ("Dash/"). */
    private static final ConcurrentHashMap<String, PacketState> PACKET_STATES_BY_PREFIX = new ConcurrentHashMap<String, PacketState>();

    /** Mirrors an FTC Dashboard {@code TelemetryPacket}: its keys as topic names, its drawing as Field/Dash/Overlay. */
    public static void ftcDashboardPacket(Object telemetryPacket) {
        ftcDashboardPacket(telemetryPacket, null, null);
    }

    /**
     * Same as {@code ftcDashboardPacket(telemetryPacket, prefix, "ftc")}: the packet's field drawing is in FTC
     * Dashboard's own coordinates.
     *
     * @param telemetryPacket the packet; null logs once and returns
     * @param prefix          topic prefix (for example "Dash"), or null for none
     */
    public static void ftcDashboardPacket(Object telemetryPacket, String prefix) {
        ftcDashboardPacket(telemetryPacket, prefix, null);
    }

    /**
     * Mirrors an FTC Dashboard {@code TelemetryPacket} ({@code com.acmerobotics.dashboard.telemetry}) into Kinetic
     * topics, so a team can keep its {@code packet.put(...)} calls and its {@code packet.fieldOverlay()} drawing.
     *
     * <p><b>Values.</b> Each key becomes a topic (under {@code prefix + "/"} when a prefix is given). {@code put} has
     * already turned every value into text, so each one is published as a number when it parses as one ({@code NaN}
     * and {@code Infinity} included, so a value never flips type), as a boolean for {@code true}/{@code false}, and as
     * text otherwise. Lines added with {@code addLine} go to the Kinetic log ({@code info}, source {@code dashboard})
     * when they change.
     *
     * <p><b>Field drawing.</b> The packet's {@code field} canvas, then its {@code fieldOverlay()} canvas, is published
     * as topic {@code Field/<prefix>/Overlay} ({@code Field/Dash/Overlay} without a prefix): kind {@code field}, a
     * field overlay whose {@code canvas} list holds FTC Dashboard's own operations (circle, polygon, polyline, stroke,
     * fill, stroke width, alpha, translate, rotation, scale, text, grid, and spline) with {@code meta.role}
     * {@code fieldOverlay} and {@code meta.group} = the prefix. The Field widget draws it with FTC Dashboard's rules.
     * FTC Dashboard's default field (its season image and grid) is left out, because Kinetic draws its own field;
     * other images are skipped too, since they point at files FTC Dashboard hosts. The drawing is converted at most
     * every 100 ms per prefix (FTC Dashboard's own batching) and only when it is not empty, so the latest drawing
     * stays up; at most 2,000 operations are kept (the rest are skipped and logged once). Within those 100 ms a call
     * reads nothing from the canvases and allocates nothing for the drawing.
     *
     * <p>Reads the packet's private {@code data} map (a {@code SortedMap<String, String>}, else a {@code getData()}
     * method), its {@code log} list, and the private {@code ops} list of each canvas, by reflection; it calls nothing
     * else on the packet and nothing on its canvases. Operation types are matched by the {@code SerializedName} names FTC Dashboard
     * sends to its own page. Cost: one string parse per key per call; call it where you call
     * {@code sendTelemetryPacket}. Does not send the packet to FTC Dashboard. Does nothing in competition mode.
     *
     * @param telemetryPacket the packet; null logs once and returns
     * @param prefix          topic prefix (for example "Dash"), or null for none
     * @param frame           the coordinates the drawing uses: "ftc" (FTC Dashboard's own, the default; null means
     *                        the same) or "pedro" (Pedro Pathing coordinates, as Pedro Pathing 1.x {@code Drawing}
     *                        draws on FTC Dashboard)
     */
    public static void ftcDashboardPacket(Object telemetryPacket, String prefix, String frame) {
        if (Reflect.off()) return;
        try {
            if (telemetryPacket == null) {
                Reflect.note("packet:null", "Kinetic.ftcDashboardPacket: the packet is null; nothing published");
                return;
            }
            Class<?> c = telemetryPacket.getClass();
            PacketAccess a = PACKETS.get(c);
            if (a == null) {
                a = new PacketAccess(c);
                PACKETS.putIfAbsent(c, a);
            }
            String px = prefix == null ? "" : prefix;
            PacketState st = PACKET_STATES.get(px);
            if (st == null) {
                // "Dash" and "Dash/" share one state (one name cache, one log history)
                String norm = px.isEmpty() ? "" : (px.endsWith("/") ? px : px + "/");
                PacketState n = new PacketState(norm);
                st = PACKET_STATES_BY_PREFIX.putIfAbsent(norm, n);
                if (st == null) st = n;
                PACKET_STATES.putIfAbsent(px, st);
            }

            Object data = a.data != null ? Reflect.get(telemetryPacket, a.data, a.key)
                    : Reflect.invoke(telemetryPacket, a.getData, NO_ARGS, a.key);
            if (data instanceof Map) {
                roadRunnerKeys((Map<?, ?>) data, prefix);
                for (Map.Entry<?, ?> e : ((Map<?, ?>) data).entrySet()) {
                    Object k = e.getKey();
                    if (k == null) continue;
                    String topic = st.name(k.toString());
                    Object val = e.getValue();
                    String s = val == null ? "null" : val.toString();
                    if (s.equals("true") || s.equals("false")) {
                        Kinetic.put(topic, s.equals("true"));
                    } else {
                        double d = parseNumber(s);
                        if (d == d || s.equals("NaN")) Kinetic.put(topic, d);
                        else Kinetic.put(topic, s);
                    }
                }
            }

            Object lg = Reflect.get(telemetryPacket, a.log, a.key);
            if (lg instanceof List) {
                List<?> lines = (List<?>) lg;
                if (!lines.equals(st.lastLog)) {
                    int same = 0;
                    int m = Math.min(lines.size(), st.lastLog.size());
                    while (same < m && String.valueOf(lines.get(same)).equals(st.lastLog.get(same))) same++;
                    List<String> copy = new ArrayList<String>(lines.size());
                    for (int i = 0; i < lines.size(); i++) {
                        String line = String.valueOf(lines.get(i));
                        copy.add(line);
                        if (i >= same) Kinetic.log("info", "dashboard", line);
                    }
                    st.lastLog = copy;
                }
            }

            if (a.overlay != null || a.fieldCanvas != null) overlay(telemetryPacket, a, st, frame);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.ftcDashboardPacket", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ FTC Dashboard overlay

    /** The field drawing is converted at most this often per prefix (FTC Dashboard's own batching). */
    static final long OVERLAY_PERIOD_NS = 100000000L;
    /** At most this many operations per drawing; the rest are skipped and logged once. */
    static final int OVERLAY_MAX_OPS = 2000;
    /** A fixed clock for the drawing's rate limit (a test seam); {@code Long.MIN_VALUE} = {@code System.nanoTime()}. */
    static volatile long overlayTestNowNs = Long.MIN_VALUE;
    /** Counter seams (tests only read them): non-empty drawings converted, and drawing values published. */
    static volatile int overlayConversions, overlayPublishes;

    private static long overlayNowNs() {
        long t = overlayTestNowNs;
        return t != Long.MIN_VALUE ? t : System.nanoTime();
    }

    /** The operation names and fields FTC Dashboard sends to its page (INTEROP-SPEC §4.3), with prebuilt JSON keys. */
    private static final class DashOps {
        private DashOps() {
        }

        /** The JSON names; an operation's type below is its index here. */
        static final String[] TYPES = {"circle", "polygon", "polyline", "stroke", "fill", "strokeWidth", "alpha",
                "translate", "rotation", "scale", "text", "image", "grid", "spline"};
        static final int ALPHA = 6, IMAGE = 11, GRID = 12;
        static final String[][] FIELDS = {
                {"x", "y", "radius", "stroke"},
                {"xPoints", "yPoints", "stroke"},
                {"xPoints", "yPoints"},
                {"color"},
                {"color"},
                {"width"},
                {"alpha"},
                {"x", "y"},
                {"rotation"},
                {"scaleX", "scaleY"},
                {"text", "x", "y", "font", "theta", "stroke", "usePageFrame"},
                {"path", "x", "y", "width", "height", "theta", "pivotX", "pivotY", "usePageFrame"},
                {"x", "y", "width", "height", "numTicksX", "numTicksY", "theta", "pivotX", "pivotY", "usePageFrame"},
                {"ax", "bx", "cx", "dx", "ex", "fx", "ay", "by", "cy", "dy", "ey", "fy"}};
        /** Field kinds: a number, a boolean, text, or a list of numbers. */
        static final int NUM = 0, BOOL = 1, STR = 2, ARR = 3;
        static final int[][] KINDS = new int[TYPES.length][];
        /** {@code {"type":"circle"} per type and {@code ,"x":} per field. */
        static final String[] HEADS = new String[TYPES.length];
        static final String[][] KEYS = new String[TYPES.length][];

        static {
            for (int t = 0; t < TYPES.length; t++) {
                HEADS[t] = "{\"type\":\"" + TYPES[t] + "\"";
                String[] f = FIELDS[t];
                KINDS[t] = new int[f.length];
                KEYS[t] = new String[f.length];
                for (int j = 0; j < f.length; j++) {
                    KEYS[t][j] = ",\"" + f[j] + "\":";
                    String n = f[j];
                    KINDS[t][j] = n.equals("stroke") || n.equals("usePageFrame") ? BOOL
                            : n.equals("color") || n.equals("text") || n.equals("font") || n.equals("path") ? STR
                            : n.equals("xPoints") || n.equals("yPoints") ? ARR : NUM;
                }
            }
        }

        /** The type whose JSON name is {@code s} exactly, or -1. */
        static int exact(String s) {
            for (int t = 0; t < TYPES.length; t++) {
                if (TYPES[t].equals(s)) return t;
            }
            return -1;
        }

        /** The type whose JSON name matches {@code s} with underscores removed and case ignored, or -1. */
        static int loose(String s) {
            String n = s.replace("_", "");
            for (int t = 0; t < TYPES.length; t++) {
                if (TYPES[t].equalsIgnoreCase(n)) return t;
            }
            return -1;
        }
    }

    /** One operation-type enum: each constant's type by ordinal (-1 = unknown), with its prebuilt log note. */
    private static final class DashEnum {
        final int[] type;
        final String[] noteKey, noteMsg;

        DashEnum(Class<?> ec) {
            Object[] all = ec.getEnumConstants();
            int n = all == null ? 0 : all.length;
            type = new int[n];
            noteKey = new String[n];
            noteMsg = new String[n];
            for (int i = 0; i < n; i++) {
                Enum<?> c = (Enum<?>) all[i];
                type[i] = dashEnumType(ec, c);
                if (type[i] < 0) {
                    noteKey[i] = "dash-type:" + ec.getName() + "." + c.name();
                    noteMsg[i] = "Kinetic.ftcDashboardPacket: field overlay operations of type " + c.name()
                            + " are not supported; they are skipped";
                }
            }
        }
    }

    /**
     * The type of one enum constant: the {@code value} of an annotation named {@code SerializedName} on the constant's
     * field when there is one (Gson's, as FTC Dashboard uses), else the constant's name with underscores removed and
     * case ignored.
     */
    private static int dashEnumType(Class<?> ec, Enum<?> c) {
        try {
            Field f = null;
            try {
                f = ec.getDeclaredField(c.name());
            } catch (Throwable ignored) {
            }
            if (f != null) {
                for (java.lang.annotation.Annotation an : f.getAnnotations()) {
                    Class<?> at = an.annotationType();
                    if (!at.getSimpleName().equals("SerializedName")) continue;
                    Method v = at.getMethod("value");
                    try {
                        v.setAccessible(true);
                    } catch (Throwable ignored) {
                    }
                    Object s = v.invoke(an);
                    if (s instanceof String) return DashOps.exact((String) s);
                }
            }
        } catch (Throwable ignored) {
        }
        return DashOps.loose(c.name());
    }

    /** One operation class: its {@code type} field and, per type, its fields in {@link DashOps#FIELDS} order. */
    private static final class DashOpClass {
        final Class<?> c;
        final Field type;
        final Field[][] fields = new Field[DashOps.TYPES.length][];
        final String noTypeKey, noTypeMsg;

        DashOpClass(Class<?> c) {
            this.c = c;
            type = Reflect.field(c, "type");
            noTypeKey = "dash-op:" + c.getName();
            noTypeMsg = "Kinetic.ftcDashboardPacket: part of the field overlay is not converted: operations of class "
                    + c.getSimpleName() + " have no type field";
        }

        /** The fields for type {@code t}, looked up once (a missing one is logged once and sent as its default). */
        Field[] fields(int t) {
            Field[] f = fields[t];
            if (f == null) {
                String[] names = DashOps.FIELDS[t];
                f = new Field[names.length];
                StringBuilder missing = null;
                for (int j = 0; j < names.length; j++) {
                    f[j] = Reflect.field(c, names[j]);
                    if (f[j] == null) {
                        missing = missing == null ? new StringBuilder() : missing.append(", ");
                        missing.append(names[j]);
                    }
                }
                if (missing != null) {
                    Reflect.note("dash-fields:" + c.getName() + "." + t, "Kinetic.ftcDashboardPacket: field overlay "
                            + "operations of class " + c.getName() + " are missing " + missing + "; 0, false, empty "
                            + "text, or an empty list is sent instead");
                }
                fields[t] = f;
            }
            return f;
        }
    }

    private static final ConcurrentHashMap<Class<?>, DashEnum> DASH_ENUMS = new ConcurrentHashMap<Class<?>, DashEnum>();
    private static final ConcurrentHashMap<Class<?>, DashOpClass> DASH_OPS = new ConcurrentHashMap<Class<?>, DashOpClass>();
    /** Canvas class to its {@code ops} field (one element, null when the class has no list named {@code ops}). */
    private static final ConcurrentHashMap<Class<?>, Field[]> DASH_CANVASES = new ConcurrentHashMap<Class<?>, Field[]>();

    private static final String DASH_IMAGE_KEY = "dash-image";
    private static final String DASH_IMAGE_MSG = "Kinetic.ftcDashboardPacket: field overlay images are skipped; they "
            + "point at files FTC Dashboard hosts";

    /** A canvas's private {@code ops} list, or null. */
    private static List<?> dashCanvasOps(Object canvas, String key) {
        if (canvas == null) return null;
        Class<?> cc = canvas.getClass();
        Field[] h = DASH_CANVASES.get(cc);
        if (h == null) {
            Field f = Reflect.field(cc, "ops");
            h = new Field[]{f != null && List.class.isAssignableFrom(f.getType()) ? f : null};
            DASH_CANVASES.putIfAbsent(cc, h);
        }
        Object l = Reflect.get(canvas, h[0], key);
        return l instanceof List ? (List<?>) l : null;
    }

    private static DashOpClass dashOpClass(Class<?> oc) {
        DashOpClass a = DASH_OPS.get(oc);
        if (a == null) {
            a = new DashOpClass(oc);
            DashOpClass prev = DASH_OPS.putIfAbsent(oc, a);
            if (prev != null) a = prev;
        }
        return a;
    }

    /**
     * The type of one operation ({@link DashOps#TYPES} index), or -1 when it has none or an unknown one (logged once
     * per class or type). Allocates nothing once its classes are cached.
     */
    private static int dashTypeOf(Object op, DashOpClass oa, String key) {
        if (oa.type == null) {
            Reflect.note(oa.noTypeKey, oa.noTypeMsg);
            return -1;
        }
        Object tv = Reflect.get(op, oa.type, key);
        if (tv instanceof Enum) {
            Enum<?> e = (Enum<?>) tv;
            Class<?> ec = e.getDeclaringClass();
            DashEnum m = DASH_ENUMS.get(ec);
            if (m == null) {
                m = new DashEnum(ec);
                DashEnum prev = DASH_ENUMS.putIfAbsent(ec, m);
                if (prev != null) m = prev;
            }
            int o = e.ordinal();
            if (o >= m.type.length) return -1;
            if (m.type[o] < 0) Reflect.note(m.noteKey[o], m.noteMsg[o]);
            return m.type[o];
        }
        if (tv instanceof CharSequence) {
            String s = tv.toString();
            int t = DashOps.exact(s);
            if (t < 0) t = DashOps.loose(s);
            if (t < 0) {
                Reflect.note("dash-type:" + s, "Kinetic.ftcDashboardPacket: field overlay operations of type " + s
                        + " are not supported; they are skipped");
            }
            return t;
        }
        Reflect.note(oa.noTypeKey, oa.noTypeMsg);
        return -1;
    }

    /** A numeric field ({@code boolean} as 0 or 1); 0 when the field is missing, NaN when it holds no number. */
    private static double dashNum(Object op, Field f, String key) {
        if (f == null) return 0;
        if (f.getType() == boolean.class) return dashBool(op, f, key) ? 1 : 0;
        return Reflect.getDouble(op, f, key);
    }

    /** A boolean field; false when it is missing or holds no boolean. */
    private static boolean dashBool(Object op, Field f, String key) {
        if (f == null) return false;
        try {
            if (f.getType() == boolean.class) return f.getBoolean(op);
            Object o = f.get(op);
            return o instanceof Boolean && (Boolean) o;
        } catch (Throwable t) {
            Reflect.fail(key, t);
            return false;
        }
    }

    /** Writes a list of numbers (a primitive array, an object array, or a List); [] when there is none. */
    private static void dashNumbers(StringBuilder sb, Object v) {
        sb.append('[');
        if (v instanceof double[]) {
            double[] a = (double[]) v;
            for (int i = 0; i < a.length; i++) {
                if (i > 0) sb.append(',');
                com.kinetic.core.Json.writeDouble(sb, a[i]);
            }
        } else if (v instanceof Object[]) {
            Object[] a = (Object[]) v;
            for (int i = 0; i < a.length; i++) {
                if (i > 0) sb.append(',');
                com.kinetic.core.Json.writeDouble(sb, Reflect.num(a[i]));
            }
        } else if (v != null && v.getClass().isArray()) {
            int n = java.lang.reflect.Array.getLength(v);
            for (int i = 0; i < n; i++) {
                if (i > 0) sb.append(',');
                com.kinetic.core.Json.writeDouble(sb, java.lang.reflect.Array.getDouble(v, i));
            }
        } else if (v instanceof List) {
            List<?> l = (List<?>) v;
            for (int i = 0; i < l.size(); i++) {
                if (i > 0) sb.append(',');
                com.kinetic.core.Json.writeDouble(sb, Reflect.num(l.get(i)));
            }
        }
        sb.append(']');
    }

    /** Writes one operation as {@code {"type":..., <fields>}} with FTC Dashboard's JSON names. */
    private static void dashWrite(StringBuilder sb, Object op, int t, Field[] fs, String key) {
        sb.append(DashOps.HEADS[t]);
        String[] keys = DashOps.KEYS[t];
        int[] kinds = DashOps.KINDS[t];
        for (int j = 0; j < fs.length; j++) {
            sb.append(keys[j]);
            Field f = fs[j];
            switch (kinds[j]) {
                case DashOps.BOOL:
                    sb.append(dashBool(op, f, key) ? "true" : "false");
                    break;
                case DashOps.STR: {
                    Object o = Reflect.get(op, f, key);
                    com.kinetic.core.Json.writeString(sb, o == null ? "" : o.toString());
                    break;
                }
                case DashOps.ARR:
                    dashNumbers(sb, Reflect.get(op, f, key));
                    break;
                default:
                    com.kinetic.core.Json.writeDouble(sb, dashNum(op, f, key));
            }
        }
        sb.append('}');
    }

    /** The {@code k}-th operation of the field canvas followed by the overlay canvas. */
    private static Object dashOpAt(List<?> base, int nb, List<?> over, int k) {
        return k < nb ? base.get(k) : over.get(k - nb);
    }

    /** True when {@code op} is an alpha operation with value {@code v}. */
    private static boolean dashIsAlpha(Object op, double v, String key) {
        if (op == null) return false;
        DashOpClass oa = dashOpClass(op.getClass());
        if (dashTypeOf(op, oa, key) != DashOps.ALPHA) return false;
        return Math.abs(dashNum(op, oa.fields(DashOps.ALPHA)[0], key) - v) < 1e-6;
    }

    /**
     * 4 when the drawing starts with FTC Dashboard's {@code DEFAULT_FIELD} (alpha 0.4, the season image, alpha 1.0,
     * and the 7 by 7 grid), else 0. Kinetic draws its own field, so those four are dropped.
     */
    private static int dashDefaultField(List<?> base, int nb, List<?> over, int n, String key) {
        if (n < 4) return 0;
        if (!dashIsAlpha(dashOpAt(base, nb, over, 0), 0.4, key)) return 0;
        Object img = dashOpAt(base, nb, over, 1);
        if (img == null || dashTypeOf(img, dashOpClass(img.getClass()), key) != DashOps.IMAGE) return 0;
        if (!dashIsAlpha(dashOpAt(base, nb, over, 2), 1.0, key)) return 0;
        Object grid = dashOpAt(base, nb, over, 3);
        if (grid == null) return 0;
        DashOpClass ga = dashOpClass(grid.getClass());
        if (dashTypeOf(grid, ga, key) != DashOps.GRID) return 0;
        Field[] gf = ga.fields(DashOps.GRID);
        return dashNum(grid, gf[4], key) == 7 && dashNum(grid, gf[5], key) == 7 ? 4 : 0;
    }

    /** "ftc" or "pedro" (null and any other value: "ftc", the second logged once). */
    private static String dashFrame(String frame) {
        if (frame == null || frame.equalsIgnoreCase("ftc")) return "ftc";
        if (frame.equalsIgnoreCase("pedro")) return "pedro";
        Reflect.note("dash-frame", "Kinetic.ftcDashboardPacket: the frame must be \"ftc\" or \"pedro\"; \"ftc\" is used");
        return "ftc";
    }

    /**
     * Converts the packet's field drawing (INTEROP-SPEC §4.3) into {@code Field/<group>/Overlay}: at most every
     * {@link #OVERLAY_PERIOD_NS} per prefix, only when it is not empty, at most {@link #OVERLAY_MAX_OPS} operations.
     * The JSON is built into the prefix's reused builder and published only when it differs from the last value.
     */
    private static void overlay(Object packet, PacketAccess a, PacketState st, String frame) {
        long now = overlayNowNs();
        if (st.overlayDone && now - st.overlayAtNs < OVERLAY_PERIOD_NS) return;
        List<?> base = dashCanvasOps(Reflect.get(packet, a.fieldCanvas, a.key), a.key);
        List<?> over = dashCanvasOps(Reflect.get(packet, a.overlay, a.key), a.key);
        int nb = base == null ? 0 : base.size();
        int n = nb + (over == null ? 0 : over.size());
        if (n == 0) return;

        StringBuilder sb = st.overlayJson;
        sb.setLength(0);
        sb.append("{\"frame\":\"").append(dashFrame(frame)).append("\",\"ops\":[],\"canvas\":[");
        int written = 0;
        boolean capped = false;
        for (int k = dashDefaultField(base, nb, over, n, a.key); k < n; k++) {
            Object op = dashOpAt(base, nb, over, k);
            if (op == null) continue;
            DashOpClass oa = dashOpClass(op.getClass());
            int t = dashTypeOf(op, oa, a.key);
            if (t < 0) continue;
            if (t == DashOps.IMAGE) {
                Reflect.note(DASH_IMAGE_KEY, DASH_IMAGE_MSG);
                continue;
            }
            if (written == OVERLAY_MAX_OPS) {
                capped = true;
                break;
            }
            if (written > 0) sb.append(',');
            dashWrite(sb, op, t, oa.fields(t), a.key);
            written++;
        }
        if (written == 0) return; // empty: ignored, so the last drawing stays up
        sb.append("]}");
        if (capped) {
            Reflect.note("dash-cap:" + st.group, "Kinetic.ftcDashboardPacket: the field overlay for " + st.group
                    + " has more than 2,000 operations; the rest are skipped");
        }
        st.overlayAtNs = now;
        st.overlayDone = true;
        overlayConversions++;

        Out.Slot slot = st.overlaySlot;
        if (slot == null) {
            slot = new Out.Slot(Out.FIELD_PREFIX + st.group + "/Overlay", com.kinetic.core.Topic.JSON, "field",
                    Out.meta("role", com.kinetic.KineticRoles.FIELD_OVERLAY, "group", st.group));
            st.overlaySlot = slot;
        }
        com.kinetic.core.Topic tp = slot.topic();
        com.kinetic.core.Json.Raw last = st.overlayLast;
        if (last != null && tp.value() == last && last.json.contentEquals(sb)) return;
        com.kinetic.core.Json.Raw r = new com.kinetic.core.Json.Raw(sb.toString());
        Out.store().setValue(tp, r, com.kinetic.core.KineticCore.now());
        st.overlayLast = r;
        overlayPublishes++;
    }

    /**
     * Parses a decimal number (Java's {@code Double.toString} forms, {@code NaN}, {@code Infinity}) without throwing;
     * NaN when {@code s} is not one. Checks the characters first, so ordinary text costs no exception.
     */
    static double parseNumber(String s) {
        int n = s.length();
        if (n == 0 || n > 64) return Double.NaN;
        if (s.equals("NaN")) return Double.NaN;
        if (s.equals("Infinity") || s.equals("+Infinity")) return Double.POSITIVE_INFINITY;
        if (s.equals("-Infinity")) return Double.NEGATIVE_INFINITY;
        boolean digit = false;
        for (int i = 0; i < n; i++) {
            char ch = s.charAt(i);
            if (ch >= '0' && ch <= '9') {
                digit = true;
            } else if (ch == '.' || ch == 'e' || ch == 'E') {
                // allowed
            } else if ((ch == '-' || ch == '+') && (i == 0 || s.charAt(i - 1) == 'e' || s.charAt(i - 1) == 'E')) {
                // sign at the start or after the exponent
            } else {
                return Double.NaN;
            }
        }
        if (!digit) return Double.NaN;
        try {
            return Double.parseDouble(s);
        } catch (Throwable t) {
            return Double.NaN;
        }
    }

    // ================================================================================================ motors and servos

    private static final class MotorAccess {
        final Method power, currentPosition, position, velocity;
        final Reflect.Call current;
        final String key;

        MotorAccess(Class<?> c) {
            key = "Kinetic.motor: " + c.getName();
            power = Reflect.method(c, "getPower", 0);
            currentPosition = Reflect.method(c, "getCurrentPosition", 0);
            position = currentPosition != null ? null : Reflect.method(c, "getPosition", 0);
            velocity = Reflect.method(c, "getVelocity", 0);
            current = Reflect.enumMethod(c, "getCurrent", "AMPS", "CurrentUnit");
            if (power == null && currentPosition == null && position == null && velocity == null) {
                Reflect.note(key, key + " has no getPower(), getCurrentPosition(), getPosition(), or getVelocity(); "
                        + "nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, MotorAccess> MOTORS = new ConcurrentHashMap<Class<?>, MotorAccess>();

    /** Same as {@code motor(name, motor, false)} (no current reading). */
    public static void motor(String name, Object motor) {
        motor(name, motor, false);
    }

    /**
     * Publishes a motor or servo under {@code name}: {@code <name>/power} ({@code getPower()}, role {@code output},
     * units {@code power}), {@code <name>/position} ({@code getCurrentPosition()}, role {@code position}, units
     * {@code ticks}; a servo's {@code getPosition()} with units {@code 0..1}), {@code <name>/velocity}
     * ({@code getVelocity()}, DcMotorEx only, role {@code velocity}, {@code ticks/s}), and, when {@code current} is
     * true, {@code <name>/current} ({@code getCurrent(CurrentUnit.AMPS)}, role {@code current}, {@code A}). A CRServo
     * publishes power only. The lowercase leaves match the hardware monitor's {@code HW/<device>/<prop>} names.
     *
     * <p>Cost: each read is a hub transaction unless the team turned on bulk caching; {@code getCurrent} is never part
     * of bulk data (one extra command, about 1 to 3 ms), which is why it is opt-in.
     *
     * @param name    topic prefix, for example "Shooter"; null or empty logs once and returns
     * @param motor   a {@code DcMotor}, {@code DcMotorEx}, {@code Servo}, or {@code CRServo}; null logs once and returns
     * @param current true to read the motor current too
     */
    public static void motor(String name, Object motor, boolean current) {
        if (Reflect.off()) return;
        try {
            if (motor == null || name == null || name.isEmpty()) {
                Reflect.note("motor:null", "Kinetic.motor: the motor or its name is null; nothing published");
                return;
            }
            Class<?> c = motor.getClass();
            MotorAccess a = MOTORS.get(c);
            if (a == null) {
                a = new MotorAccess(c);
                MOTORS.putIfAbsent(c, a);
            }
            Out.Motor o = Out.motor(name);
            if (a.power != null) putIfNumber(o.power, Reflect.invokeDouble(motor, a.power, a.key));
            if (a.currentPosition != null) putIfNumber(o.position, Reflect.invokeDouble(motor, a.currentPosition, a.key));
            else if (a.position != null) putIfNumber(o.servoPosition, Reflect.invokeDouble(motor, a.position, a.key));
            if (a.velocity != null) putIfNumber(o.velocity, Reflect.invokeDouble(motor, a.velocity, a.key));
            if (current && a.current != null) putIfNumber(o.current, Reflect.invokeDouble(motor, a.current, a.key));
        } catch (Throwable t) {
            Reflect.fail("Kinetic.motor", t);
        }
    }

    private static void putIfNumber(Out.Slot s, double v) {
        if (!Double.isNaN(v)) s.put(v);
    }

    // ================================================================================================ tests

    /** Forgets cached per-name state and logged notes (tests only; member caches per class are kept). */
    static void resetForTests() {
        Out.resetForTests();
        Reflect.resetLogForTests();
        PACKET_STATES.clear();
        PACKET_STATES_BY_PREFIX.clear();
        TAG_METAS.clear();
        RR_KEYS.clear(); // i2-dash2
        PEDRO_TARGETS.clear(); // i2-dash2
    }
}
