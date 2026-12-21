// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.auto.KineticHolonomicController;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticProject;
import com.kinetic.auto.KineticTrajectory;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.Json;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Feedforward and follower tests (DRIVE-TUNING-SPEC §3.5, §3.7): FF_CHECK (feedforward only, linear), FEEDBACK (the
 * Kinetic follower, or with {@code params.follower} "rr1" the team's Road Runner 1.0 drive), and VALIDATE (Line,
 * Strafe, Square, and Turn through the Kinetic follower over the team's localizer, or with {@code params.follower}
 * "pedro3", "pedro2", or "rr1" the D12 runs through the team's own follower; {@link ByFollower} picks). Profiles are
 * trapezoids built here from {@code params.constraints} or the project's default constraints, in the frame of the
 * robot's start pose. The Kinetic FEEDBACK and VALIDATE use {@link KineticHolonomicController}
 * (gains from {@code params.project}, live through {@code Auto/Controller/...}) and {@link KineticMecanum}; FF_CHECK
 * drives {@link KineticMecanum}'s feedforward (power units) or the RR form (volts, optionally per tick).
 * Package-private.
 */
final class DriveFollowTests {
    private DriveFollowTests() {
    }

    /**
     * VALIDATE's path name ("Line", "Hold", and so on): {@code params.run} when it is a string, as the app sends it. In
     * a solo run {@code params.run} is the run descriptor ({@code TestRunParams}: attend, countdownS, loopS), so the path
     * name comes from {@code params.path} there. Provisional: protocol.ts gives both the same key, and the contract
     * owner settles the name (lane solo-c2a open question).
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
     * outbound pass. In a solo run (SOLO-TESTING-SPEC §5 Phase C) a person's Y (either gamepad) pauses and a person's
     * A resumes, since B stops the run there. Columns {@code pass, rv, ra, mv}: reference and measured forward velocity.
     * Result: RMS velocity error per pass.
     *
     * <p><b>Turn variant</b> ({@code params.variant} "turn"; default "linear", the check above, unchanged; DRIVE-TUNING-SPEC
     * §3.5 FF_CHECK, Phase 3): a profiled in-place turn of +180° then −180°, looping like the linear passes, from the
     * project's {@code maxAngVelDeg} and {@code maxAngAccDeg} ({@code params.constraints} overrides them). The peak turn
     * rate is held to {@link #TURN_SPEED_SHARE} of what the feedforward reaches under the power cap, and the speed-up to
     * at least {@link #TURN_MIN_RAMP_S}, so the overlay and the app's fit stay below saturation and clear of the lag. The
     * same kS, kV, and kA drive the wheel surface: speed ω × lever and acceleration α × lever, lever = (trackWidth +
     * wheelbase) / 2 on mecanum (as {@link KineticMecanum} turns) and trackWidth / 2 on tank, from {@code params.project}. Live sliders, Y to reposition, the rest between passes, the
     * time cap, the pass count, BRAKE, and the solo-run buttons are the linear check's. The fence is the robot's turning
     * circle (half its diagonal plus {@link #TURN_DRIFT_IN}): the test stops when the robot's center moves more than
     * {@link #TURN_DRIFT_IN} from the start, or turns {@link #TURN_OVERRUN_RAD} past the reference. Columns add
     * {@code rw, rwa, mw}: reference turn rate (rad/s), reference angular acceleration (rad/s²), and measured turn rate
     * (rad/s); rv and ra are 0 and mv is the forward drift. Result: RMS angular velocity error per pass, the lever, and
     * the turn's peak rate. No allocation in the loop.
     */
    static final class FfCheck extends DriveTests.Proc {
        static final int RUN = 0, REST = 1, REPOSITION = 2;
        static final String[] COLS = {"pass", "rv", "ra", "mv"};
        static final String[] COLS_TURN = {"pass", "rv", "ra", "mv", "rw", "rwa", "mw"};
        /** Turn variant: the center may move this far (in) from the start; the turning circle is half the diagonal plus this. */
        static final double TURN_DRIFT_IN = 6;
        /** Turn variant: turning this far (rad) past the reference stops the test. */
        static final double TURN_OVERRUN_RAD = Math.PI / 2;
        /** Turn variant: the peak wheel speed is at most this share of what the feedforward reaches under the power cap. */
        static final double TURN_SPEED_SHARE = 0.75;
        /**
         * Turn variant: the speed-up and slow-down take at least this long (s), so the robot's lag (kA / kV, about 0.1 s)
         * is a small part of them and the app's angular kA fit on the reference acceleration is not pulled low.
         */
        static final double TURN_MIN_RAMP_S = 0.75;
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
        // turn variant
        boolean turn;
        double leverIn, wmax, alphaMax, fenceRadiusIn, passTurn0;
        String liveKv, liveKa, liveKs;
        final Stat errW = new Stat();

        FfCheck(DriveTests owner) {
            super(owner, "FF_CHECK");
        }

        @Override double defaultCap() { return 0.9; }
        @Override double defaultTimeoutS() { return 120; }
        @Override double defaultDistanceIn() { return 64; }
        @Override boolean defaultBrake() { return true; }
        @Override boolean needsPose() { return true; }
        @Override String[] extraColumns() { return turn ? COLS_TURN : COLS; }

        @Override
        void parse() {
            String variant = DriveTests.str(params, "variant", "linear");
            if (!"linear".equals(variant) && !"turn".equals(variant)) {
                throw new IllegalArgumentException("variant must be linear or turn.");
            }
            turn = "turn".equals(variant);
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
            if (turn) {
                parseTurn(project, c);
                return;
            }
            prof = new Trapezoid(distanceIn, vmax, acc, dec);
            mecanum = new KineticMecanum(project.robot.maxWheelSpeedIn, project.robot.trackWidthIn,
                    project.robot.wheelbaseIn);
        }

        /** The turn variant's limits, lever, fence, and live keys (the profile is rebuilt in begin with the battery). */
        void parseTurn(KineticProject project, Map<String, Object> c) {
            wmax = Math.toRadians(DriveTests.num(c, "maxAngVelDeg", project.defaultConstraints.maxAngVelDeg));
            alphaMax = Math.toRadians(DriveTests.num(c, "maxAngAccDeg", project.defaultConstraints.maxAngAccDeg));
            if (!(wmax > 0) || !(alphaMax > 0)) {
                throw new IllegalArgumentException("constraints.maxAngVelDeg and maxAngAccDeg must be above 0.");
            }
            double tw = project.robot.trackWidthIn, wb = project.robot.wheelbaseIn;
            leverIn = tank ? tw / 2 : (tw + wb) / 2;
            if (!(tw > 0) || (!tank && !(wb > 0)) || !DriveTests.finite(leverIn)) {
                throw new IllegalArgumentException(tank ? "The turn check needs the track width in the project."
                        : "The turn check needs the track width and the wheelbase in the project.");
            }
            fenceRadiusIn = Math.hypot(project.robot.halfLengthIn(), project.robot.halfWidthIn()) + TURN_DRIFT_IN;
            if (livePrefix != null) {
                liveKv = livePrefix + "kV";
                liveKa = livePrefix + "kA";
                liveKs = livePrefix + "kStatic";
            }
            prof = new Trapezoid(Math.PI, wmax, alphaMax, alphaMax);
        }

        /**
         * The turn rate the feedforward can hold under the power cap (rad/s) times {@link #TURN_SPEED_SHARE}, or
         * infinity when it is unknown (volts without a battery reading).
         */
        double turnRateLimit() {
            double kvIn = inPerTick > 0 ? kV / inPerTick : kV;
            double top = volts ? powerCap * vbatt : powerCap;
            if (!DriveTests.finite(top) || !(kvIn > 0)) return Double.POSITIVE_INFINITY;
            double reach = (top - Math.abs(kS)) / kvIn;
            return reach > 0 ? TURN_SPEED_SHARE * reach / leverIn : Double.POSITIVE_INFINITY;
        }

        @Override
        void begin() {
            if (turn) {
                double w = Math.min(wmax, turnRateLimit());
                double a = Math.min(alphaMax, w / TURN_MIN_RAMP_S);
                prof = new Trapezoid(Math.PI, w, a, a);
                enter(RUN);
                passStart = t;
                passTurn0 = turned;
                return;
            }
            fenceFrom(FENCE_X);
            enter(RUN);
            passStart = t;
        }

        @Override
        String phaseName() {
            if (phase == REPOSITION) return solo ? "repositioning: press A to resume" : "repositioning: press B to resume";
            if (turn) return "pass " + (pass + 1) + (sign > 0 ? ", turning left" : ", turning right");
            return "pass " + (pass + 1) + (sign > 0 ? ", out" : ", back");
        }

        /**
         * Turn variant: power for every wheel's surface at speed s (in/s) and acceleration a (in/s²), the sign of a
         * counter-clockwise turn's right side. The same sum as {@link #ffPower} and {@link KineticMecanum}'s
         * feedforward (kStatic only above 1e-6 in/s, a mecanum power-units result scaled to at most 1), without
         * allocating.
         */
        double turnPower(double s, double a) {
            double lv = kV, la = kA, ls = kS;
            if (liveKv != null) {
                lv = Kinetic.number(liveKv, kV);
                la = Kinetic.number(liveKa, kA);
                ls = Kinetic.number(liveKs, kS);
            }
            double ss = inPerTick > 0 ? s / inPerTick : s;
            double aa = inPerTick > 0 ? a / inPerTick : a;
            double out = (Math.abs(s) > 1e-6 ? ls * Math.signum(s) : 0) + lv * ss + la * aa;
            if (volts) return DriveTests.finite(vbatt) && vbatt > 1 ? out / vbatt : Double.NaN;
            if (inPerTick <= 0 && !tank && Math.abs(out) > 1) return Math.signum(out);
            return out;
        }

        /** The turn's fence: the center within {@link #TURN_DRIFT_IN} of the start. Null when inside. */
        String turnFence() {
            if (!hasPose) return null;
            double d = Math.hypot(pose[0] - fenceOrigin[0], pose[1] - fenceOrigin[1]);
            if (d <= TURN_DRIFT_IN) return null;
            return "The robot moved " + DriveTests.round(d) + " in from where it started (limit "
                    + DriveTests.round(TURN_DRIFT_IN) + " in), out of its turning circle; the test stopped. Check the "
                    + "pod offsets and the motor directions.";
        }

        /** One turn-variant loop in RUN (the linear check's pad, reposition, and rest handling ran first). */
        int turnTick() {
            String out = turnFence();
            if (out != null) return fail(out);
            double tp = t - passStart;
            prof.sample(tp, sva);
            double rw = sign * sva[1], rwa = sign * sva[2];
            double mw = extra[6];
            extra[1] = 0;
            extra[2] = 0;
            extra[4] = rw;
            extra[5] = rwa;
            double over = Math.abs((turned - passTurn0) - sign * sva[0]);
            if (hasPose && over > TURN_OVERRUN_RAD) {
                return fail("The robot turned " + DriveTests.round(Math.toDegrees(over)) + "° past the reference turn; "
                        + "the test stopped. Check the motor directions and kV.");
            }
            if (tp >= prof.dur) {
                results.add(Json.obj("pass", pass, "sign", sign, "rmsAngularVelocityError", errW.rms(),
                        "peakAngularVelocityError", errW.peak, "samples", errW.count));
                errW.reset();
                pass++;
                if (passes > 0 && pass >= passes) return DONE;
                sign = -sign;
                enter(REST);
                return RUNNING;
            }
            double p = turnPower(rw * leverIn, rwa * leverIn);
            if (!DriveTests.finite(p)) {
                return fail(volts ? "No battery voltage: volts mode needs one." : "The feedforward power was not finite.");
            }
            errW.add(mw - rw);
            drive(0, 0, p);
            return RUNNING;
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
            if (turn) extra[6] = speed(2);
            boolean y = solo ? pressedNow(KineticTestGuard.Y) : readPad() && padButton(GamepadSnapshot.BIT_Y);
            if (phase == REPOSITION) {
                boolean pad = readPad();
                if (solo ? pressedNow(KineticTestGuard.A) : pad && padButton(GamepadSnapshot.BIT_B)) {
                    sign = 1;
                    enter(RUN);
                    passStart = t;
                    passTurn0 = turned;
                    err.reset();
                    errW.reset();
                    return RUNNING;
                }
                if (turn) {
                    String out = turnFence(); // the turning circle stays active while the student re-centers
                    if (out != null) return fail(out);
                }
                if (pad) padDrive();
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
                    passTurn0 = turned;
                }
                return RUNNING;
            }
            if (turn) return turnTick();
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
            if (turn) r.put("variant", "turn");
            r.put("passes", results);
            r.put("kV", kV);
            r.put("kA", kA);
            r.put("kStatic", kS);
            r.put("units", volts ? "volts" : "power");
            if (turn) {
                if (prof != null) {
                    r.put("profileS", prof.dur);
                    r.put("peakAngularVelocity", prof.peak);
                }
                r.put("angleRad", Math.PI);
                r.put("leverIn", leverIn);
                r.put("fenceRadiusIn", fenceRadiusIn);
                return;
            }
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
            run = pathName(params);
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

    // ------------------------------------------------------------------------------------------------ follower choice

    /**
     * FEEDBACK and VALIDATE: picks the procedure from {@code params.follower} when the test starts ("kinetic", the
     * default: {@link Feedback} and {@link Validate} through the Kinetic follower; "pedro3", "pedro2", or "rr1":
     * {@link TeamValidate}, and {@link TeamFeedback} for "rr1", through the team's own follower or drive), then hands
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
                d = "FEEDBACK".equals(kind) ? new TeamFeedback(owner) : new TeamValidate(owner, f);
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

    // ------------------------------------------------------------------------------------------------ team follower runs

    /**
     * Shared glue for runs through the team's own follower or drive (D12): binds the follower that {@code testRebuild}
     * built ({@link DriveTests#follower()}), builds every path once at the start through {@link FollowerBridge.TeamPaths},
     * steps the follower once per loop, and measures each leg with Kinetic's localizer in the start frame. While the
     * follower drives, the base sends no power ({@link DriveTests.Proc#commandsMotors()}); every end zeroes the motors
     * directly and stops the follower. A missing class or member, or a missing follower, ends the test on its first loop
     * with the bridge's one sentence (never a throw). Columns {@code leg, ex, ey, eh, cross}: the offset from the leg's
     * planned end (start frame: forward in, left in, heading deg) and the cross-track offset from its path (in, left
     * positive). Every Road Runner and Pedro member used is listed on {@link FollowerBridge.TeamPaths}; none is yet tested
     * on a robot (H3).
     *
     * <p>In a solo run (SOLO-TESTING-SPEC §5 Phase C) the power limit (the output cap, or 0.5 for Confirm Hold) is held
     * on the follower through its {@code setMaxPower(double)} and {@code getMaxPowerScaling()} (restored at the end); a
     * follower without them ends the run on its first loop with a sentence that says why. Outside a solo run a power
     * cap below 1 is refused, as before.
     */
    abstract static class TeamRun extends DriveTests.Proc {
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
        final Stat crossStat = new Stat(), headingStat = new Stat();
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
     * VALIDATE through the team's own follower (§3.7, D12): {@code run} = one of {@link FollowerBridge#runsFor} for
     * {@code params.follower} (Pedro Pathing 3: Line, Curve, Interpolation, Hold; Pedro Pathing 2.x: Line, Hold,
     * Circle, Triangle; Road Runner 1.0: Line, RR spline), sized by {@code distanceIn} (default
     * {@link FollowerBridge#defaultSize}). Each leg's path is handed to the follower; when it ends, the end is held for
     * {@code pauseS} (0.5 s; {@code settleS}, 1 s, after the last). Hold holds the start pose for {@code holdS} (10 s)
     * while the student pushes the robot and lets go. Result per leg: the end pose error (after the hold at the end),
     * the peak and RMS cross-track
     * error, the overshoot past the end, the move time, and the settling time (from the leg's start until it stayed
     * within {@code settleIn} and {@code settleDeg} of the end); per push (Hold): the peak offset, the overshoot back,
     * and the settle time. The app computes the §3.7 metrics and the before and after table.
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
            return "Hold".equals(pathName(params));
        }

        @Override
        void parse() {
            parseTeam();
            run = pathName(params);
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
     * FEEDBACK through the team's Road Runner 1.0 drive (§3.5, D12; Kinetic runs what RR's ManualFeedbackTuner does):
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
        final Map<String, Object> startGains = new java.util.LinkedHashMap<String, Object>();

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
                Map<String, Object> now = new java.util.LinkedHashMap<String, Object>();
                Map<String, Object> was = new java.util.LinkedHashMap<String, Object>();
                Map<String, Object> targets = new java.util.LinkedHashMap<String, Object>();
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
