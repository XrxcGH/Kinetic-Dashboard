package android.graphics;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Desktop stand-in for Android's {@code Color} (the int-packed ARGB helpers). HSV conversion follows Android's own
 * rules: hue in degrees [0, 360), saturation and value in [0, 1], and channel values rounded to the nearest byte.
 */
public class Color {
    public static final int BLACK = 0xFF000000;
    public static final int DKGRAY = 0xFF444444;
    public static final int GRAY = 0xFF888888;
    public static final int LTGRAY = 0xFFCCCCCC;
    public static final int WHITE = 0xFFFFFFFF;
    public static final int RED = 0xFFFF0000;
    public static final int GREEN = 0xFF00FF00;
    public static final int BLUE = 0xFF0000FF;
    public static final int YELLOW = 0xFFFFFF00;
    public static final int CYAN = 0xFF00FFFF;
    public static final int MAGENTA = 0xFFFF00FF;
    public static final int TRANSPARENT = 0;

    private static final Map<String, Integer> NAMES = new HashMap<>();

    static {
        NAMES.put("black", BLACK);
        NAMES.put("darkgray", DKGRAY);
        NAMES.put("gray", GRAY);
        NAMES.put("lightgray", LTGRAY);
        NAMES.put("white", WHITE);
        NAMES.put("red", RED);
        NAMES.put("green", GREEN);
        NAMES.put("blue", BLUE);
        NAMES.put("yellow", YELLOW);
        NAMES.put("cyan", CYAN);
        NAMES.put("magenta", MAGENTA);
        NAMES.put("aqua", 0xFF00FFFF);
        NAMES.put("fuchsia", 0xFFFF00FF);
        NAMES.put("darkgrey", DKGRAY);
        NAMES.put("grey", GRAY);
        NAMES.put("lightgrey", LTGRAY);
        NAMES.put("lime", 0xFF00FF00);
        NAMES.put("maroon", 0xFF800000);
        NAMES.put("navy", 0xFF000080);
        NAMES.put("olive", 0xFF808000);
        NAMES.put("purple", 0xFF800080);
        NAMES.put("silver", 0xFFC0C0C0);
        NAMES.put("teal", 0xFF008080);
    }

    public static int alpha(int color) { return color >>> 24; }

    public static int red(int color) { return (color >> 16) & 0xFF; }

    public static int green(int color) { return (color >> 8) & 0xFF; }

    public static int blue(int color) { return color & 0xFF; }

    public static int rgb(int red, int green, int blue) { return 0xFF000000 | (red << 16) | (green << 8) | blue; }

    public static int argb(int alpha, int red, int green, int blue) { return (alpha << 24) | (red << 16) | (green << 8) | blue; }

    /** "#RRGGBB", "#AARRGGBB", or a color name ("red", "lightgray", ...). */
    public static int parseColor(String colorString) {
        if (colorString.startsWith("#")) {
            long color = Long.parseLong(colorString.substring(1), 16);
            if (colorString.length() == 7) color |= 0x00000000FF000000L;
            else if (colorString.length() != 9) throw new IllegalArgumentException("Unknown color");
            return (int) color;
        }
        Integer c = NAMES.get(colorString.toLowerCase(Locale.ROOT));
        if (c == null) throw new IllegalArgumentException("Unknown color");
        return c;
    }

    public static void RGBToHSV(int red, int green, int blue, float[] hsv) {
        if (hsv.length < 3) throw new RuntimeException("3 components required for hsv");
        int max = Math.max(red, Math.max(green, blue));
        int min = Math.min(red, Math.min(green, blue));
        int delta = max - min;
        hsv[2] = max / 255f;
        if (delta == 0) {
            hsv[0] = 0;
            hsv[1] = 0;
            return;
        }
        hsv[1] = delta / (float) max;
        float h;
        if (red == max) h = (green - blue) / (float) delta;
        else if (green == max) h = 2 + (blue - red) / (float) delta;
        else h = 4 + (red - green) / (float) delta;
        h *= 60;
        if (h < 0) h += 360;
        hsv[0] = h;
    }

    public static void colorToHSV(int color, float[] hsv) { RGBToHSV(red(color), green(color), blue(color), hsv); }

    public static int HSVToColor(float[] hsv) { return HSVToColor(0xFF, hsv); }

    public static int HSVToColor(int alpha, float[] hsv) {
        if (hsv.length < 3) throw new RuntimeException("3 components required for hsv");
        float s = Math.max(0, Math.min(1, hsv[1]));
        float v = Math.max(0, Math.min(1, hsv[2]));
        int vByte = Math.round(v * 255);
        if (s <= 0) return argb(alpha, vByte, vByte, vByte);
        float hx = hsv[0] < 0 || hsv[0] >= 360 ? 0 : hsv[0] / 60;
        int w = (int) Math.floor(hx);
        float f = hx - w;
        int p = Math.round((1 - s) * v * 255);
        int q = Math.round((1 - s * f) * v * 255);
        int t = Math.round((1 - s * (1 - f)) * v * 255);
        switch (w) {
            case 0: return argb(alpha, vByte, t, p);
            case 1: return argb(alpha, q, vByte, p);
            case 2: return argb(alpha, p, vByte, t);
            case 3: return argb(alpha, p, q, vByte);
            case 4: return argb(alpha, t, p, vByte);
            default: return argb(alpha, vByte, p, q);
        }
    }
}
