// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Collections;
import java.util.Map;

/**
 * Reflective access to the team's follower or drive (DRIVE-TUNING-SPEC §4.3): builds it through the team's own factory,
 * calls its methods, and stops the drive directly. No library class is named here (Pedro, Road Runner, and the SDK are
 * reached by reflection from names the target map gives). Never throws. Internal: not a team API. Java 8, no lambdas.
 *
 * <p><b>Team paths (D12).</b> {@link TeamPaths} builds the §3.7 validation paths and the Road Runner FEEDBACK lines
 * through the team's own follower (Pedro Pathing 3 or 2.x) or drive (Road Runner 1.0), once at the start of a test, and
 * steps it once per loop with no allocation. {@link Leg} holds each path's shape in the robot's start frame, so Kinetic
 * measures it with its own localizer. {@link RrGains} reads and writes Road Runner's path gains live. A missing class or
 * member gives one plain sentence in {@code error[0]} and a null result, never a throw.
 */
public final class FollowerBridge {
    private FollowerBridge() {
    }

    /** {@link #create(String, Object, String[])} without the error text. */
    public static Object create(String factory, Object hardwareMap) {
        return create(factory, hardwareMap, null);
    }

    /**
     * Builds the team's follower or drive. {@code factory} is {@code "pkg.Class#method"} (a static method taking the
     * HardwareMap, or nothing; for example the Pedro quickstart's {@code Constants#createFollower}) or
     * {@code "new pkg.Class"} (a constructor taking the HardwareMap, or the HardwareMap and a start pose, which is
     * built at zero; for example a Road Runner {@code MecanumDrive}). Returns null on failure and puts one readable
     * sentence into {@code error[0]} when {@code error} is given.
     */
    public static Object create(String factory, Object hardwareMap, String[] error) {
        try {
            if (factory == null || factory.trim().length() == 0) return fail(error, "No factory was named.");
            String f = factory.trim();
            if (f.startsWith("new ")) return construct(f.substring(4).trim(), hardwareMap, error);
            int hash = f.indexOf('#');
            if (hash <= 0 || hash == f.length() - 1) {
                return fail(error, "The factory \"" + f + "\" must look like pkg.Class#method or new pkg.Class.");
            }
            String clsName = f.substring(0, hash);
            String name = f.substring(hash + 1);
            Class<?> cls = TargetAccess.classNamed(clsName);
            if (cls == null) return fail(error, "The class " + clsName + " was not found on the robot.");
            Method best = null;
            for (Method m : cls.getMethods()) {
                if (!m.getName().equals(name) || !Modifier.isStatic(m.getModifiers())) continue;
                Class<?>[] p = m.getParameterTypes();
                if (p.length == 1 && accepts(p[0], hardwareMap)) {
                    best = m;
                    break;
                }
                if (p.length == 0 && best == null) best = m;
            }
            if (best == null) {
                return fail(error, cls.getSimpleName() + " has no public static " + name + "(HardwareMap) or " + name
                        + "().");
            }
            Object made = best.getParameterTypes().length == 1 ? best.invoke(null, hardwareMap) : best.invoke(null);
            if (made == null) return fail(error, clsName + "." + name + " returned null.");
            return made;
        } catch (Throwable e) {
            return fail(error, "Building " + factory + " failed: " + describe(e));
        }
    }

