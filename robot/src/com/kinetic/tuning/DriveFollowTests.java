package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticHolonomicController;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticProject;
import com.kinetic.auto.KineticTrajectory;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Feedforward and follower tests (DRIVE-TUNING-SPEC §3.5, §3.7): FF_CHECK (feedforward only, linear), FEEDBACK (the
 * Kinetic follower), and VALIDATE (Line, Strafe, Square, and Turn through the Kinetic follower over the team's
 * localizer). Profiles are trapezoids built here from {@code params.constraints} or the project's default
 * constraints, in the frame of the robot's start pose. FEEDBACK and VALIDATE use {@link KineticHolonomicController}
 * (gains from {@code params.project}, live through {@code Auto/Controller/...}) and {@link KineticMecanum}; FF_CHECK
 * drives {@link KineticMecanum}'s feedforward (power units) or the RR form (volts, optionally per tick).
 * Package-private.
 */
final class DriveFollowTests {
    private DriveFollowTests() {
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

    // ------------------------------------------------------------------------------------------------ profiles

    /** A trapezoid (or triangle) over a distance with separate acceleration and deceleration. */
    static final class Trapezoid {
        final double dist, accel, decel, peak, ta, tc, td, dur;

        Trapezoid(double dist, double vmax, double accel, double decel) {
            if (!(vmax > 0) || !(accel > 0) || !(decel > 0)) {
                throw new IllegalArgumentException("Profile limits must be above 0.");
            }
            this.dist = Math.max(0, dist);
            this.accel = accel;
            this.decel = decel;
            double v = vmax;
            double da = v * v / (2 * accel), dd = v * v / (2 * decel);
            if (da + dd > this.dist) {
                v = Math.sqrt(2 * this.dist * accel * decel / (accel + decel));
                da = v * v / (2 * accel);
                dd = v * v / (2 * decel);
            }
            peak = v;
            ta = v / accel;
            td = v / decel;
            tc = v > 0 ? (this.dist - da - dd) / v : 0;
            dur = ta + Math.max(0, tc) + td;
        }

        /** out = {s, v, a} at time t (clamped to the profile). */
        void sample(double t, double[] out) {
            double c = Math.max(0, tc);
            if (t <= 0) {
                out[0] = 0;
                out[1] = 0;
                out[2] = dist > 0 ? accel : 0;
            } else if (t < ta) {
                out[0] = 0.5 * accel * t * t;
                out[1] = accel * t;
                out[2] = accel;
            } else if (t < ta + c) {
                out[0] = 0.5 * accel * ta * ta + peak * (t - ta);
                out[1] = peak;
                out[2] = 0;
            } else if (t < dur) {
                double r = dur - t;
                out[0] = dist - 0.5 * decel * r * r;
                out[1] = decel * r;
                out[2] = -decel;
            } else {
                out[0] = dist;
                out[1] = 0;
                out[2] = 0;
            }
        }
    }

    /** One straight move (rotation held) or one in-place turn, in the start frame. */
    static final class Segment {
        final boolean turn;
        final double x0, y0, r0, x1, y1, r1, dir;
        final Trapezoid prof;
        double t0;

        private Segment(boolean turn, double x0, double y0, double r0, double x1, double y1, double r1, Trapezoid prof) {
            this.turn = turn;
            this.x0 = x0;
            this.y0 = y0;
            this.r0 = r0;
            this.x1 = x1;
            this.y1 = y1;
            this.r1 = r1;
            this.dir = turn ? r0 : Math.atan2(y1 - y0, x1 - x0);
            this.prof = prof;
        }

        static Segment line(double x0, double y0, double x1, double y1, double rot, double vmax, double acc, double dec) {
            return new Segment(false, x0, y0, rot, x1, y1, rot, new Trapezoid(Math.hypot(x1 - x0, y1 - y0), vmax, acc, dec));
        }

        static Segment rotate(double x, double y, double r0, double r1, double wmax, double alpha) {
            return new Segment(true, x, y, r0, x, y, r1, new Trapezoid(Math.abs(r1 - r0), wmax, alpha, alpha));
        }
    }

    /** Segments back to back. Reference layout: {x, y, rot, dir, v, a, w, alpha, segment}. */
    static final class Profile {
        static final int X = 0, Y = 1, ROT = 2, DIR = 3, V = 4, A = 5, W = 6, ALPHA = 7, SEG = 8, SIZE = 9;
        final List<Segment> segs = new ArrayList<Segment>();
        double dur;
        private final double[] sva = new double[3];

        Profile add(Segment s) {
            s.t0 = dur;
            segs.add(s);
            dur += s.prof.dur;
            return this;
        }

        void sample(double t, double[] out) {
            int k = 0;
            while (k < segs.size() - 1 && t >= segs.get(k).t0 + segs.get(k).prof.dur) k++;
            Segment s = segs.get(k);
            s.prof.sample(t - s.t0, sva);
            double frac = s.prof.dist > 0 ? sva[0] / s.prof.dist : 1;
            out[SEG] = k;
            out[DIR] = s.dir;
            if (s.turn) {
                double sg = Math.signum(s.r1 - s.r0);
                out[X] = s.x0;
                out[Y] = s.y0;
                out[ROT] = s.r0 + sg * sva[0];
                out[V] = 0;
                out[A] = 0;
                out[W] = sg * sva[1];
                out[ALPHA] = sg * sva[2];
            } else {
                out[X] = s.x0 + (s.x1 - s.x0) * frac;
                out[Y] = s.y0 + (s.y1 - s.y0) * frac;
                out[ROT] = s.r0;
                out[V] = sva[1];
                out[A] = sva[2];
                out[W] = 0;
                out[ALPHA] = 0;
            }
        }
    }

    /** Running peak and RMS of a series. */
    static final class Stat {
        double peak, sumSq;
        int count;

        void add(double v) {
            if (!DriveTests.finite(v)) return;
            peak = Math.max(peak, Math.abs(v));
            sumSq += v * v;
            count++;
        }

        double rms() {
            return count > 0 ? Math.sqrt(sumSq / count) : Double.NaN;
        }

        void reset() {
            peak = 0;
            sumSq = 0;
            count = 0;
        }
    }

    // ------------------------------------------------------------------------------------------------ FF_CHECK

    /**
     * FF_CHECK (linear): a profiled back-and-forth of {@code distanceIn} (default 64 in, RR's DISTANCE), feedforward
     * only, looping until STOP, {@code passes}, or the time cap (120 s; then done). {@code feedforward: {kV, kA,
     * kStatic, units: "power" | "volts", inPerTick}} (default: the project's controller feedforward, power units;
     * with {@code inPerTick}, kV and kA are per tick as RR keeps them). {@code livePrefix} reads kV, kA, and kStatic
     * every loop through {@code Kinetic.number(livePrefix + "kV", ...)} so sliders apply live. Gamepad1 Y pauses and
     * hands gamepad1 driving to the student to re-center (cap, geofence, and STOP stay active); B resumes with a new
     * outbound pass. Columns {@code pass, rv, ra, mv}: reference and measured forward velocity. Result: RMS velocity
     * error per pass.
     */
    static final class FfCheck extends DriveTests.Proc {
        static final int RUN = 0, REST = 1, REPOSITION = 2;
        static final String[] COLS = {"pass", "rv", "ra", "mv"};
        double kV, kA, kS, inPerTick, restS;
        boolean volts;
        String livePrefix;
        int passes, pass;
        double sign = 1, passStart;
        Trapezoid prof;
        KineticMecanum mecanum;
        final double[] sva = new double[3];
        final Stat err = new Stat();
        final List<Object> results = new ArrayList<Object>();
        boolean lastY;

        FfCheck(DriveTests owner) {
            super(owner, "FF_CHECK");
        }

        @Override double defaultCap() { return 0.9; }
        @Override double defaultTimeoutS() { return 120; }
        @Override double defaultDistanceIn() { return 64; }
        @Override boolean defaultBrake() { return true; }
        @Override boolean needsPose() { return true; }
        @Override String[] extraColumns() { return COLS; }

        @Override
        void parse() {
            KineticProject project = project(params);
            Map<String, Object> ff = DriveTests.obj(params, "feedforward");
            kV = DriveTests.num(ff, "kV", project.controller.kV);
            kA = DriveTests.num(ff, "kA", project.controller.kA);
            kS = DriveTests.num(ff, "kStatic", project.controller.kStatic);
            String units = DriveTests.str(ff, "units", "power");
            if (!"power".equals(units) && !"volts".equals(units)) {
                throw new IllegalArgumentException("feedforward.units must be power or volts.");
            }
            volts = "volts".equals(units);
            inPerTick = DriveTests.num(ff, "inPerTick", 0);
            livePrefix = DriveTests.str(params, "livePrefix", null);
            passes = (int) DriveTests.num(params, "passes", 0);
            restS = DriveTests.num(params, "restS", 0.25);
            if (!(kV > 0)) throw new IllegalArgumentException("FF_CHECK needs kV above 0: run RAMP_FORWARD first.");
            if (inPerTick < 0) throw new IllegalArgumentException("feedforward.inPerTick must be above 0.");
            Map<String, Object> c = DriveTests.obj(params, "constraints");
            double vmax = DriveTests.num(c, "maxVelIn", project.defaultConstraints.maxVelIn);
            double acc = DriveTests.num(c, "maxAccIn", project.defaultConstraints.maxAccIn);
            double dec = Math.abs(DriveTests.num(c, "maxDecIn", project.defaultConstraints.decelIn()));
            prof = new Trapezoid(distanceIn, vmax, acc, dec);
            mecanum = new KineticMecanum(project.robot.maxWheelSpeedIn, project.robot.trackWidthIn,
                    project.robot.wheelbaseIn);
        }

        @Override
        void begin() {
            fenceFrom(FENCE_X);
            enter(RUN);
            passStart = t;
        }

        @Override
        String phaseName() {
            if (phase == REPOSITION) return "repositioning: press B to resume";
            return "pass " + (pass + 1) + (sign > 0 ? ", out" : ", back");
        }

        /** Power for one wheel at reference v (in/s) and a (in/s²). */
        double ffPower(double v, double a) {
            double lv = kV, la = kA, ls = kS;
            if (livePrefix != null) {
                lv = Kinetic.number(livePrefix + "kV", kV);
                la = Kinetic.number(livePrefix + "kA", kA);
                ls = Kinetic.number(livePrefix + "kStatic", kS);
            }
            if (!volts && inPerTick <= 0 && !tank) {
                return mecanum.feedforward(lv, la, ls).robotRelative(v, 0, 0, a, 0, 0)[0];
            }
            double vv = inPerTick > 0 ? v / inPerTick : v;
            double aa = inPerTick > 0 ? a / inPerTick : a;
            double out = ls * Math.signum(v) + lv * vv + la * aa;
            if (!volts) return out;
            return DriveTests.finite(vbatt) && vbatt > 1 ? out / vbatt : Double.NaN;
        }

        @Override
        int tick() {
            double mv = speed(0);
            extra[0] = pass;
            extra[3] = mv;
            boolean y = readPad() && padButton(GamepadSnapshot.BIT_Y);
            if (phase == REPOSITION) {
                if (readPad()) {
                    if (padButton(GamepadSnapshot.BIT_B)) {
                        sign = 1;
                        enter(RUN);
                        passStart = t;
                        err.reset();
                        return RUNNING;
                    }
                    padDrive();
                }
                return RUNNING;
            }
            if (y && !lastY) {
                lastY = true;
                enter(REPOSITION);
                return RUNNING;
            }
            lastY = y;
            if (phase == REST) {
                if (inPhase() >= restS) {
                    enter(RUN);
                    passStart = t;
                }
                return RUNNING;
            }
            double tp = t - passStart;
            prof.sample(tp, sva);
            double rv = sign * sva[1], ra = sign * sva[2];
            extra[1] = rv;
            extra[2] = ra;
            if (tp >= prof.dur) {
                results.add(Json.obj("pass", pass, "sign", sign, "rmsVelocityError", err.rms(),
                        "peakVelocityError", err.peak, "samples", err.count));
                err.reset();
                pass++;
                if (passes > 0 && pass >= passes) return DONE;
                sign = -sign;
                enter(REST);
                return RUNNING;
            }
            double p = ffPower(rv, ra);
            if (!DriveTests.finite(p)) {
                return fail(volts ? "No battery voltage: volts mode needs one." : "The feedforward power was not finite.");
            }
            err.add(mv - rv);
            drive(p, 0, 0);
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
            r.put("kV", kV);
            r.put("kA", kA);
            r.put("kStatic", kS);
            r.put("units", volts ? "volts" : "power");
            r.put("profileS", prof.dur);
            r.put("peakVelocity", prof.peak);
        }
    }

    // ------------------------------------------------------------------------------------------------ follower base

    /**
     * Drives a {@link Profile} with the Kinetic follower from the start pose. Columns {@code seg, rx, ry, rh, ea, ec,
     * eh}: the reference pose (project frame) and the along-track, cross-track (in), and heading (deg) errors.
     */
    abstract static class Follow extends DriveTests.Proc {
        static final String[] COLS = {"seg", "rx", "ry", "rh", "ea", "ec", "eh"};
        KineticProject project;
        KineticHolonomicController controller;
        KineticMecanum mecanum;
        double vmax, acc, dec, wmax, alpha;
        final double[] ref = new double[Profile.SIZE];
        final double[] state = new double[KineticTrajectory.STATE_SIZE];
        final double[] world = new double[3];
        double lastT;
        final Stat along = new Stat(), cross = new Stat(), heading = new Stat();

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
        boolean follow(Profile p, double tp) {
            p.sample(tp, ref);
            double c = Math.cos(start[2]), s = Math.sin(start[2]);
            world[0] = start[0] + ref[Profile.X] * c - ref[Profile.Y] * s;
            world[1] = start[1] + ref[Profile.X] * s + ref[Profile.Y] * c;
            world[2] = start[2] + ref[Profile.ROT];
            double dir = start[2] + ref[Profile.DIR];
            state[KineticTrajectory.TIME] = tp;
            state[KineticTrajectory.X] = world[0];
            state[KineticTrajectory.Y] = world[1];
            state[KineticTrajectory.HEADING] = Math.toDegrees(DriveTests.wrap(dir));
            state[KineticTrajectory.ROTATION] = Math.toDegrees(DriveTests.wrap(world[2]));
            state[KineticTrajectory.VEL] = ref[Profile.V];
            state[KineticTrajectory.ACC] = ref[Profile.A];
            state[KineticTrajectory.ANG_VEL] = Math.toDegrees(ref[Profile.W]);
            double dt = t - lastT;
            lastT = t;
            double[] v = controller.calculate(new KineticTrajectory.State(state), pose, dt);
            double ax = ref[Profile.A] * Math.cos(dir), ay = ref[Profile.A] * Math.sin(dir);
            double[] pw = mecanum.fieldRelative(v[0], v[1], v[2], pose[2], ax, ay, ref[Profile.ALPHA]);
            for (int i = 0; i < 4; i++) cmd[i] = pw[i];
            double ex = world[0] - pose[0], ey = world[1] - pose[1];
            double ea = ex * Math.cos(dir) + ey * Math.sin(dir);
            double ec = -ex * Math.sin(dir) + ey * Math.cos(dir);
            double eh = controller.lastErrorRotDeg();
            extra[0] = ref[Profile.SEG];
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

    // ------------------------------------------------------------------------------------------------ FEEDBACK

    /**
     * FEEDBACK (Kinetic follower): out {@code distanceIn} (default 64 in) and back, looping until STOP,
     * {@code passes}, or the time cap (120 s; then done). Translation and rotation gains are live through
     * {@code Auto/Controller/...}. Result per pass: peak and RMS along-track, cross-track, and heading error.
     */
    static final class Feedback extends Follow {
        Profile out, back;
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
            out = new Profile().add(Segment.line(0, 0, distanceIn, 0, 0, vmax, acc, dec));
            back = new Profile().add(Segment.line(distanceIn, 0, 0, 0, 0, vmax, acc, dec));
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
            Profile p = pass % 2 == 0 ? out : back;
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

    // ------------------------------------------------------------------------------------------------ VALIDATE

    /**
     * VALIDATE (§3.7, Phase 1): {@code run} = "Line" (out {@code distanceIn}, default 48 in, and back), "Strafe" (48 in
     * left and back), "Square" (24 in sides), or "Turn" (90°, 180°, and 360° in place, each and back), through the
     * Kinetic follower; then {@code settleS} (1 s) holding the end. Result per segment: the pose error at its planned
     * end (start frame; heading in degrees), plus the run's error statistics. The app computes the §3.7 metrics.
     */
    static final class Validate extends Follow {
        String run;
        Profile profile;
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
            run = DriveTests.str(params, "run", null);
            settleS = DriveTests.num(params, "settleS", 1);
            boolean given = params.containsKey("distanceIn") || DriveTests.obj(params, "limits").containsKey("distanceIn");
            profile = new Profile();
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
            int seg = (int) ref[Profile.SEG];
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
}
