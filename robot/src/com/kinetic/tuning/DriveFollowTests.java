// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.auto.KineticHolonomicController;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticProject;
import com.kinetic.auto.KineticTrajectory;
import com.kinetic.core.Json;
import com.kinetic.tuning.DriveProfile.Segment;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * FEEDBACK and VALIDATE through the Kinetic follower over the team's localizer, and {@link ByFollower}, which picks
 * between these and the team's own follower ({@link DriveTeamFollowTests}). The references are {@link DriveProfile}s
 * from {@code params.constraints} or the project's default constraints. The powers come from
 * {@link KineticHolonomicController} (gains from {@code params.project}, live through {@code Auto/Controller/...}) and
 * {@link KineticMecanum}. Package-private.
 */
final class DriveFollowTests {
    private DriveFollowTests() {
    }

    /**
     * VALIDATE's path name ("Line", "Hold", and so on): {@code params.run} when it is a string, as the app sends it. In
     * a solo run {@code params.run} is the run descriptor ({@code TestRunParams}: attend, countdownS, loopS), so the path
     * name comes from {@code params.path} there. Provisional: protocol.ts gives both the same key, and the contract
     * owner settles the name.
     */
    static String pathName(Map<String, Object> params) {
        Object r = params == null ? null : params.get("run");
        if (r instanceof String) return (String) r;
        return DriveTests.str(params, "path", null);
    }

    /** {@code params.project} (kinetic.project.json) or the defaults; throws with the project parser's message. */
    static KineticProject project(Map<String, Object> params) {
        Map<String, Object> p = DriveTests.obj(params, "project");
        if (p.isEmpty()) return KineticProject.defaults();
        try {
            return KineticProject.fromJson(p, null);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("The project in params is not valid: " + e.getMessage());
        }
    }

    /**
     * Drives a {@link DriveProfile} with the Kinetic follower from the start pose. Columns {@code seg, rx, ry, rh, ea,
     * ec, eh}: the reference pose (project frame) and the along-track, cross-track (in), and heading (deg) errors.
     */
    abstract static class Follow extends DriveTests.Proc {
        static final String[] COLS = {"seg", "rx", "ry", "rh", "ea", "ec", "eh"};
        KineticProject project;
        KineticHolonomicController controller;
        KineticMecanum mecanum;
        double vmax, acc, dec, wmax, alpha;
        final double[] ref = new double[DriveProfile.SIZE];
        final double[] state = new double[KineticTrajectory.STATE_SIZE];
        final double[] world = new double[3];
        double lastT;
        final DriveStat along = new DriveStat(), cross = new DriveStat(), heading = new DriveStat();

        Follow(DriveTests owner, String kind) {
            super(owner, kind);
        }

        @Override double defaultCap() { return 0.8; }
        @Override boolean defaultBrake() { return true; }
        @Override boolean needsPose() { return true; }
        @Override boolean needsMecanum() { return true; }
        @Override String[] extraColumns() { return COLS; }

        void parseFollower() {
            project = project(params);
            Map<String, Object> c = DriveTests.obj(params, "constraints");
            vmax = DriveTests.num(c, "maxVelIn", project.defaultConstraints.maxVelIn);
            acc = DriveTests.num(c, "maxAccIn", project.defaultConstraints.maxAccIn);
            dec = Math.abs(DriveTests.num(c, "maxDecIn", project.defaultConstraints.decelIn()));
            wmax = Math.toRadians(DriveTests.num(c, "maxAngVelDeg", project.defaultConstraints.maxAngVelDeg));
            alpha = Math.toRadians(DriveTests.num(c, "maxAngAccDeg", project.defaultConstraints.maxAngAccDeg));
            if (!(vmax > 0) || !(acc > 0) || !(dec > 0) || !(wmax > 0) || !(alpha > 0)) {
                throw new IllegalArgumentException("constraints must be above 0.");
            }
            controller = new KineticHolonomicController(project.controller);
            mecanum = KineticMecanum.fromProject(project);
        }

