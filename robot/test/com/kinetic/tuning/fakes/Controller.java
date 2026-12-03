package com.kinetic.tuning.fakes;

/** A value object built by a static factory, as a library controller would be (synthetic). */
public final class Controller {
    private final double kP;

    private Controller(double kP) {
        this.kP = kP;
    }

    public static Controller proportional(double kP) {
        return new Controller(kP);
    }

    public double kP() {
        return kP;
    }

    @Override
    public String toString() {
        return "Controller(" + kP + ")";
    }
}
