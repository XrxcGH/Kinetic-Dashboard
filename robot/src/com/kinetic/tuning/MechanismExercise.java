// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.MechanismTests.LONGEST_DEFAULT_TIMEOUT_S;
import static com.kinetic.tuning.MechanismTests.SPIN_DOWN_S;
import static com.kinetic.tuning.MechanismTests.STALL_TPS;
import static com.kinetic.tuning.MechanismValues.d;
import static com.kinetic.tuning.MechanismValues.finite;
import static com.kinetic.tuning.MechanismValues.fmt;
import static com.kinetic.tuning.MechanismValues.num;

/**
 * EXERCISE (flywheel): the scripted pattern, robot-timed, with the live session gains: the target
 * ramps from 0 to the top speed over {@code rampS} (default 2 s), the wheel coasts at zero power for {@code coastS}
 * (default 1.5 s), the target ramps down from where the coast left it to 0, then steps among the three
 * {@code speeds} (units/s; or 60%, 80%, and 100% of {@code setpoint}) in the order low, mid, high, low, high, mid,
 * low, each held {@code holdS} (default 1.5 s), then a spin-down. Every step has stats (time to target within 5%,
 * overshoot, and final error). aux1 = the phase (4 + the step index during the steps), aux2 = the reference (raw
 * ticks/s).
 */
final class MechanismExercise extends MechanismSpinProc {
    static final int RAMP_UP = 1, COAST = 2, RAMP_DOWN = 3, STEP0 = 4, SPIN_DOWN = 20;
    /** The steps, as indexes into the sorted speeds: every move between two of the three speeds. */
    static final int[] ORDER = {0, 1, 2, 0, 2, 1, 0};
    double[] speeds;
    double rampS, coastS, holdS, downFrom, downS, moveStart, reachedAt = Double.NaN, overshoot;
    int step = -1;
    final List<Object> stats = new ArrayList<Object>();

    MechanismExercise(MechanismTests o) {
        super(o, "EXERCISE");
    }

    @Override
    boolean flywheelOnly() {
        return true;
    }

    @Override
    void parse() {
        speeds = DriveTests.nums(params, "speeds", null);
        if (speeds == null) {
            double sp = num(params, "setpoint", Double.NaN);
            if (!(sp > 0) || !finite(sp)) {
                throw new IllegalArgumentException("Exercise needs speeds (three speeds in " + cfg.units
                        + " per second) or setpoint.");
            }
            speeds = new double[] {0.6 * sp, 0.8 * sp, sp};
        }
        if (speeds.length != 3) throw new IllegalArgumentException("Exercise needs exactly three speeds.");
        for (double s : speeds) {
            if (!(s > 0) || !finite(s)) throw new IllegalArgumentException("Every Exercise speed must be above 0.");
        }
        speeds = speeds.clone();
        Arrays.sort(speeds);
        rampS = num(params, "rampS", 2);
        if (!(rampS >= 0.5) || rampS > 10) throw new IllegalArgumentException("rampS must be 0.5 to 10.");
        coastS = num(params, "coastS", 1.5);
        if (!(coastS >= 0.5) || coastS > 5) throw new IllegalArgumentException("coastS must be 0.5 to 5.");
        holdS = num(params, "holdS", 1.5);
        if (!(holdS >= 0.5) || holdS > 5) throw new IllegalArgumentException("holdS must be 0.5 to 5.");
        requireGains();
    }

    @Override
    double defaultTimeoutS() {
        return Math.min(LONGEST_DEFAULT_TIMEOUT_S, 2 * rampS + coastS + ORDER.length * holdS + SPIN_DOWN_S + 2);
    }

    @Override
    void begin() {
        buildControl();
        enter(RAMP_UP);
    }

    private double top() {
        return speeds[2];
    }

    private void nextStep() {
        step++;
        if (step >= ORDER.length) {
            Arrays.fill(cmd, 0);
            beginSpinDown(SPIN_DOWN);
            return;
        }
        moveStart = units(vel);
        reachedAt = Double.NaN;
        overshoot = 0;
        enter(STEP0 + step);
    }

    @Override
    int tick() {
        if (phase == RAMP_UP) {
            double ref = top() * Math.min(1, inPhase() / rampS);
            all(hold(ref));
            aux2 = rawRef(ref);
            motion = inPhase() > 0.5;
            peak = Math.max(peak, vel);
            if (inPhase() >= rampS) enter(COAST);
            return RUNNING;
        }
        if (phase == COAST) {
            aux2 = 0;
            if (inPhase() >= coastS) {
                downFrom = Math.max(0, units(vel));
                downS = Math.max(0.3, rampS * Math.min(1, downFrom / top()));
                enter(RAMP_DOWN);
            }
            return RUNNING;
        }
        if (phase == RAMP_DOWN) {
            double ref = downFrom * Math.max(0, 1 - inPhase() / downS);
            all(hold(ref));
            aux2 = rawRef(ref);
            if (inPhase() >= downS) nextStep();
            return RUNNING;
        }
        if (phase == SPIN_DOWN) return spinDownTick();
        double sp = speeds[ORDER[step]];
        all(hold(sp));
        aux2 = rawRef(sp);
        motion = true;
        peak = Math.max(peak, vel);
        double measured = units(vel);
        double over = sp >= moveStart ? measured - sp : sp - measured;
        if (over > overshoot) overshoot = over;
        double tol = Math.max(0.05 * sp, units(STALL_TPS));
        if (Math.abs(measured - sp) <= tol && !finite(reachedAt)) reachedAt = inPhase();
        if (inPhase() >= holdS) {
            stats.add(Json.obj("setpoint", sp, "start", moveStart, "timeToTargetS", d(reachedAt), "overshoot",
                    overshoot, "finalError", sp - measured, "reached", finite(reachedAt)));
            nextStep();
        }
        return RUNNING;
    }

    @Override
    int onTimeout() {
        return phase == SPIN_DOWN ? DONE : super.onTimeout();
    }

    @Override
    String phaseName() {
        if (phase == RAMP_UP) return "ramping up";
        if (phase == COAST) return "coasting";
        if (phase == RAMP_DOWN) return "ramping down";
        if (phase == SPIN_DOWN) return "coasting down";
        return "holding " + fmt(speeds[ORDER[Math.max(0, step)]], 0) + " " + cfg.units + "/s";
    }

    @Override
    void addProgress(Map<String, Object> m) {
        if (control == null) return;
        m.put("setpoint", control.setpoint());
        m.put("measured", control.velocity());
    }

    @Override
    void addResult(Map<String, Object> r) {
        r.put("units", cfg.units);
        r.put("speeds", Arrays.asList(speeds[0], speeds[1], speeds[2]));
        r.put("rampS", rampS);
        r.put("coastS", coastS);
        r.put("holdS", holdS);
        r.put("steps", stats);
        putGains(r);
    }
}
