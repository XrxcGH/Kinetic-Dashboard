package com.kinetic.testkit;

/**
 * An opt-in limit on the duty cycle (power, -1 to 1) a simulated motor gets: a largest duty ({@link #maxDuty}) and a
 * largest change per second ({@link #slewPerSecond}), as a power cap or a ramp in team code or a motor controller would
 * apply. Attach one to a motor with {@link KineticSimHardware#dutyClamp}; with none attached, or with
 * {@link #off()}, the motor gets exactly the power team code set.
 *
 * <p>There are no default limits: every number is the caller's (a team's own cap, or an estimate the test labels as
 * one). Stateful (the slew limit remembers the last output); Java 8, SDK-free, not thread-safe.
 */
public final class DutyClamp {
    private double maxDuty = 1;
    private double slewPerS = Double.POSITIVE_INFINITY;
    private double last;

    /** A clamp that changes nothing until {@link #maxDuty} or {@link #slewPerSecond} is set. */
    public DutyClamp() {
    }

    /** A clamp that changes nothing (the same as {@code new DutyClamp()}). */
    public static DutyClamp off() {
        return new DutyClamp();
    }

    /** The largest duty either way, more than 0 and at most 1 (1 = no cap). */
    public DutyClamp maxDuty(double duty) {
        if (!(duty > 0) || duty > 1) {
            throw new IllegalArgumentException("The largest duty must be more than 0 and at most 1, got " + duty + ".");
        }
        maxDuty = duty;
        return this;
    }

    /** The largest change in duty per second, more than 0 (infinity = no ramp). */
    public DutyClamp slewPerSecond(double dutyPerS) {
        if (!(dutyPerS > 0)) {
            throw new IllegalArgumentException("The largest duty change per second must be more than 0, got "
                    + dutyPerS + ".");
        }
        slewPerS = dutyPerS;
        return this;
    }

    public double maxDuty() {
        return maxDuty;
    }

    public double slewPerSecond() {
        return slewPerS;
    }

    /** True when the clamp changes nothing (no cap and no ramp). */
    public boolean isOff() {
        return maxDuty == 1 && slewPerS == Double.POSITIVE_INFINITY;
    }

    /**
     * The duty to apply for {@code duty} asked, {@code dtS} seconds after the last call: capped to {@link #maxDuty},
     * then moved from the last output by at most {@link #slewPerSecond} times {@code dtS}. With the clamp off it returns
     * {@code duty} unchanged (NaN included; the motor treats NaN as 0).
     */
    public double apply(double duty, double dtS) {
        if (isOff()) {
            last = Double.isNaN(duty) ? 0 : duty;
            return duty;
        }
        double d = Double.isNaN(duty) ? 0 : Math.max(-maxDuty, Math.min(maxDuty, duty));
        if (slewPerS != Double.POSITIVE_INFINITY) {
            double step = slewPerS * Math.max(0, dtS);
            d = Math.max(last - step, Math.min(last + step, d));
        }
        last = d;
        return d;
    }

    /** The last duty {@link #apply} returned. */
    public double last() {
        return last;
    }

    /** Forgets the last output (the ramp starts from 0 again). */
    public void reset() {
        last = 0;
    }
}
