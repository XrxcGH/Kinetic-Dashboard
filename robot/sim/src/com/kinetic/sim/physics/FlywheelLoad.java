// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import java.util.ArrayDeque;

/**
 * Game pieces taking energy from a flywheel (MECHANISM-TOOLS-SPEC §5.1 {@code FlywheelLoad}, plan item 10 S20): each ball
 * fed into the wheel is one energy and momentum exchange, so a BURST shows real speed dips and the wheel's recovery
 * depends on the motor, the gains, and the battery.
 *
 * <p><b>The exchange.</b> A ball of mass {@code m} enters at the feed-in speed {@code v0} and leaves at the contact speed
 * {@code v = s·r·ωf}, where {@code r} is the wheel radius, {@code s} the surface-speed ratio (0.5 for one wheel and a
 * hood, where the ball rolls on the hood; up to 1 for two wheels), and {@code ωf} the wheel speed after the shot. The
 * ball gains {@code η} times the energy the wheel gives up, {@code ½m(v² − v0²) = η·½J(ω0² − ωf²)}, so
 * <pre>
 *   ωf = sqrt((η·J·ω0² + m·v0²) / (η·J + m·s²·r²))
 * </pre>
 * and the wheel loses the angular momentum {@code J·(ω0 − ωf)}. The efficiency {@code η} is at most
 * {@link #MAX_EFFICIENCY} (0.5): a ball brought up to the contact speed from rest by friction loses as much energy as it
 * gains, the result FRC 199 showed and the FRC 449 whitepaper builds on for single and double flywheels. A faster
 * feed-in speed needs less energy, so the dip is smaller. A ball never speeds the wheel up ({@code ωf ≤ ω0}): one fed
 * at or above the contact speed passes at its feed-in speed and exchanges nothing.
 *
 * <p><b>In the plant</b> ({@link Plant}): each fed ball waits until the previous one has left, then takes the momentum
 * above out of the wheel as a constant torque over {@link #contactS()} (the time the ball touches the wheel), while the
 * motor keeps driving. The exit speed is the exchange's, from the wheel speed when the ball touched it. Launched balls
 * queue for {@link #poll()} (the simulator publishes their exit speed and decides hit or miss).
 *
 * <p><b>Faults.</b> {@code feedJam} ({@link SimFaults#FEED_JAM}) on the plant's fault switches: the first ball fed
 * after the jam starts goes in, every later one stays in the feeder (counted by {@link #jammed()}) until the fault is
 * turned off, so encoder dips count fewer balls than the feeder pushed.
 *
 * <p>Defaults are estimates for a generic FTC shooter (no team's robot); {@link #BALL_MASS_KG} needs checking against
 * the season's game piece. Java 8, SDK-free; not thread-safe (the physics thread, or the caller's physics lock).
 */
public final class FlywheelLoad {
    /** The largest efficiency allowed: half the energy the wheel gives up reaches the ball (FRC 199, FRC 449). */
    public static final double MAX_EFFICIENCY = 0.5;
    /** Default efficiency: below the ideal 0.5 for slip and compression losses. An estimate. */
    public static final double DEFAULT_EFFICIENCY = 0.4;
    /**
     * Default game-piece mass (kg). VERIFY: game manuals do not list game-piece mass; this is an estimate for a light
     * foam or plastic ball about 5 in across. Weigh the season's game piece and pass its mass to the constructor.
     */
    public static final double BALL_MASS_KG = 0.075;
    /** Default wheel radius (m): a 96 mm wheel. An estimate. */
    public static final double DEFAULT_WHEEL_RADIUS_M = 0.048;
    /** Surface-speed ratio of one wheel and a hood: the ball rolls on the hood and leaves at half the wheel's speed. */
    public static final double HOODED_RATIO = 0.5;
    /** Default time a ball touches the wheel (s). An estimate. */
    public static final double DEFAULT_CONTACT_S = 0.03;
    /** Launched balls kept for {@link #poll()} (older ones are dropped when nobody reads them). */
    public static final int MAX_QUEUED = 64;
    /** Balls fed but not yet launched, at most (the feeder holds no more). */
    public static final int MAX_WAITING = 32;

    /** One launched ball. Speeds are positive; wheel speeds in rad/s at the wheel shaft. */
    public static final class Shot {
        /** Wheel speed when the ball touched it, and after the exchange (rad/s, the wheel's sign). */
        public final double entryRadS, exitRadS;
        /** The ball's exit speed (m/s). */
        public final double exitSpeedMps;
        /** Energy the wheel gave up and energy the ball gained (J). */
        public final double wheelEnergyJ, ballEnergyJ;
        /** Angular momentum taken out of the wheel (N·m·s). */
        public final double impulseNms;
        /** The number of this ball since the load was made (1 for the first). */
        public final int index;

