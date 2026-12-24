// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.tuning.FollowerBridge.Leg;
import com.kinetic.tuning.FollowerBridge.TeamPaths;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Map;

import static com.kinetic.tuning.FollowerReflection.instance;
import static com.kinetic.tuning.FollowerReflection.numbers;
import static com.kinetic.tuning.FollowerReflection.objectArg;
import static com.kinetic.tuning.FollowerReflection.readPose;
import static com.kinetic.tuning.FollowerReflection.sibling;
import static com.kinetic.tuning.FollowerReflection.staticArray;
import static com.kinetic.tuning.FollowerReflection.staticField;
import static com.kinetic.tuning.FollowerReflection.staticMethod;
import static com.kinetic.tuning.FollowerReflection.staticNumbers;
import static com.kinetic.tuning.FollowerReflection.staticPair;
import static com.kinetic.tuning.FollowerReflection.untilMethod;

/**
 * Builds the paths of a {@link TeamPaths} on the team's Pedro Pathing follower, in the follower's frame from its pose at
 * the start. The bind methods return null, or one sentence that says what is missing. Package-private.
 *
 * <p><b>Pedro Pathing 3</b> (member names checked against the 3.0.1 jar with javap; not yet tested on a robot):
 * {@code Follower.update()}, {@code isBusy()}, {@code pose()} (its return type is the pose class, read through
 * {@code x()}, {@code y()}, {@code heading()} or public fields), {@code follow(Path)}, {@code hold(Pose)}, and
 * {@code stop()}; the path class's {@code constant(double)}, {@code linear(double, double)}, {@code tangent()},
 * {@code reverseTangent()}, and {@code heading(Interpolator)}; the interpolator's static {@code tangent},
 * {@code constant(double)}, and {@code piecewise()} with {@code until(double, Interpolator)}; and a static factory
 * class with {@code line(Pose, Pose)} and {@code curve(Pose...)}: {@code names.pathsClass}, else a class named
 * {@code Paths} beside the path class, else {@code <parent package>.api.Paths}.
 *
 * <p><b>Pedro Pathing 2.x</b> (not yet tested on a robot; the names {@code DriveLoopTests} uses):
 * {@code update()}, {@code isBusy()}, {@code getPose()}, {@code followPath(Path)} (a path built from one curve),
 * {@code holdPoint(Pose)} or {@code holdPoint(Pose, boolean)}, {@code breakFollowing()}, the curve classes beside
 * the curve type ({@code BezierCurve}, {@code BezierLine}; or {@code names.curveClass}, {@code names.lineClass}),
 * and the path's {@code setConstantHeadingInterpolation(double)}, {@code setLinearHeadingInterpolation(double,
 * double)}, {@code setTangentHeadingInterpolation()}, and {@code reverseHeadingInterpolation()}.
 */
final class PedroPaths {
    private PedroPaths() {
    }

    // ---------------------------------------------------------------- Pedro Pathing 3

