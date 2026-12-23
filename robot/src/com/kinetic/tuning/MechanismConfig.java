// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.GAIN_IDS;
import static com.kinetic.tuning.MechanismTests.MAX_MOTORS;
import static com.kinetic.tuning.MechanismTests.SOFT_INSET_FRAC;
import static com.kinetic.tuning.MechanismValues.bool;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.num;
import static com.kinetic.tuning.MechanismValues.str;

/** One test's parsed params (the keys are in {@link MechanismTests}). Positions in up ticks unless named raw. */
final class MechanismConfig {
    Map<String, Object> params = Collections.emptyMap();
    String type;
    String name = "Mechanism";
    KineticMechanismControl.Type controlType;
    KineticGains.Gravity gravity = KineticGains.Gravity.NONE;
    String[] motors = new String[0];
    boolean[] reversed = new boolean[0];
    boolean[] follower = new boolean[0];
    int encoder;
    String limitSwitch;
    boolean switchAtMax;
    String units = "ticks";
    double tpu = Double.NaN;
    boolean calibrated;
    double zero = Double.NaN, top = Double.NaN, sign = 1, horizontal = Double.NaN, travel = Double.NaN;
    boolean hasSoft, softFromCalibration;
    double softMin = Double.NaN, softMax = Double.NaN;
    Map<String, Object> limits = Collections.emptyMap();
    double timeoutS = Double.NaN;
    final KineticGains gains = new KineticGains();
    boolean hasGains;
    double maxVelocity = Double.NaN, maxAcceleration = Double.NaN;
    String homing;
    String servo;
    double servoMin = Double.NaN, servoMax = Double.NaN;
    String applies = "immediate";
    /**
     * BURST's feeder ({@code params.feeder}): a motor (the last channel) or a servo, else (none, or kind hand) by hand.
     */
    String feederMotor, feederServo;
    boolean feederReversed;
    /** {@code params.bangBang} (or {@code gains.bangBang}): the team's flywheel runs bang-bang control. */
    boolean bangBang;
    /** {@code params.onBlocks}: the student confirmed "on blocks or into a net" (MAX SPEED, BURST). */
    boolean onBlocks;
    /** True when {@code limits.powerCap} was given (the mentor setting raises it). */
    boolean capGiven;
    /** Set by BURST before binding: only BURST opens the feeder. */
    boolean useFeeder;

    /**
     * The devices to bind: the mechanism's motors, then (BURST only, {@link #useFeeder}) the feeder motor as the
     * last channel and the feeder servo.
     */
    MechanismTests.Channels channels() {
        if (!useFeeder || feederMotor == null) {
            return new MechanismTests.Channels(motors.clone(), reversed.clone(), follower.clone(), encoder, limitSwitch, -1,
                    useFeeder ? feederServo : null);
        }
        int k = motors.length;
        String[] m = Arrays.copyOf(motors, k + 1);
        boolean[] r = Arrays.copyOf(reversed, k + 1);
        boolean[] f = Arrays.copyOf(follower, k + 1);
        m[k] = feederMotor;
        r[k] = feederReversed;
        return new MechanismTests.Channels(m, r, f, encoder, limitSwitch, k, feederServo);
    }

    boolean spins() {
        return "flywheel".equals(type) || "roller".equals(type);
    }

    boolean positional() {
        return "lift".equals(type) || "arm".equals(type) || "turret".equals(type);
    }

    boolean hasMotors() {
        return motors.length > 0;
    }

    /** Mechanism units per radian (deg, rev), or NaN when the units are not an angle. */
    double unitsPerRadian() {
        if ("deg".equals(units)) return 180 / Math.PI;
        if ("rev".equals(units)) return 1 / (2 * Math.PI);
        return Double.NaN;
    }

    /** Ticks per radian of an arm, or NaN. */
    double ticksPerRadian() {
        return tpu * unitsPerRadian();
    }

    /** Horizontal in up ticks, or NaN. */
    double horizontalUp() {
        return calibrated && finite(horizontal) ? (horizontal - zero) * sign : Double.NaN;
    }

    /** Gravity volts at {@code pos} (up ticks) from the params' kG, or 0 when unknown. */
    double gravityVolts(double pos) {
        return gravityVolts(pos, gains.kG());
    }

    /** Gravity volts at {@code pos} (up ticks) for this {@code kg}. */
    double gravityVolts(double pos, double kg) {
        if (gravity == KineticGains.Gravity.NONE) return 0;
        if (gravity == KineticGains.Gravity.STATIC) return kg;
        double h = horizontalUp(), tpr = ticksPerRadian();
        if (!finite(h) || !finite(tpr) || tpr == 0 || !finite(pos)) return kg;
        return kg * Math.cos((pos - h) / tpr);
    }

