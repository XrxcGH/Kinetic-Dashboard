// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * FEEDBACK and VALIDATE through the team's own follower or drive ({@code params.follower} "pedro3", "pedro2", or
 * "rr1"; {@link DriveFollowTests.ByFollower} picks). Package-private.
 */
final class DriveTeamFollowTests {
    private DriveTeamFollowTests() {
    }

    /**
     * Shared glue for runs through the team's own follower or drive: binds the follower that {@code testRebuild}
     * built ({@link DriveTests#follower()}), builds every path once at the start through {@link FollowerBridge.TeamPaths},
     * steps the follower once per loop, and measures each leg with Kinetic's localizer in the start frame. While the
     * follower drives, the base sends no power ({@link DriveProc#commandsMotors()}); every end zeroes the motors
     * directly and stops the follower. A missing class or member, or a missing follower, ends the test on its first loop
     * with the bridge's one sentence (never a throw). Columns {@code leg, ex, ey, eh, cross}: the offset from the leg's
     * planned end (start frame: forward in, left in, heading deg) and the cross-track offset from its path (in, left
     * positive). Every Pedro and Road Runner member used is listed on {@link PedroPaths} and {@link RoadRunnerPaths};
     * none is yet tested on a robot.
     *
     * <p>In a solo run the power limit (the output cap, or 0.5 for Confirm Hold) is held
     * on the follower through its {@code setMaxPower(double)} and {@code getMaxPowerScaling()} (restored at the end); a
     * follower without them ends the run on its first loop with a sentence that says why. Outside a solo run a power
     * cap below 1 is refused.
     */
    abstract static class TeamRun extends DriveProc {
        static final int MOVE = 0, PAUSE = 1;
        static final String[] COLS = {"leg", "ex", "ey", "eh", "cross"};
        final String library;
        FollowerBridge.Leg[] legs;
        FollowerBridge.TeamPaths paths;
        /** The sentence the first loop ends the test with (a missing follower, class, or member). */
        String pending;
        int leg;
        double legT0, minLegS, legTimeoutS, bandIn, bandDeg;
        // per leg
        final DriveStat crossStat = new DriveStat(), headingStat = new DriveStat();
        double overshoot, moveS, settleS, endEx, endEy, endEh;
        boolean inBand;
        // the solo power limit held on the follower
        private Method capSet;
        private Object capFollower;
        private double capOld = Double.NaN;
        private boolean capHeld, capWasHeld;

        TeamRun(DriveTests owner, String kind, String library) {
            super(owner, kind);
            this.library = library;
        }

        @Override double defaultCap() { return 1; }
        @Override boolean needsPose() { return true; }
        @Override boolean commandsMotors() { return false; }
        @Override String[] extraColumns() { return COLS; }

        void parseTeam() {
            if (!solo && powerCap < 1) {
                throw new IllegalArgumentException("The team's follower drives the motors itself, so Kinetic cannot hold "
                        + "a power cap below 1 on it: set limits.powerCap to 1.");
            }
            minLegS = DriveTests.num(params, "minLegS", 0.2);
            legTimeoutS = DriveTests.num(params, "legTimeoutS", 15);
            bandIn = DriveTests.num(params, "settleIn", 1);
            bandDeg = DriveTests.num(params, "settleDeg", 2);
            if (minLegS < 0 || !(legTimeoutS > 0) || !(bandIn > 0) || !(bandDeg > 0)) {
                throw new IllegalArgumentException("minLegS must be at least 0, and legTimeoutS, settleIn, and settleDeg "
                        + "above 0.");
            }
        }

        /** Binds the rebuilt follower and builds every path (at the start, once). A failure is kept in {@link #pending}. */
        void bindPaths() {
            Object f = owner.follower();
            if (f == null) {
                pending = kind + " runs the team's " + FollowerBridge.libraryName(library) + " follower: rebuild it first "
                        + "(Setup names the team's factory).";
                return;
            }
            String[] err = new String[1];
            paths = FollowerBridge.TeamPaths.bind(library, f, legs, DriveTests.obj(params, "pedro"), err);
            if (paths == null) {
                pending = err[0];
                return;
            }
            holdCap(f);
        }

