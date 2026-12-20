package android.graphics;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;

import javax.imageio.ImageIO;

/** Desktop stand-in for Android's {@code BitmapFactory}: decodes what Java's ImageIO reads (JPEG, PNG, BMP, GIF). */
public class BitmapFactory {
    public static class Options {
        public boolean inJustDecodeBounds;
        public int inSampleSize;
        public Bitmap.Config inPreferredConfig = Bitmap.Config.ARGB_8888;
        public int outWidth;
        public int outHeight;
    }

    public static Bitmap decodeByteArray(byte[] data, int offset, int length) {
        return decodeStream(new ByteArrayInputStream(data, offset, length));
    }

    public static Bitmap decodeByteArray(byte[] data, int offset, int length, Options opts) {
        return decodeByteArray(data, offset, length);
    }

    public static Bitmap decodeStream(InputStream is) {
        try {
            BufferedImage img = ImageIO.read(is);
            return img == null ? null : Bitmap.fromImage(img);
        } catch (IOException e) {
            return null;
        }
    }

    public static Bitmap decodeFile(String pathName) {
        try {
            BufferedImage img = ImageIO.read(new File(pathName));
            return img == null ? null : Bitmap.fromImage(img);
        } catch (IOException e) {
            return null;
        }
    }
}
