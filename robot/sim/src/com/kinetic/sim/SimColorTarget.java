// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticTunable;
import com.kinetic.KineticVision;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Tunables;

import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.awt.image.DataBufferInt;
import java.lang.reflect.Field;

/**
 * The simulator's color target (VISION plan item 7c S31), started by --sim-camera: a second camera, "Webcam" (the
 * {@link SimCamera#WEBCAM_640} preset: 640 x 480 px, 30 fps), whose image shows three game pieces (yellow, blue, and
 * red ovals on a gray floor) that drift slowly, so a color tuner has something to find. On each camera frame the sim
 * draws the scene ({@link FakeCamera#paintWebcamScene}, the same drawing the "Webcam" stream shows), thresholds its own
 * pixels like OpenCV's {@code inRange} on HSV (hue 0 to 180, saturation and value 0 to 255) inside the region of
 * interest, groups the pixels that pass into blobs (4-connected, at least {@value #MIN_BLOB_PX} px), and publishes
 * through {@link KineticVision}: one {@code Webcam/box/*} entry per blob (largest first, image pixels, angle 0),
 * {@code Webcam/imageW} and {@code imageH}, and {@code Webcam/valid} (false when no blob passes, so overlays hide the
 * last boxes).
 *
 * <p>Tunables ({@value #GROUP}): {@code lower} and {@code upper} (3 values each: hue, saturation, value) and
 * {@code roi} (4 values: left, top, right, and bottom in unity-center coordinates, -1 to 1 with y up, as the FTC SDK's
 * {@code ImageRegion.asUnityCenterCoordinates}). Each is a final array, so its length is fixed: Tunables copies a write
 * into it and refuses one with another number of values. No random draws: the pieces move with the sim clock only.
 */
final class SimColorTarget {
    /** The camera's name (its stream and its KineticVision handle). */
    static final String CAMERA = "Webcam";
    /** The tunables' group. */
    static final String GROUP = "Sim/Color";
    /** The smallest blob that counts, in camera pixels. */
    static final int MIN_BLOB_PX = 50;
    /** The game pieces: yellow, blue, and red (RGB), each with its own slow drift ({@link #pieceRect}). */
    static final int[] PIECE_RGB = {0xF0C81E, 0x235AD7, 0xD71E32};
    static final int PIECES = PIECE_RGB.length;
    /** Background above the floor and the floor (low saturation: no default range picks them up). */
    static final int WALL_RGB = 0x181C22, FLOOR_RGB = 0x3C4046;
    /** Where the floor starts, camera pixels from the top. */
    static final int FLOOR_Y = 200;

    /** The yellow piece's range by default. */
    static final double[] DEFAULT_LOWER = {15, 100, 100}, DEFAULT_UPPER = {35, 255, 255};
    static final double[] DEFAULT_ROI = {-1, 1, 1, -1};

    @KineticTunable(label = "Lower HSV", min = 0, max = 255, description = "The lowest hue, saturation, and value a"
            + " pixel of the simulated Webcam may have to count as a game piece (OpenCV scale: hue 0 to 180,"
            + " saturation and value 0 to 255).")
    private final double[] lower = DEFAULT_LOWER.clone();
    @KineticTunable(label = "Upper HSV", min = 0, max = 255, description = "The highest hue, saturation, and value a"
            + " pixel of the simulated Webcam may have to count as a game piece (OpenCV scale: hue 0 to 180,"
            + " saturation and value 0 to 255).")
    private final double[] upper = DEFAULT_UPPER.clone();
    @KineticTunable(label = "Region of interest", min = -1, max = 1, description = "The part of the simulated Webcam's"
            + " image searched for game pieces: left, top, right, and bottom, from -1 to 1 with y up (-1, 1, 1, -1 is"
            + " the whole image).")
    private final double[] roi = DEFAULT_ROI.clone();

    final SimCamera camera = SimCamera.webcam640();
    final KineticVision vision = Kinetic.vision(CAMERA);
    final int width = camera.widthPx, height = camera.heightPx;

    /** The camera image the sim thresholds (drawn on the sim thread only). */
    private final BufferedImage frame = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
    private final int[] pixels = ((DataBufferInt) frame.getRaster().getDataBuffer()).getData();
    /** 1 for a pixel that passed, 2 once it joined a blob (reused). */
    private final byte[] mask = new byte[width * height];
    private final int[] stack = new int[width * height];
    /** This frame's blobs, largest first: {cx, cy, w, h, pixels}. */
    final double[][] blobs = new double[KineticVision.MAX_DETECTIONS][5];
    int blobCount;
    /** The sim time of the last frame, which the stream draws (-1 before the first). */
    private volatile double sceneT = -1;
    private volatile int published;

