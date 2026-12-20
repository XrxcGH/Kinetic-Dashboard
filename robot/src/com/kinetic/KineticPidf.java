// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Four live controller gains the app can edit: "&lt;name&gt;/kP", "/kI", "/kD", "/kF" (writable numbers with role gain,
 * {@code meta.group = name}, and {@code meta.gain}), listed by the app's PID and flywheel tuners. Get one with
 * {@link Kinetic#pidf(String, double, double, double, double)}.
 *
 * <pre>
 *   KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1).range(0, 1).step(0.0001);
 *   // every loop:
 *   if (pid.changed()) controller.setPIDF(pid.p(), pid.i(), pid.d(), pid.f());
 * </pre>
 *
 * <p>Default range: 0 and up when every default is 0 or more (the robot refuses a negative gain from the app), else no
 * range. The values live only while the robot app runs; for values that survive a restart use static fields with
 * {@link Kinetic#tunables(Class[])} and {@code @KineticTunable(role = KineticRoles.GAIN)}.
 *
 * <p>Thread-safe; no allocation per call; never throws. In competition mode the getters return the defaults and
 * {@link #changed()} returns false.
 */
public final class KineticPidf {
    private final String name;
    private final double defP, defI, defD, defF;
    private final KineticTopic tp, ti, td, tf;
    private double seenP, seenI, seenD, seenF; // guarded by this

    KineticPidf(String name, double kP, double kI, double kD, double kF) {
        this.name = name;
        this.defP = kP;
        this.defI = kI;
        this.defD = kD;
        this.defF = kF;
        this.tp = gain("kP");
        this.ti = gain("kI");
        this.td = gain("kD");
        this.tf = gain("kF");
        boolean nonNegative = !(kP < 0) && !(kI < 0) && !(kD < 0) && !(kF < 0);
        if (nonNegative) range(0, Double.NaN);
        seenP = kP;
        seenI = kI;
        seenD = kD;
        seenF = kF;
    }

    private KineticTopic gain(String g) {
        if (name == null) return Kinetic.topic(null);
        return Kinetic.topic(name + "/" + g).role(KineticRoles.GAIN).group(name).meta(KineticRoles.META_GAIN, g);
    }

    /** The name given to {@link Kinetic#pidf}. */
    public String name() {
        return name;
    }

    /** Current kP (the default until the app edits it). */
    public double p() {
        return tp.number(defP);
    }

    /** Current kI. */
    public double i() {
        return ti.number(defI);
    }

    /** Current kD. */
    public double d() {
        return td.number(defD);
    }

    /** Current kF. */
    public double f() {
        return tf.number(defF);
    }

    /**
     * True once after any of the four gains changed since the last call (also creates the topics on the first call),
     * then false until the next edit. Compares values; allocates nothing.
     */
    public boolean changed() {
        if (Kinetic.off()) return false;
        double p = p(), i = i(), d = d(), f = f();
        synchronized (this) {
            boolean c = !Kinetic.sameBits(p, seenP) || !Kinetic.sameBits(i, seenI) || !Kinetic.sameBits(d, seenD)
                    || !Kinetic.sameBits(f, seenF);
            seenP = p;
            seenI = i;
            seenD = d;
            seenF = f;
            return c;
        }
    }

    /** Range of all four gains, enforced by the robot (NaN = open end). Configuration time; sent to the app at once. */
    public KineticPidf range(double min, double max) {
        tp.min(min).max(max);
        ti.min(min).max(max);
        td.min(min).max(max);
        tf.min(min).max(max);
        return publish();
    }

    /** Slider step of all four gains (sent at once). */
    public KineticPidf step(double step) {
        tp.step(step);
        ti.step(step);
        td.step(step);
        tf.step(step);
        return publish();
    }

    /** One sentence shown with the gains (sent at once). */
    public KineticPidf description(String text) {
        tp.description(text);
        ti.description(text);
        td.description(text);
        tf.description(text);
        return publish();
    }

    /** Creates (or re-announces after a meta change) the four topics now; otherwise the first getter call does. */
    KineticPidf publish() {
        p();
        i();
        d();
        f();
        return this;
    }

    @Override
    public String toString() {
        return "KineticPidf(" + name + ")";
    }
}
