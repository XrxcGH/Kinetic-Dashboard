package com.kinetic.adapt.fakes.sdk;

/**
 * A color blob class from a different SDK shape: it has {@code getContourArea()} and {@code getDensity()} but no
 * {@code getBoxFit()}, so the adapter skips its box (logged once).
 */
public class ColorBlobPartial {
    public int getContourArea() {
        return 120;
    }

    public double getDensity() {
        return 0.7;
    }
}
