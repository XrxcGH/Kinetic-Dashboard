package android.graphics;

/** Desktop stand-in for Android's {@code Paint}: keeps the settings code reads back; nothing is drawn. */
public class Paint {
    public static final int ANTI_ALIAS_FLAG = 1;

    public enum Style { FILL, STROKE, FILL_AND_STROKE }

    public enum Cap { BUTT, ROUND, SQUARE }

    public enum Align { LEFT, CENTER, RIGHT }

    private int color = 0xFF000000;
    private float strokeWidth;
    private float textSize = 12f;
    private Style style = Style.FILL;
    private Cap cap = Cap.BUTT;
    private Align align = Align.LEFT;
    private boolean antiAlias;
    private Typeface typeface;

    public Paint() { }

    public Paint(int flags) { antiAlias = (flags & ANTI_ALIAS_FLAG) != 0; }

    public Paint(Paint p) {
        color = p.color;
        strokeWidth = p.strokeWidth;
        textSize = p.textSize;
        style = p.style;
        cap = p.cap;
        align = p.align;
        antiAlias = p.antiAlias;
        typeface = p.typeface;
    }

    public int getColor() { return color; }

    public void setColor(int color) { this.color = color; }

    public void setARGB(int a, int r, int g, int b) { color = (a << 24) | (r << 16) | (g << 8) | b; }

    public int getAlpha() { return color >>> 24; }

    public void setAlpha(int a) { color = (color & 0x00FFFFFF) | (a << 24); }

    public float getStrokeWidth() { return strokeWidth; }

    public void setStrokeWidth(float width) { strokeWidth = width; }

    public float getTextSize() { return textSize; }

    public void setTextSize(float size) { textSize = size; }

    public Style getStyle() { return style; }

    public void setStyle(Style style) { this.style = style; }

    public Cap getStrokeCap() { return cap; }

    public void setStrokeCap(Cap cap) { this.cap = cap; }

    public Align getTextAlign() { return align; }

    public void setTextAlign(Align align) { this.align = align; }

    public boolean isAntiAlias() { return antiAlias; }

    public void setAntiAlias(boolean aa) { antiAlias = aa; }

    public Typeface getTypeface() { return typeface; }

    public Typeface setTypeface(Typeface typeface) { this.typeface = typeface; return typeface; }

    /** An estimate on the desktop: 0.6 of the text size per character. */
    public float measureText(String text) { return text == null ? 0f : text.length() * textSize * 0.6f; }
}