        Shot(double entryRadS, double exitRadS, double exitSpeedMps, double wheelEnergyJ, double ballEnergyJ,
                double impulseNms, int index) {
            this.entryRadS = entryRadS;
            this.exitRadS = exitRadS;
            this.exitSpeedMps = exitSpeedMps;
            this.wheelEnergyJ = wheelEnergyJ;
            this.ballEnergyJ = ballEnergyJ;
            this.impulseNms = impulseNms;
            this.index = index;
        }

        /** The speed lost to this ball as a fraction of the entry speed (0 when the wheel was stopped). */
        public double dropFraction() {
            double w0 = Math.abs(entryRadS);
            return w0 > 0 ? (w0 - Math.abs(exitRadS)) / w0 : 0;
        }

        @Override
        public String toString() {
            return "Shot " + index + ": " + entryRadS + " -> " + exitRadS + " rad/s, exit " + exitSpeedMps + " m/s";
        }
    }

    private final double massKg, wheelRadiusM, surfaceRatio, efficiency, feedInMps, contactS;
    private SimpleMotorPlant plant;
    private int fed, launched, jammed, waiting;
    private boolean jamPassed;
    private long contactEndNanos = -1;
    private double contactTorque;
    private Shot last;
    private final ArrayDeque<Shot> queue = new ArrayDeque<Shot>();

    /** The defaults: {@link #BALL_MASS_KG}, a 96 mm wheel with a hood, efficiency 0.4, fed from rest. */
    public FlywheelLoad() {
        this(BALL_MASS_KG, DEFAULT_WHEEL_RADIUS_M, HOODED_RATIO, DEFAULT_EFFICIENCY, 0, DEFAULT_CONTACT_S);
    }

    /**
     * {@code massKg}: the ball's mass (more than zero). {@code wheelRadiusM}: the wheel radius (more than zero).
     * {@code surfaceRatio}: exit speed over wheel surface speed (more than zero, at most 1). {@code efficiency}: the
     * part of the wheel's lost energy the ball gains (more than zero, at most {@link #MAX_EFFICIENCY}).
     * {@code feedInMps}: the speed the feeder gives the ball along the shot (zero or more). {@code contactS}: how long the
     * ball touches the wheel (more than zero, at most 0.5 s).
     */
    public FlywheelLoad(double massKg, double wheelRadiusM, double surfaceRatio, double efficiency, double feedInMps,
            double contactS) {
        this.massKg = positive(massKg, "game piece's mass", "kg");
        this.wheelRadiusM = positive(wheelRadiusM, "flywheel's radius", "m");
        if (!(surfaceRatio > 0) || surfaceRatio > 1) {
            throw new IllegalArgumentException("The exit speed ratio must be more than 0 and at most 1, got "
                    + surfaceRatio + ".");
        }
        this.surfaceRatio = surfaceRatio;
        if (!(efficiency > 0) || efficiency > MAX_EFFICIENCY) {
            throw new IllegalArgumentException("The shot efficiency must be more than 0 and at most " + MAX_EFFICIENCY
                    + " (a ball brought up to speed by friction keeps at most half the energy), got " + efficiency + ".");
        }
        this.efficiency = efficiency;
        if (!(feedInMps >= 0) || Double.isInfinite(feedInMps)) {
            throw new IllegalArgumentException("The feed-in speed must be zero or more, got " + feedInMps + " m/s.");
        }
        this.feedInMps = feedInMps;
        if (!(contactS > 0) || contactS > 0.5) {
            throw new IllegalArgumentException("The contact time must be more than 0 and at most 0.5 s, got " + contactS
                    + " s.");
        }
        this.contactS = contactS;
    }

    private static double positive(double v, String what, String unit) {
        if (!(v > 0) || Double.isInfinite(v)) {
            throw new IllegalArgumentException("The " + what + " must be more than zero, got " + v + " " + unit + ".");
        }
        return v;
    }

    public double massKg() {
        return massKg;
    }

    public double wheelRadiusM() {
        return wheelRadiusM;
    }

    public double surfaceRatio() {
        return surfaceRatio;
    }

    public double efficiency() {
        return efficiency;
    }

    public double feedInMps() {
        return feedInMps;
    }

    public double contactS() {
        return contactS;
    }

    // ------------------------------------------------------------------------------------------- the exchange

    /**
     * The exchange for one ball touching a wheel of {@code inertia} (kg·m² at the wheel shaft) spinning at
     * {@code omega0} (rad/s): the wheel speed after, the exit speed, the energies, and the momentum. Pure (changes
     * nothing; the shot's index is 0).
     */
    public Shot exchange(double inertia, double omega0) {
        return exchange(inertia, omega0, 0);
    }

