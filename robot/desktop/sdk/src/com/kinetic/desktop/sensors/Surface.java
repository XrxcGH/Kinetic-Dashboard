package com.kinetic.desktop.sensors;

import java.util.Locale;

/**
 * What a color or distance sensor sees: a named surface with a reflectance per color channel, 0 (black) to 1 (white).
 * The values are estimates for the simulator's light model (UNVERIFIED against a real sensor), chosen so FIRST's
 * normalized colors rank surfaces the way a real REV color sensor does: white over the gray field tile over black, and
 * red, blue, and yellow pieces each strongest in their own channels.
 */
public final class Surface {
    /** The gray foam field tile (the floor). */
    public static final Surface FIELD_TILE = new Surface("field tile", 0.22, 0.22, 0.23);
    /** The field perimeter wall. */
    public static final Surface PERIMETER = new Surface("field perimeter", 0.40, 0.40, 0.42);
    public static final Surface WHITE = new Surface("white", 0.90, 0.90, 0.90);
    public static final Surface BLACK = new Surface("black", 0.04, 0.04, 0.04);
    public static final Surface RED = new Surface("red", 0.70, 0.10, 0.08);
    public static final Surface BLUE = new Surface("blue", 0.08, 0.15, 0.70);
    public static final Surface YELLOW = new Surface("yellow", 0.75, 0.65, 0.08);

    public final String name;
    public final double red, green, blue;

    public Surface(String name, double red, double green, double blue) {
        this.name = name == null || name.isEmpty() ? "surface" : name;
        this.red = check(red, "red");
        this.green = check(green, "green");
        this.blue = check(blue, "blue");
    }

    private static double check(double v, String what) {
        if (!(v >= 0 && v <= 1)) {
            throw new IllegalArgumentException("A surface's " + what + " reflectance must be 0 to 1, got " + v + ".");
        }
        return v;
    }

    @Override
    public String toString() {
        return String.format(Locale.US, "%s (%.2f, %.2f, %.2f)", name, red, green, blue);
    }
}