        /**
         * One follower step at profile time {@code tp}: the reference into {@link #ref} and {@link #world}, the
         * controller and mecanum powers into {@link #cmd}, the error columns into {@link #extra}. Returns false when a
         * value was not finite.
         */
        boolean follow(DriveProfile p, double tp) {
            p.sample(tp, ref);
            double c = Math.cos(start[2]), s = Math.sin(start[2]);
            world[0] = start[0] + ref[DriveProfile.X] * c - ref[DriveProfile.Y] * s;
            world[1] = start[1] + ref[DriveProfile.X] * s + ref[DriveProfile.Y] * c;
            world[2] = start[2] + ref[DriveProfile.ROT];
            double dir = start[2] + ref[DriveProfile.DIR];
            state[KineticTrajectory.TIME] = tp;
            state[KineticTrajectory.X] = world[0];
            state[KineticTrajectory.Y] = world[1];
            state[KineticTrajectory.HEADING] = Math.toDegrees(DriveTests.wrap(dir));
            state[KineticTrajectory.ROTATION] = Math.toDegrees(DriveTests.wrap(world[2]));
            state[KineticTrajectory.VEL] = ref[DriveProfile.V];
            state[KineticTrajectory.ACC] = ref[DriveProfile.A];
            state[KineticTrajectory.ANG_VEL] = Math.toDegrees(ref[DriveProfile.W]);
            double dt = t - lastT;
            lastT = t;
            double[] v = controller.calculate(new KineticTrajectory.State(state), pose, dt);
            double ax = ref[DriveProfile.A] * Math.cos(dir), ay = ref[DriveProfile.A] * Math.sin(dir);
            double[] pw = mecanum.fieldRelative(v[0], v[1], v[2], pose[2], ax, ay, ref[DriveProfile.ALPHA]);
            for (int i = 0; i < 4; i++) cmd[i] = pw[i];
            double ex = world[0] - pose[0], ey = world[1] - pose[1];
            double ea = ex * Math.cos(dir) + ey * Math.sin(dir);
            double ec = -ex * Math.sin(dir) + ey * Math.cos(dir);
            double eh = controller.lastErrorRotDeg();
            extra[0] = ref[DriveProfile.SEG];
            extra[1] = world[0];
            extra[2] = world[1];
            extra[3] = DriveTests.wrap(world[2]);
            extra[4] = ea;
            extra[5] = ec;
            extra[6] = eh;
            along.add(ea);
            cross.add(ec);
            heading.add(eh);
            for (int i = 0; i < 4; i++) if (!DriveTests.finite(cmd[i])) return false;
            return true;
        }

        Map<String, Object> stats() {
            return Json.obj("peakAlongIn", along.peak, "rmsAlongIn", along.rms(), "peakCrossIn", cross.peak,
                    "rmsCrossIn", cross.rms(), "peakHeadingDeg", heading.peak, "rmsHeadingDeg", heading.rms(),
                    "samples", along.count);
        }

        void resetStats() {
            along.reset();
            cross.reset();
            heading.reset();
        }
    }

    /**
     * FEEDBACK (Kinetic follower): out {@code distanceIn} (default 64 in) and back, looping until STOP,
     * {@code passes}, or the time cap (120 s; then done). Translation and rotation gains are live through
     * {@code Auto/Controller/...}. Result per pass: peak and RMS along-track, cross-track, and heading error.
     */
    static final class Feedback extends Follow {
        DriveProfile out, back;
        int passes, pass;
        double holdS, passStart;
        final List<Object> results = new ArrayList<Object>();

        Feedback(DriveTests owner) {
            super(owner, "FEEDBACK");
        }

        @Override double defaultTimeoutS() { return 120; }
        @Override double defaultDistanceIn() { return 64; }

        @Override
        void parse() {
            parseFollower();
            passes = (int) DriveTests.num(params, "passes", 0);
            holdS = DriveTests.num(params, "holdS", 0.3);
            out = new DriveProfile().add(Segment.line(0, 0, distanceIn, 0, 0, vmax, acc, dec));
            back = new DriveProfile().add(Segment.line(distanceIn, 0, 0, 0, 0, vmax, acc, dec));
        }

        @Override
        void begin() {
            fenceFrom(FENCE_X);
            lastT = t;
            passStart = t;
        }

