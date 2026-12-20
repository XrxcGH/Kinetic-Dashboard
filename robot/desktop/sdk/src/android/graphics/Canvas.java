package android.graphics;

/**
 * Desktop stand-in for Android's {@code Canvas}, present so that vision processors, whose {@code onDrawFrame} draws
 * on the camera preview, load. The simulator has no preview: drawing does nothing.
 */
public class Canvas {
    private final int width;
    private final int height;

    public Canvas() { this(0, 0); }

    public Canvas(Bitmap bitmap) { this(bitmap == null ? 0 : bitmap.getWidth(), bitmap == null ? 0 : bitmap.getHeight()); }

    private Canvas(int width, int height) {
        this.width = width;
        this.height = height;
    }

    public int getWidth() { return width; }

    public int getHeight() { return height; }

    public int save() { return 1; }

    public void restore() { }

    public void translate(float dx, float dy) { }

    public void scale(float sx, float sy) { }

    public void rotate(float degrees) { }

    public void rotate(float degrees, float px, float py) { }

    public void drawColor(int color) { }

    public void drawARGB(int a, int r, int g, int b) { }

    public void drawLine(float startX, float startY, float stopX, float stopY, Paint paint) { }

    public void drawLines(float[] pts, Paint paint) { }

    public void drawRect(float left, float top, float right, float bottom, Paint paint) { }

    public void drawRect(Rect r, Paint paint) { }

    public void drawCircle(float cx, float cy, float radius, Paint paint) { }

    public void drawOval(float left, float top, float right, float bottom, Paint paint) { }

    public void drawPoint(float x, float y, Paint paint) { }

    public void drawText(String text, float x, float y, Paint paint) { }

    public void drawPath(Path path, Paint paint) { }

    public void drawBitmap(Bitmap bitmap, float left, float top, Paint paint) { }

    public void drawBitmap(Bitmap bitmap, Rect src, Rect dst, Paint paint) { }
}
