// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismTests.TRACK_GROW_S;
import static com.kinetic.tuning.MechanismTests.TRACK_OPPOSE_S;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * SETPOINT RUN: closed loop through a {@link KineticMechanismControl} with the live session gains (the
 * params' {@code gains} at the start, then every {@code testApply}), robot-timed: each of {@code setpoints} (units;
 * units/s for a flywheel or roller; or one {@code setpoint}) until at target, then {@code holdS} (default 1 s).
 * {@code tolerance} (units; default 1% of travel, or 5% of the speed). Tracking guard: stops when
 * |reference − measured| passes max(3 × the starting error, max(10% of the move, 3 × tolerance)) and keeps growing
 * for 0.5 s, or the measured velocity opposes the reference's for 0.3 s. aux1 = the setpoint index, aux2 = the
 * reference (raw ticks, or raw ticks/s). Result per setpoint: time to target, overshoot, and final error.
 */
final class MechanismSetpointRun extends MechanismProc {
    static final double MOVE_TIMEOUT_S = 5;
    double[] setpoints;
    double holdS = 1, tolerance;
    int idx = -1;
    KineticMechanismControl control;
    KineticGains gains;
    double moveStart, e0, overSince = Double.NaN, overErr, opposeSince = Double.NaN, lastRef = Double.NaN;
    double reachedAt = Double.NaN, overshoot, segmentT0;
    final List<Object> stats = new ArrayList<Object>();

    MechanismSetpointRun(MechanismTests o) {
        super(o, "SETPOINT_RUN");
    }

    @Override
    boolean reviewed() {
        return false; // a live-tuning run: the person edits the gains at the laptop between passes
    }

    @Override
    double defaultTimeoutS() {
        double per = (setpoints == null ? 1 : setpoints.length) * (holdS + 3);
        return Math.min(60, Math.max(TuneLimits.DEFAULT_TIME_CAP_S, per));
    }

    @Override
    void parse() {
        setpoints = DriveTests.nums(params, "setpoints", null);
        if (setpoints == null) {
            double s = num(params, "setpoint", Double.NaN);
            if (!finite(s)) throw new IllegalArgumentException("SETPOINT_RUN needs setpoint or setpoints.");
            setpoints = new double[] {s};
        }
        if (setpoints.length > 20) throw new IllegalArgumentException("At most 20 setpoints per run.");
        holdS = num(params, "holdS", 1);
        if (!(holdS >= 0.2) || holdS > 10) throw new IllegalArgumentException("holdS must be 0.2 to 10.");
        if (!finite(cfg.tpu)) {
            throw new IllegalArgumentException("SETPOINT_RUN needs ticksPerUnit to turn " + cfg.units
                    + " into encoder ticks.");
        }
        double tr = finite(cfg.travel) ? cfg.travel / cfg.tpu : Double.NaN;
        double defTol = cfg.spins() ? Double.NaN : finite(tr) ? 0.01 * tr : 1;
        tolerance = num(params, "tolerance", defTol);
        if (finite(tolerance) && !(tolerance > 0)) throw new IllegalArgumentException("tolerance must be above 0.");
        if (cfg.positional() && cfg.hasSoft) {
            for (double s : setpoints) {
                if (s * cfg.tpu < cfg.softMin - 1e-9 || s * cfg.tpu > cfg.softMax + 1e-9) {
                    throw new IllegalArgumentException("The setpoint " + s + " " + cfg.units + " is outside the "
                            + "soft limits.");
                }
            }
        }
    }

    @Override
    void begin() {
        gains = owner.sessionGains(cfg.name);
        synchronized (gains) {
            if (cfg.hasGains) {
                MechanismConfig c = cfg;
                gains.set(c.gains.kP(), c.gains.kI(), c.gains.kD(), c.gains.kS(), c.gains.kV(), c.gains.kA(),
                        c.gains.kG());
            }
            gains.gravity(cfg.gravity);
            double hu = cfg.horizontalUp(), upr = cfg.unitsPerRadian();
            if (finite(hu) && finite(upr)) gains.cosineZero(hu / cfg.tpu, upr);
        }
        control = new KineticMechanismControl(cfg.name, cfg.controlType).units(cfg.units).ticksPerUnit(cfg.tpu)
                .maxPower(cap).useGains(gains);
        if (finite(tolerance)) control.tolerance(tolerance);
        if (cfg.positional() && cfg.hasSoft) control.softLimits(lo / cfg.tpu, hi / cfg.tpu);
        if (cfg.positional() && cfg.maxVelocity > 0 && cfg.maxAcceleration > 0) {
            control.profile(cfg.maxVelocity, cfg.maxAcceleration);
        }
        next();
    }