        /**
         * Solo runs: holds {@link #powerCap} on the follower through {@code setMaxPower(min(current, cap))}, or sets
         * {@link #pending} to the sentence that says why it cannot (at the start, once; reflection only).
         */
        void holdCap(Object f) {
            if (!solo || !(powerCap < 1)) return;
            Class<?> fc = f.getClass();
            Method get = null;
            try {
                capSet = fc.getMethod("setMaxPower", double.class);
                get = fc.getMethod("getMaxPowerScaling");
            } catch (Throwable e) {
                capSet = null;
            }
            String cap = TuneLimits.capText(powerCap);
            String lacks = fc.getSimpleName() + " has no public setMaxPower(double) and getMaxPowerScaling(), so Kinetic "
                    + "cannot hold ";
            boolean outputCap = powerCap >= TuneLimits.teamMax() - 1e-9;
            String cannot = outputCap
                    ? lacks + "the output cap (" + cap + ") on it. To run it through your follower, raise the cap with "
                            + "Kinetic.tuning.maxPower(1.0) in your robot code."
                    : lacks + "a power limit of " + cap + " on it: run it without the limit.";
            if (capSet == null || get == null) {
                pending = cannot;
                return;
            }
            try {
                Object old = get.invoke(f);
                double o = old instanceof Number ? ((Number) old).doubleValue() : Double.NaN;
                if (!DriveTests.finite(o)) {
                    pending = fc.getSimpleName() + ".getMaxPowerScaling gave no number, so Kinetic cannot hold a power "
                            + "limit of " + cap + " on it.";
                    return;
                }
                capSet.invoke(f, Math.min(o, powerCap));
                capOld = o;
                capFollower = f;
                capHeld = true;
                capWasHeld = true;
            } catch (Throwable e) {
                pending = fc.getSimpleName() + ".setMaxPower failed: " + e;
            }
        }

        /** Hands leg k to the follower and resets the leg's numbers; false with {@link #pending} set on a failure. */
        boolean startLeg(int k) {
            leg = k;
            crossStat.reset();
            headingStat.reset();
            overshoot = 0;
            moveS = Double.NaN;
            settleS = Double.NaN;
            endEx = endEy = endEh = Double.NaN;
            inBand = false;
            legT0 = t;
            enter(MOVE);
            if (!paths.startLeg(k)) {
                pending = paths.error;
                return false;
            }
            return true;
        }

        /** How long the end is held after leg k's path ends (s). */
        abstract double pauseAfter(int k);

        /** Leg k (moved and paused) is over: record it and start the next leg, or end. */
        abstract int legEnded();

        /** A hold leg's own measures, each loop (offset from the hold pose and heading change, start frame). */
        void trackHold(double ex, double ey, double eh) {
        }

        /** How long a hold leg lasts (s). */
        double holdFor() {
            return 0;
        }