    static String bindPedro3(TeamPaths team, Map<String, Object> names) throws Exception {
        Class<?> fc = team.follower.getClass();
        team.update = instance(fc, "update", 0);
        team.isBusy = instance(fc, "isBusy", 0);
        team.stop = instance(fc, "stop", 0);
        Method pose = instance(fc, "pose", 0);
        String missing = team.missing(fc, new String[]{"update", "isBusy", "stop", "pose"}, team.update, team.isBusy,
                team.stop, pose);
        if (missing != null) return missing;
        Class<?> poseCls = pose.getReturnType();
        team.poseCtor = DriveLoopTests.TeamFollow.numbersCtor(poseCls, 3);
        if (team.poseCtor == null) return poseCls.getSimpleName() + " has no public constructor taking x, y, and heading.";
        if (team.needsPaths()) {
            team.follow = objectArg(fc, "follow");
            if (team.follow == null) return team.followerName + " has no public follow(Path).";
        }
        if (team.needsHold()) {
            team.hold = DriveLoopTests.TeamFollow.oneArg(fc, "hold", poseCls);
            if (team.hold == null) return team.followerName + " has no public hold(" + poseCls.getSimpleName() + ").";
        }
        if (!readPose(pose.invoke(team.follower, TeamPaths.NO_ARGS), team.origin)) {
            return team.followerName + ".pose() gave no finite pose: check its localizer.";
        }
        Method line = null, curve = null;
        if (team.needsPaths()) {
            Class<?> pathCls = team.follow.getParameterTypes()[0];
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
            if (line == null && team.needs(Leg.LINE)) return paths.getSimpleName() + " has no public static line(Pose, Pose).";
            if (curve == null && team.needs(Leg.CURVE)) return paths.getSimpleName() + " has no public static curve(Pose...).";
        }
        team.built = new Object[team.legs.length];
        for (int k = 0; k < team.legs.length; k++) {
            Leg l = team.legs[k];
            if (l.type == Leg.HOLD) {
                team.built[k] = pedroPose(team, l.xs[0], l.ys[0], l.h0);
                continue;
            }
            Object path;
            if (l.type == Leg.LINE) {
                path = line.invoke(null, pedroPose(team, l.xs[0], l.ys[0], l.startHeading),
                        pedroPose(team, l.xs[1], l.ys[1], l.endHeading));
            } else {
                Object arr = Array.newInstance(curve.getParameterTypes()[0].getComponentType(), l.xs.length);
                for (int i = 0; i < l.xs.length; i++) Array.set(arr, i, pedroPose(team, l.xs[i], l.ys[i], 0));
                path = curve.invoke(null, arr);
            }
            if (path == null) return "The Paths class returned no path.";
            String bad = pedro3Heading(team, path, l, k);
            if (bad != null) return bad;
        }
        return null;
    }

    /** Sets leg k's heading plan on a Pedro 3 path (each call returns a new path) into {@code team.built}. */
    private static String pedro3Heading(TeamPaths team, Object path, Leg l, int k) throws Exception {
        Class<?> pc = path.getClass();
        Object out;
        if (l.heading == Leg.CONSTANT) {
            Method m = numbers(pc, "constant", 1);
            if (m == null) return pc.getSimpleName() + " has no public constant(double).";
            out = m.invoke(path, team.origin[2] + l.h0);
        } else if (l.heading == Leg.LINEAR) {
            Method m = numbers(pc, "linear", 2);
            if (m == null) return pc.getSimpleName() + " has no public linear(double, double).";
            out = m.invoke(path, team.origin[2] + l.h0, team.origin[2] + l.h1);
        } else if (l.heading == Leg.TANGENT || l.heading == Leg.REVERSE_TANGENT) {
            String name = l.heading == Leg.TANGENT ? "tangent" : "reverseTangent";
            Method m = instance(pc, name, 0);
            if (m == null) return pc.getSimpleName() + " has no public " + name + "().";
            out = m.invoke(path, TeamPaths.NO_ARGS);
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
            Object pw = piecewise.invoke(null, TeamPaths.NO_ARGS);
            Method until = pw == null ? null : untilMethod(pw.getClass(), ic);
            if (until == null) return ic.getSimpleName() + ".piecewise() gives no until(double, Interpolator).";
            pw = until.invoke(pw, 0.5, tangent.get(null));
            pw = until.invoke(pw, 1.0, constant.invoke(null, team.origin[2] + l.h1));
            out = heading.invoke(path, pw);
        }
        team.built[k] = out != null && team.follow.getParameterTypes()[0].isInstance(out) ? out : path;
        return null;
    }

    private static Object pedroPose(TeamPaths team, double fwd, double left, double dh) throws Exception {
        double c = Math.cos(team.origin[2]), s = Math.sin(team.origin[2]);
        return team.poseCtor.newInstance(team.origin[0] + fwd * c - left * s, team.origin[1] + fwd * s + left * c,
                team.origin[2] + dh);
    }

    // ---------------------------------------------------------------- Pedro Pathing 2.x