    private void next() {
        idx++;
        if (idx >= setpoints.length) return;
        double sp = setpoints[idx];
        if (cfg.spins()) {
            control.velocity(sp);
            if (!finite(tolerance)) control.tolerance(Math.max(0.05 * Math.abs(sp), 1));
        } else {
            control.goTo(sp);
        }
        moveStart = cfg.spins() ? vel / cfg.tpu : pos / cfg.tpu;
        e0 = Double.NaN;
        overSince = Double.NaN;
        opposeSince = Double.NaN;
        lastRef = Double.NaN;
        reachedAt = Double.NaN;
        overshoot = 0;
        segmentT0 = t;
        enter(1 + idx);
    }

    private double tol() {
        return finite(tolerance) ? tolerance : Math.max(0.05 * Math.abs(setpoints[idx]), 1);
    }

    @Override
    int tick() {
        if (idx >= setpoints.length) return DONE;
        control.limitForward(sw && cfg.switchAtMax).limitReverse(sw && !cfg.switchAtMax);
        double p;
        synchronized (gains) {
            p = control.update(pos, vel, batt(), dt);
        }
        all(p);
        double sp = setpoints[idx];
        double ref = control.setpoint();
        double measured = cfg.spins() ? control.velocity() : control.position();
        aux2 = finite(ref) ? (cfg.spins() ? ref * cfg.tpu * sign : zero + ref * cfg.tpu * sign) : Double.NaN;
        double err = finite(ref) ? ref - measured : 0;
        if (!finite(e0)) e0 = Math.abs(err);
        double move = Math.abs(sp - moveStart);
        double tl = tol();
        boolean moving = Math.abs(sp - ref) > tl || Math.abs(err) > Math.max(3 * tl, 0.1 * move);
        motion = moving && cfg.positional();
        synchronized (gains) {
            holdVolts = cfg.gravityVolts(pos, gains.kG());
        }

        // tracking guard
        if (cfg.positional()) {
            double limit = Math.max(3 * e0, Math.max(0.1 * move, 3 * tl));
            if (Math.abs(err) > limit) {
                if (!finite(overSince)) {
                    overSince = t;
                    overErr = Math.abs(err);
                } else if (t - overSince >= TRACK_GROW_S && Math.abs(err) > overErr) {
                    return fail("The " + cfg.type + " is not following its setpoint: " + fmt(Math.abs(err), 2)
                            + " " + cfg.units + " behind and growing. Check the gains and the motor directions, and"
                            + " look for binding.");
                }
            } else {
                overSince = Double.NaN;
            }
        }
        double vRef = cfg.spins() ? sp : finite(lastRef) && dt > 0 ? (ref - lastRef) / dt : 0;
        lastRef = ref;
        double v = control.velocity();
        double noise = STALL_TPS / cfg.tpu;
        if (Math.abs(vRef) > noise && Math.abs(v) > noise && vRef * v < 0) {
            if (!finite(opposeSince)) opposeSince = t;
            if (t - opposeSince >= TRACK_OPPOSE_S) {
                return fail("The " + cfg.type + " moves the opposite way from its setpoint: check the motor"
                        + " directions and the encoder sign (run CHECKS).");
            }
        } else {
            opposeSince = Double.NaN;
        }

        // step stats
        // past the setpoint in the direction of the move (a spin-down to a lower speed overshoots below it)
        double over = sp >= moveStart ? measured - sp : sp - measured;
        if (over > overshoot) overshoot = over;
        boolean at = control.atTarget() || (Math.abs(sp - measured) <= tl && Math.abs(sp - ref) <= tl);
        if (at && !finite(reachedAt)) reachedAt = t;
        if ((finite(reachedAt) && t - reachedAt >= holdS) || t - segmentT0 >= MOVE_TIMEOUT_S + holdS) {
            stats.add(Json.obj("setpoint", sp, "start", moveStart, "timeToTargetS", d(finite(reachedAt)
                    ? reachedAt - segmentT0 : Double.NaN), "overshoot", overshoot, "finalError", sp - measured,
                    "reached", finite(reachedAt)));
            next();
            if (idx >= setpoints.length) return DONE;
        }
        return RUNNING;
    }

    @Override
    String phaseName() {
        return idx < setpoints.length ? "going to " + fmt(setpoints[idx], 2) + " " + cfg.units
                + (cfg.spins() ? "/s" : "") : "done";
    }

    @Override
    void addProgress(Map<String, Object> m) {
        if (control == null) return;
        m.put("setpoint", control.setpoint());
        m.put("measured", cfg.spins() ? control.velocity() : control.position());
        m.put("error", control.error());
        m.put("appliedVolts", control.appliedVolts());
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("units", cfg.units);
        r.put("steps", stats);
        if (gains != null) {
            synchronized (gains) {
                r.put("gains", Json.obj("kP", gains.kP(), "kI", gains.kI(), "kD", gains.kD(), "kS", gains.kS(),
                        "kV", gains.kV(), "kA", gains.kA(), "kG", gains.kG()));
            }
        }
    }
}
