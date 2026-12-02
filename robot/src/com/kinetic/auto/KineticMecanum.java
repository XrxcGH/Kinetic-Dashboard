package com.kinetic.auto;

/**
 * Mecanum (and X-drive) wheel math for teams without a drive library (AUTO-DESIGN.md 3.6): turns field-relative or
 * robot-relative speeds into four motor powers in the order front left, front right, back left, back right.
 * <pre>
 *   f = vx·cos h + vy·sin h;  l = (−vx·sin h + vy·cos h)·strafe;  r = (trackWidth + wheelbase) / 2
 *   FL = f − l − w·r;  FR = f + l + w·r;  BL = f + l − w·r;  BR = f − l + w·r          (in/s at each wheel)
 *   power = kV > 0 ? kV·s + kA·a + kStatic·sign(s) : s / maxWheelSpeed;  all scaled down together when one exceeds 1
 * </pre>
 * Positive power must drive each wheel forward (set motor directions so that power 1 on all four drives forward).
 */
public final class KineticMecanum {
    private final double maxWheelSpeedIn;
    private final double trackWidthIn;
    private final double wheelbaseIn;
    private double kV;
    private double kA;
    private double kStatic;
    private double strafe = 1.0;

    public KineticMecanum(double maxWheelSpeedIn, double trackWidthIn, double wheelbaseIn) {
        this.maxWheelSpeedIn = maxWheelSpeedIn > 0 ? maxWheelSpeedIn : 1;
        this.trackWidthIn = trackWidthIn;
        this.wheelbaseIn = wheelbaseIn;
    }

    /** From the project's robot block (max wheel speed, track width, wheelbase) and controller feedforward. */
    public static KineticMecanum fromProject(KineticProject p) {
        KineticProject q = p == null ? KineticProject.defaults() : p;
        KineticRobotConfig r = q.robot;
        return new KineticMecanum(r.maxWheelSpeedIn, r.trackWidthIn, r.wheelbaseIn)
                .feedforward(q.controller.kV, q.controller.kA, q.controller.kStatic);
    }

    /**
     * Feedforward in power units: kV per in/s, kA per in/s², and kStatic (the power that just overcomes friction).
     * kV = 0 (the default) uses speed / maxWheelSpeed instead.
     */
    public KineticMecanum feedforward(double kV, double kA, double kStatic) {
        this.kV = finite(kV);
        this.kA = finite(kA);
        this.kStatic = finite(kStatic);
        return this;
    }

    /** Scales sideways speed (mecanum strafes slower than it drives; 1.1 to 1.3 is common). Default 1.0. */
    public KineticMecanum strafeMultiplier(double m) {
        this.strafe = m > 0 ? m : 1.0;
        return this;
    }

    private static double finite(double v) {
        return Double.isNaN(v) || Double.isInfinite(v) ? 0 : v;
    }

    /** Field-relative speeds (in/s, in/s, rad/s) at robot heading headingRad -> {fl, fr, bl, br} powers. */
    public double[] fieldRelative(double vx, double vy, double omegaRadPerS, double headingRad) {
        return fieldRelative(vx, vy, omegaRadPerS, headingRad, 0, 0, 0);
    }

    /** Same with field-relative acceleration (in/s², in/s², rad/s²) for the kA term. */
    public double[] fieldRelative(double vx, double vy, double omegaRadPerS, double headingRad, double ax, double ay,
            double alphaRadPerS2) {
        double c = Math.cos(headingRad);
        double s = Math.sin(headingRad);
        return robotRelative(vx * c + vy * s, -vx * s + vy * c, omegaRadPerS, ax * c + ay * s, -ax * s + ay * c,
                alphaRadPerS2);
    }

    /** Robot-relative speeds (forward in/s, left in/s, rad/s) -> {fl, fr, bl, br} powers. */
    public double[] robotRelative(double forwardIn, double leftIn, double omegaRadPerS) {
        return robotRelative(forwardIn, leftIn, omegaRadPerS, 0, 0, 0);
    }

    /** Robot-relative speeds and accelerations -> {fl, fr, bl, br} powers. */
    public double[] robotRelative(double forwardIn, double leftIn, double omegaRadPerS, double forwardAcc,
            double leftAcc, double alpha) {
        double[] v = wheelSpeeds(forwardIn, leftIn, omegaRadPerS);
        double[] a = wheelSpeeds(forwardAcc, leftAcc, alpha);
        double[] p = new double[4];
        double max = 1;
        for (int i = 0; i < 4; i++) {
            double w = v[i];
            double pw;
            if (kV > 0) {
                pw = kV * w + kA * finite(a[i]) + (Math.abs(w) > 1e-6 ? kStatic * Math.signum(w) : 0);
            } else {
                pw = w / maxWheelSpeedIn;
            }
            if (Double.isNaN(pw) || Double.isInfinite(pw)) pw = 0;
            p[i] = pw;
            max = Math.max(max, Math.abs(pw));
        }
        if (max > 1) {
            for (int i = 0; i < 4; i++) p[i] /= max;
        }
        return p;
    }

    /** Wheel surface speeds {fl, fr, bl, br} (in/s) for robot-relative forward, left, and turn speeds. */
    public double[] wheelSpeeds(double forwardIn, double leftIn, double omegaRadPerS) {
        double f = forwardIn;
        double l = leftIn * strafe;
        double wr = omegaRadPerS * (trackWidthIn + wheelbaseIn) / 2;
        return new double[]{f - l - wr, f + l + wr, f + l - wr, f - l + wr};
    }
}
