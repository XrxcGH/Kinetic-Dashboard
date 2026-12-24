// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.tuning.FollowerBridge.Leg;
import com.kinetic.tuning.FollowerBridge.TeamPaths;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

import static com.kinetic.tuning.FollowerReflection.instance;
import static com.kinetic.tuning.FollowerReflection.numbers;
import static com.kinetic.tuning.FollowerReflection.objectArg;
import static com.kinetic.tuning.FollowerReflection.publicField;
import static com.kinetic.tuning.FollowerReflection.readPose;

/**
 * Builds the actions of a {@link TeamPaths} on the team's Road Runner 1.0 drive. Package-private.
 *
 * <p><b>Road Runner 1.0</b> (the quickstart's names; no jar was checked; not yet tested on a robot): the drive's
 * {@code actionBuilder(Pose2d)}, the builder's {@code lineToX(double)}, {@code splineTo(Vector2d, double)}, and
 * {@code build()}, and the action's {@code run(TelemetryPacket)} (false when done). The drive's pose is put back
 * to (0, 0, 0) first (its public {@code pose} field, or {@code localizer.setPose(Pose2d)}), so the paths are built
 * from there. A Road Runner action runs once, so a leg used before is built again when it starts (at most once per
 * leg start, never per loop); each leg start also gets a fresh telemetry packet.
 */
final class RoadRunnerPaths {
    private RoadRunnerPaths() {
    }

    /** Returns null, or one sentence that says what is missing. */
    static String bindRoadRunner(TeamPaths team) throws Exception {
        Class<?> dc = team.follower.getClass();
        team.actionBuilder = objectArg(dc, "actionBuilder");
        if (team.actionBuilder == null) return team.followerName + " has no public actionBuilder(Pose2d).";
        Class<?> poseCls = team.actionBuilder.getParameterTypes()[0];
        team.poseCtor = DriveLoopTests.TeamFollow.numbersCtor(poseCls, 3);
        if (team.poseCtor == null) return poseCls.getSimpleName() + " has no public constructor taking x, y, and heading.";
        Class<?> bc = team.actionBuilder.getReturnType();
        team.build = instance(bc, "build", 0);
        if (team.build == null) return bc.getSimpleName() + " has no public build().";
        if (team.needs(Leg.LINE)) {
            team.lineToX = numbers(bc, "lineToX", 1);
            if (team.lineToX == null) return bc.getSimpleName() + " has no public lineToX(double).";
        }
        if (team.needs(Leg.SPLINE)) {
            for (Method m : bc.getMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (m.getName().equals("splineTo") && p.length == 2 && !p[0].isPrimitive() && p[1] == double.class
                        && DriveLoopTests.TeamFollow.numbersCtor(p[0], 2) != null) {
                    team.splineTo = m;
                    team.vectorCtor = DriveLoopTests.TeamFollow.numbersCtor(p[0], 2);
                }
            }
            if (team.splineTo == null) return bc.getSimpleName() + " has no public splineTo(Vector2d, double).";
        }
        Class<?> ac = team.build.getReturnType();
        for (Method m : ac.getMethods()) {
            Class<?>[] p = m.getParameterTypes();
            if (m.getName().equals("run") && p.length == 1 && !p[0].isPrimitive()
                    && (m.getReturnType() == boolean.class || m.getReturnType() == Boolean.class)) {
                team.run = m;
            }
        }
        if (team.run == null) return ac.getSimpleName() + " has no public run(TelemetryPacket).";
        team.packetType = team.run.getParameterTypes()[0];
        if (newPacket(team) == null) return team.packetType.getSimpleName() + " has no public constructor Kinetic can call.";
        Object zero = team.poseCtor.newInstance(0.0, 0.0, 0.0);
        team.poseReset = resetPose(team, zero);
        if (!team.poseReset) {
            Object now = readDrivePose(team);
            if (now == null || !readPose(now, team.origin) || Math.hypot(team.origin[0], team.origin[1]) > 0.5
                    || Math.abs(DriveTests.wrap(team.origin[2])) > 0.02) {
                return "Kinetic could not put " + team.followerName + "'s pose back to (0, 0, 0) (no public pose field "
                        + "or localizer.setPose): rebuild the drive before each run.";
            }
        }
        team.origin[0] = team.origin[1] = team.origin[2] = 0;
        team.built = new Object[team.legs.length];
        team.used = new boolean[team.legs.length];
        for (int k = 0; k < team.legs.length; k++) {
            Leg l = team.legs[k];
            if (l.type == Leg.CURVE || l.type == Leg.HOLD) {
                return "Road Runner runs take lines and splines only.";
            }
            team.built[k] = buildAction(team, k);
            if (team.built[k] == null) return bc.getSimpleName() + ".build() returned no action.";
        }
        return null;
    }

    static Object buildAction(TeamPaths team, int k) throws Exception {
        Leg l = team.legs[k];
        Object b = team.actionBuilder.invoke(team.follower,
                team.poseCtor.newInstance(l.xs[0], l.ys[0], l.startHeading));
        if (l.type == Leg.LINE) {
            b = team.lineToX.invoke(b, l.xs[1]);
        } else {
            for (int i = 1; i < l.xs.length; i++) {
                b = team.splineTo.invoke(b, team.vectorCtor.newInstance(l.xs[i], l.ys[i]), l.tangents[i]);
            }
        }
        return team.build.invoke(b, TeamPaths.NO_ARGS);
    }

    /** A new telemetry packet, or null when Kinetic cannot build one. */
    static Object newPacket(TeamPaths team) {
        try {
            for (Constructor<?> c : team.packetType.getConstructors()) {
                Class<?>[] p = c.getParameterTypes();
                if (p.length == 0) return c.newInstance();
            }
            for (Constructor<?> c : team.packetType.getConstructors()) {
                Class<?>[] p = c.getParameterTypes();
                if (p.length == 1 && p[0] == boolean.class) return c.newInstance(false);
            }
        } catch (Throwable e) {
            return null;
        }
        return null;
    }

    /** Puts the drive's pose at {@code zero}: its public {@code pose} field, else {@code localizer.setPose(pose)}. */
    private static boolean resetPose(TeamPaths team, Object zero) {
        try {
            Field f = publicField(team.follower.getClass(), "pose");
            if (f != null && !Modifier.isFinal(f.getModifiers()) && f.getType().isInstance(zero)) {
                f.set(team.follower, zero);
                return true;
            }
            Field loc = publicField(team.follower.getClass(), "localizer");
            Object l = loc == null ? null : loc.get(team.follower);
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

    private static Object readDrivePose(TeamPaths team) {
        try {
            Field f = publicField(team.follower.getClass(), "pose");
            if (f != null) return f.get(team.follower);
            Field loc = publicField(team.follower.getClass(), "localizer");
            Object l = loc == null ? null : loc.get(team.follower);
            Method get = l == null ? null : instance(l.getClass(), "getPose", 0);
            return get == null ? null : get.invoke(l, TeamPaths.NO_ARGS);
        } catch (Throwable e) {
            return null;
        }
    }
}
