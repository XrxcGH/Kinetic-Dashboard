package com.kinetic.desktop.sensors;

/** What one sensor sees now: the nearest surface in its view and how far away it is (in). */
public final class SensorView {
    /** Nothing within the sensor's range. */
    public static final SensorView NOTHING = new SensorView(null, Double.POSITIVE_INFINITY);

    /** Where a sensor's view comes from (the scene and its mount, or a surface set for it). */
    public interface Source {
        SensorView look();
    }

    public final Surface surface;
    public final double distanceIn;

    public SensorView(Surface surface, double distanceIn) {
        this.surface = surface;
        this.distanceIn = surface == null ? Double.POSITIVE_INFINITY : Math.max(0, distanceIn);
    }

    public boolean sees() {
        return surface != null;
    }

    @Override
    public String toString() {
        return surface == null ? "nothing" : surface.name + " at " + distanceIn + " in";
    }
}