    private Shot exchange(double inertia, double omega0, int index) {
        if (!(inertia > 0) || Double.isInfinite(inertia)) {
            throw new IllegalArgumentException("The flywheel's inertia must be more than zero, got " + inertia + ".");
        }
        double w0 = Double.isNaN(omega0) || Double.isInfinite(omega0) ? 0 : Math.abs(omega0);
        double sign = omega0 < 0 ? -1 : 1;
        double k = surfaceRatio * wheelRadiusM;
        double ej = efficiency * inertia;
        double wf = Math.sqrt((ej * w0 * w0 + massKg * feedInMps * feedInMps) / (ej + massKg * k * k));
        double exit = k * wf;
        if (wf >= w0) {
            // a ball already at or above the contact speed never speeds the wheel up: it passes at its own speed
            wf = w0;
            exit = feedInMps;
        }
        double wheelJ = 0.5 * inertia * (w0 * w0 - wf * wf);
        double ballJ = 0.5 * massKg * (exit * exit - feedInMps * feedInMps);
        return new Shot(sign * w0, sign * wf, exit, wheelJ, ballJ, inertia * (w0 - wf), index);
    }

    // ------------------------------------------------------------------------------------------- feeding

    /**
     * The feeder pushes one ball in. Returns false when it jams ({@code feedJam}) or the feeder already holds
     * {@link #MAX_WAITING} balls; otherwise the ball touches the wheel on the plant's next substep (after any ball still
     * touching it).
     */
    public boolean feed() {
        fed++;
        if (jamOn()) {
            if (jamPassed) {
                jammed++;
                return false;
            }
            jamPassed = true;
        } else {
            jamPassed = false;
        }
        if (waiting >= MAX_WAITING) {
            jammed++;
            return false;
        }
        waiting++;
        return true;
    }

    private boolean jamOn() {
        SimFaults f = plant == null ? null : plant.faults();
        return f != null && f.isOn(SimFaults.FEED_JAM);
    }

    /** Balls the feeder pushed (jammed ones too). */
    public int fed() {
        return fed;
    }

    /** Balls that touched the wheel and left. */
    public int launched() {
        return launched;
    }

    /** Balls that stayed in the feeder (a jam, or a full feeder). */
    public int jammed() {
        return jammed;
    }

    /** Balls fed that have not touched the wheel yet. */
    public int waiting() {
        return waiting;
    }

    /** True while a ball touches the wheel. */
    public boolean inContact() {
        return contactEndNanos >= 0;
    }

    /** The last launched ball, or null. */
    public Shot last() {
        return last;
    }

    /** The oldest launched ball not read yet, or null. */
    public Shot poll() {
        return queue.poll();
    }

    /** Forgets balls waiting, touching, and queued, and the jam (the counts stay). */
    public void clear() {
        waiting = 0;
        contactEndNanos = -1;
        contactTorque = 0;
        jamPassed = false;
        queue.clear();
    }

    // ------------------------------------------------------------------------------------------- plant side

    private void attach(SimpleMotorPlant p) {
        if (plant != null && plant != p) throw new IllegalArgumentException("This flywheel load already has a wheel.");
        plant = p;
    }

    /**
     * The load's torque on the wheel (N·m at the wheel shaft) for the substep starting at {@code nanos} on the plant's
     * clock, with the wheel at {@code velocity}: a ball waiting starts touching when the last one has left.
     */
    double torque(double inertia, double velocity, long nanos) {
        if (contactEndNanos >= 0 && nanos >= contactEndNanos) {
            contactEndNanos = -1;
            contactTorque = 0;
        }
        if (contactEndNanos < 0 && waiting > 0) {
            waiting--;
            launched++;
            Shot s = exchange(inertia, velocity, launched);
            last = s;
            if (queue.size() >= MAX_QUEUED) queue.poll();
            queue.add(s);
            contactTorque = (velocity < 0 ? -1 : 1) * s.impulseNms / contactS;
            contactEndNanos = nanos + Math.round(contactS * 1e9);
        }
        return contactEndNanos >= 0 ? -contactTorque : 0;
    }

    /**
     * A flywheel ({@link SimpleMotorPlant}: inertia, friction, motors on the battery) with a {@link FlywheelLoad}: the
     * balls fed take their momentum out of the wheel while they touch it.
     */
    public static final class Plant extends SimpleMotorPlant {
        private final FlywheelLoad load;

        /** {@code inertia}: kg·m² at the wheel shaft; {@code load}: the balls (null: the defaults). */
        public Plant(double inertia, FlywheelLoad load, SimMotor... motors) {
            super(inertia, motors);
            this.load = load == null ? new FlywheelLoad() : load;
            this.load.attach(this);
        }

        public FlywheelLoad load() {
            return load;
        }

        @Override
        protected double externalTorque(double position, double velocity) {
            return load.torque(inertia(), velocity, nanoTime());
        }
    }
}