    static MechanismConfig parse(Map<String, Object> p) {
        MechanismConfig c = new MechanismConfig();
        c.params = p == null ? Collections.<String, Object>emptyMap() : p;
        String type = str(c.params, "type", null);
        type = type == null ? null : type.trim().toLowerCase(Locale.ROOT);
        if (type == null || !Arrays.asList("lift", "arm", "turret", "flywheel", "roller", "servo").contains(type)) {
            throw new IllegalArgumentException("params.type must name the mechanism type: lift, arm, turret, "
                    + "flywheel, roller, or servo.");
        }
        c.type = type;
        if (!"servo".equals(type)) c.controlType = KineticMechanismControl.Type.valueOf(type.toUpperCase(Locale.ROOT));
        String name = str(c.params, "name", null);
        if (name != null && !name.trim().isEmpty()) c.name = name.trim();

        // motors
        Object mo = c.params.get("motors");
        List<String> names = new ArrayList<String>();
        List<Boolean> rev = new ArrayList<Boolean>(), fol = new ArrayList<Boolean>();
        int enc = -1;
        if (mo instanceof List) {
            for (Object e : (List<?>) mo) {
                Map<String, Object> m = e instanceof Map ? DriveTests.obj(Json.obj("m", e), "m")
                        : Json.obj("name", e instanceof String ? e : null);
                String n = str(m, "name", null);
                if (n == null || n.trim().isEmpty()) {
                    throw new IllegalArgumentException("Every motor in params.motors needs a name.");
                }
                n = n.trim();
                if (names.contains(n)) throw new IllegalArgumentException("The motor " + n + " is listed twice.");
                String dir = str(m, "direction", "FORWARD");
                if (!"FORWARD".equals(dir) && !"REVERSE".equals(dir)) {
                    throw new IllegalArgumentException("The direction of " + n + " must be FORWARD or REVERSE.");
                }
                if (bool(m, "encoder", false) && enc < 0) enc = names.size();
                names.add(n);
                rev.add("REVERSE".equals(dir));
                fol.add(bool(m, "follower", false));
            }
        } else if (mo != null) {
            throw new IllegalArgumentException("params.motors must be a list of motors.");
        }
        if (names.size() > MAX_MOTORS) {
            throw new IllegalArgumentException("A mechanism test drives at most " + MAX_MOTORS + " motors.");
        }
        if (!"servo".equals(type) && names.isEmpty()) {
            throw new IllegalArgumentException("A " + type + " test needs at least one motor in params.motors.");
        }
        c.motors = names.toArray(new String[0]);
        c.reversed = new boolean[names.size()];
        c.follower = new boolean[names.size()];
        int leader = -1;
        for (int i = 0; i < names.size(); i++) {
            c.reversed[i] = rev.get(i);
            c.follower[i] = fol.get(i);
            if (!c.follower[i] && leader < 0) leader = i;
        }
        c.encoder = enc >= 0 ? enc : Math.max(leader, 0);

        // gravity
        String grav = str(c.params, "gravity", str(DriveTests.obj(c.params, "gains"), "gravity", null));
        if (grav == null) {
            c.gravity = "lift".equals(type) ? KineticGains.Gravity.STATIC
                    : "arm".equals(type) ? KineticGains.Gravity.COSINE : KineticGains.Gravity.NONE;
        } else {
            try {
                c.gravity = KineticGains.Gravity.valueOf(grav.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException("params.gravity must be NONE, STATIC, or COSINE.");
            }
        }

        // limit switch
        String sw = str(c.params, "limitSwitch", null);
        c.limitSwitch = sw == null || sw.trim().isEmpty() ? null : sw.trim();
        c.switchAtMax = "max".equals(str(c.params, "limitSwitchEnd", "min"));

        // units and calibration
        String u = str(c.params, "units", "ticks");
        c.units = u == null || u.trim().isEmpty() ? "ticks" : u.trim();
        double tpu = num(c.params, "ticksPerUnit", Double.NaN);
        c.tpu = "ticks".equals(c.units) ? 1 : tpu > 0 ? tpu : Double.NaN;
        Map<String, Object> cal = DriveTests.obj(c.params, "calibration");
        double z = num(cal, "zeroTicks", Double.NaN), t = num(cal, "topTicks", Double.NaN);
        double es = num(cal, "encoderSign", Double.NaN);
        if (finite(z) && finite(t)) {
            c.calibrated = true;
            c.zero = z;
            c.top = t;
            c.sign = finite(es) && es != 0 ? Math.signum(es) : t >= z ? 1 : -1;
            c.travel = (t - z) * c.sign;
            if (!(c.travel > 0)) {
                throw new IllegalArgumentException("The calibration's Top must be past Zero in the direction of "
                        + "encoderSign: mark Zero and Top again.");
            }
            c.horizontal = num(cal, "horizontalTicks", Double.NaN);
        } else if (finite(es) && es != 0) {
            c.sign = Math.signum(es);
        }

        // limits
        c.limits = DriveTests.obj(c.params, "limits");
        TuneLimits.powerCap(c.limits, TuneLimits.DEFAULT_POWER_CAP); // throws for a bad cap
        c.timeoutS = num(c.limits, "timeoutS", Double.NaN);
        double lo = num(c.limits, "min", Double.NaN), hi = num(c.limits, "max", Double.NaN);
        if (c.positional() && (finite(lo) || finite(hi))) {
            if (!finite(lo) || !finite(hi)) {
                throw new IllegalArgumentException("Soft limits need both limits.min and limits.max.");
            }
            if (!c.calibrated) {
                throw new IllegalArgumentException("Calibrate first: soft limits are measured from Zero.");
            }
            if (!finite(c.tpu)) {
                throw new IllegalArgumentException("Soft limits need ticksPerUnit to turn " + c.units
                        + " into encoder ticks.");
            }
            if (!(lo < hi)) throw new IllegalArgumentException("limits.min must be below limits.max.");
            c.hasSoft = true;
            c.softMin = lo * c.tpu;
            c.softMax = hi * c.tpu;
        } else if (c.positional() && c.calibrated) {
            c.hasSoft = true;
            c.softFromCalibration = true;
            c.softMin = SOFT_INSET_FRAC * c.travel;
            c.softMax = (1 - SOFT_INSET_FRAC) * c.travel;
        }

        // gains and profile
        Map<String, Object> g = DriveTests.obj(c.params, "gains");
        double kg = num(g, "kG", num(g, "kCos", 0));
        c.gains.set(num(g, "kP", 0), num(g, "kI", 0), num(g, "kD", 0), num(g, "kS", 0), num(g, "kV", 0),
                num(g, "kA", 0), kg);
        c.gains.gravity(c.gravity);
        for (String k : GAIN_IDS) {
            if (num(g, k, 0) != 0) c.hasGains = true;
        }
        double hu = c.horizontalUp(), upr = c.unitsPerRadian();
        if (c.gravity == KineticGains.Gravity.COSINE && finite(hu) && finite(upr) && finite(c.tpu)) {
            c.gains.cosineZero(hu / c.tpu, upr);
        }
        Map<String, Object> prof = DriveTests.obj(c.params, "profile");
        c.maxVelocity = num(prof, "maxVelocity", Double.NaN);
        c.maxAcceleration = num(prof, "maxAcceleration", Double.NaN);

        // homing, servo, applies
        String h = str(c.params, "homing", null);
        c.homing = "limitSwitch".equals(h) || "stall".equals(h) || "zeroHere".equals(h) ? h : null;
        c.servo = str(c.params, "servo", null);
        Map<String, Object> sr = DriveTests.obj(c.params, "servoRange");
        c.servoMin = num(sr, "min", Double.NaN);
        c.servoMax = num(sr, "max", Double.NaN);
        String a = str(c.params, "applies", "immediate");
        if (!"immediate".equals(a) && !"nextInit".equals(a)) {
            throw new IllegalArgumentException("params.applies must be immediate or nextInit for a mechanism.");
        }
        c.applies = a;

        // feeder, bang-bang, on blocks, and the mentor's power cap
        c.capGiven = c.limits.get("powerCap") instanceof Number;
        c.bangBang = bool(c.params, "bangBang", bool(g, "bangBang", false));
        c.onBlocks = bool(c.params, "onBlocks", false);
        Map<String, Object> fd = DriveTests.obj(c.params, "feeder");
        String fk = fd.isEmpty() ? "hand" : str(fd, "kind", "motor");
        if (!"hand".equals(fk)) {
            String fn = str(fd, "name", null);
            fn = fn == null ? null : fn.trim();
            if (fn == null || fn.isEmpty()) throw new IllegalArgumentException("params.feeder needs the device's name.");
            if ("motor".equals(fk)) {
                if (names.contains(fn)) {
                    throw new IllegalArgumentException("The feeder " + fn + " is also one of the mechanism's motors.");
                }
                String fdir = str(fd, "direction", "FORWARD");
                if (!"FORWARD".equals(fdir) && !"REVERSE".equals(fdir)) {
                    throw new IllegalArgumentException("The feeder's direction must be FORWARD or REVERSE.");
                }
                c.feederMotor = fn;
                c.feederReversed = "REVERSE".equals(fdir);
            } else if ("servo".equals(fk)) {
                c.feederServo = fn;
            } else {
                throw new IllegalArgumentException("params.feeder.kind must be motor, servo, or hand.");
            }
        }
        return c;
    }
}