        @Override
        String phaseName() {
            return "pass " + (pass + 1) + (pass % 2 == 0 ? ", out" : ", back");
        }

        @Override
        int tick() {
            DriveProfile p = pass % 2 == 0 ? out : back;
            double tp = t - passStart;
            if (!follow(p, tp)) return fail("The follower computed a non-finite power; the test stopped.");
            if (tp >= p.dur + holdS) {
                Map<String, Object> m = stats();
                m.put("pass", pass);
                results.add(m);
                resetStats();
                pass++;
                passStart = t;
                if (passes > 0 && pass >= passes) return DONE;
            }
            return RUNNING;
        }

        @Override
        int onTimeout() {
            message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
            return DONE;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("passes", results);
            r.put("profileS", out.dur);
        }
    }

    /**
     * VALIDATE: {@code run} = "Line" (out {@code distanceIn}, default 48 in, and back), "Strafe" (48 in
     * left and back), "Square" (24 in sides), or "Turn" (90°, 180°, and 360° in place, each and back), through the
     * Kinetic follower; then {@code settleS} (1 s) holding the end. Result per segment: the pose error at its planned
     * end (start frame; heading in degrees), plus the run's error statistics. The app computes the metrics.
     */
    static final class Validate extends Follow {
        String run;
        DriveProfile profile;
        double settleS;
        int lastSeg = -1;
        final List<Object> segments = new ArrayList<Object>();

        Validate(DriveTests owner) {
            super(owner, "VALIDATE");
        }

        @Override double defaultTimeoutS() { return 60; }

        @Override
        void parse() {
            parseFollower();
            run = pathName(params);
            settleS = DriveTests.num(params, "settleS", 1);
            boolean given = params.containsKey("distanceIn") || DriveTests.obj(params, "limits").containsKey("distanceIn");
            profile = new DriveProfile();
            if ("Line".equals(run) || "Strafe".equals(run)) {
                double d = given ? distanceIn : 48;
                double x = "Line".equals(run) ? d : 0, y = "Line".equals(run) ? 0 : d;
                profile.add(Segment.line(0, 0, x, y, 0, vmax, acc, dec)).add(Segment.line(x, y, 0, 0, 0, vmax, acc, dec));
                distanceIn = d;
            } else if ("Square".equals(run)) {
                double s = given ? distanceIn : 24;
                double[][] pts = {{0, 0}, {s, 0}, {s, s}, {0, s}, {0, 0}};
                for (int i = 0; i < 4; i++) {
                    profile.add(Segment.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 0, vmax, acc, dec));
                }
                distanceIn = s * Math.sqrt(2);
            } else if ("Turn".equals(run)) {
                double[] turns = {Math.PI / 2, Math.PI, 2 * Math.PI};
                for (double a : turns) {
                    profile.add(Segment.rotate(0, 0, 0, a, wmax, alpha)).add(Segment.rotate(0, 0, a, 0, wmax, alpha));
                }
                distanceIn = 12;
                headingLimitRad = 2 * Math.PI + Math.PI / 2;
            } else {
                throw new IllegalArgumentException("run must be Line, Strafe, Square, or Turn.");
            }
            if (!DriveTests.obj(params, "limits").containsKey("timeoutS")) timeoutS = profile.dur + settleS + 10;
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            lastT = t;
        }

        @Override
        String phaseName() {
            return run + ", segment " + (Math.max(lastSeg, 0) + 1) + " of " + profile.segs.size();
        }

        private void recordSegment(int k) {
            double ex = fwdFrom(start) - profile.segs.get(k).x1;
            double ey = leftFrom(start) - profile.segs.get(k).y1;
            double eh = Math.toDegrees(DriveTests.wrap(turned - profile.segs.get(k).r1));
            segments.add(Json.obj("segment", k, "errorXIn", ex, "errorYIn", ey, "errorHeadingDeg", eh,
                    "plannedS", profile.segs.get(k).prof.dur));
        }

