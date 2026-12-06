package com.kinetic.sim;

import java.util.Random;

/**
 * A simulated camera for the demo robot (VISION-TOOLS-SPEC §5): a pinhole model with a resolution, a field of view (or
 * intrinsics), pixel noise, a frame rate, an exposure, a latency, a maximum range, and a minimum tag area. It decides
 * which AprilTags it can see and measures them; {@link KineticSim} publishes what it measures through its Limelight
 * handle.
 *
 * <p>A tag is visible when it is in front of the camera and within the maximum range, faces the camera (incidence below
 * {@value #MAX_INCIDENCE_DEG} degrees), has every corner inside the image, and covers at least the minimum area.
 * Visibility uses the true geometry (no noise), so a tag near an edge does not flicker; {@link #measure} and
 * {@link #captureAgeMs} add noise from the {@link Random} the caller passes, and draw the same number of values on every
 * call, so a caller's sequence never depends on what was measured.
 *
 * <p>Measurements are in the camera frame the FTC SDK's {@code ftcPose} uses: x right, y forward (out of the lens), z
 * up, in inches. Pixels have their origin at the top-left corner of the image, u to the right and v down. A camera
 * mounted upside down ({@link #setPose}'s {@code rolled180}) reports in its own rolled frame, as a real one does.
 *
 * <p>The presets are estimates for a demo robot, not measured values. Not thread-safe: use one instance from one thread.
 */
public final class SimCamera {
    /** Preset names (estimates, labeled as such). */
    public static final String LIMELIGHT_3A = "Limelight 3A (estimate)", WEBCAM_640 = "Webcam 640x480 (estimate)";
    /** A tag seen at more than this angle off its face is edge-on and not decoded. */
    public static final double MAX_INCIDENCE_DEG = 65;
    /** The lowest frame rate; a lower, zero, or missing fps reads as this (so the frame period stays finite). */
    public static final double MIN_FPS = 1;
    /** Corners closer to the lens plane than this (inches) count as behind the camera. */
    static final double NEAR_IN = 0.1;
    /**
     * Range error (1 sigma) as a fraction of the distance at 60 in, growing in proportion to the distance (the same
     * model as the sim's vision pose, {@link KineticSim#VISION_RANGE_SIGMA}).
     */
    static final double RANGE_SIGMA_AT_60 = 0.015;
    /** Tag yaw error (1 sigma), degrees: this much up close plus 1 degree per 100 in. */
    static final double YAW_SIGMA_DEG = 0.5;

    /** The preset or description this camera was made from. */
    public final String label;
    public final int widthPx, heightPx;
    /** Intrinsics: focal lengths and principal point, pixels. */
    public final double fx, fy, cx, cy;
    /** Pixel noise of a detected corner: mean and standard deviation, pixels. */
    public final double pixelNoiseMeanPx, pixelNoiseStdPx;
    /** Frames per second, at least {@link #MIN_FPS}. */
    public final double fps;
    public final double exposureMs, latencyMeanMs, latencyStdMs;
    /** Tags farther than this (camera to tag center, inches) are not seen. */
    public final double maxRangeIn;
    /** Tags whose image covers fewer square pixels than this are not decoded. */
    public final double minAreaPx;

    // camera pose (field frame, inches): position and the forward, right, and up axes
    private final double[] pos = new double[3], fwd = {1, 0, 0}, right = {0, -1, 0}, up = {0, 0, 1};
    private double nextFrameT = Double.NaN;

