// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Phase 2 drive tests for Pedro Pathing 2.x (DRIVE-TUNING-SPEC §3.5, §3.11): PREDICTIVE_BRAKE (Kinetic drives the
 * motors), and PIDF_LOOP and CENTRIPETAL (the team's own 2.x follower drives them). Fitting happens in the app; these
 * procedures drive, guard, and stream. Package-private.
 *
 * <p><b>The team's follower.</b> PIDF_LOOP and CENTRIPETAL run the follower that {@code testRebuild} built
 * ({@link DriveTests#follower()}), by reflection only: no Pedro class is named here. The member names are Pedro 2.x's
 * public ones ({@code update}, {@code isBusy}, {@code followPath}, {@code holdPoint}, {@code breakFollowing},
 * {@code deactivateAllPIDFs}, {@code activateAllPIDFs}, {@code activateTranslational}, {@code activateHeading},
 * {@code activateDrive}, {@code getPose}, {@code setMaxPower}, {@code getMaxPowerScaling}); a follower without one is
 * refused with a sentence that names it. The pose, path, and curve classes are found from the follower's own method
 * signatures ({@code getPose()} returns the pose class, {@code followPath(path)} takes the path class, and the path's
 * one-argument constructor takes the curve type), so they are never hard-coded either; {@code params.pedro.curveClass}
 * and {@code params.pedro.lineClass} name them when the curve type is an interface and the classes are not beside it.
 * Paths are built in the follower's own frame from its pose at the start, so Kinetic's and Pedro's frames never have
 * to agree. While the follower drives, the base sends no power ({@link DriveTests.Proc#commandsMotors()}); every end
 * (done, fault, STOP, or heartbeat loss) zeroes the motors directly, stops the follower ({@code breakFollowing}),
 * turns all its PIDFs back on, and puts its max power back.
 */
final class DriveLoopTests {
    private DriveLoopTests() {
    }

    private static final Object[] NO_ARGS = new Object[0];

    static final String DEFAULT_PEDRO_HINT = "PIDF_LOOP and CENTRIPETAL need the team's Pedro Pathing 2.x follower";

    // ------------------------------------------------------------------------------------------------ PREDICTIVE_BRAKE

    /**
     * PREDICTIVE_BRAKE (Pedro 2.1): 12 trials at powers 1, 1, 1, 0.9, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, and 0.2,
     * alternating forward and back; each drives {@code driveS} (1 s) in FLOAT, records the speed and the place where the
     * braking starts, then drives the opposite way at {@code brakePower} (0.2) until the robot-frame speed in the
     * travel direction is at most 0 (or {@code brakeTimeoutS}, 3 s), then rests {@code restS} (0.5 s) at zero power.
     * Heading may turn (no heading hold, as in Pedro's procedure). Mecanum only (Pedro: not for swerve or tank). Lane
     * {@code distanceIn} (default 72 in) plus 24 in of overrun. Result per trial: power, sign, the speed at the cut, the
     * braking distance (start to end of the braking, and along the travel direction), the braking time, the heading
     * change, and the end reason. The app fits braking distance = kLinear·speed + kQuadratic·speed².
     */
    static final class PredictiveBrake extends DriveTests.Proc {
        static final int DRIVE = 0, BRAKE = 1, REST = 2;
        static final double[] POWERS = {1, 1, 1, 0.9, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2};
        double[] powers;
        double driveS, brakePower, brakeTimeoutS, restS;
        double sign = 1, speedCut, turnedCut, startAlong;
        final double[] cut = new double[3];
        final List<Object> results = new ArrayList<Object>();

        PredictiveBrake(DriveTests owner) {
            super(owner, "PREDICTIVE_BRAKE");
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 90; }
        @Override double defaultDistanceIn() { return 72; }
        @Override boolean needsPose() { return true; }
        @Override boolean needsMecanum() { return true; }
        @Override String[] extraColumns() { return DriveCoastTests.TRIAL_COLUMN; }

        @Override
        void parse() {
            powers = DriveTests.nums(params, "powers", POWERS);
            if (powers.length > 40) throw new IllegalArgumentException("powers may list at most 40 trials.");
            for (double p : powers) {
                if (p <= 0 || p > 1) throw new IllegalArgumentException("Each of powers must be above 0 and at most 1.");
            }
            driveS = DriveTests.num(params, "driveS", 1);
            brakePower = DriveTests.num(params, "brakePower", 0.2);
            brakeTimeoutS = DriveTests.num(params, "brakeTimeoutS", 3);
            restS = DriveTests.num(params, "restS", 0.5);
            if (driveS <= 0 || brakeTimeoutS <= 0 || restS < 0) {
                throw new IllegalArgumentException("driveS and brakeTimeoutS must be above 0, and restS at least 0.");
            }
            if (brakePower <= 0 || brakePower > 1) {
                throw new IllegalArgumentException("brakePower must be above 0 and at most 1.");
            }
        }

        @Override
        void begin() {
            fenceFrom(FENCE_X);
            setBrake(false);
            enter(DRIVE);
        }

        @Override
        String phaseName() {
            return "trial " + (trial + 1) + " of " + powers.length + (phase == DRIVE ? (sign > 0 ? ", forward" : ", back")
                    : phase == BRAKE ? ", braking" : ", resting");
        }

        @Override
        int tick() {
            extra[0] = trial;
            double v = speed(0);
            if (!DriveTests.finite(v)) return fail("The localizer gave no velocity; PREDICTIVE_BRAKE needs one.");
            if (phase == DRIVE) {
                if (inPhase() >= driveS) {
                    speedCut = v * sign;
                    turnedCut = turned;
                    startAlong = fwdFrom(start);
                    System.arraycopy(pose, 0, cut, 0, 3);
                    enter(BRAKE);
                    drive(-sign * brakePower, 0, 0);
                    return RUNNING;
                }
                drive(sign * powers[trial], 0, 0);
                return RUNNING;
            }
            if (phase == BRAKE) {
                boolean stopped = v * sign <= 0;
                boolean capped = inPhase() >= brakeTimeoutS;
                if (!stopped && !capped) {
                    drive(-sign * brakePower, 0, 0);
                    return RUNNING;
                }
                results.add(Json.obj("trial", trial, "power", powers[trial], "sign", sign, "speed", speedCut,
                        "startIn", startAlong, "brakeIn", Math.hypot(pose[0] - cut[0], pose[1] - cut[1]),
                        "brakeAlongIn", fwdFrom(cut) * sign, "brakeS", inPhase(),
                        "headingChangeDeg", Math.toDegrees(turned - turnedCut),
                        "endReason", stopped ? "stopped" : "timeCap"));
                enter(REST);
                return RUNNING;
            }
            if (inPhase() < restS) return RUNNING;
            trial++;
            if (trial >= powers.length) return DONE;
            sign = -sign;
            enter(DRIVE);
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("trials", results);
            r.put("brakePower", brakePower);
            r.put("driveS", driveS);
            r.put("distanceIn", distanceIn);
        }
    }

    // ------------------------------------------------------------------------------------------------ team follower

    /**
     * Shared glue for the tests the team's Pedro 2.x follower drives: binds the rebuilt follower and finds its members
     * at parse time (refusing with the missing name), builds poses and paths in the follower's frame, steps it once
     * per loop, and undoes everything at the end. No allocation per loop: the members are cached and each per-loop call
     * passes a shared empty argument array.
     */
    abstract static class TeamFollow extends DriveTests.Proc {
        Object follower;
        String followerName = "";
        Method update, isBusy, followPath, holdPoint, holdPointScaled, breakFollowing, activateAll, deactivateAll, getPose,
                setMaxPower, getMaxPowerScaling;
        Method poseX, poseY, poseH;
        Constructor<?> poseCtor, pathCtor, curveCtor, lineCtor;
        /** The follower's pose at the start, in its own frame (x, y, heading rad). */
        final double[] fStart = new double[3];
        double oldMaxPower = Double.NaN;
        boolean maxPowerSet, changedPidfs, following;
        String headingMode = "default";
        int updates;

        TeamFollow(DriveTests owner, String kind) {
            super(owner, kind);
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 120; }
        @Override boolean needsPose() { return true; }
        @Override boolean commandsMotors() { return false; }

        /** Binds the follower and finds every member this test needs; throws with a readable sentence. */
        void bindFollower(boolean needsPaths, boolean needsHold) throws Exception {
            Object f = owner.follower();
            if (f == null) {
                throw new IllegalStateException(kind + " runs the team's Pedro Pathing 2.x follower: rebuild it first "
                        + "(Setup names the team's createFollower factory).");
            }
            follower = f;
            Class<?> fc = f.getClass();
            followerName = fc.getSimpleName();
            update = method(fc, "update", 0, true);
            isBusy = method(fc, "isBusy", 0, true);
            breakFollowing = method(fc, "breakFollowing", 0, true);
            activateAll = method(fc, "activateAllPIDFs", 0, true);
            deactivateAll = method(fc, "deactivateAllPIDFs", 0, true);
            getPose = method(fc, "getPose", 0, true);
            setMaxPower = method(fc, "setMaxPower", 1, false);
            getMaxPowerScaling = method(fc, "getMaxPowerScaling", 0, false);
            if (powerCap < 1 && (setMaxPower == null || getMaxPowerScaling == null)) {
                throw new IllegalStateException(followerName + " has no public setMaxPower(double) and "
                        + "getMaxPowerScaling(), so Kinetic cannot hold a power cap below 1 on it: set the cap to 1.");
            }
            Class<?> poseCls = getPose.getReturnType();
            poseX = method(poseCls, "getX", 0, true);
            poseY = method(poseCls, "getY", 0, true);
            poseH = method(poseCls, "getHeading", 0, true);
            poseCtor = numbersCtor(poseCls, 3);
            if (poseCtor == null) {
                throw new IllegalStateException(poseCls.getSimpleName() + " has no public constructor taking x, y, and "
                        + "heading: " + DEFAULT_PEDRO_HINT + ".");
            }
            if (needsHold) {
                holdPoint = oneArg(fc, "holdPoint", poseCls);
                holdPointScaled = poseAndFlag(fc, "holdPoint", poseCls);
                if (holdPoint == null && holdPointScaled == null) {
                    throw new IllegalStateException(followerName + " has no public holdPoint(" + poseCls.getSimpleName()
                            + "): " + DEFAULT_PEDRO_HINT + ".");
                }
            }
            if (needsPaths) findPathClasses(fc);
        }

        private void findPathClasses(Class<?> fc) throws Exception {
            for (Method m : fc.getMethods()) {
                if (!m.getName().equals("followPath") || m.getParameterTypes().length != 1) continue;
                Constructor<?> c = oneArgCtor(m.getParameterTypes()[0]);
                if (c != null) {
                    followPath = m;
                    pathCtor = c;
                    break;
                }
            }
            if (followPath == null) {
                throw new IllegalStateException(followerName + " has no public followPath(Path) whose path is built "
                        + "from one curve: " + DEFAULT_PEDRO_HINT + ".");
            }
            Class<?> curveType = pathCtor.getParameterTypes()[0];
            Map<String, Object> pedro = DriveTests.obj(params, "pedro");
            Class<?> curve = named(DriveTests.str(pedro, "curveClass", null));
            if (curve == null && !curveType.isInterface() && !Modifier.isAbstract(curveType.getModifiers())) curve = curveType;
            if (curve == null) curve = beside(curveType, "BezierCurve");
            Class<?> line = named(DriveTests.str(pedro, "lineClass", null));
            if (line == null) line = beside(curveType, "BezierLine");
            Class<?> poseCls = getPose.getReturnType();
            if (curve != null && curveType.isAssignableFrom(curve)) curveCtor = pointsCtor(curve, poseCls, false);
            if (line != null && curveType.isAssignableFrom(line)) lineCtor = pointsCtor(line, poseCls, true);
            if (curveCtor == null) {
                throw new IllegalStateException("No curve class taking a list of poses was found for "
                        + curveType.getSimpleName() + ": name it in params.pedro.curveClass.");
            }
        }

        // ---------------------------------------------------------------- follower calls

        /** Calls a cached member; unwraps the team code's own exception into a readable one. */
        Object call(Method m, Object target, Object... args) throws Exception {
            try {
                return m.invoke(target, args);
            } catch (InvocationTargetException e) {
                Throwable c = e.getCause() == null ? e : e.getCause();
                throw new IllegalStateException(followerName + "." + m.getName() + " stopped on an error: " + c, c);
            }
        }

        /** One follower loop: {@code update()} with no allocation. */
        void stepFollower() throws Exception {
            try {
                update.invoke(follower, NO_ARGS);
                updates++;
            } catch (InvocationTargetException e) {
                Throwable c = e.getCause() == null ? e : e.getCause();
                throw new IllegalStateException(followerName + ".update stopped on an error: " + c, c);
            }
        }

        boolean busy() throws Exception {
            try {
                return Boolean.TRUE.equals(isBusy.invoke(follower, NO_ARGS));
            } catch (InvocationTargetException e) {
                Throwable c = e.getCause() == null ? e : e.getCause();
                throw new IllegalStateException(followerName + ".isBusy stopped on an error: " + c, c);
            }
        }

        /** Reads the follower's pose into {@link #fStart}; throws when it is missing or not finite. */
        void readFollowerStart() throws Exception {
            Object p = call(getPose, follower);
            if (p == null) throw new IllegalStateException(followerName + ".getPose returned no pose.");
            fStart[0] = ((Number) call(poseX, p)).doubleValue();
            fStart[1] = ((Number) call(poseY, p)).doubleValue();
            fStart[2] = ((Number) call(poseH, p)).doubleValue();
            if (!DriveTests.finite(fStart[0]) || !DriveTests.finite(fStart[1]) || !DriveTests.finite(fStart[2])) {
                throw new IllegalStateException(followerName + ".getPose is not a finite pose: check its localizer.");
            }
        }

        /** Prepares the follower: caps its power, then turns its PIDFs off ({@code all = false}) or on. */
        void prepareFollower(boolean allPidfs) throws Exception {
            readFollowerStart();
            if (setMaxPower != null && getMaxPowerScaling != null) {
                Object old = call(getMaxPowerScaling, follower);
                if (old instanceof Number && DriveTests.finite(((Number) old).doubleValue())) {
                    oldMaxPower = ((Number) old).doubleValue();
                    call(setMaxPower, follower, Math.min(oldMaxPower, powerCap));
                    maxPowerSet = true;
                }
            }
            if (powerCap < 1 && !maxPowerSet) {
                throw new IllegalStateException(followerName + ".getMaxPowerScaling gave no number, so Kinetic cannot "
                        + "hold a power cap below 1 on it: set the cap to 1.");
            }
            changedPidfs = true;
            call(allPidfs ? activateAll : deactivateAll, follower);
        }

        /** Finds one of the follower's loop switches by name ({@code activateTranslational} and so on), at parse time. */
        Method activator(String name) {
            Method m = method(follower.getClass(), name, 0, false);
            if (m == null) {
                throw new IllegalStateException(followerName + " has no public " + name + "(): " + DEFAULT_PEDRO_HINT + ".");
            }
            return m;
        }

        /** A pose in the follower's frame at start-frame offsets (forward, left, heading turned). */
        Object pose(double fwd, double left, double dh) throws Exception {
            double c = Math.cos(fStart[2]), s = Math.sin(fStart[2]);
            return poseCtor.newInstance(fStart[0] + fwd * c - left * s, fStart[1] + fwd * s + left * c, fStart[2] + dh);
        }

        /** A path through start-frame points {@code {fwd, left}}: a line for two points when a line class exists. */
        Object path(double[][] pts) throws Exception {
            Object[] poses = new Object[pts.length];
            for (int i = 0; i < pts.length; i++) poses[i] = pose(pts[i][0], pts[i][1], 0);
            Object curve = build(pts.length == 2 && lineCtor != null ? lineCtor : curveCtor, poses);
            return pathCtor.newInstance(curve);
        }

        /** Calls a curve constructor found by {@link #pointsCtor}: two poses, a List of poses, or an array of them. */
        static Object build(Constructor<?> c, Object[] poses) throws Exception {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 2) return c.newInstance(poses[0], poses[1]);
            if (List.class.isAssignableFrom(p[0])) return c.newInstance(list(poses));
            Object arr = java.lang.reflect.Array.newInstance(p[0].getComponentType(), poses.length);
            for (int i = 0; i < poses.length; i++) java.lang.reflect.Array.set(arr, i, poses[i]);
            return c.newInstance(arr);
        }

        /**
         * Constant heading at the start heading (start frame offset {@code dh}); a linear heading from and to that heading
         * when the path has no constant one. Throws when it has neither, because the path's default heading could turn
         * the robot round on the way back.
         */
        void constantHeading(Object path, double dh) throws Exception {
            Method m = oneArg(path.getClass(), "setConstantHeadingInterpolation", double.class);
            if (m != null) {
                call(m, path, fStart[2] + dh);
                return;
            }
            Method linear = linearHeading(path.getClass());
            if (linear == null) {
                throw new IllegalStateException(path.getClass().getSimpleName() + " has no public "
                        + "setConstantHeadingInterpolation(double) or setLinearHeadingInterpolation(double, double): "
                        + DEFAULT_PEDRO_HINT + ".");
            }
            call(linear, path, fStart[2] + dh, fStart[2] + dh);
        }

        /** The path's public {@code setLinearHeadingInterpolation(double, double)}, or null. */
        static Method linearHeading(Class<?> pathCls) {
            for (Method m : pathCls.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals("setLinearHeadingInterpolation") && p.length == 2 && p[0] == double.class
                        && p[1] == double.class && !Modifier.isStatic(m.getModifiers())) {
                    return m;
                }
            }
            return null;
        }

        /**
         * Tangent heading ({@code reversed}: then reversed, for driving back along a curve), else a linear heading
         * from {@code h0} to {@code h1} (start-frame offsets). Records the mode used in {@link #headingMode}.
         */
        void tangentHeading(Object path, boolean reversed, double h0, double h1) throws Exception {
            Method tangent = method(path.getClass(), "setTangentHeadingInterpolation", 0, false);
            Method reverse = method(path.getClass(), "reverseHeadingInterpolation", 0, false);
            if (tangent != null && (!reversed || reverse != null)) {
                call(tangent, path);
                if (reversed) call(reverse, path);
                headingMode = "tangent";
                return;
            }
            Method linear = linearHeading(path.getClass());
            if (linear != null) {
                call(linear, path, fStart[2] + h0, fStart[2] + h1);
                headingMode = "linear";
                return;
            }
            headingMode = "default";
        }

        void follow(Object path) throws Exception {
            call(followPath, follower, path);
            following = true;
        }

        @Override
        void onEnd() {
            if (follower == null) return;
            try {
                if (following && breakFollowing != null) breakFollowing.invoke(follower, NO_ARGS);
            } catch (Throwable ignored) {
                // the motors are already at zero; keep undoing the rest
            }
            try {
                if (changedPidfs && activateAll != null) activateAll.invoke(follower, NO_ARGS);
            } catch (Throwable ignored) {
                // as above
            }
            try {
                if (maxPowerSet) setMaxPower.invoke(follower, oldMaxPower);
            } catch (Throwable ignored) {
                // as above
            }
            following = false;
        }

        void addFollowerResult(Map<String, Object> r) {
            r.put("follower", followerName);
            r.put("followerUpdates", updates);
            r.put("maxPowerCapped", maxPowerSet && powerCap < oldMaxPower);
        }

        // ---------------------------------------------------------------- reflection helpers

        static Method method(Class<?> c, String name, int args, boolean required) {
            for (Method m : c.getMethods()) {
                if (m.getName().equals(name) && m.getParameterTypes().length == args && !Modifier.isStatic(m.getModifiers())) {
                    return m;
                }
            }
            if (required) {
                throw new IllegalStateException(c.getSimpleName() + " has no public " + name + "(" + (args == 0 ? "" : "...")
                        + "): " + DEFAULT_PEDRO_HINT + ".");
            }
            return null;
        }

        /** A public instance method taking {@code (arg, boolean)}, such as 2.x's {@code holdPoint(Pose, boolean)}. */
        static Method poseAndFlag(Class<?> c, String name, Class<?> arg) {
            for (Method m : c.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals(name) && p.length == 2 && !Modifier.isStatic(m.getModifiers())
                        && p[0].isAssignableFrom(arg) && p[1] == boolean.class) {
                    return m;
                }
            }
            return null;
        }

        /** A public one-argument instance method that takes {@code arg} (by type assignability). */
        static Method oneArg(Class<?> c, String name, Class<?> arg) {
            for (Method m : c.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals(name) && p.length == 1 && !Modifier.isStatic(m.getModifiers())
                        && (p[0] == arg || p[0].isAssignableFrom(arg))) {
                    return m;
                }
            }
            return null;
        }

        static Constructor<?> numbersCtor(Class<?> c, int count) {
            for (Constructor<?> k : c.getConstructors()) {
                Class<?>[] p = k.getParameterTypes();
                if (p.length != count) continue;
                boolean ok = true;
                for (Class<?> t : p) if (t != double.class) ok = false;
                if (ok) return k;
            }
            return null;
        }

        /** The path class's public constructor taking exactly one object (the curve). */
        static Constructor<?> oneArgCtor(Class<?> c) {
            if (c.isInterface() || Modifier.isAbstract(c.getModifiers())) return null;
            for (Constructor<?> k : c.getConstructors()) {
                Class<?>[] p = k.getParameterTypes();
                if (p.length == 1 && !p[0].isPrimitive() && !p[0].isArray() && !List.class.isAssignableFrom(p[0])) {
                    return k;
                }
            }
            return null;
        }

        /** A curve constructor taking a List of poses or an array whose entries can be poses ({@code pair}: or two poses). */
        static Constructor<?> pointsCtor(Class<?> c, Class<?> poseCls, boolean pair) {
            Constructor<?> best = null;
            for (Constructor<?> k : c.getConstructors()) {
                Class<?>[] p = k.getParameterTypes();
                if (p.length == 1 && List.class.isAssignableFrom(p[0])) return k;
                if (p.length == 1 && p[0].isArray() && p[0].getComponentType().isAssignableFrom(poseCls)) best = k;
                if (pair && p.length == 2 && p[0].isAssignableFrom(poseCls) && p[1].isAssignableFrom(poseCls)
                        && best == null) {
                    best = k;
                }
            }
            return best;
        }

        static Class<?> beside(Class<?> type, String simpleName) {
            Package p = type.getPackage();
            String pkg = p != null ? p.getName() : "";
            if (pkg.length() == 0) {
                int dot = type.getName().lastIndexOf('.');
                pkg = dot > 0 ? type.getName().substring(0, dot) : "";
            }
            return named(pkg.length() == 0 ? simpleName : pkg + "." + simpleName);
        }

        static Class<?> named(String name) {
            return name == null || name.length() == 0 ? null : TargetAccess.classNamed(name);
        }

        static List<Object> list(Object[] items) {
            List<Object> l = new ArrayList<Object>(items.length);
            for (Object o : items) l.add(o);
            return l;
        }
    }

    // ------------------------------------------------------------------------------------------------ PIDF_LOOP

    /**
     * PIDF_LOOP (Pedro 2): one of the follower's loops alone. {@code loop} = "translational" (default), "heading", or
     * "drive". The follower first turns every PIDF off ({@code deactivateAllPIDFs}), then on only the one tested
     * ({@code activateTranslational}, {@code activateHeading}, or {@code activateDrive}). Translational and heading
     * ({@code motion} "hold"): the follower holds the start pose ({@code holdPoint}) while the student pushes the robot
     * sideways or twists it, as Pedro's own tuners do (with the drive loop off, a path would never move the robot). The
     * hold uses {@code holdPoint(pose, false)} when the follower has it, so the loop is measured at full strength and
     * not through the follower's hold scaling ({@code holdScaling} true keeps that scaling on); a follower with only
     * {@code holdPoint(pose)} holds with its own default, and the result says which ({@code holdScaling}).
     * Drive ({@code motion} "line"): the follower drives {@code distanceIn} (default 40 in) out and back at a constant
     * heading. Loops until STOP, {@code passes} (drive), or the time cap (120 s; then done). Columns
     * {@code pass, ex, ey, eh}: the offset from the target in the start frame (forward in, left in, heading deg; on a
     * line, ex is from the current pass's end point). Result: per pass (drive) the end offset, the overshoot past the
     * end, the peak cross-track and heading offsets, and the time; per disturbance (translational and heading) the peak
     * offset, the overshoot on the way back (opposite the peak), and the settle time from the peak until the offset
     * stays inside the settle band for {@code settleHoldS}.
     */
    static final class PidfLoop extends TeamFollow {
        static final int LOOP_TRANSLATIONAL = 0, LOOP_HEADING = 1, LOOP_DRIVE = 2;
        static final int MOVE = 0, HOLD_END = 1;
        static final String[] COLS = {"pass", "ex", "ey", "eh"};
        int loop;
        boolean line;
        int passes, pass;
        double passTimeoutS, holdS, minPassS, target, dir = 1;
        double disturbIn, disturbDeg, settleIn, settleDeg, settleHoldS;
        boolean holdScaling;
        String holdScalingUsed = "followerDefault";
        /** The follower's switch for the tested loop, found at parse time. */
        Method activateLoop;
        Object out, back;
        // per pass
        double overshoot, peakCross, peakHeading, endOffset, moveS;
        final List<Object> passResults = new ArrayList<Object>();
        // disturbance tracker
        boolean disturbed;
        double dPeak, dUx, dUy, dPeakT, dOver, dStartT, inBandSince = -1;
        final List<Object> disturbances = new ArrayList<Object>();
        double peakOffsetIn, peakHeadingDeg;

        PidfLoop(DriveTests owner) {
            super(owner, "PIDF_LOOP");
        }

        @Override
        double defaultDistanceIn() {
            return "drive".equals(DriveTests.str(params, "loop", "translational")) ? 40 : 12;
        }

        @Override String[] extraColumns() { return COLS; }

        @Override
        void parse() throws Exception {
            String l = DriveTests.str(params, "loop", "translational");
            if ("translational".equals(l)) loop = LOOP_TRANSLATIONAL;
            else if ("heading".equals(l)) loop = LOOP_HEADING;
            else if ("drive".equals(l)) loop = LOOP_DRIVE;
            else throw new IllegalArgumentException("loop must be translational, heading, or drive.");
            String motion = DriveTests.str(params, "motion", loop == LOOP_DRIVE ? "line" : "hold");
            if (!"hold".equals(motion) && !"line".equals(motion)) {
                throw new IllegalArgumentException("motion must be hold or line.");
            }
            if (loop == LOOP_DRIVE && "hold".equals(motion)) {
                throw new IllegalArgumentException("The drive loop is tested on a line: leave motion out or set it to line.");
            }
            if (loop != LOOP_DRIVE && "line".equals(motion)) {
                throw new IllegalArgumentException("The translational and heading loops are tested holding a point: "
                        + "leave motion out or set it to hold.");
            }
            line = loop == LOOP_DRIVE;
            passes = (int) DriveTests.num(params, "passes", 0);
            passTimeoutS = DriveTests.num(params, "passTimeoutS", 8);
            holdS = DriveTests.num(params, "holdS", 0.5);
            minPassS = DriveTests.num(params, "minPassS", 0.2);
            disturbIn = DriveTests.num(params, "disturbIn", 1);
            disturbDeg = DriveTests.num(params, "disturbDeg", 3);
            settleIn = DriveTests.num(params, "settleIn", 0.5);
            settleDeg = DriveTests.num(params, "settleDeg", 1);
            settleHoldS = DriveTests.num(params, "settleHoldS", 0.25);
            holdScaling = DriveTests.bool(params, "holdScaling", false);
            if (passes < 0 || passTimeoutS <= 0 || holdS < 0 || settleHoldS < 0) {
                throw new IllegalArgumentException("passes, holdS, and settleHoldS must be at least 0, and passTimeoutS "
                        + "above 0.");
            }
            if (!(settleIn > 0) || !(settleDeg > 0) || disturbIn <= settleIn || disturbDeg <= settleDeg) {
                throw new IllegalArgumentException("The disturbance thresholds must be above the settle band.");
            }
            bindFollower(line, !line);
            activateLoop = activator(loop == LOOP_TRANSLATIONAL ? "activateTranslational"
                    : loop == LOOP_HEADING ? "activateHeading" : "activateDrive");
        }

        @Override
        void begin() throws Exception {
            fenceFrom(line ? FENCE_X : FENCE_RADIAL);
            prepareFollower(false);
            call(activateLoop, follower);
            if (line) {
                out = path(new double[][]{{0, 0}, {distanceIn, 0}});
                back = path(new double[][]{{distanceIn, 0}, {0, 0}});
                constantHeading(out, 0);
                constantHeading(back, 0);
                startPass();
            } else {
                if (holdPointScaled != null) {
                    call(holdPointScaled, follower, pose(0, 0, 0), holdScaling);
                    holdScalingUsed = holdScaling ? "on" : "off";
                } else {
                    call(holdPoint, follower, pose(0, 0, 0));
                }
                following = true;
                enter(MOVE);
            }
        }

        private void startPass() throws Exception {
            boolean outbound = pass % 2 == 0;
            target = outbound ? distanceIn : 0;
            dir = outbound ? 1 : -1;
            overshoot = 0;
            peakCross = 0;
            peakHeading = 0;
            endOffset = Double.NaN;
            follow(outbound ? out : back);
            enter(MOVE);
        }

        @Override
        String phaseName() {
            if (loop == LOOP_TRANSLATIONAL) return "translational: push the robot sideways, then let go";
            if (loop == LOOP_HEADING) return "heading: twist the robot, then let go";
            return "drive, pass " + (pass + 1) + (pass % 2 == 0 ? ", out" : ", back")
                    + (phase == HOLD_END ? ", holding" : "");
        }

        @Override
        int tick() {
            try {
                stepFollower();
                double fwd = fwdFrom(start), left = leftFrom(start);
                double eh = Math.toDegrees(turned);
                double ex = line ? fwd - target : fwd;
                extra[0] = pass;
                extra[1] = ex;
                extra[2] = left;
                extra[3] = eh;
                peakHeadingDeg = Math.max(peakHeadingDeg, Math.abs(eh));
                peakOffsetIn = Math.max(peakOffsetIn, line ? Math.abs(left) : Math.hypot(ex, left));
                if (!line) {
                    trackDisturbance(ex, left, eh);
                    return RUNNING;
                }
                overshoot = Math.max(overshoot, ex * dir);
                peakCross = Math.max(peakCross, Math.abs(left));
                peakHeading = Math.max(peakHeading, Math.abs(eh));
                if (phase == MOVE) {
                    if (inPhase() >= minPassS && !busy()) {
                        moveS = inPhase();
                        endOffset = ex;
                        enter(HOLD_END);
                        return RUNNING;
                    }
                    if (inPhase() >= passTimeoutS) {
                        return fail("Pass " + (pass + 1) + " did not finish within " + DriveTests.round(passTimeoutS)
                                + " s: check the follower's constants and the localizer.");
                    }
                    return RUNNING;
                }
                if (inPhase() < holdS) return RUNNING;
                passResults.add(Json.obj("pass", pass, "direction", dir > 0 ? "out" : "back", "endOffsetIn", endOffset,
                        "overshootIn", Math.max(0, overshoot), "peakCrossIn", peakCross, "peakHeadingDeg", peakHeading,
                        "moveS", moveS));
                pass++;
                if (passes > 0 && pass >= passes) return DONE;
                startPass();
                return RUNNING;
            } catch (Exception e) {
                return fail(e.getMessage());
            }
        }

        /** Disturbance detection on the tested offset: translational (ex, ey in) or heading (eh deg). */
        private void trackDisturbance(double ex, double ey, double eh) {
            boolean heading = loop == LOOP_HEADING;
            double m = heading ? Math.abs(eh) : Math.hypot(ex, ey);
            double threshold = heading ? disturbDeg : disturbIn, band = heading ? settleDeg : settleIn;
            if (!disturbed) {
                if (m <= threshold) return;
                disturbed = true;
                dStartT = t;
                dPeak = 0;
                inBandSince = -1;
            }
            if (m > dPeak) {
                dPeak = m;
                dPeakT = t;
                dOver = 0;
                if (heading) {
                    dUx = Math.signum(eh);
                    dUy = 0;
                } else {
                    dUx = ex / m;
                    dUy = ey / m;
                }
                inBandSince = -1;
                return;
            }
            double along = heading ? eh * dUx : ex * dUx + ey * dUy;
            dOver = Math.max(dOver, -along);
            if (m <= band) {
                if (inBandSince < 0) inBandSince = t;
                if (t - inBandSince >= settleHoldS) recordDisturbance(true);
            } else {
                inBandSince = -1;
            }
        }

        private void recordDisturbance(boolean settled) {
            boolean heading = loop == LOOP_HEADING;
            disturbances.add(Json.obj("index", disturbances.size(), heading ? "peakDeg" : "peakIn", dPeak,
                    heading ? "overshootDeg" : "overshootIn", dOver, "settleS", settled ? inBandSince - dPeakT : Double.NaN,
                    "startS", dStartT, "settled", settled));
            disturbed = false;
            inBandSince = -1;
        }

        @Override
        int onTimeout() {
            message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
            return DONE;
        }

        @Override
        void addResult(Map<String, Object> r) {
            if (disturbed && state != RUNNING) recordDisturbance(false);
            r.put("loop", loop == LOOP_TRANSLATIONAL ? "translational" : loop == LOOP_HEADING ? "heading" : "drive");
            r.put("motion", line ? "line" : "hold");
            if (line) {
                r.put("passes", passResults);
                r.put("distanceIn", distanceIn);
            }
            if (loop != LOOP_DRIVE) {
                r.put("disturbances", disturbances);
                r.put("holdScaling", holdScalingUsed);
            }
            r.put("peakOffsetIn", peakOffsetIn);
            r.put("peakHeadingDeg", peakHeadingDeg);
            addFollowerResult(r);
        }
    }

    // ------------------------------------------------------------------------------------------------ CENTRIPETAL

    /**
     * CENTRIPETAL (Pedro 2): every PIDF on ({@code activateAllPIDFs}); the follower drives a curve {@code distanceIn}
     * (default 20 in) forward and then to the left ({@code side} "right" mirrors it) through the control points start,
     * (D, 0), and (D, D) with a tangent heading, and back along the same curve with the heading reversed, as Pedro's
     * own tuner does. Loops until STOP, {@code passes}, or the time cap (120 s; then done). Each loop the robot's
     * signed offset from the curve is measured against the curve itself (Kinetic's localizer, start frame): positive =
     * inside the turn (toward its center), negative = outside. Columns {@code pass, inside, u} (u = the curve parameter
     * of the nearest point). Result per pass: the mean, RMS, and peak inside and outside offsets (ends of the curve
     * left out, u in 0.05 to 0.95), and the time. The app turns the mean into a suggested centripetal scaling change.
     */
    static final class Centripetal extends TeamFollow {
        static final int MOVE = 0, HOLD_END = 1;
        static final int SAMPLES = 64;
        static final String[] COLS = {"pass", "inside", "u"};
        double mirror = 1;
        int passes, pass;
        double passTimeoutS, holdS, minPassS;
        Object out, back;
        final double[] cx = new double[SAMPLES + 1], cy = new double[SAMPLES + 1];
        double sum, sumSq, peakIn, peakOut, moveS;
        int count;
        final List<Object> passResults = new ArrayList<Object>();

        Centripetal(DriveTests owner) {
            super(owner, "CENTRIPETAL");
        }

        @Override double defaultDistanceIn() { return 20; }
        @Override String[] extraColumns() { return COLS; }

        @Override
        void parse() throws Exception {
            String side = DriveTests.str(params, "side", "left");
            if (!"left".equals(side) && !"right".equals(side)) {
                throw new IllegalArgumentException("side must be left or right.");
            }
            mirror = "right".equals(side) ? -1 : 1;
            passes = (int) DriveTests.num(params, "passes", 0);
            passTimeoutS = DriveTests.num(params, "passTimeoutS", 8);
            holdS = DriveTests.num(params, "holdS", 0.3);
            minPassS = DriveTests.num(params, "minPassS", 0.2);
            if (passes < 0 || passTimeoutS <= 0 || holdS < 0) {
                throw new IllegalArgumentException("passes and holdS must be at least 0, and passTimeoutS above 0.");
            }
            double d = distanceIn;
            for (int i = 0; i <= SAMPLES; i++) {
                double u = (double) i / SAMPLES;
                // quadratic Bezier through (0, 0), (d, 0), (d, d·mirror)
                cx[i] = 2 * (1 - u) * u * d + u * u * d;
                cy[i] = u * u * d * mirror;
            }
            bindFollower(true, false);
        }

        @Override
        void begin() throws Exception {
            fenceFrom(FENCE_RADIAL);
            prepareFollower(true);
            double d = distanceIn, turn = mirror * Math.PI / 2;
            out = path(new double[][]{{0, 0}, {d, 0}, {d, d * mirror}});
            back = path(new double[][]{{d, d * mirror}, {d, 0}, {0, 0}});
            tangentHeading(out, false, 0, turn);
            tangentHeading(back, true, turn, 0);
            startPass();
        }

        private void startPass() throws Exception {
            sum = 0;
            sumSq = 0;
            peakIn = 0;
            peakOut = 0;
            count = 0;
            follow(pass % 2 == 0 ? out : back);
            enter(MOVE);
        }

        @Override
        String phaseName() {
            return "pass " + (pass + 1) + (pass % 2 == 0 ? ", out along the curve" : ", back along the curve")
                    + (phase == HOLD_END ? ", holding" : "");
        }

        /**
         * The signed offset of start-frame point (px, py) from the curve: positive toward the turn's center. Writes the
         * curve parameter of the nearest point into {@code extra[2]}.
         */
        double insideOffset(double px, double py) {
            int best = 0;
            double bestD = Double.MAX_VALUE;
            for (int i = 0; i <= SAMPLES; i++) {
                double dx = px - cx[i], dy = py - cy[i];
                double dd = dx * dx + dy * dy;
                if (dd < bestD) {
                    bestD = dd;
                    best = i;
                }
            }
            // project onto the better neighboring segment
            int a = best == SAMPLES ? SAMPLES - 1 : best, b = a + 1;
            if (best > 0 && best < SAMPLES) {
                double dPrev = segDist2(px, py, best - 1, best), dNext = segDist2(px, py, best, best + 1);
                if (dPrev < dNext) {
                    a = best - 1;
                    b = best;
                }
            }
            double sx = cx[b] - cx[a], sy = cy[b] - cy[a];
            double len2 = sx * sx + sy * sy;
            double f = len2 > 0 ? ((px - cx[a]) * sx + (py - cy[a]) * sy) / len2 : 0;
            f = Math.max(0, Math.min(1, f));
            extra[2] = (a + f) / SAMPLES;
            double len = Math.sqrt(len2);
            if (!(len > 0)) return 0;
            // left normal of the outbound direction; the turn's center is on the left for side "left"
            double nx = -sy / len, ny = sx / len;
            double qx = cx[a] + sx * f, qy = cy[a] + sy * f;
            return ((px - qx) * nx + (py - qy) * ny) * mirror;
        }

        private double segDist2(double px, double py, int a, int b) {
            double sx = cx[b] - cx[a], sy = cy[b] - cy[a];
            double len2 = sx * sx + sy * sy;
            double f = len2 > 0 ? ((px - cx[a]) * sx + (py - cy[a]) * sy) / len2 : 0;
            f = Math.max(0, Math.min(1, f));
            double dx = px - (cx[a] + sx * f), dy = py - (cy[a] + sy * f);
            return dx * dx + dy * dy;
        }

        @Override
        int tick() {
            try {
                stepFollower();
                double in = insideOffset(fwdFrom(start), leftFrom(start));
                extra[0] = pass;
                extra[1] = in;
                if (phase == MOVE) {
                    double u = extra[2];
                    if (u >= 0.05 && u <= 0.95) {
                        sum += in;
                        sumSq += in * in;
                        count++;
                        peakIn = Math.max(peakIn, in);
                        peakOut = Math.max(peakOut, -in);
                    }
                    if (inPhase() >= minPassS && !busy()) {
                        moveS = inPhase();
                        enter(HOLD_END);
                        return RUNNING;
                    }
                    if (inPhase() >= passTimeoutS) {
                        return fail("Pass " + (pass + 1) + " did not finish within " + DriveTests.round(passTimeoutS)
                                + " s: check the follower's constants and the localizer.");
                    }
                    return RUNNING;
                }
                if (inPhase() < holdS) return RUNNING;
                passResults.add(Json.obj("pass", pass, "direction", pass % 2 == 0 ? "out" : "back",
                        "meanInsideIn", count > 0 ? sum / count : Double.NaN,
                        "rmsOffsetIn", count > 0 ? Math.sqrt(sumSq / count) : Double.NaN,
                        "peakInsideIn", peakIn, "peakOutsideIn", peakOut, "samples", count, "moveS", moveS));
                pass++;
                if (passes > 0 && pass >= passes) return DONE;
                startPass();
                return RUNNING;
            } catch (Exception e) {
                return fail(e.getMessage());
            }
        }

        @Override
        int onTimeout() {
            message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
            return DONE;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("passes", passResults);
            r.put("distanceIn", distanceIn);
            r.put("side", mirror > 0 ? "left" : "right");
            r.put("heading", headingMode);
            addFollowerResult(r);
        }
    }
}