    static String bindPedro2(TeamPaths team, Map<String, Object> names) throws Exception {
        Class<?> fc = team.follower.getClass();
        team.update = instance(fc, "update", 0);
        team.isBusy = instance(fc, "isBusy", 0);
        team.stop = instance(fc, "breakFollowing", 0);
        Method pose = instance(fc, "getPose", 0);
        String missing = team.missing(fc, new String[]{"update", "isBusy", "breakFollowing", "getPose"}, team.update,
                team.isBusy, team.stop, pose);
        if (missing != null) return missing;
        Class<?> poseCls = pose.getReturnType();
        team.poseCtor = DriveLoopTests.TeamFollow.numbersCtor(poseCls, 3);
        if (team.poseCtor == null) return poseCls.getSimpleName() + " has no public constructor taking x, y, and heading.";
        if (team.needsHold()) {
            team.hold = DriveLoopTests.TeamFollow.oneArg(fc, "holdPoint", poseCls);
            if (team.hold == null) {
                Method flagged = DriveLoopTests.TeamFollow.poseAndFlag(fc, "holdPoint", poseCls);
                if (flagged == null) return team.followerName + " has no public holdPoint(" + poseCls.getSimpleName() + ").";
                team.hold = flagged;
            }
        }
        if (!readPose(pose.invoke(team.follower, TeamPaths.NO_ARGS), team.origin)) {
            return team.followerName + ".getPose() gave no finite pose: check its localizer.";
        }
        Constructor<?> pathCtor = null, curveCtor = null, lineCtor = null;
        if (team.needsPaths()) {
            for (Method m : fc.getMethods()) {
                if (!m.getName().equals("followPath") || m.getParameterTypes().length != 1) continue;
                Constructor<?> c = DriveLoopTests.TeamFollow.oneArgCtor(m.getParameterTypes()[0]);
                if (c != null) {
                    team.follow = m;
                    pathCtor = c;
                    break;
                }
            }
            if (team.follow == null) return team.followerName + " has no public followPath(Path) whose path is built from one curve.";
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
        team.built = new Object[team.legs.length];
        for (int k = 0; k < team.legs.length; k++) {
            Leg l = team.legs[k];
            if (l.type == Leg.HOLD) {
                team.built[k] = pedroPose(team, l.xs[0], l.ys[0], l.h0);
                continue;
            }
            Object[] poses = new Object[l.xs.length];
            for (int i = 0; i < poses.length; i++) poses[i] = pedroPose(team, l.xs[i], l.ys[i], 0);
            Object c = DriveLoopTests.TeamFollow.build(poses.length == 2 && lineCtor != null ? lineCtor : curveCtor,
                    poses);
            Object path = pathCtor.newInstance(c);
            Class<?> pc = path.getClass();
            if (l.heading == Leg.CONSTANT) {
                Method m = numbers(pc, "setConstantHeadingInterpolation", 1);
                Method lin = DriveLoopTests.TeamFollow.linearHeading(pc);
                if (m != null) m.invoke(path, team.origin[2] + l.h0);
                else if (lin != null) lin.invoke(path, team.origin[2] + l.h0, team.origin[2] + l.h0);
                else return pc.getSimpleName() + " has no public setConstantHeadingInterpolation(double).";
            } else if (l.heading == Leg.LINEAR) {
                Method lin = DriveLoopTests.TeamFollow.linearHeading(pc);
                if (lin == null) return pc.getSimpleName() + " has no public setLinearHeadingInterpolation(double, double).";
                lin.invoke(path, team.origin[2] + l.h0, team.origin[2] + l.h1);
            } else {
                Method tangent = instance(pc, "setTangentHeadingInterpolation", 0);
                Method reverse = instance(pc, "reverseHeadingInterpolation", 0);
                if (tangent == null || (l.heading == Leg.REVERSE_TANGENT && reverse == null)) {
                    return pc.getSimpleName() + " has no public setTangentHeadingInterpolation() and "
                            + "reverseHeadingInterpolation().";
                }
                tangent.invoke(path, TeamPaths.NO_ARGS);
                if (l.heading == Leg.REVERSE_TANGENT) reverse.invoke(path, TeamPaths.NO_ARGS);
            }
            team.built[k] = path;
        }
        return null;
    }
}
