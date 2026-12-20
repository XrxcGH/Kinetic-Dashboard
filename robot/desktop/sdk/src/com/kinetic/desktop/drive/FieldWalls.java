package com.kinetic.desktop.drive;

/**
 * The field perimeter (FTC-SIM-SPEC §4.8, review: the perimeter wall alone is a must in Phase 1): a square wall around
 * the FTC field frame's origin, so a runaway autonomous stops at the wall instead of leaving the field. The robot is its
 * frame rectangle (length front to back, width across). Static field elements and game pieces are FS9.
 */
public final class FieldWalls {
    /** Half the inside size of the perimeter (in): the FTC field frame runs from -72 to 72. */
    public static final double DEFAULT_HALF_IN = 72.0;

    private final double halfIn;

    public FieldWalls(double halfIn) {
        if (!(halfIn > 0)) throw new IllegalArgumentException("the field's half size must be above zero, got " + halfIn);
        this.halfIn = halfIn;
    }

    public static FieldWalls standard() {
        return new FieldWalls(DEFAULT_HALF_IN);
    }

    public double halfIn() {
        return halfIn;
    }

    /**
     * Keeps a {@code lengthIn} by {@code widthIn} robot at {@code pose} = {x, y, heading} inside the walls: moves it
     * back along x and y by as much as a corner went through a wall. Returns true when it touched a wall (the pose was
     * changed). A robot bigger than the field is centered.
     */
    public boolean confine(double[] pose, double lengthIn, double widthIn) {
        double c = Math.abs(Math.cos(pose[2])), s = Math.abs(Math.sin(pose[2]));
        double ex = lengthIn / 2 * c + widthIn / 2 * s, ey = lengthIn / 2 * s + widthIn / 2 * c;
        boolean hit = false;
        double lim = halfIn - ex;
        if (lim < 0) {
            hit |= pose[0] != 0;
            pose[0] = 0;
        } else if (pose[0] > lim) {
            pose[0] = lim;
            hit = true;
        } else if (pose[0] < -lim) {
            pose[0] = -lim;
            hit = true;
        }
        lim = halfIn - ey;
        if (lim < 0) {
            hit |= pose[1] != 0;
            pose[1] = 0;
        } else if (pose[1] > lim) {
            pose[1] = lim;
            hit = true;
        } else if (pose[1] < -lim) {
            pose[1] = -lim;
            hit = true;
        }
        return hit;
    }
}