    /**
     * A camera from its intrinsics. Sizes below 1 pixel read as 1; a focal length that is not positive reads as a 60
     * degree field of view; noise and latency deviations below 0 read as 0.
     */
    public SimCamera(String label, int widthPx, int heightPx, double fx, double fy, double cx, double cy,
            double pixelNoiseMeanPx, double pixelNoiseStdPx, double fps, double exposureMs, double latencyMeanMs,
            double latencyStdMs, double maxRangeIn, double minAreaPx) {
        this.label = label;
        this.widthPx = Math.max(1, widthPx);
        this.heightPx = Math.max(1, heightPx);
        this.fx = fx > 0 ? fx : focal(this.widthPx, 60);
        this.fy = fy > 0 ? fy : focal(this.heightPx, 60);
        this.cx = cx;
        this.cy = cy;
        this.pixelNoiseMeanPx = finite(pixelNoiseMeanPx);
        this.pixelNoiseStdPx = Math.max(0, finite(pixelNoiseStdPx));
        this.fps = fps >= MIN_FPS && !Double.isInfinite(fps) ? fps : MIN_FPS;
        this.exposureMs = Math.max(0, finite(exposureMs));
        this.latencyMeanMs = Math.max(0, finite(latencyMeanMs));
        this.latencyStdMs = Math.max(0, finite(latencyStdMs));
        this.maxRangeIn = maxRangeIn > 0 ? maxRangeIn : Double.POSITIVE_INFINITY;
        this.minAreaPx = Math.max(0, finite(minAreaPx));
    }

    /** A camera from its horizontal and vertical fields of view (degrees), principal point at the image center. */
    public static SimCamera fromFov(String label, int widthPx, int heightPx, double hfovDeg, double vfovDeg,
            double pixelNoiseMeanPx, double pixelNoiseStdPx, double fps, double exposureMs, double latencyMeanMs,
            double latencyStdMs, double maxRangeIn, double minAreaPx) {
        int w = Math.max(1, widthPx), h = Math.max(1, heightPx);
        return new SimCamera(label, w, h, focal(w, hfovDeg), focal(h, vfovDeg), w / 2.0, h / 2.0, pixelNoiseMeanPx,
                pixelNoiseStdPx, fps, exposureMs, latencyMeanMs, latencyStdMs, maxRangeIn, minAreaPx);
    }

    /** "Limelight 3A (estimate)": 640 x 480, 54.5 x 42 degrees, 50 fps, about 20 ms of latency. */
    public static SimCamera limelight3A() {
        return fromFov(LIMELIGHT_3A, 640, 480, 54.5, 42, 0, 0.4, 50, 4, 20, 2, 130, 40);
    }

    /** "Webcam 640x480 (estimate)": a common USB webcam, 60 x 46.8 degrees, 30 fps, about 45 ms of latency. */
    public static SimCamera webcam640() {
        return fromFov(WEBCAM_640, 640, 480, 60, 46.8, 0, 0.8, 30, 15, 45, 8, 100, 80);
    }

    /** A preset by its name ({@link #LIMELIGHT_3A} or {@link #WEBCAM_640}), or null. */
    public static SimCamera preset(String name) {
        if (LIMELIGHT_3A.equals(name)) return limelight3A();
        if (WEBCAM_640.equals(name)) return webcam640();
        return null;
    }

    /** Focal length (pixels) that spans {@code sizePx} over a field of view of {@code fovDeg} (kept within 1 to 179). */
    static double focal(double sizePx, double fovDeg) {
        double f = Double.isNaN(fovDeg) ? 60 : Math.max(1, Math.min(179, fovDeg));
        return sizePx / 2 / Math.tan(Math.toRadians(f) / 2);
    }

    private static double finite(double v) {
        return Double.isNaN(v) || Double.isInfinite(v) ? 0 : v;
    }

    /** Horizontal field of view, degrees. */
    public double hfovDeg() {
        return Math.toDegrees(2 * Math.atan(widthPx / 2.0 / fx));
    }

    /** Vertical field of view, degrees. */
    public double vfovDeg() {
        return Math.toDegrees(2 * Math.atan(heightPx / 2.0 / fy));
    }

    /** Seconds between frames (finite: the fps is at least {@link #MIN_FPS}). */
    public double framePeriodSec() {
        return 1 / fps;
    }

