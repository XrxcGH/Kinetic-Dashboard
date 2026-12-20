// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Seven volt gains for a mechanism controller, plus the feedforward math. Pure: it computes in competition mode too.
 *
 * <pre>
 *   KineticGains g = new KineticGains().pid(0.04, 0, 0.001).feedforward(0.18, 0.021, 0.0009, 0.95)
 *           .gravity(KineticGains.Gravity.COSINE).cosineZero(90, 180 / Math.PI);   // an arm in degrees
 *   double volts = g.feedforwardVolts(armDeg, velocityRef, accelRef, error);
 * </pre>
 *
 * <p>Units ("unit" is the mechanism's unit: in, deg, rev, or ticks): kS and kG in volts; kV in volts per (unit/s); kA in
 * volts per (unit/s²); kP in volts per unit; kI in volts per (unit·s); kD in volts per (unit/s). A velocity controller
 * (flywheel, roller) uses kP in volts per (unit/s), kI in volts per unit, and kD in volts per (unit/s²).
 *
 * <p><b>Gravity.</b> {@link Gravity#STATIC} adds kG (a lift); {@link Gravity#COSINE} adds kG·cos θ of the MEASURED
 * position, where θ = (position − horizontal) / unitsPerRadian from {@link #cosineZero(double, double)} (an arm; FTCLib
 * and SolversLib call this gain kCos). Until cosineZero is called, COSINE adds kG at every angle. A wrist on an arm feels
 * gravity at the sum of its own angle and the arm's: pass the arm's angle every loop with
 * {@link #gravityAngleOffset(double)}, and COSINE uses kG·cos(θ + offset).
 *
 * <p><b>Live gains.</b> {@link Kinetic#gains(String, KineticGains)} binds a gains object to session-only topics
 * "&lt;name&gt;/kP" … "&lt;name&gt;/kG" (role gain) that the app's tuners edit; edits are copied in by {@link #poll()}, or
 * by {@link KineticMechanismControl#update} for a controller given the object with
 * {@link KineticMechanismControl#useGains(KineticGains)}. For values that survive a restart, keep the gains in
 * {@code @KineticTunable(role = "gain")} static fields and call {@link #set} every loop instead (generated code does).
 *
 * <p>Used from one thread (the OpMode thread). No allocation; never throws.
 */
public final class KineticGains {
    /** How gravity enters the feedforward. */
    public enum Gravity {
        /** No gravity term (turrets, flywheels, rollers, horizontal slides). */
        NONE,
        /** A constant kG (a lift or vertical slide). */
        STATIC,
        /** kG times the cosine of the measured angle (an arm). */
        COSINE
    }

    /** What kS follows: the sign of the reference velocity (default) or the sign of the error. */
    public enum StaticSign {
        VELOCITY,
        ERROR
    }

    /** Gain names in {@link #set} order; also the topic leaves and {@code meta.gain} values of a bound object. */
    static final String[] NAMES = {"kP", "kI", "kD", "kS", "kV", "kA", "kG"};
    static final int KP = 0, KI = 1, KD = 2, KS = 3, KV = 4, KA = 5, KG = 6, COUNT = 7;

    private final double[] k = new double[COUNT];
    private Gravity gravity = Gravity.NONE;
    private StaticSign staticSign = StaticSign.VELOCITY;
    private double staticDeadband;
    private double horizontal = Double.NaN, unitsPerRadian = Double.NaN;
    private double angleOffset; // radians, added to θ in the COSINE term (a wrist on an arm); set per loop

    // binding to live topics (Kinetic.gains); null when not bound
    private String name;
    private KineticTopic[] topics;
    private final double[] seen = new double[COUNT];
    private final double[] defaults = new double[COUNT];

    /** All gains zero, gravity NONE, kS following the reference velocity with no deadband. */
    public KineticGains() {
    }

    /** Sets all seven gains (volts; see the class comment for units). Seven field writes: call it every loop if needed. */
    public KineticGains set(double kP, double kI, double kD, double kS, double kV, double kA, double kG) {
        put(KP, kP);
        put(KI, kI);
        put(KD, kD);
        put(KS, kS);
        put(KV, kV);
        put(KA, kA);
        put(KG, kG);
        return this;
    }

    /** Sets the feedback gains. */
    public KineticGains pid(double kP, double kI, double kD) {
        put(KP, kP);
        put(KI, kI);
        put(KD, kD);
        return this;
    }

    /** Sets the feedforward gains. */
    public KineticGains feedforward(double kS, double kV, double kA, double kG) {
        put(KS, kS);
        put(KV, kV);
        put(KA, kA);
        put(KG, kG);
        return this;
    }

    private void put(int i, double v) {
        if (!Double.isNaN(v) && !Double.isInfinite(v)) k[i] = v; // a non-finite gain keeps the last value
    }

    /** How gravity enters the feedforward (null = NONE). */
    public KineticGains gravity(Gravity g) {
        gravity = g == null ? Gravity.NONE : g;
        return this;
    }

    /**
     * For {@link Gravity#COSINE}: the position reading with the arm horizontal and forward, and how many position units
     * make one radian (180 / Math.PI for degrees, 1 / (2 * Math.PI) for revolutions, 1 for radians).
     */
    public KineticGains cosineZero(double horizontalPosition, double unitsPerRadian) {
        horizontal = horizontalPosition;
        this.unitsPerRadian = unitsPerRadian;
        return this;
    }

    /**
     * For {@link Gravity#COSINE}: radians added to the measured angle θ, so gravity is kG·cos(θ + radians). A wrist on an
     * arm passes the arm's angle from horizontal (in radians) here every loop, because the wrist feels gravity at the sum
     * of its own angle and the arm's. For a wrist, the horizontal reading given to {@link #cosineZero(double, double)} is
     * the reading with the wrist in line with the arm, and a positive offset turns the same way as a positive wrist angle.
     * Per loop: one field write, no allocation, and no log. Default 0, which leaves the term as kG·cos θ. NaN or infinite
     * counts as 0. Ignored for {@link Gravity#STATIC} and {@link Gravity#NONE}, and when cosineZero was not called (COSINE
     * then adds kG at every angle).
     */
    public KineticGains gravityAngleOffset(double radians) {
        angleOffset = Double.isNaN(radians) || Double.isInfinite(radians) ? 0 : radians;
        return this;
    }

    /** What kS follows (null = VELOCITY). */
    public KineticGains staticSign(StaticSign s) {
        staticSign = s == null ? StaticSign.VELOCITY : s;
        return this;
    }

    /**
     * Below this |reference velocity| (VELOCITY) or |error| (ERROR), kS is 0, so a mechanism holding still does not
     * chatter. Default 0. Negative or NaN counts as 0.
     */
    public KineticGains staticDeadband(double velocityOrError) {
        staticDeadband = velocityOrError > 0 ? velocityOrError : 0;
        return this;
    }

    public double kP() {
        return k[KP];
    }

    public double kI() {
        return k[KI];
    }

    public double kD() {
        return k[KD];
    }

    public double kS() {
        return k[KS];
    }

    public double kV() {
        return k[KV];
    }

    public double kA() {
        return k[KA];
    }

    public double kG() {
        return k[KG];
    }

    /** The gravity model. */
    public Gravity gravity() {
        return gravity;
    }

    /** What kS follows. */
    public StaticSign staticSign() {
        return staticSign;
    }

    // ------------------------------------------------------------------------------------------------ math

    /**
     * Feedforward volts: kS·sign + kV·velocityRef + kA·accelRef + gravity, where the kS sign follows velocityRef or error
     * ({@link #staticSign}) and gravity uses the MEASURED position.
     */
    public double feedforwardVolts(double measuredPosition, double velocityRef, double accelRef, double error) {
        double src = staticSign == StaticSign.ERROR ? error : velocityRef;
        double s = Math.abs(src) > staticDeadband ? Math.signum(src) * k[KS] : 0;
        return s + k[KV] * velocityRef + k[KA] * accelRef + gravityVolts(measuredPosition);
    }

    /**
     * Gravity volts at this measured position: 0 (NONE), kG (STATIC), or kG·cos(θ + {@link #gravityAngleOffset}) (COSINE).
     */
    double gravityVolts(double measuredPosition) {
        if (gravity == Gravity.NONE) return 0;
        if (gravity == Gravity.STATIC || !hasCosineZero()) return k[KG];
        return k[KG] * Math.cos((measuredPosition - horizontal) / unitsPerRadian + angleOffset);
    }

    private boolean hasCosineZero() {
        return !Double.isNaN(horizontal) && !Double.isInfinite(horizontal) && !Double.isNaN(unitsPerRadian)
                && !Double.isInfinite(unitsPerRadian) && unitsPerRadian != 0;
    }

    /**
     * Worst-case gravity volts over [minPos, maxPos]: 0 (NONE), |kG| (STATIC), or |kG|·max|cos θ| (COSINE; |kG| when
     * cosineZero was not called or a bound is NaN). The app's profile suggestion uses the same formula. The per-loop
     * {@link #gravityAngleOffset} is not included: a wrist on an arm can meet any angle, so use |kG| as its worst case.
     */
    public double worstGravityVolts(double minPos, double maxPos) {
        if (gravity == Gravity.NONE) return 0;
        double g = Math.abs(k[KG]);
        if (gravity == Gravity.STATIC || !hasCosineZero() || Double.isNaN(minPos) || Double.isNaN(maxPos)
                || Double.isInfinite(minPos) || Double.isInfinite(maxPos)) {
            return g;
        }
        return g * maxAbsCos((minPos - horizontal) / unitsPerRadian, (maxPos - horizontal) / unitsPerRadian);
    }

    /** Largest |cos θ| for θ between a and b (radians). */
    static double maxAbsCos(double a, double b) {
        double lo = Math.min(a, b), hi = Math.max(a, b);
        if (Math.ceil(lo / Math.PI) <= Math.floor(hi / Math.PI)) return 1; // a multiple of π lies inside
        return Math.max(Math.abs(Math.cos(lo)), Math.abs(Math.cos(hi)));
    }

    /**
     * Fastest steady speed at this supply voltage while accelerating at accel: (V − kS − gravity − kA·accel) / kV.
     * Infinity when kV is 0 or less. A lift passes +kG for upward moves and −kG for downward ones; an arm passes
     * {@link #worstGravityVolts}.
     */
    public double maxAchievableVelocity(double supplyVolts, double accel, double gravityVolts) {
        if (!(k[KV] > 0)) return Double.POSITIVE_INFINITY;
        return (supplyVolts - k[KS] - gravityVolts - k[KA] * accel) / k[KV];
    }

    /** Largest acceleration at this supply voltage and speed: (V − kS − gravity − kV·velocity) / kA; Infinity when kA ≤ 0. */
    public double maxAchievableAcceleration(double supplyVolts, double velocity, double gravityVolts) {
        if (!(k[KA] > 0)) return Double.POSITIVE_INFINITY;
        return (supplyVolts - k[KS] - gravityVolts - k[KV] * velocity) / k[KA];
    }

    // ------------------------------------------------------------------------------------------------ live topics

    /**
     * True once after app edits were copied in (only for objects returned by {@link Kinetic#gains}), then false until
     * the next edit. Only the gains the app changed are copied, so values set in code stay until the app edits them.
     * Always false when not bound and in competition mode. Never allocates.
     */
    public boolean poll() {
        KineticTopic[] t = topics;
        if (t == null || Kinetic.off()) return false;
        try {
            boolean changed = false;
            for (int i = 0; i < COUNT; i++) {
                double v = t[i].number(defaults[i]);
                if (!Kinetic.sameBits(v, seen[i])) {
                    seen[i] = v;
                    put(i, v);
                    changed = true;
                }
            }
            return changed;
        } catch (Throwable e) {
            Kinetic.failOnce("gains.poll", name, e);
            return false;
        }
    }

    /** True when bound to live topics by {@link Kinetic#gains}. */
    boolean bound() {
        return topics != null;
    }

    /** The name given to {@link Kinetic#gains}, or null when not bound. */
    String boundName() {
        return name;
    }

    /** A copy of the gains and settings (not bound). */
    KineticGains copy() {
        KineticGains c = new KineticGains();
        System.arraycopy(k, 0, c.k, 0, COUNT);
        c.gravity = gravity;
        c.staticSign = staticSign;
        c.staticDeadband = staticDeadband;
        c.horizontal = horizontal;
        c.unitsPerRadian = unitsPerRadian;
        c.angleOffset = angleOffset;
        return c;
    }

    /**
     * Binds this object to "&lt;name&gt;/kP" … "&lt;name&gt;/kG" (role gain, meta.group = name, meta.gain), created with
     * the current values. Default range 0 and up when every gain is 0 or more (as {@link KineticPidf}). Configuration
     * time; in competition mode the topics are not created and {@link #poll()} does nothing.
     */
    void bind(String name) {
        if (name == null || topics != null) return;
        KineticTopic[] t = new KineticTopic[COUNT];
        boolean nonNegative = true;
        for (int i = 0; i < COUNT; i++) {
            defaults[i] = k[i];
            seen[i] = k[i];
            if (k[i] < 0) nonNegative = false;
        }
        for (int i = 0; i < COUNT; i++) {
            t[i] = Kinetic.topic(name + "/" + NAMES[i]).role(KineticRoles.GAIN).group(name)
                    .meta(KineticRoles.META_GAIN, NAMES[i]);
            if (nonNegative) t[i].min(0);
        }
        t[KS].units("V");
        t[KG].units("V");
        this.name = name;
        this.topics = t;
        publish();
    }

    /**
     * Labels the bound topics with gain units for this mechanism unit (configuration time, from
     * {@link KineticMechanismControl}): position control uses V/u, V/(u*s), V/(u/s); velocity control V/(u/s), V/u,
     * V/(u/s^2). No-op when not bound or the unit is null.
     */
    void labelUnits(String unit, boolean velocityControl) {
        KineticTopic[] t = topics;
        if (t == null || unit == null) return;
        String perSpeed = "V/(" + unit + "/s)";
        if (velocityControl) {
            t[KP].units(perSpeed);
            t[KI].units("V/" + unit);
            t[KD].units("V/(" + unit + "/s^2)");
        } else {
            t[KP].units("V/" + unit);
            t[KI].units("V/(" + unit + "*s)");
            t[KD].units(perSpeed);
        }
        t[KV].units(perSpeed);
        t[KA].units("V/(" + unit + "/s^2)");
        publish();
    }

    /** Creates (or re-announces after a meta change) the topics now. */
    private void publish() {
        KineticTopic[] t = topics;
        if (t == null) return;
        for (int i = 0; i < COUNT; i++) t[i].number(defaults[i]);
    }

    @Override
    public String toString() {
        return "KineticGains(kP=" + k[KP] + ", kI=" + k[KI] + ", kD=" + k[KD] + ", kS=" + k[KS] + ", kV=" + k[KV]
                + ", kA=" + k[KA] + ", kG=" + k[KG] + ", " + gravity + ")";
    }
}