        @Override
        int tick() {
            if (pending != null) return fail(pending);
            FollowerBridge.Leg l = legs[leg];
            int s = phase == MOVE ? paths.step() : paths.idle();
            if (s == FollowerBridge.TeamPaths.FAILED) return fail(paths.error);
            double fwd = fwdFrom(start), left = leftFrom(start);
            double ex = fwd - l.endX(), ey = left - l.endY();
            double eh = Math.toDegrees(DriveTests.wrap(turned - l.endHeading));
            boolean hold = l.type == FollowerBridge.Leg.HOLD;
            double c = l.cross(fwd, left);
            extra[0] = leg;
            extra[1] = ex;
            extra[2] = ey;
            extra[3] = eh;
            extra[4] = c;
            if (hold) {
                trackHold(ex, ey, eh);
            } else {
                if (phase == MOVE) {
                    crossStat.add(c);
                    headingStat.add(Math.toDegrees(DriveTests.wrap(turned - l.startHeading)));
                }
                overshoot = Math.max(overshoot, l.past(fwd, left));
                boolean inside = Math.hypot(ex, ey) <= bandIn && Math.abs(eh) <= bandDeg;
                if (inside && !inBand) settleS = t - legT0;
                inBand = inside;
            }
            if (phase == MOVE) {
                boolean done = hold ? inPhase() >= holdFor() : s == FollowerBridge.TeamPaths.DONE && inPhase() >= minLegS;
                if (done) {
                    moveS = inPhase();
                    enter(PAUSE);
                    return RUNNING;
                }
                if (!hold && inPhase() >= legTimeoutS) {
                    return fail("Leg " + (leg + 1) + " did not finish within " + DriveTests.round(legTimeoutS)
                            + " s: check the follower's constants and the localizer.");
                }
                return RUNNING;
            }
            if (inPhase() < pauseAfter(leg)) return RUNNING;
            if (!hold && !inBand) settleS = Double.NaN;
            endEx = ex;
            endEy = ey;
            endEh = eh;
            return legEnded();
        }

        /** The numbers of the leg that just ended. */
        Map<String, Object> legResult() {
            FollowerBridge.Leg l = legs[leg];
            Map<String, Object> m = Json.obj("leg", leg, "endErrorXIn", endEx, "endErrorYIn", endEy,
                    "endErrorHeadingDeg", endEh, "moveS", moveS);
            if (l.type != FollowerBridge.Leg.HOLD) {
                m.put("peakCrossIn", crossStat.peak);
                m.put("rmsCrossIn", crossStat.rms());
                m.put("overshootIn", Math.max(0, overshoot));
                m.put("settleS", settleS);
                m.put("samples", crossStat.count);
            }
            return m;
        }

        @Override
        void onEnd() {
            if (paths != null) paths.stop();
            if (capHeld) {
                capHeld = false;
                try {
                    capSet.invoke(capFollower, capOld);
                } catch (Throwable ignored) {
                    // onEnd never throws; the follower is rebuilt before its next use
                }
            }
        }

        @Override
        int onTimeout() {
            message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
            return DONE;
        }

        void addTeamResult(Map<String, Object> r) {
            r.put("follower", library);
            r.put("followerClass", paths == null ? null : paths.followerName);
            if (capWasHeld) r.put("maxPowerCapped", powerCap < capOld);
        }
    }

    /**
     * VALIDATE through the team's own follower: {@code run} = one of {@link FollowerBridge#runsFor} for
     * {@code params.follower} (Pedro Pathing 3: Line, Curve, Interpolation, Hold; Pedro Pathing 2.x: Line, Hold,
     * Circle, Triangle; Road Runner 1.0: Line, RR spline), sized by {@code distanceIn} (default
     * {@link FollowerBridge#defaultSize}). Each leg's path is handed to the follower; when it ends, the end is held for
     * {@code pauseS} (0.5 s; {@code settleS}, 1 s, after the last). Hold holds the start pose for {@code holdS} (10 s)
     * while the student pushes the robot and lets go. Result per leg: the end pose error (after the hold at the end),
     * the peak and RMS cross-track
     * error, the overshoot past the end, the move time, and the settling time (from the leg's start until it stayed
     * within {@code settleIn} and {@code settleDeg} of the end); per push (Hold): the peak offset, the overshoot back,
     * and the settle time. The app computes the metrics and the before and after table.
     */
    static final class TeamValidate extends TeamRun {
        String run;
        double size, pauseS, settleS2, holdS, disturbIn, settleIn, settleHoldS;
        final List<Object> legResults = new ArrayList<Object>();
        // hold disturbances
        boolean disturbed;
        double dPeak, dUx, dUy, dPeakT, dOver, dStartT, inBandSince = -1, peakOffset, peakHeading;
        final List<Object> disturbances = new ArrayList<Object>();

