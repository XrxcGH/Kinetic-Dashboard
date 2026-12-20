package com.kinetic.desktop.sensors;

import java.util.Locale;

/**
 * Where a sensor sits on the robot, in the robot's frame: inches forward ({@code xIn}) and left ({@code yIn}) of the
 * robot's center, and either facing out level with the floor ({@code facingDeg}: 0 is the robot's front, 90 its left
 * side) or facing down at the floor from {@code heightIn} above it.
 */
public final class SensorMount {
    /** The default height of a sensor that faces the floor (in): close, as teams mount a color sensor for tape. */
    public static final double DEFAULT_HEIGHT_IN = 0.5;

    /** At the robot's center, facing its front. */
    public static final SensorMount CENTER_FORWARD = forward(0, 0, 0);
    /** At the robot's center, facing the floor from {@link #DEFAULT_HEIGHT_IN}. */
    public static final SensorMount CENTER_DOWN = down(0, 0, DEFAULT_HEIGHT_IN);

    public final double xIn, yIn, facingDeg, heightIn;
    public final boolean down;

    private SensorMount(double xIn, double yIn, double facingDeg, boolean down, double heightIn) {
        if (!Double.isFinite(xIn) || !Double.isFinite(yIn) || !Double.isFinite(facingDeg)) {
            throw new IllegalArgumentException("A sensor's position and facing must be numbers.");
        }
        if (down && !(heightIn >= 0 && heightIn < 1000)) {
            throw new IllegalArgumentException("A sensor's height above the floor must be 0 in or more, got " + heightIn + ".");
        }
        this.xIn = xIn;
        this.yIn = yIn;
        this.facingDeg = facingDeg;
        this.down = down;
        this.heightIn = heightIn;
    }

    /** Facing out level with the floor, {@code facingDeg} counterclockwise from the robot's front. */
    public static SensorMount forward(double xIn, double yIn, double facingDeg) {
        return new SensorMount(xIn, yIn, facingDeg, false, 0);
    }

    /** Facing down at the floor from {@code heightIn} above it. */
    public static SensorMount down(double xIn, double yIn, double heightIn) {
        return new SensorMount(xIn, yIn, 0, true, heightIn);
    }

    @Override
    public String toString() {
        return down
                ? String.format(Locale.US, "(%.1f, %.1f) in, facing down from %.2f in", xIn, yIn, heightIn)
                : String.format(Locale.US, "(%.1f, %.1f) in, facing %.0f deg", xIn, yIn, facingDeg);
    }
}
