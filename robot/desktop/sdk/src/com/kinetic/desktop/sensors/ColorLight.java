package com.kinetic.desktop.sensors;

/**
 * The simulator's light model for color sensors: the sensor's own LED lights the surface in front of it, and each color
 * channel reads a fraction of its full scale: a little ambient light plus the surface's reflectance in that channel times
 * the LED's return, which falls off with the square of the distance. The constants are estimates (UNVERIFIED): a white
 * surface half an inch away reads about 0.05 of full scale, so FIRST's normalized colors at gain 1 are small, as on a real
 * REV color sensor, and teams raise the gain the same way.
 */
final class ColorLight {
    /** Light that reaches the sensor with nothing in front of it (fraction of full scale). */
    static final double AMBIENT = 0.001;
    /** The LED's return from a white surface at the sensor (fraction of full scale). */
    static final double LED = 0.06;
    /** The distance at which the LED's return is half (in). */
    static final double HALF_IN = 1.0;
    /** The farthest a color sensor sees a surface's color (in). */
    static final double RANGE_IN = 12;

    private ColorLight() {
    }

    /** Red, green, blue, and clear, each a fraction of full scale (0 to 1), for what the sensor sees. */
    static double[] fractions(SensorView v) {
        if (v == null || !v.sees() || v.distanceIn > RANGE_IN) return new double[]{AMBIENT, AMBIENT, AMBIENT, AMBIENT};
        double ret = LED / (1 + (v.distanceIn / HALF_IN) * (v.distanceIn / HALF_IN));
        Surface s = v.surface;
        double r = AMBIENT + s.red * ret, g = AMBIENT + s.green * ret, b = AMBIENT + s.blue * ret;
        return new double[]{r, g, b, (r + g + b) / 3};
    }
}