        TeamValidate(DriveTests owner, String library) {
            super(owner, "VALIDATE", library);
        }

        @Override double defaultTimeoutS() { return 60; }

        /** Confirm Hold: the person pushes the robot while the follower holds it (the hands-on fence and limit). */
        @Override
        boolean handsOn() {
            return "Hold".equals(DriveFollowTests.pathName(params));
        }

        @Override
        void parse() {
            parseTeam();
            run = DriveFollowTests.pathName(params);
            boolean given = params.containsKey("distanceIn") || DriveTests.obj(params, "limits").containsKey("distanceIn");
            size = given ? distanceIn : FollowerBridge.defaultSize(run);
            pauseS = DriveTests.num(params, "pauseS", 0.5);
            settleS2 = DriveTests.num(params, "settleS", 1);
            holdS = DriveTests.num(params, "holdS", 10);
            disturbIn = DriveTests.num(params, "disturbIn", 1);
            settleIn = DriveTests.num(params, "holdSettleIn", 0.5);
            settleHoldS = DriveTests.num(params, "settleHoldS", 0.25);
            if (pauseS < 0 || settleS2 < 0 || !(holdS > 0) || settleHoldS < 0 || !(settleIn > 0) || disturbIn <= settleIn) {
                throw new IllegalArgumentException("pauseS, settleS, and settleHoldS must be at least 0, holdS above 0, "
                        + "and disturbIn above holdSettleIn.");
            }
            String[] err = new String[1];
            legs = FollowerBridge.legs(library, run, size, err);
            if (legs == null) throw new IllegalArgumentException(err[0]);
            double reach = 0, plan = 0;
            for (FollowerBridge.Leg l : legs) {
                reach = Math.max(reach, l.reach());
                plan += l.type == FollowerBridge.Leg.HOLD ? holdS : legTimeoutS;
            }
            distanceIn = Math.max(reach, 12);
            if (!DriveTests.obj(params, "limits").containsKey("timeoutS")) {
                timeoutS = plan + settleS2 + legs.length * pauseS + 5;
            }
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            bindPaths();
            if (pending == null) startLeg(0);
        }

        @Override
        String phaseName() {
            if (legs == null) return run;
            boolean hold = legs[leg].type == FollowerBridge.Leg.HOLD;
            if (hold) return run + ": push the robot, then let go";
            return run + ", leg " + (leg + 1) + " of " + legs.length + (phase == PAUSE ? ", holding the end" : "");
        }

        @Override
        double pauseAfter(int k) {
            if (legs[k].type == FollowerBridge.Leg.HOLD) return 0;
            return k == legs.length - 1 ? settleS2 : pauseS;
        }

        @Override
        double holdFor() {
            return holdS;
        }

        @Override
        void trackHold(double ex, double ey, double eh) {
            double m = Math.hypot(ex, ey);
            peakOffset = Math.max(peakOffset, m);
            peakHeading = Math.max(peakHeading, Math.abs(eh));
            if (!disturbed) {
                if (m <= disturbIn) return;
                disturbed = true;
                dStartT = t;
                dPeak = 0;
                inBandSince = -1;
            }
            if (m > dPeak) {
                dPeak = m;
                dPeakT = t;
                dOver = 0;
                dUx = ex / m;
                dUy = ey / m;
                inBandSince = -1;
                return;
            }
            dOver = Math.max(dOver, -(ex * dUx + ey * dUy));
            if (m <= settleIn) {
                if (inBandSince < 0) inBandSince = t;
                if (t - inBandSince >= settleHoldS) recordDisturbance(true);
            } else {
                inBandSince = -1;
            }
        }

