package com.kinetic.testkit;

/**
 * An opt-in fuse (or breaker) gauge for simulated motors: it sums the heating of the current above a rated current,
 * {@code heat += (I² - rated²) · dt} (never below zero, so it cools while the current is under the rating), and trips
 * once the heat reaches {@link #tripAmpSquaredSeconds}. Attach one to one or more motors with
 * {@link KineticSimHardware#fuse}; it sees their summed current, and while it is tripped those motors get no power until
 * {@link #reset()}. With none attached, nothing ever cuts a motor's power.
 *
 * <p>This is an estimate, not a fuse datasheet curve: a real fuse's trip time also depends on its temperature and the
 * ambient. There are no default ratings: the caller supplies both numbers (from a datasheet, or as a labeled estimate).
 * Java 8, SDK-free, not thread-safe.
 */
public final class FuseGauge {
    private final double ratedA, tripA2s;
    private double heat, peakA;
    private boolean tripped;

    /**
     * {@code ratedA}: the current the fuse carries forever (amps, more than zero). {@code tripAmpSquaredSeconds}: the
     * heat above the rating that trips it (A²·s, more than zero).
     */
    public FuseGauge(double ratedA, double tripAmpSquaredSeconds) {
        if (!(ratedA > 0) || Double.isInfinite(ratedA)) {
            throw new IllegalArgumentException("The fuse's rated current must be more than zero amps, got " + ratedA + ".");
        }
        if (!(tripAmpSquaredSeconds > 0) || Double.isInfinite(tripAmpSquaredSeconds)) {
            throw new IllegalArgumentException("The fuse's trip heat must be more than zero A²·s, got "
                    + tripAmpSquaredSeconds + ".");
        }
        this.ratedA = ratedA;
        this.tripA2s = tripAmpSquaredSeconds;
    }

    public double ratedA() {
        return ratedA;
    }

    public double tripAmpSquaredSeconds() {
        return tripA2s;
    }

    /**
     * Adds {@code dtS} seconds at {@code amps} (the sign is ignored; NaN counts as 0). Returns true while tripped. Once
     * tripped it stays tripped (the heat keeps its value) until {@link #reset()}.
     */
    public boolean add(double amps, double dtS) {
        if (tripped) return true;
        double a = Double.isNaN(amps) ? 0 : Math.abs(amps);
        double dt = Double.isNaN(dtS) ? 0 : Math.max(0, dtS);
        if (a > peakA) peakA = a;
        heat = Math.max(0, heat + (a * a - ratedA * ratedA) * dt);
        if (heat >= tripA2s) tripped = true;
        return tripped;
    }

    /** True once the heat reached the trip value (until {@link #reset()}). */
    public boolean tripped() {
        return tripped;
    }

    /** The heat above the rating so far (A²·s). */
    public double heat() {
        return heat;
    }

    /** The heat as a fraction of the trip value (0 = cool, 1 = tripped). */
    public double fraction() {
        return Math.min(1, heat / tripA2s);
    }

    /** The highest current seen since the last {@link #reset()} (A). */
    public double peakA() {
        return peakA;
    }

    /** Cools the fuse and closes it again (a new fuse, or a breaker reset). */
    public void reset() {
        heat = 0;
        peakA = 0;
        tripped = false;
    }
}
