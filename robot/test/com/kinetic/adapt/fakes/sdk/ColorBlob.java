package com.kinetic.adapt.fakes.sdk;

/**
 * Stand-in for SDK 12 {@code ColorBlobLocatorProcessor.Blob} (javap 12.0.0): a public abstract class with
 * {@code getBoxFit()} ({@code RotatedRect}), {@code getContourArea()} ({@code int}), {@code getDensity()},
 * {@code getAspectRatio()}, {@code getCircularity()}, and {@code getArcLength()}. As in the SDK, the blobs a processor
 * returns are a private implementation class ({@code BlobImpl}), made with {@link #of}.
 */
public abstract class ColorBlob {
    public abstract RotatedRect getBoxFit();

    public abstract int getContourArea();

    public abstract double getDensity();

    public abstract double getAspectRatio();

    public abstract double getCircularity();

    public abstract double getArcLength();

    /** A blob whose box fit is centered at (cx, cy), w by h pixels, turned {@code angle} degrees. */
    public static ColorBlob of(double cx, double cy, double w, double h, double angle) {
        return new BlobImpl(new RotatedRect(new Point(cx, cy), new Size(w, h), angle));
    }

    /** A blob whose {@code getBoxFit()} returns {@code box} as is (null, or a box with null parts). */
    public static ColorBlob withBox(RotatedRect box) {
        return new BlobImpl(box);
    }

    private static final class BlobImpl extends ColorBlob {
        private final RotatedRect box;

        BlobImpl(RotatedRect box) {
            this.box = box;
        }

        @Override
        public RotatedRect getBoxFit() {
            return box;
        }

        @Override
        public int getContourArea() {
            return box == null || box.size == null ? 0 : (int) (box.size.width * box.size.height);
        }

        @Override
        public double getDensity() {
            return 0.8;
        }

        @Override
        public double getAspectRatio() {
            return box == null || box.size == null || box.size.height == 0 ? 1 : box.size.width / box.size.height;
        }

        @Override
        public double getCircularity() {
            return 0.5;
        }

        @Override
        public double getArcLength() {
            return 40;
        }
    }
}