        private void recordDisturbance(boolean settled) {
            disturbances.add(Json.obj("index", disturbances.size(), "peakIn", dPeak, "overshootIn", dOver,
                    "settleS", settled ? inBandSince - dPeakT : Double.NaN, "startS", dStartT, "settled", settled));
            disturbed = false;
            inBandSince = -1;
        }

        @Override
        int legEnded() {
            Map<String, Object> m = legResult();
            m.put("type", legType(legs[leg].type));
            legResults.add(m);
            if (leg + 1 >= legs.length) return DONE;
            return startLeg(leg + 1) ? RUNNING : fail(pending);
        }

        @Override
        void addResult(Map<String, Object> r) {
            if (disturbed && state != RUNNING) recordDisturbance(false);
            r.put("run", run);
            r.put("sizeIn", size);
            r.put("legs", legResults);
            if (legs != null) {
                FollowerBridge.Leg last = legs[legs.length - 1];
                r.put("plannedEnd", Json.obj("xIn", last.endX(), "yIn", last.endY(),
                        "headingDeg", Math.toDegrees(DriveTests.wrap(last.endHeading))));
                boolean hold = false;
                for (FollowerBridge.Leg l : legs) if (l.type == FollowerBridge.Leg.HOLD) hold = true;
                if (hold) {
                    r.put("disturbances", disturbances);
                    r.put("peakOffsetIn", peakOffset);
                    r.put("peakHeadingDeg", peakHeading);
                    r.put("holdS", holdS);
                }
            }
            addTeamResult(r);
        }

        static String legType(int type) {
            if (type == FollowerBridge.Leg.LINE) return "line";
            if (type == FollowerBridge.Leg.CURVE) return "curve";
            if (type == FollowerBridge.Leg.HOLD) return "hold";
            return "spline";
        }
    }

    /**
     * FEEDBACK through the team's Road Runner 1.0 drive (Kinetic runs what RR's ManualFeedbackTuner does):
     * the drive follows lineToX({@code distanceIn}, default 64 in) and lineToX(0) from (0, 0, 0), out and back, looping
     * until STOP, {@code passes}, or the time cap (120 s; then done). Refused while the localizer's wheel positions are at
     * their defaults ({@link FollowerBridge#rrWheelDefaults}). The path gains are applied live on the drive's
     * {@code PARAMS} (six for mecanum, four for tank; {@link FollowerBridge.RrGains}): {@code gains} {name: value} at
     * the start, and with {@code livePrefix} each loop from the number topics {@code livePrefix + name} (a refused
     * value is skipped). Result per pass: peak and RMS cross-track and heading error, the end offset along the line,
     * the overshoot, and the move time; plus {@code gains} (the values in effect at the end, which the app writes,
     * {@code applies} immediate), {@code gainsBefore}, and {@code gainTargets} (each gain's target path). Each pass
     * builds its action again when it starts (Road Runner actions run once), never per loop.
     */
    static final class TeamFeedback extends TeamRun {
        int passes, pass;
        double holdS;
        String livePrefix;
        String[] liveTopics;
        FollowerBridge.RrGains gains;
        double[] before;
        final List<Object> passResults = new ArrayList<Object>();
        final Map<String, Object> startGains = new LinkedHashMap<String, Object>();

        TeamFeedback(DriveTests owner) {
            super(owner, "FEEDBACK", FollowerBridge.RR1);
        }

        @Override double defaultTimeoutS() { return 120; }
        @Override double defaultDistanceIn() { return 64; }

