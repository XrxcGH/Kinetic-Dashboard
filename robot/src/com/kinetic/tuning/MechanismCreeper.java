// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticGains;

import static com.kinetic.tuning.MechanismValues.clamp;
import static com.kinetic.tuning.MechanismValues.finite;

/**
 * Moves toward a target (up ticks) at about {@code speed} ticks/s by adjusting volts (no gains needed): HOLD PROBE's
 * moves between positions and the soft-limit check. Volts are capped at the power cap.
 *
 * <p>An arm's gravity volts change with the angle (kG times the cosine), faster than the speed loop follows: rising
 * toward vertical the volts that held it at the start push harder and harder, so a slow move speeds up (a simulated
 * 0.8 kg arm reached about eight times the soft-limit check's slow speed and coasted 15 ticks past the upper limit
 * once the guard cut the power; with the feedforward it arrives near the slow speed and stops within 2 ticks). With
 * {@link #followGravity} the volts also follow the cosine change each loop, so the speed loop only corrects for
 * friction. {@link #to} turns it off (HOLD PROBE's moves keep the plain speed loop).
 */
final class MechanismCreeper {
    final MechanismProc p;
    double target, tol, speed, volts;
    /** kG at horizontal for the cosine feedforward, or NaN for none; the cosine at the last loop. */
    double gravityKg = Double.NaN, lastCos = Double.NaN;

    MechanismCreeper(MechanismProc p) {
        this.p = p;
    }

    void to(double target, double tol, double speed) {
        this.target = target;
        this.tol = tol;
        this.speed = Math.max(speed, 1);
        gravityKg = Double.NaN;
        lastCos = Double.NaN;
    }

    /**
     * After {@link #to}: an arm (cosine gravity with a Horizontal mark) also changes its volts by
     * {@code kg} times the change in the cosine each loop. Anything else, or a {@code kg} that is not finite, keeps
     * the plain speed loop.
     */
    void followGravity(double kg) {
        gravityKg = p.cfg.gravity == KineticGains.Gravity.COSINE && finite(kg) && finite(cosAt(p.pos)) ? kg
                : Double.NaN;
        lastCos = Double.NaN;
    }

    /** The cosine of the arm angle at {@code pos} (up ticks), or NaN without a Horizontal mark. */
    double cosAt(double pos) {
        double h = p.cfg.horizontalUp(), tpr = p.cfg.ticksPerRadian();
        if (!finite(h) || !finite(tpr) || tpr == 0 || !finite(pos)) return Double.NaN;
        return Math.cos((pos - h) / tpr);
    }

    /** One loop: sets every motor; true when within tolerance (volts then hold where they are). */
    boolean tick() {
        if (finite(gravityKg)) {
            double c = cosAt(p.pos);
            if (finite(c) && finite(lastCos)) volts += gravityKg * (c - lastCos);
            lastCos = c;
        }
        double err = target - p.pos;
        if (Math.abs(err) <= tol) {
            p.all(p.pw(volts));
            return true;
        }
        double vDes = Math.signum(err) * Math.min(speed, Math.max(speed * 0.25, Math.abs(err) * 2));
        double k = 3.0 / speed; // about 3 V/s of change when the speed is off by the full speed
        volts += clamp(k * (vDes - p.vel), -4, 4) * p.dt;
        double cv = p.capVolts();
        volts = clamp(volts, -cv, cv);
        p.all(p.pw(volts));
        return false;
    }
}
