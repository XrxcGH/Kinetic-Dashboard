// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Collections;
import java.util.Map;

import static com.kinetic.tuning.FollowerReflection.describe;
import static com.kinetic.tuning.FollowerReflection.doubleField;
import static com.kinetic.tuning.FollowerReflection.fail;
import static com.kinetic.tuning.FollowerReflection.publicField;

/**
 * Reflective access to the team's follower or drive: builds it through the team's own factory,
 * calls its methods, and stops the drive directly. No library class is named here (Pedro, Road Runner, and the SDK are
 * reached by reflection from names the target map gives). Never throws. Internal: not a team API. Java 8, no lambdas.
 *
 * <p><b>Team paths.</b> {@link TeamPaths} builds the validation paths and the Road Runner FEEDBACK lines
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
        return FollowerFactory.create(factory, hardwareMap, error);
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

    // ------------------------------------------------------------------------------------------------ team paths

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

    /** The validation runs each library's follower takes through {@link TeamPaths}. */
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
     * The team's follower or drive along prebuilt {@link Leg}s. {@link #bind} finds every
     * member once and builds every path at the start of a test; {@link #startLeg} hands one to the follower;
     * {@link #step} runs one follower loop with no allocation; {@link #stop} ends following. Never throws.
     * {@link PedroPaths} and {@link RoadRunnerPaths} list every member used.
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
                if (PEDRO3.equals(library)) problem = PedroPaths.bindPedro3(p, n);
                else if (PEDRO2.equals(library)) problem = PedroPaths.bindPedro2(p, n);
                else if (RR1.equals(library)) problem = RoadRunnerPaths.bindRoadRunner(p);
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
                    if (used[k]) built[k] = RoadRunnerPaths.buildAction(this, k);
                    used[k] = true;
                    action = built[k];
                    packetArg[0] = RoadRunnerPaths.newPacket(this);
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

        boolean needsHold() {
            return needs(Leg.HOLD);
        }

        boolean needsPaths() {
            return needs(Leg.LINE) || needs(Leg.CURVE) || needs(Leg.SPLINE);
        }

        boolean needs(int type) {
            for (Leg l : legs) if (l.type == type) return true;
            return false;
        }

        String missing(Class<?> fc, String[] names, Method... found) {
            for (int i = 0; i < found.length; i++) {
                if (found[i] == null) return fc.getSimpleName() + " has no public " + names[i] + "().";
            }
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ Road Runner gains

    /**
     * Road Runner 1.0's path gains on the drive's static {@code PARAMS} object, read and written
     * live through cached fields (the quickstart's drive reads them on every loop: {@code applies} immediate). Mecanum:
     * the six {@link #MECANUM} gains; tank: the four {@link #TANK} ones. The names are the quickstart's
     * (team code, not a library jar); not yet tested on a robot. Never throws.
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
     * {@code perpXTicks} 0). Reads the static {@code PARAMS} of the class of the drive's public
     * {@code localizer}. Returns the sentence when every wheel position found is at its default, else null (also when
     * the localizer has none, as the drive-encoder one). The quickstart's names; not yet tested on a robot. Never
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
}