    /**
     * True when a new frame is ready at time {@code tSec} (seconds, increasing): the first call, then once per frame
     * period. A loop slower than the camera gets a frame every call. A clock that jumps back by more than a frame
     * period starts over (a frame at once).
     */
    public boolean newFrame(double tSec) {
        double period = framePeriodSec();
        if (!Double.isNaN(nextFrameT) && tSec < nextFrameT - 2 * period) nextFrameT = Double.NaN; // the clock went back
        if (!Double.isNaN(nextFrameT) && tSec < nextFrameT - 1e-9) return false;
        nextFrameT = Double.isNaN(nextFrameT) ? tSec + period : nextFrameT + period;
        if (nextFrameT <= tSec) nextFrameT = tSec + period; // the loop fell behind: no burst of frames
        return true;
    }

    /**
     * Places the camera: lens at (x, y, z) in the field frame (inches), looking along the field heading {@code yawRad}
     * and {@code pitchUpRad} above the horizontal. {@code rolled180}: mounted upside down, so its right and up axes (and
     * the image) are flipped.
     */
    public void setPose(double x, double y, double z, double yawRad, double pitchUpRad, boolean rolled180) {
        pos[0] = x;
        pos[1] = y;
        pos[2] = z;
        double cyaw = Math.cos(yawRad), syaw = Math.sin(yawRad), cp = Math.cos(pitchUpRad), sp = Math.sin(pitchUpRad);
        fwd[0] = cyaw * cp;
        fwd[1] = syaw * cp;
        fwd[2] = sp;
        double s = rolled180 ? -1 : 1;
        right[0] = s * syaw;
        right[1] = -s * cyaw;
        right[2] = 0;
        // up = right x forward
        up[0] = right[1] * fwd[2] - right[2] * fwd[1];
        up[1] = right[2] * fwd[0] - right[0] * fwd[2];
        up[2] = right[0] * fwd[1] - right[1] * fwd[0];
    }

    /**
     * Looks at one tag from the current pose and fills {@code o} (its id, distance, camera-frame position, angles, image
     * corners, area, and decision margin), whether or not it is visible. Returns {@link Obs#visible}. No allocation and
     * no random draws.
     */
    public boolean observe(Tag t, Obs o) {
        o.id = t.id;
        double dx = t.c[0] - pos[0], dy = t.c[1] - pos[1], dz = t.c[2] - pos[2];
        o.range = Math.sqrt(dx * dx + dy * dy + dz * dz);
        o.fieldBearingRad = Math.atan2(dy, dx);
        o.x = dx * right[0] + dy * right[1] + dz * right[2];
        o.y = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
        o.z = dx * up[0] + dy * up[1] + dz * up[2];
        o.txDeg = Math.toDegrees(Math.atan2(o.x, o.y));
        o.tyDeg = Math.toDegrees(Math.atan2(o.z, o.y));
        double inv = 1 / Math.max(1e-9, o.range);
        double faceDot = -(t.n[0] * dx + t.n[1] * dy + t.n[2] * dz) * inv; // the tag's normal against the way to the lens
        o.incidenceDeg = Math.toDegrees(Math.acos(Math.max(-1, Math.min(1, faceDot))));
        // the tag's orientation in the camera frame: 0, 0, 0 when it faces the lens squarely and stands upright
        double nx = dot(t.n, right), ny = dot(t.n, fwd), nz = dot(t.n, up);
        o.yawDeg = Math.toDegrees(Math.atan2(nx, -ny));
        o.pitchDeg = Math.toDegrees(Math.atan2(nz, Math.hypot(nx, ny)));
        o.rollDeg = Math.toDegrees(Math.atan2(dot(t.right, up), dot(t.right, right)));
        boolean inFront = true, inImage = true;
        double[] corner = o.scratch;
        for (int k = 0; k < 4; k++) {
            t.corner(k, corner);
            double cxIn = corner[0] - pos[0], cyIn = corner[1] - pos[1], czIn = corner[2] - pos[2];
            double xc = cxIn * right[0] + cyIn * right[1] + czIn * right[2];
            double yc = cxIn * fwd[0] + cyIn * fwd[1] + czIn * fwd[2];
            double zc = cxIn * up[0] + cyIn * up[1] + czIn * up[2];
            if (yc < NEAR_IN) {
                inFront = false;
                o.corners[2 * k] = Double.NaN;
                o.corners[2 * k + 1] = Double.NaN;
                continue;
            }
            double u = this.cx + fx * xc / yc, v = this.cy - fy * zc / yc;
            o.corners[2 * k] = u;
            o.corners[2 * k + 1] = v;
            if (u < 0 || u > widthPx || v < 0 || v > heightPx) inImage = false;
        }
        o.areaPx = inFront ? quadArea(o.corners) : 0;
        o.margin = Math.min(100, 1.2 * Math.sqrt(o.areaPx));
        o.inFront = inFront;
        o.inImage = inFront && inImage;
        o.visible = inFront && inImage && o.range <= maxRangeIn && o.incidenceDeg < MAX_INCIDENCE_DEG
                && o.areaPx >= minAreaPx;
        return o.visible;
    }