    private static Object construct(String clsName, Object hardwareMap, String[] error) throws Exception {
        Class<?> cls = TargetAccess.classNamed(clsName);
        if (cls == null) return fail(error, "The class " + clsName + " was not found on the robot.");
        Constructor<?> one = null, two = null;
        for (Constructor<?> c : cls.getConstructors()) {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 1 && accepts(p[0], hardwareMap)) one = c;
            if (p.length == 2 && accepts(p[0], hardwareMap)) two = c;
        }
        if (one != null) return one.newInstance(hardwareMap);
        if (two != null) {
            Object pose = zeroPose(two.getParameterTypes()[1]);
            if (pose == null) {
                return fail(error, "Could not build a start pose of type " + two.getParameterTypes()[1].getSimpleName()
                        + " for " + cls.getSimpleName() + ".");
            }
            return two.newInstance(hardwareMap, pose);
        }
        return fail(error, cls.getSimpleName() + " has no public constructor taking the HardwareMap (and a pose).");
    }

    /** A pose at (0, 0, 0): a no-argument constructor, else one taking only numbers, all zero. */
    static Object zeroPose(Class<?> type) {
        try {
            Constructor<?> numbers = null;
            for (Constructor<?> c : type.getConstructors()) {
                Class<?>[] p = c.getParameterTypes();
                if (p.length == 0) return c.newInstance();
                boolean allNumbers = p.length > 0;
                for (Class<?> k : p) if (k != double.class && k != float.class && k != int.class) allNumbers = false;
                if (allNumbers && (numbers == null || p.length > numbers.getParameterTypes().length)) numbers = c;
            }
            if (numbers == null) return null;
            Class<?>[] p = numbers.getParameterTypes();
            Object[] zeros = new Object[p.length];
            for (int i = 0; i < p.length; i++) {
                zeros[i] = p[i] == double.class ? (Object) 0.0 : p[i] == float.class ? (Object) 0f : (Object) 0;
            }
            return numbers.newInstance(zeros);
        } catch (Throwable e) {
            return null;
        }
    }

    /** True when a parameter of type {@code p} can take {@code hardwareMap} (a null map fits any object type). */
    private static boolean accepts(Class<?> p, Object hardwareMap) {
        if (p.isPrimitive()) return false;
        return hardwareMap == null || p.isInstance(hardwareMap);
    }

    /**
     * Calls a public method of the team's object by name with these arguments (matched by count). Returns
     * {@code {value}} or null with the reason in {@code error[0]}. Never throws.
     */
    public static Object[] call(Object target, String method, Object[] args, String[] error) {
        try {
            if (target == null) {
                fail(error, "There is no follower or drive to call " + method + " on.");
                return null;
            }
            Object[] a = args == null ? new Object[0] : args;
            for (Method m : target.getClass().getMethods()) {
                if (!m.getName().equals(method) || m.getParameterTypes().length != a.length) continue;
                Class<?>[] types = m.getParameterTypes();
                Object[] conv = new Object[a.length];
                for (int i = 0; i < a.length; i++) conv[i] = TargetAccess.convert(a[i], types[i], null, method);
                return new Object[]{m.invoke(target, conv)};
            }
            fail(error, target.getClass().getSimpleName() + " has no public " + method + " with " + a.length
                    + " arguments.");
            return null;
        } catch (Throwable e) {
            fail(error, method + " failed: " + describe(e));
            return null;
        }
    }

    /**
     * Zeroes the drive motors directly through {@code io}, never only through a team follower (STOP and heartbeat
     * loss). Never throws.
     */
    public static void stopDirect(DriveIO io) {
        if (io == null) return;
        try {
            int n = io.motorCount();
            io.setPowers(new double[n < 0 ? 0 : n]);
        } catch (Throwable ignored) {
            // DriveIO never throws; nothing else can be done here
        }
    }

    // ------------------------------------------------------------------------------------------------ team paths (D12)

    /** {@code params.follower} for a run through the team's Pedro Pathing 3 follower. */
    public static final String PEDRO3 = "pedro3";
    /** {@code params.follower} for a run through the team's Pedro Pathing 2.x follower. */
    public static final String PEDRO2 = "pedro2";
    /** {@code params.follower} for a run through the team's Road Runner 1.0 drive. */
    public static final String RR1 = "rr1";

    /** True for {@link #PEDRO3}, {@link #PEDRO2}, or {@link #RR1}. */
    public static boolean isTeamLibrary(String library) {
        return PEDRO3.equals(library) || PEDRO2.equals(library) || RR1.equals(library);
    }

    /** The library's name for a sentence. */
    public static String libraryName(String library) {
        if (PEDRO3.equals(library)) return "Pedro Pathing 3";
        if (PEDRO2.equals(library)) return "Pedro Pathing 2.x";
        if (RR1.equals(library)) return "Road Runner 1.0";
        return String.valueOf(library);
    }

    /** The validation runs (DRIVE-TUNING-SPEC §3.7) each library's follower takes through {@link TeamPaths}. */
    public static String[] runsFor(String library) {
        if (PEDRO3.equals(library)) return new String[]{"Line", "Curve", "Interpolation", "Hold"};
        if (PEDRO2.equals(library)) return new String[]{"Line", "Hold", "Circle", "Triangle"};
        if (RR1.equals(library)) return new String[]{"Line", "RR spline"};
        return new String[0];
    }

    /** The default size of a run (in): the line length, the curve's d, the triangle's d, or the circle's radius. */
    public static double defaultSize(String run) {
        if ("Circle".equals(run)) return 10;
        if ("Triangle".equals(run)) return 24;
        if ("RR spline".equals(run)) return 30;
        return 48;
    }

    /**
     * The legs of {@code run} for {@code library} in the start frame (x forward, y left, heading counter-clockwise; in
     * and rad), with {@code size} from {@link #defaultSize}: Line (out {@code size} and back, heading held), Curve (a
     * quadratic Bézier through (0, 0), (d, 0), and (d, d) with a tangent heading, and back along it with the heading
     * reversed), Interpolation (the curve with the heading held at π on the way out; on the way back tangent until
     * t = 0.5, then 0), Hold (the start pose), Circle (radius {@code size} around (r, 0), counter-clockwise, facing the
     * center: four quarter curves with a linear heading each), Triangle ((0, 0, 0), (d, −d, 90°), and (d, d, 45°) and
     * back, straight lines with linear headings), and RR spline (from (0, 0, 0) a spline to (30, 30) ending at π/2,
     * then to (0, 60) ending at π; {@code size} scales it). Returns null with one sentence in {@code error[0]} for a run
     * the library does not take. Never throws.
     */
    public static Leg[] legs(String library, String run, double size, String[] error) {
        String[] runs = runsFor(library);
        if (runs.length == 0) {
            return (Leg[]) fail(error, "\"" + library + "\" is not a follower Kinetic can run: use pedro3, pedro2, or rr1.");
        }
        boolean known = false;
        for (String r : runs) if (r.equals(run)) known = true;
        if (!known) {
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < runs.length; i++) {
                if (i > 0) b.append(i == runs.length - 1 ? (runs.length > 2 ? ", or " : " or ") : ", ");
                b.append(runs[i]);
            }
            String what = run == null ? "Name a run" : "\"" + run + "\" is not a run";
            return (Leg[]) fail(error, what + " for the team's " + libraryName(library) + " follower: use " + b + ".");
        }
        if (!(size > 0) || Double.isInfinite(size)) return (Leg[]) fail(error, "The run's size must be above 0.");
        double d = size;
        if ("Line".equals(run)) {
            return new Leg[]{Leg.line(0, 0, d, 0, Leg.CONSTANT, 0, 0), Leg.line(d, 0, 0, 0, Leg.CONSTANT, 0, 0)};
        }
        if ("Curve".equals(run)) {
            return new Leg[]{Leg.curve(new double[]{0, d, d}, new double[]{0, 0, d}, Leg.TANGENT, 0, 0),
                    Leg.curve(new double[]{d, d, 0}, new double[]{d, 0, 0}, Leg.REVERSE_TANGENT, 0, 0)};
        }
        if ("Interpolation".equals(run)) {
            return new Leg[]{Leg.curve(new double[]{0, d, d}, new double[]{0, 0, d}, Leg.CONSTANT, Math.PI, Math.PI),
                    Leg.curve(new double[]{d, d, 0}, new double[]{d, 0, 0}, Leg.TANGENT_THEN_CONSTANT, 0, 0)};
        }
        if ("Hold".equals(run)) return new Leg[]{Leg.hold(0, 0, 0)};
        if ("Circle".equals(run)) {
            Leg[] q = new Leg[4];
            for (int k = 0; k < 4; k++) {
                double a = Math.PI + k * Math.PI / 2, b = a + Math.PI / 2;
                q[k] = Leg.curve(new double[]{d + d * Math.cos(a), d + d * (Math.cos(a) + Math.cos(b)), d + d * Math.cos(b)},
                        new double[]{d * Math.sin(a), d * (Math.sin(a) + Math.sin(b)), d * Math.sin(b)}, Leg.LINEAR,
                        k * Math.PI / 2, (k + 1) * Math.PI / 2);
            }
            return q;
        }
        if ("Triangle".equals(run)) {
            return new Leg[]{Leg.line(0, 0, d, -d, Leg.LINEAR, 0, Math.PI / 2),
                    Leg.line(d, -d, d, d, Leg.LINEAR, Math.PI / 2, Math.PI / 4),
                    Leg.line(d, d, 0, 0, Leg.LINEAR, Math.PI / 4, 0)};
        }
        double k = d / 30;
        return new Leg[]{Leg.spline(new double[]{0, 30 * k, 0}, new double[]{0, 30 * k, 60 * k},
                new double[]{0, Math.PI / 2, Math.PI})};
    }

    /**
     * One leg of a team path in the robot's start frame (x forward, y left; in), with its heading plan and its geometry
     * sampled for the cross-track error. Built once at the start of a test; read-only after.
     */
    public static final class Leg {
        public static final int LINE = 0, CURVE = 1, HOLD = 2, SPLINE = 3;
        public static final int CONSTANT = 0, LINEAR = 1, TANGENT = 2, REVERSE_TANGENT = 3, TANGENT_THEN_CONSTANT = 4;
        static final int SAMPLES = 48;
        public final int type, heading;
        /** Line ends, curve control points, the hold pose, or spline waypoints. */
        public final double[] xs, ys;
        /** CONSTANT: h0; LINEAR: h0 to h1; TANGENT_THEN_CONSTANT: the constant h1 after t = 0.5 (rad). */
        public final double h0, h1;
        /** SPLINE: the tangent at each waypoint (rad); else null. */
        public final double[] tangents;
        public final double startHeading, endHeading;
        final double[] sx = new double[SAMPLES + 1], sy = new double[SAMPLES + 1];
        /** The unit direction of travel at the end (for the overshoot past the end). */
        final double ux, uy;

        private Leg(int type, double[] xs, double[] ys, int heading, double h0, double h1, double[] tangents) {
            this.type = type;
            this.xs = xs;
            this.ys = ys;
            this.heading = heading;
            this.h0 = h0;
            this.h1 = h1;
            this.tangents = tangents;
            for (int i = 0; i <= SAMPLES; i++) {
                double u = (double) i / SAMPLES;
                if (type == SPLINE) {
                    hermite(u, i);
                } else if (type == HOLD) {
                    sx[i] = xs[0];
                    sy[i] = ys[0];
                } else {
                    sx[i] = bezier(xs, u);
                    sy[i] = bezier(ys, u);
                }
            }
            int n = xs.length - 1;
            double dx = xs[n] - xs[Math.max(0, n - 1)], dy = ys[n] - ys[Math.max(0, n - 1)];
            double len = Math.hypot(dx, dy);
            if (type == SPLINE) {
                dx = Math.cos(tangents[n]);
                dy = Math.sin(tangents[n]);
                len = 1;
            }
            ux = len > 0 ? dx / len : 1;
            uy = len > 0 ? dy / len : 0;
            double t0 = Math.atan2(ys[Math.min(1, n)] - ys[0], xs[Math.min(1, n)] - xs[0]);
            double t1 = Math.atan2(uy, ux);
            if (type == HOLD) {
                startHeading = h0;
                endHeading = h0;
            } else if (type == SPLINE) {
                startHeading = tangents[0];
                endHeading = tangents[n];
            } else if (heading == CONSTANT) {
                startHeading = h0;
                endHeading = h0;
            } else if (heading == LINEAR) {
                startHeading = h0;
                endHeading = h1;
            } else if (heading == TANGENT) {
                startHeading = t0;
                endHeading = t1;
            } else if (heading == REVERSE_TANGENT) {
                startHeading = t0 + Math.PI;
                endHeading = t1 + Math.PI;
            } else {
                startHeading = t0;
                endHeading = h1;
            }
        }

        static Leg line(double x0, double y0, double x1, double y1, int heading, double h0, double h1) {
            return new Leg(LINE, new double[]{x0, x1}, new double[]{y0, y1}, heading, h0, h1, null);
        }

        static Leg curve(double[] xs, double[] ys, int heading, double h0, double h1) {
            return new Leg(CURVE, xs, ys, heading, h0, h1, null);
        }

        static Leg hold(double x, double y, double h) {
            return new Leg(HOLD, new double[]{x}, new double[]{y}, CONSTANT, h, h, null);
        }

        static Leg spline(double[] xs, double[] ys, double[] tangents) {
            return new Leg(SPLINE, xs, ys, TANGENT, 0, 0, tangents);
        }

        public double endX() {
            return xs[xs.length - 1];
        }

        public double endY() {
            return ys[ys.length - 1];
        }

        private static double bezier(double[] p, double u) {
            int n = p.length;
            if (n == 1) return p[0];
            if (n == 2) return p[0] + (p[1] - p[0]) * u;
            double a = 1 - u;
            if (n == 3) return a * a * p[0] + 2 * a * u * p[1] + u * u * p[2];
            return a * a * a * p[0] + 3 * a * a * u * p[1] + 3 * a * u * u * p[2] + u * u * u * p[3];
        }

        /** Cubic Hermite through the waypoints (tangent lengths = the chord), samples split evenly over the pieces. */
        private void hermite(double u, int i) {
            int pieces = xs.length - 1;
            double f = u * pieces;
            int k = Math.min(pieces - 1, (int) Math.floor(f));
            double s = f - k;
            double chord = Math.hypot(xs[k + 1] - xs[k], ys[k + 1] - ys[k]);
            double h00 = 2 * s * s * s - 3 * s * s + 1, h10 = s * s * s - 2 * s * s + s;
            double h01 = -2 * s * s * s + 3 * s * s, h11 = s * s * s - s * s;
            sx[i] = h00 * xs[k] + h10 * chord * Math.cos(tangents[k]) + h01 * xs[k + 1]
                    + h11 * chord * Math.cos(tangents[k + 1]);
            sy[i] = h00 * ys[k] + h10 * chord * Math.sin(tangents[k]) + h01 * ys[k + 1]
                    + h11 * chord * Math.sin(tangents[k + 1]);
        }

        /**
         * The signed distance (in) of start-frame point (x, y) from the leg's sampled geometry (from the line of the
         * nearest piece): positive to the left of the direction of travel. 0 for a hold. No allocation.
         */
        public double cross(double x, double y) {
            if (type == HOLD) return 0;
            int best = 0;
            double bestD = Double.MAX_VALUE;
            for (int i = 0; i < SAMPLES; i++) {
                double d = segDist2(x, y, i);
                if (d < bestD) {
                    bestD = d;
                    best = i;
                }
            }
            double ax = sx[best], ay = sy[best], bx = sx[best + 1] - ax, by = sy[best + 1] - ay;
            double len = Math.hypot(bx, by);
            if (!(len > 0)) return 0;
            // the signed distance from the nearest piece's line, so a robot past the end is not counted as off the path
            return (bx * (y - ay) - by * (x - ax)) / len;
        }

        private double segDist2(double x, double y, int i) {
            double ax = sx[i], ay = sy[i], bx = sx[i + 1] - ax, by = sy[i + 1] - ay;
            double len2 = bx * bx + by * by;
            double f = len2 > 0 ? ((x - ax) * bx + (y - ay) * by) / len2 : 0;
            f = Math.max(0, Math.min(1, f));
            double dx = x - (ax + bx * f), dy = y - (ay + by * f);
            return dx * dx + dy * dy;
        }

        /** How far start-frame point (x, y) is past the leg's end along its final direction of travel (in; may be < 0). */
        public double past(double x, double y) {
            return (x - endX()) * ux + (y - endY()) * uy;
        }

        /** The largest distance (in) of any point of the leg from the start. */
        public double reach() {
            double m = 0;
            for (int i = 0; i <= SAMPLES; i++) m = Math.max(m, Math.hypot(sx[i], sy[i]));
            for (int i = 0; i < xs.length; i++) m = Math.max(m, Math.hypot(xs[i], ys[i]));
            return m;
        }
    }

    /**
     * The team's follower or drive along prebuilt {@link Leg}s (DRIVE-TUNING-SPEC §3.7, D12). {@link #bind} finds every
     * member once and builds every path at the start of a test; {@link #startLeg} hands one to the follower;
     * {@link #step} runs one follower loop with no allocation; {@link #stop} ends following. Never throws.
     *
     * <p><b>Pedro Pathing 3</b> (member names checked against the 3.0.1 jar with javap; not yet tested on a robot,
     * H3): {@code Follower.update()}, {@code isBusy()}, {@code pose()} (its return type is the pose class, read through
     * {@code x()}, {@code y()}, {@code heading()} or public fields), {@code follow(Path)}, {@code hold(Pose)}, and
     * {@code stop()}; the path class's {@code constant(double)}, {@code linear(double, double)}, {@code tangent()},
     * {@code reverseTangent()}, and {@code heading(Interpolator)}; the interpolator's static {@code tangent},
     * {@code constant(double)}, and {@code piecewise()} with {@code until(double, Interpolator)}; and a static factory
     * class with {@code line(Pose, Pose)} and {@code curve(Pose...)}: {@code names.pathsClass}, else a class named
     * {@code Paths} beside the path class, else {@code <parent package>.api.Paths}. Paths are built in the follower's
     * frame from its pose at the start.
     *
     * <p><b>Pedro Pathing 2.x</b> (not yet tested on a robot, H3; the names {@code DriveLoopTests} uses):
     * {@code update()}, {@code isBusy()}, {@code getPose()}, {@code followPath(Path)} (a path built from one curve),
     * {@code holdPoint(Pose)} or {@code holdPoint(Pose, boolean)}, {@code breakFollowing()}, the curve classes beside
     * the curve type ({@code BezierCurve}, {@code BezierLine}; or {@code names.curveClass}, {@code names.lineClass}),
     * and the path's {@code setConstantHeadingInterpolation(double)}, {@code setLinearHeadingInterpolation(double,
     * double)}, {@code setTangentHeadingInterpolation()}, and {@code reverseHeadingInterpolation()}.
     *
     * <p><b>Road Runner 1.0</b> (the quickstart's names; no jar was checked; not yet tested on a robot, H3): the drive's
     * {@code actionBuilder(Pose2d)}, the builder's {@code lineToX(double)}, {@code splineTo(Vector2d, double)}, and
     * {@code build()}, and the action's {@code run(TelemetryPacket)} (false when done). The drive's pose is put back
     * to (0, 0, 0) first (its public {@code pose} field, or {@code localizer.setPose(Pose2d)}), so the paths are built
     * from there. A Road Runner action runs once, so a leg used before is built again when it starts (at most once per
     * leg start, never per loop); each leg start also gets a fresh telemetry packet.
     */
    public static final class TeamPaths {
        public static final int BUSY = 0, DONE = 1, FAILED = 2;
        static final Object[] NO_ARGS = new Object[0];

        public final String library;
        public final String followerName;
        final Object follower;
        final Leg[] legs;
        /** The follower's pose at the start, in its own frame (Pedro); zero for Road Runner after the reset. */
        final double[] origin = new double[3];
        /** One sentence after {@link #FAILED} or a false {@link #startLeg}. */
        public String error;
        /** Road Runner: true when the drive's pose was put back to zero. */
        public boolean poseReset;
        // Pedro members
        Method update, isBusy, follow, hold, stop;
        Constructor<?> poseCtor;
        Object[] built;
        // Road Runner members
        Method actionBuilder, lineToX, splineTo, build, run;
        Constructor<?> vectorCtor;
        Class<?> packetType;
        Object action;
        final Object[] packetArg = new Object[1];
        boolean[] used;
        // state
        final Object[] arg1 = new Object[1];
        int leg = -1;
        boolean holding;

        private TeamPaths(String library, Object follower, Leg[] legs) {
            this.library = library;
            this.follower = follower;
            this.legs = legs;
            this.followerName = follower.getClass().getSimpleName();
        }

        /**
         * Finds the members and builds every leg's path for {@code library} on {@code follower}. {@code names} may name
         * classes the follower's signatures cannot lead to ({@code pathsClass}, {@code curveClass}, {@code lineClass}).
         * Returns null with one sentence in {@code error[0]} when a class or member is missing or the team's code fails.
         */
        public static TeamPaths bind(String library, Object follower, Leg[] legs, Map<String, Object> names,
                String[] error) {
            if (follower == null) return (TeamPaths) fail(error, "There is no follower or drive: rebuild it first.");
            if (legs == null || legs.length == 0) return (TeamPaths) fail(error, "The run has no paths.");
            Map<String, Object> n = names == null ? Collections.<String, Object>emptyMap() : names;
            TeamPaths p = new TeamPaths(library, follower, legs);
            try {
                String problem;
                if (PEDRO3.equals(library)) problem = p.bindPedro3(n);
                else if (PEDRO2.equals(library)) problem = p.bindPedro2(n);
                else if (RR1.equals(library)) problem = p.bindRoadRunner();
                else problem = "\"" + library + "\" is not a follower Kinetic can run: use pedro3, pedro2, or rr1.";
                if (problem != null) return (TeamPaths) fail(error, problem);
                return p;
            } catch (InvocationTargetException e) {
                return (TeamPaths) fail(error, "Building the paths in the team's " + p.followerName + " failed: "
                        + describe(e));
            } catch (Throwable e) {
                return (TeamPaths) fail(error, "Building the paths for " + p.followerName + " failed: " + describe(e));
            }
        }

        // ---------------------------------------------------------------- Pedro Pathing 3

        private String bindPedro3(Map<String, Object> names) throws Exception {
            Class<?> fc = follower.getClass();
            update = instance(fc, "update", 0);
            isBusy = instance(fc, "isBusy", 0);
            stop = instance(fc, "stop", 0);
            Method pose = instance(fc, "pose", 0);
            String missing = missing(fc, new String[]{"update", "isBusy", "stop", "pose"}, update, isBusy, stop, pose);
            if (missing != null) return missing;
            Class<?> poseCls = pose.getReturnType();
            poseCtor = DriveLoopTests.TeamFollow.numbersCtor(poseCls, 3);
            if (poseCtor == null) return poseCls.getSimpleName() + " has no public constructor taking x, y, and heading.";
            if (needsPaths()) {
                follow = objectArg(fc, "follow");
                if (follow == null) return followerName + " has no public follow(Path).";
            }
            if (needsHold()) {
                hold = DriveLoopTests.TeamFollow.oneArg(fc, "hold", poseCls);
                if (hold == null) return followerName + " has no public hold(" + poseCls.getSimpleName() + ").";
            }
            if (!readPose(pose.invoke(follower, NO_ARGS), origin)) {
                return followerName + ".pose() gave no finite pose: check its localizer.";
            }
            Method line = null, curve = null;
            if (needsPaths()) {
                Class<?> pathCls = follow.getParameterTypes()[0];
                Class<?> paths = DriveLoopTests.TeamFollow.named(DriveTests.str(names, "pathsClass", null));
                if (DriveTests.str(names, "pathsClass", null) != null && paths == null) {
                    return "The class " + DriveTests.str(names, "pathsClass", null) + " was not found on the robot.";
                }
                if (paths == null) paths = DriveLoopTests.TeamFollow.beside(pathCls, "Paths");
                if (paths == null) paths = sibling(pathCls, "api.Paths");
                if (paths == null) {
                    return "No Paths class with line(Pose, Pose) and curve(Pose...) was found for " + pathCls.getSimpleName()
                            + ": name it in params.pedro.pathsClass.";
                }
                line = staticPair(paths, "line", poseCls);
                curve = staticArray(paths, "curve", poseCls);
                if (line == null && needs(Leg.LINE)) return paths.getSimpleName() + " has no public static line(Pose, Pose).";
                if (curve == null && needs(Leg.CURVE)) return paths.getSimpleName() + " has no public static curve(Pose...).";
            }
            built = new Object[legs.length];
            for (int k = 0; k < legs.length; k++) {
                Leg l = legs[k];
                if (l.type == Leg.HOLD) {
                    built[k] = pedroPose(l.xs[0], l.ys[0], l.h0);
                    continue;
                }
                Object path;
                if (l.type == Leg.LINE) {
                    path = line.invoke(null, pedroPose(l.xs[0], l.ys[0], l.startHeading),
                            pedroPose(l.xs[1], l.ys[1], l.endHeading));
                } else {
                    Object arr = Array.newInstance(curve.getParameterTypes()[0].getComponentType(), l.xs.length);
                    for (int i = 0; i < l.xs.length; i++) Array.set(arr, i, pedroPose(l.xs[i], l.ys[i], 0));
                    path = curve.invoke(null, arr);
                }
                if (path == null) return "The Paths class returned no path.";
                String bad = pedro3Heading(path, l, k);
                if (bad != null) return bad;
            }
            return null;
        }

        /** Sets leg k's heading plan on a Pedro 3 path (each call returns a new path) into {@link #built}. */
        private String pedro3Heading(Object path, Leg l, int k) throws Exception {
            Class<?> pc = path.getClass();
            Object out;
            if (l.heading == Leg.CONSTANT) {
                Method m = numbers(pc, "constant", 1);
                if (m == null) return pc.getSimpleName() + " has no public constant(double).";
                out = m.invoke(path, origin[2] + l.h0);
            } else if (l.heading == Leg.LINEAR) {
                Method m = numbers(pc, "linear", 2);
                if (m == null) return pc.getSimpleName() + " has no public linear(double, double).";
                out = m.invoke(path, origin[2] + l.h0, origin[2] + l.h1);
            } else if (l.heading == Leg.TANGENT || l.heading == Leg.REVERSE_TANGENT) {
                String name = l.heading == Leg.TANGENT ? "tangent" : "reverseTangent";
                Method m = instance(pc, name, 0);
                if (m == null) return pc.getSimpleName() + " has no public " + name + "().";
                out = m.invoke(path, NO_ARGS);
            } else {
                Method heading = objectArg(pc, "heading");
                if (heading == null) return pc.getSimpleName() + " has no public heading(Interpolator).";
                Class<?> ic = heading.getParameterTypes()[0];
                Method piecewise = staticMethod(ic, "piecewise", 0);
                Method constant = staticNumbers(ic, "constant", 1);
                Field tangent = staticField(ic, "tangent");
                if (piecewise == null || constant == null || tangent == null) {
                    return ic.getSimpleName() + " has no public static piecewise(), constant(double), and tangent.";
                }
                Object pw = piecewise.invoke(null, NO_ARGS);
                Method until = pw == null ? null : untilMethod(pw.getClass(), ic);
                if (until == null) return ic.getSimpleName() + ".piecewise() gives no until(double, Interpolator).";
                pw = until.invoke(pw, 0.5, tangent.get(null));
                pw = until.invoke(pw, 1.0, constant.invoke(null, origin[2] + l.h1));
                out = heading.invoke(path, pw);
            }
            built[k] = out != null && follow.getParameterTypes()[0].isInstance(out) ? out : path;
            return null;
        }

        private Object pedroPose(double fwd, double left, double dh) throws Exception {
            double c = Math.cos(origin[2]), s = Math.sin(origin[2]);
            return poseCtor.newInstance(origin[0] + fwd * c - left * s, origin[1] + fwd * s + left * c, origin[2] + dh);
        }

        // ---------------------------------------------------------------- Pedro Pathing 2.x

        private String bindPedro2(Map<String, Object> names) throws Exception {
            Class<?> fc = follower.getClass();
            update = instance(fc, "update", 0);
            isBusy = instance(fc, "isBusy", 0);
            stop = instance(fc, "breakFollowing", 0);
            Method pose = instance(fc, "getPose", 0);
            String missing = missing(fc, new String[]{"update", "isBusy", "breakFollowing", "getPose"}, update, isBusy,
                    stop, pose);
            if (missing != null) return missing;
            Class<?> poseCls = pose.getReturnType();
            poseCtor = DriveLoopTests.TeamFollow.numbersCtor(poseCls, 3);
            if (poseCtor == null) return poseCls.getSimpleName() + " has no public constructor taking x, y, and heading.";
            if (needsHold()) {
                hold = DriveLoopTests.TeamFollow.oneArg(fc, "holdPoint", poseCls);
                if (hold == null) {
                    Method flagged = DriveLoopTests.TeamFollow.poseAndFlag(fc, "holdPoint", poseCls);
                    if (flagged == null) return followerName + " has no public holdPoint(" + poseCls.getSimpleName() + ").";
                    hold = flagged;
                }
            }
            if (!readPose(pose.invoke(follower, NO_ARGS), origin)) {
                return followerName + ".getPose() gave no finite pose: check its localizer.";
            }
            Constructor<?> pathCtor = null, curveCtor = null, lineCtor = null;
            if (needsPaths()) {
                for (Method m : fc.getMethods()) {
                    if (!m.getName().equals("followPath") || m.getParameterTypes().length != 1) continue;
                    Constructor<?> c = DriveLoopTests.TeamFollow.oneArgCtor(m.getParameterTypes()[0]);
                    if (c != null) {
                        follow = m;
                        pathCtor = c;
                        break;
                    }
                }
                if (follow == null) return followerName + " has no public followPath(Path) whose path is built from one curve.";
                Class<?> curveType = pathCtor.getParameterTypes()[0];
                Class<?> curve = DriveLoopTests.TeamFollow.named(DriveTests.str(names, "curveClass", null));
                if (curve == null && !curveType.isInterface() && !Modifier.isAbstract(curveType.getModifiers())) {
                    curve = curveType;
                }
                if (curve == null) curve = DriveLoopTests.TeamFollow.beside(curveType, "BezierCurve");
                Class<?> line = DriveLoopTests.TeamFollow.named(DriveTests.str(names, "lineClass", null));
                if (line == null) line = DriveLoopTests.TeamFollow.beside(curveType, "BezierLine");
                if (curve != null && curveType.isAssignableFrom(curve)) {
                    curveCtor = DriveLoopTests.TeamFollow.pointsCtor(curve, poseCls, false);
                }
                if (line != null && curveType.isAssignableFrom(line)) {
                    lineCtor = DriveLoopTests.TeamFollow.pointsCtor(line, poseCls, true);
                }
                if (curveCtor == null) {
                    return "No curve class taking a list of poses was found for " + curveType.getSimpleName()
                            + ": name it in params.pedro.curveClass.";
                }
            }
            built = new Object[legs.length];
            for (int k = 0; k < legs.length; k++) {
                Leg l = legs[k];
                if (l.type == Leg.HOLD) {
                    built[k] = pedroPose(l.xs[0], l.ys[0], l.h0);
                    continue;
                }
                Object[] poses = new Object[l.xs.length];
                for (int i = 0; i < poses.length; i++) poses[i] = pedroPose(l.xs[i], l.ys[i], 0);
                Object c = DriveLoopTests.TeamFollow.build(poses.length == 2 && lineCtor != null ? lineCtor : curveCtor,
                        poses);
                Object path = pathCtor.newInstance(c);
                Class<?> pc = path.getClass();
                if (l.heading == Leg.CONSTANT) {
                    Method m = numbers(pc, "setConstantHeadingInterpolation", 1);
                    Method lin = DriveLoopTests.TeamFollow.linearHeading(pc);
                    if (m != null) m.invoke(path, origin[2] + l.h0);
                    else if (lin != null) lin.invoke(path, origin[2] + l.h0, origin[2] + l.h0);
                    else return pc.getSimpleName() + " has no public setConstantHeadingInterpolation(double).";
                } else if (l.heading == Leg.LINEAR) {
                    Method lin = DriveLoopTests.TeamFollow.linearHeading(pc);
                    if (lin == null) return pc.getSimpleName() + " has no public setLinearHeadingInterpolation(double, double).";
                    lin.invoke(path, origin[2] + l.h0, origin[2] + l.h1);
                } else {
                    Method tangent = instance(pc, "setTangentHeadingInterpolation", 0);
                    Method reverse = instance(pc, "reverseHeadingInterpolation", 0);
                    if (tangent == null || (l.heading == Leg.REVERSE_TANGENT && reverse == null)) {
                        return pc.getSimpleName() + " has no public setTangentHeadingInterpolation() and "
                                + "reverseHeadingInterpolation().";
                    }
                    tangent.invoke(path, NO_ARGS);
                    if (l.heading == Leg.REVERSE_TANGENT) reverse.invoke(path, NO_ARGS);
                }
                built[k] = path;
            }
            return null;
        }

        // ---------------------------------------------------------------- Road Runner 1.0

        private String bindRoadRunner() throws Exception {
            Class<?> dc = follower.getClass();
            actionBuilder = objectArg(dc, "actionBuilder");
            if (actionBuilder == null) return followerName + " has no public actionBuilder(Pose2d).";
            Class<?> poseCls = actionBuilder.getParameterTypes()[0];
            poseCtor = DriveLoopTests.TeamFollow.numbersCtor(poseCls, 3);
            if (poseCtor == null) return poseCls.getSimpleName() + " has no public constructor taking x, y, and heading.";
            Class<?> bc = actionBuilder.getReturnType();
            build = instance(bc, "build", 0);
            if (build == null) return bc.getSimpleName() + " has no public build().";
            if (needs(Leg.LINE)) {
                lineToX = numbers(bc, "lineToX", 1);
                if (lineToX == null) return bc.getSimpleName() + " has no public lineToX(double).";
            }
            if (needs(Leg.SPLINE)) {
                for (Method m : bc.getMethods()) {
                    Class<?>[] p = m.getParameterTypes();
                    if (m.getName().equals("splineTo") && p.length == 2 && !p[0].isPrimitive() && p[1] == double.class
                            && DriveLoopTests.TeamFollow.numbersCtor(p[0], 2) != null) {
                        splineTo = m;
                        vectorCtor = DriveLoopTests.TeamFollow.numbersCtor(p[0], 2);
                    }
                }
                if (splineTo == null) return bc.getSimpleName() + " has no public splineTo(Vector2d, double).";
            }
            Class<?> ac = build.getReturnType();
            for (Method m : ac.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals("run") && p.length == 1 && !p[0].isPrimitive()
                        && (m.getReturnType() == boolean.class || m.getReturnType() == Boolean.class)) {
                    run = m;
                }
            }
            if (run == null) return ac.getSimpleName() + " has no public run(TelemetryPacket).";
            packetType = run.getParameterTypes()[0];
            if (newPacket() == null) return packetType.getSimpleName() + " has no public constructor Kinetic can call.";
            Object zero = poseCtor.newInstance(0.0, 0.0, 0.0);
            poseReset = resetPose(zero);
            if (!poseReset) {
                Object now = readDrivePose();
                if (now == null || !readPose(now, origin) || Math.hypot(origin[0], origin[1]) > 0.5
                        || Math.abs(DriveTests.wrap(origin[2])) > 0.02) {
                    return "Kinetic could not put " + followerName + "'s pose back to (0, 0, 0) (no public pose field "
                            + "or localizer.setPose): rebuild the drive before each run.";
                }
            }
            origin[0] = origin[1] = origin[2] = 0;
            built = new Object[legs.length];
            used = new boolean[legs.length];
            for (int k = 0; k < legs.length; k++) {
                Leg l = legs[k];
                if (l.type == Leg.CURVE || l.type == Leg.HOLD) {
                    return "Road Runner runs take lines and splines only.";
                }
                built[k] = buildAction(k);
                if (built[k] == null) return bc.getSimpleName() + ".build() returned no action.";
            }
            return null;
        }

        private Object buildAction(int k) throws Exception {
            Leg l = legs[k];
            Object b = actionBuilder.invoke(follower, poseCtor.newInstance(l.xs[0], l.ys[0], l.startHeading));
            if (l.type == Leg.LINE) {
                b = lineToX.invoke(b, l.xs[1]);
            } else {
                for (int i = 1; i < l.xs.length; i++) {
                    b = splineTo.invoke(b, vectorCtor.newInstance(l.xs[i], l.ys[i]), l.tangents[i]);
                }
            }
            return build.invoke(b, NO_ARGS);
        }

        private Object newPacket() {
            try {
                for (Constructor<?> c : packetType.getConstructors()) {
                    Class<?>[] p = c.getParameterTypes();
                    if (p.length == 0) return c.newInstance();
                }
                for (Constructor<?> c : packetType.getConstructors()) {
                    Class<?>[] p = c.getParameterTypes();
                    if (p.length == 1 && p[0] == boolean.class) return c.newInstance(false);
                }
            } catch (Throwable e) {
                return null;
            }
            return null;
        }

        /** Puts the drive's pose at {@code zero}: its public {@code pose} field, else {@code localizer.setPose(pose)}. */
        private boolean resetPose(Object zero) {
            try {
                Field f = publicField(follower.getClass(), "pose");
                if (f != null && !Modifier.isFinal(f.getModifiers()) && f.getType().isInstance(zero)) {
                    f.set(follower, zero);
                    return true;
                }
                Field loc = publicField(follower.getClass(), "localizer");
                Object l = loc == null ? null : loc.get(follower);
                if (l != null) {
                    Method set = DriveLoopTests.TeamFollow.oneArg(l.getClass(), "setPose", zero.getClass());
                    if (set != null) {
                        set.invoke(l, zero);
                        return true;
                    }
                }
            } catch (Throwable e) {
                return false;
            }
            return false;
        }

        private Object readDrivePose() {
            try {
                Field f = publicField(follower.getClass(), "pose");
                if (f != null) return f.get(follower);
                Field loc = publicField(follower.getClass(), "localizer");
                Object l = loc == null ? null : loc.get(follower);
                Method get = l == null ? null : instance(l.getClass(), "getPose", 0);
                return get == null ? null : get.invoke(l, NO_ARGS);
            } catch (Throwable e) {
                return null;
            }
        }

        // ---------------------------------------------------------------- running

        /**
         * Hands leg {@code k} to the follower ({@code follow}, {@code hold}, or the next Road Runner action). False with
         * {@link #error} set when the team's code fails. Allocates only for a Road Runner leg used before.
         */
        public boolean startLeg(int k) {
            try {
                leg = k;
                holding = legs[k].type == Leg.HOLD;
                if (RR1.equals(library)) {
                    if (used[k]) built[k] = buildAction(k);
                    used[k] = true;
                    action = built[k];
                    packetArg[0] = newPacket();
                    return true;
                }
                arg1[0] = built[k];
                if (holding && hold.getParameterTypes().length == 2) hold.invoke(follower, built[k], Boolean.TRUE);
                else (holding ? hold : follow).invoke(follower, arg1);
                return true;
            } catch (Throwable e) {
                error = "Starting leg " + (k + 1) + " on " + followerName + " failed: " + describe(e);
                return false;
            }
        }

        /** One follower loop: BUSY, DONE (the leg's path ended), or FAILED ({@link #error} set). No allocation. */
        public int step() {
            Method m = null;
            try {
                if (RR1.equals(library)) {
                    m = run;
                    if (action == null) return DONE;
                    if (Boolean.FALSE.equals(run.invoke(action, packetArg))) {
                        action = null;
                        return DONE;
                    }
                    return BUSY;
                }
                m = update;
                update.invoke(follower, NO_ARGS);
                if (holding) return BUSY;
                m = isBusy;
                return Boolean.TRUE.equals(isBusy.invoke(follower, NO_ARGS)) ? BUSY : DONE;
            } catch (Throwable e) {
                error = followerName + "." + (m == null ? "update" : m.getName()) + " stopped on an error: " + describe(e);
                return FAILED;
            }
        }

        /** One loop between legs: the Pedro follower keeps holding the end ({@code update}); Road Runner does nothing. */
        public int idle() {
            if (RR1.equals(library)) return BUSY;
            try {
                update.invoke(follower, NO_ARGS);
                return BUSY;
            } catch (Throwable e) {
                error = followerName + ".update stopped on an error: " + describe(e);
                return FAILED;
            }
        }

        /** Ends following ({@code stop}, {@code breakFollowing}; nothing for Road Runner). Never throws. */
        public void stop() {
            action = null;
            try {
                if (stop != null) stop.invoke(follower, NO_ARGS);
            } catch (Throwable ignored) {
                // the motors are zeroed directly by the test anyway
            }
        }

        private boolean needsHold() {
            return needs(Leg.HOLD);
        }

        private boolean needsPaths() {
            return needs(Leg.LINE) || needs(Leg.CURVE) || needs(Leg.SPLINE);
        }

        private boolean needs(int type) {
            for (Leg l : legs) if (l.type == type) return true;
            return false;
        }

        private String missing(Class<?> fc, String[] names, Method... found) {
            for (int i = 0; i < found.length; i++) {
                if (found[i] == null) return fc.getSimpleName() + " has no public " + names[i] + "().";
            }
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ Road Runner gains

    /**
     * Road Runner 1.0's path gains (DRIVE-TUNING-SPEC §3.8) on the drive's static {@code PARAMS} object, read and written
     * live through cached fields (the quickstart's drive reads them on every loop: {@code applies} immediate). Mecanum:
     * the six {@link #MECANUM} gains; tank: the four {@link #TANK} ones. The names are the quickstart's (§3.8, team
     * code, not a library jar); not yet tested on a robot (H3). Never throws.
     */
    public static final class RrGains {
        public static final String[] MECANUM = {"axialGain", "lateralGain", "headingGain", "axialVelGain",
                "lateralVelGain", "headingVelGain"};
        public static final String[] TANK = {"ramseteZeta", "ramseteBBar", "turnGain", "turnVelGain"};
        public final boolean tank;
        public final String[] names;
        /** {@code pkg.MecanumDrive.PARAMS}: each gain's target path is this plus "." and its name. */
        public final String holderPath;
        final Field[] fields;
        final Object holder;

        private RrGains(boolean tank, String holderPath, Object holder, Field[] fields) {
            this.tank = tank;
            this.names = tank ? TANK : MECANUM;
            this.holderPath = holderPath;
            this.holder = holder;
            this.fields = fields;
        }

        /** The gains on {@code drive}'s class's static {@code paramsField} (default PARAMS); null + one sentence. */
        public static RrGains find(Object drive, String paramsField, String[] error) {
            if (drive == null) return (RrGains) fail(error, "There is no drive: rebuild it first.");
            String pf = paramsField == null || paramsField.length() == 0 ? "PARAMS" : paramsField;
            Class<?> dc = drive.getClass();
            try {
                Field f = publicField(dc, pf);
                if (f == null || !Modifier.isStatic(f.getModifiers())) {
                    return (RrGains) fail(error, dc.getSimpleName() + " has no public static " + pf + ".");
                }
                Object holder = f.get(null);
                if (holder == null) return (RrGains) fail(error, dc.getSimpleName() + "." + pf + " is null.");
                boolean tank = doubleField(holder.getClass(), "ramseteZeta") != null;
                String[] names = tank ? TANK : MECANUM;
                Field[] fields = new Field[names.length];
                for (int i = 0; i < names.length; i++) {
                    fields[i] = doubleField(holder.getClass(), names[i]);
                    if (fields[i] == null) {
                        return (RrGains) fail(error, dc.getSimpleName() + "." + pf + " has no public double "
                                + names[i] + ".");
                    }
                }
                return new RrGains(tank, dc.getName() + "." + pf, holder, fields);
            } catch (Throwable e) {
                return (RrGains) fail(error, "Reading " + dc.getSimpleName() + "." + pf + " failed: " + describe(e));
            }
        }

        public int count() {
            return names.length;
        }

        /** Index of a gain by name, or -1. */
        public int index(String name) {
            for (int i = 0; i < names.length; i++) if (names[i].equals(name)) return i;
            return -1;
        }

        /** The gain's current value (NaN when it cannot be read). No allocation. */
        public double get(int i) {
            try {
                return fields[i].getDouble(holder);
            } catch (Throwable e) {
                return Double.NaN;
            }
        }

        /** Writes gain i after {@link #problem}; false (nothing written) for a refused value. No allocation. */
        public boolean set(int i, double v) {
            if (problem(names[i], v) != null) return false;
            try {
                fields[i].setDouble(holder, v);
                return true;
            } catch (Throwable e) {
                return false;
            }
        }

        /** Why a value is refused (finite; ramseteZeta between 0 and 1, ramseteBBar above 0, the rest 0 or more). */
        public static String problem(String name, double v) {
            if (Double.isNaN(v) || Double.isInfinite(v)) return name + " must be a finite number.";
            if ("ramseteZeta".equals(name)) return v > 0 && v < 1 ? null : "ramseteZeta must be between 0 and 1.";
            if ("ramseteBBar".equals(name)) return v > 0 ? null : "ramseteBBar must be above 0.";
            return v >= 0 ? null : name + " must be 0 or more.";
        }
    }

    /**
     * Road Runner refuses FEEDBACK while the drive's localizer still has its default wheel positions (two-wheel and
     * Pinpoint {@code parYTicks} and {@code perpXTicks} 0; three-wheel {@code par0YTicks} 0, {@code par1YTicks} 1, and
     * {@code perpXTicks} 0; DRIVE-TUNING-SPEC §3.5). Reads the static {@code PARAMS} of the class of the drive's public
     * {@code localizer}. Returns the sentence when every wheel position found is at its default, else null (also when
     * the localizer has none, as the drive-encoder one). The quickstart's names; not yet tested on a robot (H3). Never
     * throws.
     */
    public static String rrWheelDefaults(Object drive) {
        try {
            Field loc = drive == null ? null : publicField(drive.getClass(), "localizer");
            Object l = loc == null ? null : loc.get(drive);
            Field pf = l == null ? null : publicField(l.getClass(), "PARAMS");
            Object params = pf == null || !Modifier.isStatic(pf.getModifiers()) ? null : pf.get(null);
            if (params == null) return null;
            String[] names = {"parYTicks", "perpXTicks", "par0YTicks", "par1YTicks"};
            double[] defaults = {0, 0, 0, 1};
            StringBuilder found = new StringBuilder();
            int count = 0;
            for (int i = 0; i < names.length; i++) {
                Field f = doubleField(params.getClass(), names[i]);
                if (f == null) continue;
                double v = f.getDouble(params);
                if (v != defaults[i]) return null;
                if (count > 0) found.append(", ");
                found.append(names[i]).append(' ').append(defaults[i] == 0 ? "0" : "1");
                count++;
            }
            if (count == 0) return null;
            return l.getClass().getSimpleName() + "'s wheel positions are still at their defaults (" + found
                    + "): find them with the Angular ramp, then Update on robot and Rebuild now in Apply, before Feedback tuning.";
        } catch (Throwable e) {
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ reflection helpers

    /** Reads x, y, and heading from a library pose (x()/getX() or public fields; Road Runner's position and heading). */
    static boolean readPose(Object pose, double[] out) {
        if (pose == null) return false;
        try {
            double x = number(pose, "x"), y = number(pose, "y"), h = number(pose, "heading");
            if (Double.isNaN(x) || Double.isNaN(y)) {
                Object pos = member(pose, "position");
                if (pos != null) {
                    x = number(pos, "x");
                    y = number(pos, "y");
                }
            }
            if (Double.isNaN(h)) {
                Object rot = member(pose, "heading");
                if (rot != null) {
                    Method m = instance(rot.getClass(), "toDouble", 0);
                    if (m == null) m = instance(rot.getClass(), "log", 0);
                    Object v = m == null ? null : m.invoke(rot);
                    if (v instanceof Number) h = ((Number) v).doubleValue();
                }
            }
            out[0] = x;
            out[1] = y;
            out[2] = h;
            return DriveTests.finite(x) && DriveTests.finite(y) && DriveTests.finite(h);
        } catch (Throwable e) {
            return false;
        }
    }

    /** A number member: {@code name()}, {@code getName()}, or a public field; NaN when none is a number. */
    private static double number(Object o, String name) throws Exception {
        Object v = member(o, name);
        return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
    }

    private static Object member(Object o, String name) throws Exception {
        Class<?> c = o.getClass();
        Method m = instance(c, name, 0);
        if (m == null) m = instance(c, "get" + Character.toUpperCase(name.charAt(0)) + name.substring(1), 0);
        if (m != null) return m.invoke(o);
        Field f = publicField(c, name);
        return f == null || Modifier.isStatic(f.getModifiers()) ? null : f.get(o);
    }

    /** A public instance method with {@code args} parameters, or null. */
    static Method instance(Class<?> c, String name, int args) {
        for (Method m : c.getMethods()) {
            if (m.getName().equals(name) && m.getParameterTypes().length == args && !Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    /** A public instance method taking {@code count} doubles, or null. */
    private static Method numbers(Class<?> c, String name, int count) {
        for (Method m : c.getMethods()) {
            if (!m.getName().equals(name) || Modifier.isStatic(m.getModifiers())) continue;
            Class<?>[] p = m.getParameterTypes();
            if (p.length != count) continue;
            boolean ok = true;
            for (Class<?> t : p) if (t != double.class) ok = false;
            if (ok) return m;
        }
        return null;
    }

    /** A public instance method taking one object (not a number, array, or flag), or null. */
    private static Method objectArg(Class<?> c, String name) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals(name) && p.length == 1 && !p[0].isPrimitive() && !p[0].isArray()
                    && !Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    private static Method staticMethod(Class<?> c, String name, int args) {
        for (Method m : c.getMethods()) {
            if (m.getName().equals(name) && m.getParameterTypes().length == args && Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    private static Method staticNumbers(Class<?> c, String name, int count) {
        for (Method m : c.getMethods()) {
            if (!m.getName().equals(name) || !Modifier.isStatic(m.getModifiers())) continue;
            Class<?>[] p = m.getParameterTypes();
            if (p.length == count && (count == 0 || p[0] == double.class)) return m;
        }
        return null;
    }

    /** A public static method taking two poses. */
    private static Method staticPair(Class<?> c, String name, Class<?> poseCls) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals(name) && Modifier.isStatic(m.getModifiers()) && p.length == 2
                    && p[0].isAssignableFrom(poseCls) && p[1].isAssignableFrom(poseCls)) {
                return m;
            }
        }
        return null;
    }

    /** A public static method taking one array of poses (varargs). */
    private static Method staticArray(Class<?> c, String name, Class<?> poseCls) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals(name) && Modifier.isStatic(m.getModifiers()) && p.length == 1 && p[0].isArray()
                    && p[0].getComponentType().isAssignableFrom(poseCls)) {
                return m;
            }
        }
        return null;
    }

    private static Field staticField(Class<?> c, String name) {
        Field f = publicField(c, name);
        return f != null && Modifier.isStatic(f.getModifiers()) ? f : null;
    }

    /** {@code until(double, <interpolator>)} on the piecewise interpolator's class. */
    private static Method untilMethod(Class<?> c, Class<?> interpolator) {
        for (Method m : c.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals("until") && p.length == 2 && p[0] == double.class && p[1].isAssignableFrom(interpolator)
                    && !Modifier.isStatic(m.getModifiers())) {
                return m;
            }
        }
        return null;
    }

    private static Field publicField(Class<?> c, String name) {
        try {
            return c.getField(name);
        } catch (Throwable e) {
            return null;
        }
    }

    private static Field doubleField(Class<?> c, String name) {
        Field f = publicField(c, name);
        return f != null && f.getType() == double.class && !Modifier.isStatic(f.getModifiers()) ? f : null;
    }

    /** {@code <parent package of type>.<rest>} (for example a path class's {@code api.Paths}), or null. */
    private static Class<?> sibling(Class<?> type, String rest) {
        String n = type.getName();
        int dot = n.lastIndexOf('.');
        if (dot <= 0) return null;
        String pkg = n.substring(0, dot);
        int up = pkg.lastIndexOf('.');
        return up <= 0 ? null : TargetAccess.classNamed(pkg.substring(0, up) + "." + rest);
    }

    private static Object fail(String[] error, String msg) {
        if (error != null && error.length > 0) error[0] = msg;
        return null;
    }

    private static String describe(Throwable e) {
        Throwable c = e;
        while (c.getCause() != null && c.getCause() != c) c = c.getCause();
        String m = c.getMessage();
        return m == null || m.length() == 0 ? c.getClass().getSimpleName() : m;
    }
}
