package android.graphics;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Iterator;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;

/**
 * Desktop stand-in for Android's {@code Bitmap}, backed by an ARGB {@link BufferedImage}. {@link #compress} writes
 * real JPEG and PNG data (FTC Dashboard streams camera frames this way); WEBP is not available and returns false.
 */
public final class Bitmap {
    public enum Config { ALPHA_8, RGB_565, ARGB_4444, ARGB_8888, RGBA_F16, HARDWARE }

    public enum CompressFormat { JPEG, PNG, WEBP, WEBP_LOSSY, WEBP_LOSSLESS }

    private final BufferedImage image;
    private final Config config;
    private boolean recycled;

    private Bitmap(BufferedImage image, Config config) { this.image = image; this.config = config; }

    /** Desktop: wraps an image (BitmapFactory and the vision fakes use this). */
    public static Bitmap fromImage(BufferedImage image) {
        BufferedImage argb = image;
        if (image.getType() != BufferedImage.TYPE_INT_ARGB) {
            argb = new BufferedImage(image.getWidth(), image.getHeight(), BufferedImage.TYPE_INT_ARGB);
            argb.getGraphics().drawImage(image, 0, 0, null);
        }
        return new Bitmap(argb, Config.ARGB_8888);
    }

    /** Desktop: the backing image (shared, not a copy). */
    public BufferedImage toImage() { return image; }

    public static Bitmap createBitmap(int width, int height, Config config) {
        if (width <= 0 || height <= 0) throw new IllegalArgumentException("width and height must be > 0");
        return new Bitmap(new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB), config);
    }

    public static Bitmap createBitmap(int[] colors, int width, int height, Config config) {
        Bitmap b = createBitmap(width, height, config);
        b.setPixels(colors, 0, width, 0, 0, width, height);
        return b;
    }

    public static Bitmap createBitmap(Bitmap src) { return src.copy(src.config, true); }

    public static Bitmap createBitmap(Bitmap source, int x, int y, int width, int height) {
        Bitmap b = createBitmap(width, height, source.config);
        int[] px = new int[width * height];
        source.getPixels(px, 0, width, x, y, width, height);
        b.setPixels(px, 0, width, 0, 0, width, height);
        return b;
    }

    public static Bitmap createScaledBitmap(Bitmap src, int dstWidth, int dstHeight, boolean filter) {
        Bitmap b = createBitmap(dstWidth, dstHeight, src.config);
        b.image.getGraphics().drawImage(src.image.getScaledInstance(dstWidth, dstHeight,
                filter ? java.awt.Image.SCALE_SMOOTH : java.awt.Image.SCALE_FAST), 0, 0, null);
        return b;
    }

    public int getWidth() { return image.getWidth(); }

    public int getHeight() { return image.getHeight(); }

    public Config getConfig() { return config; }

    public int getByteCount() { return getWidth() * getHeight() * 4; }

    public int getRowBytes() { return getWidth() * 4; }

    public boolean hasAlpha() { return true; }

    public boolean isMutable() { return true; }

    public int getPixel(int x, int y) { return image.getRGB(x, y); }

    public void setPixel(int x, int y, int color) { image.setRGB(x, y, color); }

    public void getPixels(int[] pixels, int offset, int stride, int x, int y, int width, int height) {
        image.getRGB(x, y, width, height, pixels, offset, stride);
    }

    public void setPixels(int[] pixels, int offset, int stride, int x, int y, int width, int height) {
        image.setRGB(x, y, width, height, pixels, offset, stride);
    }

    public void eraseColor(int c) {
        int[] row = new int[getWidth()];
        java.util.Arrays.fill(row, c);
        for (int y = 0; y < getHeight(); y++) image.setRGB(0, y, getWidth(), 1, row, 0, getWidth());
    }

    public Bitmap copy(Config config, boolean isMutable) {
        BufferedImage c = new BufferedImage(getWidth(), getHeight(), BufferedImage.TYPE_INT_ARGB);
        c.getGraphics().drawImage(image, 0, 0, null);
        return new Bitmap(c, config);
    }

    /** Writes JPEG (quality 0 to 100) or PNG; returns false for formats the desktop cannot write. */
    public boolean compress(CompressFormat format, int quality, OutputStream stream) {
        if (recycled) throw new IllegalStateException("Can't compress a recycled bitmap");
        try {
            if (format == CompressFormat.PNG) return ImageIO.write(image, "png", stream);
            if (format != CompressFormat.JPEG) return false;
            BufferedImage rgb = new BufferedImage(getWidth(), getHeight(), BufferedImage.TYPE_INT_RGB);
            rgb.getGraphics().drawImage(image, 0, 0, null);
            Iterator<ImageWriter> it = ImageIO.getImageWritersByFormatName("jpeg");
            if (!it.hasNext()) return false;
            ImageWriter w = it.next();
            ImageWriteParam p = w.getDefaultWriteParam();
            p.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            p.setCompressionQuality(Math.max(0, Math.min(100, quality)) / 100f);
            try (ImageOutputStream out = ImageIO.createImageOutputStream(stream)) {
                w.setOutput(out);
                w.write(null, new IIOImage(rgb, null, null), p);
            } finally {
                w.dispose();
            }
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    public void recycle() { recycled = true; }

    public boolean isRecycled() { return recycled; }
}
