package com.kinetic.adapt.fakes.rr;

/** Fake of Road Runner 1.0 {@code Rotation2d}: fields real, imag; toDouble(); log(). */
public final class Rotation2d {
    public final double real, imag;

    public Rotation2d(double real, double imag) {
        this.real = real;
        this.imag = imag;
    }

    public static Rotation2d exp(double theta) {
        return new Rotation2d(Math.cos(theta), Math.sin(theta));
    }

    public double toDouble() {
        return Math.atan2(imag, real);
    }

    public double log() {
        return Math.atan2(imag, real);
    }
}