    /**
     * One noisy measurement of an observed tag, written into {@code out}: x, y, z (inches, camera frame), yaw, pitch,
     * roll (degrees), and the decision margin. The range error grows with the distance; the pixel noise moves the
     * point across the line of sight by its angle ({@code noise / focal length}). Always draws 4 values from {@code r}.
     */
    public void measure(Obs o, Random r, double[] out) {
        double d = Math.max(1e-6, o.range);
        double g1 = r.nextGaussian(), g2 = r.nextGaussian(), g3 = r.nextGaussian(), g4 = r.nextGaussian();
        double s = 1 + g1 * RANGE_SIGMA_AT_60 * (d / 60);
        double ax = (pixelNoiseMeanPx + pixelNoiseStdPx * g2) / fx; // radians: a pixel error to the right
        double az = (pixelNoiseMeanPx + pixelNoiseStdPx * g3) / fy; // radians: a pixel error downward
        out[0] = o.x * s + o.y * ax;
        out[1] = o.y * s;
        out[2] = o.z * s - o.y * az;
        out[3] = o.yawDeg + g4 * (YAW_SIGMA_DEG + d / 100);
        out[4] = o.pitchDeg;
        out[5] = o.rollDeg;
        out[6] = o.margin;
    }

    /**
     * The total age of a frame when it is published, milliseconds: half the exposure plus the latency (mean plus its
     * noise, never below 0). Always draws 1 value from {@code r}.
     */
    public double captureAgeMs(Random r) {
        double lat = latencyMeanMs + latencyStdMs * r.nextGaussian();
        return exposureMs / 2 + Math.max(0, lat);
    }

    /**
     * The observed corners with pixel noise (for drawing tag outlines): {u0, v0, ..., u3, v3}, in the order of
     * {@link Tag#corner}. Always draws 8 values from {@code r}.
     */
    public void noisyCorners(Obs o, Random r, double[] out) {
        for (int i = 0; i < 8; i++) out[i] = o.corners[i] + pixelNoiseMeanPx + pixelNoiseStdPx * r.nextGaussian();
    }

    static double dot(double[] a, double[] b) {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    }

    /** Area of the quadrilateral {u0, v0, ..., u3, v3} (shoelace formula), square pixels. */
    static double quadArea(double[] c) {
        double a = 0;
        for (int k = 0; k < 4; k++) {
            int j = (k + 1) % 4;
            a += c[2 * k] * c[2 * j + 1] - c[2 * j] * c[2 * k + 1];
        }
        return Math.abs(a) / 2;
    }

    @Override
    public String toString() {
        return String.format(java.util.Locale.US, "%s: %d x %d px, %.1f x %.1f deg, %.0f fps", label, widthPx,
                heightPx, hfovDeg(), vfovDeg(), fps);
    }

