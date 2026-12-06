package com.kinetic.tuning.fakes.rr1;

/** Road Runner 1.0's Rotation2d shape (synthetic): a unit complex number, read as an angle with toDouble(). */
public final class Rotation2d {
    public final double real, imag;

    public Rotation2d(double real, double imag) {
        this.real = real;
        this.imag = imag;
    }

    public static Rotation2d exp(double angle) {
        return new Rotation2d(Math.cos(angle), Math.sin(angle));
    }

    public double toDouble() {
        return Math.atan2(imag, real);
    }
}