    /** Registers lower, upper, and roi as tunables under {@value #GROUP} (saved values apply now). */
    void registerTunables() {
        Tunables t = KineticCore.get().tunables();
        for (String name : new String[]{"lower", "upper", "roi"}) {
            try {
                Field f = SimColorTarget.class.getDeclaredField(name);
                t.registerField(GROUP, name, f, this, Tunables.SOURCE_KINETIC);
            } catch (NoSuchFieldException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    /**
     * Sets the thresholds and the region of interest in place, as the app's tunable writes do (3, 3, and 4 values;
     * another length throws IllegalArgumentException, as Tunables refuses it).
     */
    void set(double[] lower, double[] upper, double[] roi) {
        copyInto(lower, this.lower);
        copyInto(upper, this.upper);
        copyInto(roi, this.roi);
    }

    private static void copyInto(double[] src, double[] dst) {
        if (src == null || src.length != dst.length) {
            throw new IllegalArgumentException("expected " + dst.length + " values");
        }
        System.arraycopy(src, 0, dst, 0, dst.length);
    }

    /** The sim time of the frame the stream should show, or -1 before the first frame. */
    double sceneTime() {
        return sceneT;
    }

    /** How many boxes the last frame published. */
    int boxesPublished() {
        return published;
    }

    /**
     * One sim loop at {@code simTimeSec}: on a new camera frame, draws the scene, finds the blobs, and publishes them.
     * Returns true when this loop was a frame. The tunable arrays are read once per frame (an app write lands between
     * frames, or at worst splits one frame's values).
     */
    boolean step(double simTimeSec) {
        if (!camera.newFrame(simTimeSec)) return false;
        render(simTimeSec);
        int n = findBlobs(lower, upper, roi);
        vision.imageSize(width, height);
        if (n == 0) {
            vision.noTarget();
        } else {
            vision.valid(true);
            for (int i = 0; i < n; i++) vision.box(blobs[i][0], blobs[i][1], blobs[i][2], blobs[i][3], 0);
        }
        vision.send();
        published = n;
        sceneT = simTimeSec;
        return true;
    }

    /** Draws the scene at {@code t} into the image the sim thresholds. */
    void render(double t) {
        Graphics2D g = frame.createGraphics();
        try {
            FakeCamera.paintWebcamScene(g, width, height, t, 1);
        } finally {
            g.dispose();
        }
    }

    /** The image the sim thresholds (for tests). */
    BufferedImage frame() {
        return frame;
    }

    /**
     * Where piece {@code i} is at {@code t} seconds: out = {x, y, w, h}, whole camera pixels (the oval's bounding
     * rectangle, as drawn). The pieces never overlap and stay inside the image.
     */
    static void pieceRect(int i, double t, int[] out) {
        double cx, cy, w;
        if (i == 0) {
            cx = 320 + 60 * Math.sin(0.5 * t);
            cy = 330 + 40 * Math.sin(0.35 * t + 1);
            w = 110 + 20 * Math.sin(0.4 * t);
        } else if (i == 1) {
            cx = 115 + 25 * Math.sin(0.45 * t + 2);
            cy = 300 + 50 * Math.sin(0.3 * t);
            w = 80 + 15 * Math.sin(0.5 * t + 1);
        } else {
            cx = 530 + 25 * Math.sin(0.4 * t + 4);
            cy = 290 + 50 * Math.sin(0.33 * t + 2);
            w = 85 + 15 * Math.sin(0.45 * t + 3);
        }
        double h = 0.75 * w;
        out[0] = (int) Math.round(cx - w / 2);
        out[1] = (int) Math.round(cy - h / 2);
        out[2] = (int) Math.round(w);
        out[3] = (int) Math.round(h);
    }

    /**
     * Thresholds the last rendered image with {@code lo} and {@code hi} (3 values each: HSV, OpenCV scale, inclusive)
     * inside {@code region}, and fills {@link #blobs} with the blobs, largest first. Returns how many.
     */
    int findBlobs(double[] lo, double[] hi, double[] region) {
        int w = width, h = height;
        int[] r = roiPixels(region, w, h);
        double h0 = lo[0], s0 = lo[1], v0 = lo[2];
        double h1 = hi[0], s1 = hi[1], v1 = hi[2];
        byte[] m = mask;
        java.util.Arrays.fill(m, (byte) 0);
        int lastRgb = -1;
        boolean lastPass = false;
        for (int y = r[1]; y < r[3]; y++) {
            for (int x = r[0]; x < r[2]; x++) {
                int i = y * w + x;
                int rgb = pixels[i] & 0xFFFFFF;
                if (rgb != lastRgb) { // runs of one color are common: convert each new color once
                    lastRgb = rgb;
                    int hsv = hsv(rgb);
                    int hh = hsv >> 16, ss = (hsv >> 8) & 0xFF, vv = hsv & 0xFF;
                    lastPass = hh >= h0 && hh <= h1 && ss >= s0 && ss <= s1 && vv >= v0 && vv <= v1;
                }
                if (lastPass) m[i] = 1;
            }
        }
        int n = 0;
        for (int y = r[1]; y < r[3]; y++) {
            for (int x = r[0]; x < r[2]; x++) {
                int start = y * w + x;
                if (m[start] != 1) continue;
                int minX = x, maxX = x, minY = y, maxY = y, count = 0, top = 0;
                m[start] = 2;
                stack[top++] = start;
                while (top > 0) {
                    int p = stack[--top];
                    int px = p % w, py = p / w;
                    count++;
                    if (px < minX) minX = px;
                    if (px > maxX) maxX = px;
                    if (py < minY) minY = py;
                    if (py > maxY) maxY = py;
                    if (px > 0 && m[p - 1] == 1) {
                        m[p - 1] = 2;
                        stack[top++] = p - 1;
                    }
                    if (px < w - 1 && m[p + 1] == 1) {
                        m[p + 1] = 2;
                        stack[top++] = p + 1;
                    }
                    if (py > 0 && m[p - w] == 1) {
                        m[p - w] = 2;
                        stack[top++] = p - w;
                    }
                    if (py < h - 1 && m[p + w] == 1) {
                        m[p + w] = 2;
                        stack[top++] = p + w;
                    }
                }
                if (count < MIN_BLOB_PX) continue;
                n = insert(n, (minX + maxX + 1) / 2.0, (minY + maxY + 1) / 2.0, maxX - minX + 1, maxY - minY + 1,
                        count);
            }
        }
        blobCount = n;
        return n;
    }

    /** Adds a blob in size order (largest first), keeping at most {@link KineticVision#MAX_DETECTIONS}. */
    private int insert(int n, double cx, double cy, double bw, double bh, int count) {
        int cap = blobs.length;
        int j = n < cap ? n : cap - 1;
        if (n >= cap && blobs[j][4] >= count) return n;
        while (j > 0 && blobs[j - 1][4] < count) {
            System.arraycopy(blobs[j - 1], 0, blobs[j], 0, 5);
            j--;
        }
        double[] b = blobs[j];
        b[0] = cx;
        b[1] = cy;
        b[2] = bw;
        b[3] = bh;
        b[4] = count;
        return n < cap ? n + 1 : n;
    }

    /**
     * The region of interest in pixels: {x0, y0, x1, y1} (x1 and y1 exclusive), from unity-center {left, top, right,
     * bottom} (y up). The whole image without 4 values.
     */
    static int[] roiPixels(double[] region, int w, int h) {
        if (region == null || region.length != 4) return new int[]{0, 0, w, h};
        double l = Math.min(region[0], region[2]), rt = Math.max(region[0], region[2]);
        double t = Math.max(region[1], region[3]), b = Math.min(region[1], region[3]);
        if (Double.isNaN(l) || Double.isNaN(rt) || Double.isNaN(t) || Double.isNaN(b)) return new int[]{0, 0, w, h};
        int x0 = clampPx((l + 1) / 2 * w, w), x1 = clampPx((rt + 1) / 2 * w, w);
        int y0 = clampPx((1 - t) / 2 * h, h), y1 = clampPx((1 - b) / 2 * h, h);
        return new int[]{x0, y0, x1, y1};
    }

    private static int clampPx(double v, int max) {
        return (int) Math.max(0, Math.min(max, Math.round(v)));
    }

    /**
     * OpenCV's 8-bit RGB to HSV: hue 0 to 180 (degrees halved), saturation and value 0 to 255, each rounded. Returns
     * (h &lt;&lt; 16) | (s &lt;&lt; 8) | v.
     */
    static int hsv(int rgb) {
        int r = (rgb >> 16) & 0xFF, g = (rgb >> 8) & 0xFF, b = rgb & 0xFF;
        int max = Math.max(r, Math.max(g, b)), min = Math.min(r, Math.min(g, b)), d = max - min;
        int s = max == 0 ? 0 : (int) Math.round(255.0 * d / max);
        double hue;
        if (d == 0) hue = 0;
        else if (max == r) hue = 60.0 * (g - b) / d;
        else if (max == g) hue = 120 + 60.0 * (b - r) / d;
        else hue = 240 + 60.0 * (r - g) / d;
        if (hue < 0) hue += 360;
        int hh = (int) Math.round(hue / 2);
        if (hh >= 180) hh -= 180;
        return hh << 16 | s << 8 | max;
    }
}