    /** A square AprilTag in the field frame: its id, center, outward normal (the way it faces), and side length. */
    public static final class Tag {
        public final int id;
        public final double size;
        final double[] c, n, right, up;

        /**
         * A tag centered at (x, y, z) facing along (nx, ny, nz) (normalized here), {@code size} inches on a side. It
         * stands upright: its top edge is level, unless it faces straight up or down (then its top points along +y).
         */
        public Tag(int id, double x, double y, double z, double nx, double ny, double nz, double size) {
            this.id = id;
            this.size = size;
            double len = Math.sqrt(nx * nx + ny * ny + nz * nz);
            if (!(len > 1e-12)) {
                nx = 1;
                ny = 0;
                nz = 0;
                len = 1;
            }
            c = new double[]{x, y, z};
            n = new double[]{nx / len, ny / len, nz / len};
            // right (as seen from the front) = up-world x normal; level unless the tag faces straight up or down
            double rx = -n[1], ry = n[0];
            double rl = Math.hypot(rx, ry);
            right = rl > 1e-9 ? new double[]{rx / rl, ry / rl, 0} : new double[]{n[2] > 0 ? 1 : -1, 0, 0};
            up = new double[]{n[1] * right[2] - n[2] * right[1], n[2] * right[0] - n[0] * right[2],
                    n[0] * right[1] - n[1] * right[0]};
        }

        /** The tag's center, {x, y, z} (a copy). */
        public double[] center() {
            return c.clone();
        }

        /** Corner {@code k} into out {x, y, z}: 0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left (from the front). */
        public void corner(int k, double[] out) {
            double h = size / 2;
            double su = k == 0 || k == 3 ? -h : h; // left or right
            double sv = k < 2 ? h : -h; // top or bottom
            for (int i = 0; i < 3; i++) out[i] = c[i] + su * right[i] + sv * up[i];
        }

        /**
         * Four tags in a 2 x 2 grid around (x, y, z), facing along (nx, ny, nz), {@code size} inches on a side and
         * {@code spacing} inches apart (center to center): {@code firstId} top-left, then top-right, bottom-left, and
         * bottom-right (from the front).
         */
        public static Tag[] grid(int firstId, double x, double y, double z, double nx, double ny, double nz,
                double size, double spacing) {
            Tag probe = new Tag(firstId, x, y, z, nx, ny, nz, size);
            double h = spacing / 2;
            Tag[] out = new Tag[4];
            for (int i = 0; i < 4; i++) {
                double su = i % 2 == 0 ? -h : h, sv = i < 2 ? h : -h;
                out[i] = new Tag(firstId + i, x + su * probe.right[0] + sv * probe.up[0],
                        y + su * probe.right[1] + sv * probe.up[1], z + su * probe.right[2] + sv * probe.up[2], nx, ny,
                        nz, size);
            }
            return out;
        }
    }

    /** What {@link #observe} saw of one tag (reused; no allocation per loop). */
    public static final class Obs {
        public int id;
        /** Camera to tag center, inches, and the field bearing from the camera to the tag (radians, horizontal). */
        public double range, fieldBearingRad;
        /** The tag center in the camera frame (x right, y forward, z up), inches. */
        public double x, y, z;
        /** Angles to the tag center: tx positive to the right, ty positive up (degrees). */
        public double txDeg, tyDeg;
        /** The angle between the tag's face normal and the way to the lens, degrees (0 = straight on). */
        public double incidenceDeg;
        /** The tag's orientation in the camera frame, degrees (0, 0, 0 = facing the lens squarely and upright). */
        public double yawDeg, pitchDeg, rollDeg;
        /** Image corners {u0, v0, ..., u3, v3} (pixels; NaN for a corner behind the camera), and the area they cover. */
        public final double[] corners = new double[8];
        public double areaPx;
        /** A decision margin like the FTC SDK's, from the tag's size in the image (0 to 100). */
        public double margin;
        public boolean inFront, inImage, visible;
        final double[] scratch = new double[3];
    }
}