        @Override
        int tick() {
            double tp = t;
            if (!follow(profile, tp)) return fail("The follower computed a non-finite power; the test stopped.");
            int seg = (int) ref[DriveProfile.SEG];
            phase = seg;
            if (lastSeg >= 0 && seg != lastSeg) recordSegment(lastSeg);
            lastSeg = seg;
            if (tp >= profile.dur + settleS) {
                recordSegment(profile.segs.size() - 1);
                return DONE;
            }
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("run", run);
            r.put("segments", segments);
            r.put("plannedS", profile.dur);
            r.putAll(stats());
        }
    }

    /**
     * FEEDBACK and VALIDATE: picks the procedure from {@code params.follower} when the test starts ("kinetic", the
     * default: {@link Feedback} and {@link Validate}; "pedro3", "pedro2", or "rr1":
     * {@link DriveTeamFollowTests.TeamValidate}, and {@link DriveTeamFollowTests.TeamFeedback} for "rr1"), then hands
     * every call to it. Nothing here touches the drive.
     */
    static final class ByFollower extends DriveTests.Proc {
        private static final String[] NONE = new String[0];
        private DriveTests.Proc delegate;

        ByFollower(DriveTests owner, String kind) {
            super(owner, kind);
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 1; }
        @Override int tick() { return FAULT; }
        @Override void addResult(Map<String, Object> r) { }

        @Override
        public synchronized void start(Map<String, Object> p, long nowNanos) throws Exception {
            if (delegate != null) throw new IllegalStateException(kind + " was already started.");
            String f = DriveTests.str(p, "follower", "kinetic");
            DriveTests.Proc d;
            if ("kinetic".equals(f)) {
                d = "FEEDBACK".equals(kind) ? new Feedback(owner) : new Validate(owner);
            } else if (FollowerBridge.isTeamLibrary(f)) {
                if ("FEEDBACK".equals(kind) && !FollowerBridge.RR1.equals(f)) {
                    throw new IllegalArgumentException("FEEDBACK through the team's follower is for Road Runner 1.0 "
                            + "(follower rr1): Pedro Pathing's loops are tuned in their own tests.");
                }
                d = "FEEDBACK".equals(kind) ? new DriveTeamFollowTests.TeamFeedback(owner)
                        : new DriveTeamFollowTests.TeamValidate(owner, f);
            } else {
                throw new IllegalArgumentException("follower must be kinetic, pedro3, pedro2, or rr1.");
            }
            delegate = d;
            d.start(p, nowNanos);
        }

        @Override
        public String[] columns() {
            DriveTests.Proc d = delegate;
            return d == null ? NONE : d.columns();
        }

        @Override
        public int step(long nowNanos) {
            DriveTests.Proc d = delegate;
            return d == null ? RUNNING : d.step(nowNanos);
        }

        @Override
        public void stopOutputs() {
            DriveTests.Proc d = delegate;
            if (d == null) super.stopOutputs();
            else d.stopOutputs();
        }

        @Override
        public Map<String, Object> result() {
            DriveTests.Proc d = delegate;
            return d == null ? super.result() : d.result();
        }

        @Override
        public int row(double[] dst) {
            DriveTests.Proc d = delegate;
            return d == null ? 0 : d.row(dst);
        }

        @Override
        public Map<String, Object> progress() {
            DriveTests.Proc d = delegate;
            return d == null ? super.progress() : d.progress();
        }

        @Override
        public boolean powered() {
            DriveTests.Proc d = delegate;
            return d == null || d.powered();
        }

        @Override
        synchronized boolean isActive() {
            DriveTests.Proc d = delegate;
            return d != null && d.isActive();
        }

        @Override
        public double guardPower() {
            DriveTests.Proc d = delegate;
            return d == null ? 0 : d.guardPower();
        }

        @Override
        public double guardSpeed() {
            DriveTests.Proc d = delegate;
            return d == null ? Double.NaN : d.guardSpeed();
        }

        @Override
        public double guardTurnRate() {
            DriveTests.Proc d = delegate;
            return d == null ? Double.NaN : d.guardTurnRate();
        }

        @Override
        public boolean guardStallAfterMotion() {
            DriveTests.Proc d = delegate;
            return d != null && d.guardStallAfterMotion();
        }

        /** The procedure that runs (null before the start). For tests. */
        DriveTests.Proc delegate() {
            return delegate;
        }
    }
}
