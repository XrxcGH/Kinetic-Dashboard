// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticProject;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * FF_CHECK (linear): a profiled back-and-forth of {@code distanceIn} (default 64 in, RR's DISTANCE), feedforward
 * only, looping until STOP, {@code passes}, or the time cap (120 s; then done). {@code feedforward: {kV, kA,
 * kStatic, units: "power" | "volts", inPerTick}} (default: the project's controller feedforward, power units;
 * with {@code inPerTick}, kV and kA are per tick as RR keeps them). With {@code livePrefix}, kV, kA, and kStatic are
 * read every loop so sliders apply live. Gamepad1 Y pauses and hands gamepad1 driving to the student to re-center (cap,
 * geofence, and STOP stay active); B resumes with a new outbound pass. In a solo run a person's Y (either gamepad)
 * pauses and a person's A resumes, since B stops the run there. Columns {@code pass, rv, ra, mv}: reference and measured
 * forward velocity. Result: RMS velocity error per pass.
 *
 * <p><b>Turn variant</b> ({@code params.variant} "turn"): a profiled in-place turn of +180° then −180°, looping like the
 * linear passes, from the project's {@code maxAngVelDeg} and {@code maxAngAccDeg} ({@code params.constraints} overrides
 * them). The peak turn rate is held to {@link #TURN_SPEED_SHARE} of what the feedforward reaches under the power cap, and
 * the speed-up to at least {@link #TURN_MIN_RAMP_S}, so the overlay and the app's fit stay below saturation and clear of
 * the lag. The same kS, kV, and kA drive the wheel surface: speed ω × lever and acceleration α × lever, lever =
 * (trackWidth + wheelbase) / 2 on mecanum (as {@link KineticMecanum} turns) and trackWidth / 2 on tank. The fence is the
 * robot's turning circle (half its diagonal plus {@link #TURN_DRIFT_IN}): the test stops when the robot's center moves
 * more than {@link #TURN_DRIFT_IN} from the start, or turns {@link #TURN_OVERRUN_RAD} past the reference. Columns add
 * {@code rw, rwa, mw}: reference turn rate (rad/s), reference angular acceleration (rad/s²), and measured turn rate
 * (rad/s); rv and ra are 0 and mv is the forward drift. Result: RMS angular velocity error per pass, the lever, and
 * the turn's peak rate. No allocation in the loop.
 */
final class DriveFfCheck extends DriveTests.Proc {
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
    DriveProfile.Trapezoid prof;
    KineticMecanum mecanum;
    final double[] sva = new double[3];
    final DriveStat err = new DriveStat();
    final List<Object> results = new ArrayList<Object>();
    boolean lastY;
    // turn variant
    boolean turn;
    double leverIn, wmax, alphaMax, fenceRadiusIn, passTurn0;
    String liveKv, liveKa, liveKs;
    final DriveStat errW = new DriveStat();

    DriveFfCheck(DriveTests owner) {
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
        KineticProject project = DriveFollowTests.project(params);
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
        prof = new DriveProfile.Trapezoid(distanceIn, vmax, acc, dec);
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
        prof = new DriveProfile.Trapezoid(Math.PI, wmax, alphaMax, alphaMax);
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
            prof = new DriveProfile.Trapezoid(Math.PI, w, a, a);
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
