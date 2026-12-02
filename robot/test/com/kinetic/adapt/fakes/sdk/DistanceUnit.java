package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code DistanceUnit} enum (same constants). */
public enum DistanceUnit {
    METER, CM, MM, INCH;

    /** Millimeters per one of this unit. */
    public double mm() {
        switch (this) {
            case METER:
                return 1000;
            case CM:
                return 10;
            case MM:
                return 1;
            default:
                return 25.4;
        }
    }
}