        @Override
        void parse() {
            parseTeam();
            passes = (int) DriveTests.num(params, "passes", 0);
            holdS = DriveTests.num(params, "holdS", 0.3);
            livePrefix = DriveTests.str(params, "livePrefix", null);
            if (passes < 0 || holdS < 0) throw new IllegalArgumentException("passes and holdS must be at least 0.");
            Map<String, Object> g = DriveTests.obj(params, "gains");
            for (Map.Entry<String, Object> e : g.entrySet()) {
                if (!(e.getValue() instanceof Number)) throw new IllegalArgumentException("gains." + e.getKey() + " must be a number.");
                String bad = FollowerBridge.RrGains.problem(e.getKey(), ((Number) e.getValue()).doubleValue());
                if (bad != null) throw new IllegalArgumentException(bad);
                startGains.put(e.getKey(), e.getValue());
            }
            String[] err = new String[1];
            legs = FollowerBridge.legs(library, "Line", distanceIn, err);
            if (legs == null) throw new IllegalArgumentException(err[0]);
        }

        @Override
        void begin() throws Exception {
            fenceFrom(FENCE_X);
            Object f = owner.follower();
            if (f != null) {
                String defaults = FollowerBridge.rrWheelDefaults(f);
                if (defaults != null) throw new IllegalStateException(defaults);
            }
            bindPaths();
            if (pending != null) return;
            String[] err = new String[1];
            gains = FollowerBridge.RrGains.find(f, DriveTests.str(DriveTests.obj(params, "rr"), "paramsField", null), err);
            if (gains == null) {
                pending = err[0];
                return;
            }
            for (String name : startGains.keySet()) {
                if (gains.index(name) < 0) {
                    throw new IllegalArgumentException("gains." + name + " is not one of " + (gains.tank ? "the tank" : "the mecanum")
                            + " drive's gains.");
                }
            }
            before = new double[gains.count()];
            for (int i = 0; i < before.length; i++) before[i] = gains.get(i);
            for (Map.Entry<String, Object> e : startGains.entrySet()) {
                gains.set(gains.index(e.getKey()), ((Number) e.getValue()).doubleValue());
            }
            if (livePrefix != null) {
                liveTopics = new String[gains.count()];
                for (int i = 0; i < liveTopics.length; i++) liveTopics[i] = livePrefix + gains.names[i];
            }
            startLeg(0);
        }

        @Override
        String phaseName() {
            return "pass " + (pass + 1) + (pass % 2 == 0 ? ", out" : ", back") + (phase == PAUSE ? ", holding" : "");
        }

        @Override
        int tick() {
            if (pending == null && liveTopics != null) {
                for (int i = 0; i < liveTopics.length; i++) {
                    double now = gains.get(i);
                    double v = Kinetic.number(liveTopics[i], now);
                    if (v != now) gains.set(i, v);
                }
            }
            return super.tick();
        }

        @Override
        double pauseAfter(int k) {
            return holdS;
        }

        @Override
        int legEnded() {
            Map<String, Object> m = legResult();
            m.put("pass", pass);
            m.put("direction", pass % 2 == 0 ? "out" : "back");
            m.put("peakHeadingDeg", headingStat.peak);
            m.put("rmsHeadingDeg", headingStat.rms());
            m.remove("leg");
            passResults.add(m);
            pass++;
            if (passes > 0 && pass >= passes) return DONE;
            return startLeg(pass % 2) ? RUNNING : fail(pending);
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("passes", passResults);
            r.put("distanceIn", distanceIn);
            if (gains != null) {
                Map<String, Object> now = new LinkedHashMap<String, Object>();
                Map<String, Object> was = new LinkedHashMap<String, Object>();
                Map<String, Object> targets = new LinkedHashMap<String, Object>();
                for (int i = 0; i < gains.count(); i++) {
                    now.put(gains.names[i], gains.get(i));
                    was.put(gains.names[i], before[i]);
                    targets.put(gains.names[i], gains.holderPath + "." + gains.names[i]);
                }
                r.put("drive", gains.tank ? "tank" : "mecanum");
                r.put("gains", now);
                r.put("gainsBefore", was);
                r.put("gainTargets", targets);
                r.put("gainKind", "nestedField");
                r.put("applies", "immediate");
            }
            if (paths != null) r.put("poseReset", paths.poseReset);
            addTeamResult(r);
        }
    }
}
