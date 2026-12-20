// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.auto.KineticFrames;
import com.kinetic.core.Json;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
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
 * <p>The Limelight angles ({@link Obs#limelightTxDeg}, {@link Obs#limelightTyDeg}) are what the sim's Limelight reports
 * for a tag: the convention the app's camera model calls {@code sim} ({@code field/cameraModel.ts} {@code predictTxTy},
 * which the 3D page's Camera check uses): tx = -(field bearing to the tag center - camera yaw), right positive; ty =
 * the elevation of the tag center above the lens - camera pitch, up positive; both negated for a camera rolled 180
 * degrees. Off the image center they differ a little from the pinhole angles ({@link Obs#txDeg}, {@link Obs#tyDeg});
 * which one a real Limelight matches is not yet checked on a bench.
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
    // the same pose as angles, for the Limelight angles (radians; rolled: mounted upside down)
    private double yawRad, pitchRad;
    private boolean rolled;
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
        this.yawRad = yawRad;
        this.pitchRad = pitchUpRad;
        rolled = rolled180;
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
        o.center[0] = t.c[0];
        o.center[1] = t.c[1];
        o.center[2] = t.c[2];
        // the Limelight angles (the class comment): a bearing in the floor plane and an elevation, then the roll
        double llTx = -Math.toDegrees(wrapRad(o.fieldBearingRad - yawRad));
        double llTy = Math.toDegrees(Math.atan2(dz, Math.max(1e-6, Math.hypot(dx, dy)))) - Math.toDegrees(pitchRad);
        if (rolled) {
            llTx = -llTx;
            llTy = -llTy;
        }
        o.limelightTxDeg = llTx;
        o.limelightTyDeg = llTy;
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

    /** An angle wrapped into [-pi, pi], radians. */
    static double wrapRad(double a) {
        a %= 2 * Math.PI;
        if (a > Math.PI) a -= 2 * Math.PI;
        if (a < -Math.PI) a += 2 * Math.PI;
        return a;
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

    // --- v1-simll ---
    /** The format of a tag layout file ({@code app/src/field/tagLayouts/*.json}). */
    public static final String TAG_LAYOUT_FORMAT = "kinetic.tagLayout/1";
    /** A layout's {@code frame.convention} for the DECODE frame, which Kinetic's {@code ftc} frame already is. */
    public static final String DECODE_CONVENTION = "decode";
    /** The largest tag layout file read, in bytes. */
    static final int MAX_LAYOUT_BYTES = 1024 * 1024;

    /** The posed tags of a tag layout file, converted to the sim's Pedro frame. */
    public static final class Layout {
        /** The layout's name (or id, or the file name). */
        public final String name;
        /** Its tags that have a field pose, in the Pedro frame (inches); empty when none has one. */
        public final Tag[] tags;
        /** How many of its tags have no field pose (and were skipped). */
        public final int skipped;
        /** True when its poses were turned 180 degrees into Kinetic's {@code ftc} frame (see {@link #turnsLayout}). */
        public final boolean turned;

        Layout(String name, Tag[] tags, int skipped, boolean turned) {
            this.name = name;
            this.tags = tags;
            this.skipped = skipped;
            this.turned = turned;
        }
    }

    /**
     * True when a layout's poses must be turned 180 degrees about +Z to land in Kinetic's {@code ftc} frame. Kinetic's
     * {@code ftc} frame ({@link KineticFrames}) has +X toward the audience wall: a robot at (0, 0) with heading 0 faces
     * the audience. That is the DECODE frame (its goals are at negative X, away from the audience). CENTERSTAGE and
     * INTO THE DEEP put the audience at negative X (their audience wall tags are at x = -70.25), so a layout without
     * the {@value #DECODE_CONVENTION} convention is turned.
     *
     * @param convention the layout's {@code frame.convention}, or null
     */
    public static boolean turnsLayout(String convention) {
        return !DECODE_CONVENTION.equals(convention);
    }

    /**
     * The outward normal (the way the tag faces) of an SDK tag orientation quaternion (w, x, y, z): the tag frame has x
     * to the right, y down, and z into the tag, so the normal is the tag's -z axis in the field frame. Returns
     * {x, y, z}.
     */
    public static double[] tagNormal(double qw, double qx, double qy, double qz) {
        double n = Math.sqrt(qw * qw + qx * qx + qy * qy + qz * qz);
        if (!(n > 1e-12)) return new double[]{1, 0, 0};
        qw /= n;
        qx /= n;
        qy /= n;
        qz /= n;
        return new double[]{-2 * (qx * qz + qw * qy), -2 * (qy * qz - qw * qx), -(1 - 2 * (qx * qx + qy * qy))};
    }

    /**
     * Reads a tag layout file (UTF-8 JSON, {@value #TAG_LAYOUT_FORMAT}) with {@link #parseLayout}.
     *
     * @throws IOException when the file cannot be read or is larger than 1 MB
     * @throws IllegalArgumentException when it is not a tag layout (the message says why)
     */
    public static Layout loadLayout(File f, double fieldIn) throws IOException {
        if (!f.isFile()) throw new IOException("there is no file " + f.getPath());
        if (f.length() > MAX_LAYOUT_BYTES) throw new IOException(f.getPath() + " is larger than 1 MB");
        ByteArrayOutputStream buf = new ByteArrayOutputStream((int) Math.max(16, f.length()));
        InputStream in = new FileInputStream(f);
        try {
            byte[] chunk = new byte[8192];
            int k;
            while ((k = in.read(chunk)) > 0) buf.write(chunk, 0, k);
        } finally {
            in.close();
        }
        String name = f.getName().replaceFirst("\\.json$", "");
        return parseLayout(new String(buf.toByteArray(), "UTF-8"), fieldIn, name);
    }

    /**
     * The tags of a tag layout ({@value #TAG_LAYOUT_FORMAT}: inches, the FTC frame, each pose the SDK quaternion qw,
     * qx, qy, qz) that have a field pose, converted to the Pedro frame of a field {@code fieldIn} inches across with
     * {@link KineticFrames#toPedro} and {@link KineticFrames#rotationToPedro} (after the turn {@link #turnsLayout}
     * decides). Tags with a null pose are skipped and counted.
     *
     * @param fallbackName the name used when the layout has neither a name nor an id
     * @throws IllegalArgumentException when the text is not a tag layout (the message says why)
     */
    @SuppressWarnings("unchecked")
    public static Layout parseLayout(String json, double fieldIn, String fallbackName) {
        Map<String, Object> root;
        try {
            root = Json.parseObject(json);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("it is not JSON (" + e.getMessage() + ")");
        }
        if (!TAG_LAYOUT_FORMAT.equals(root.get("format"))) {
            throw new IllegalArgumentException("its format is not " + TAG_LAYOUT_FORMAT);
        }
        Object units = root.get("units");
        if (units != null && !"inches".equals(units)) {
            throw new IllegalArgumentException("its units are " + units + ", and the simulator reads inches");
        }
        String name = root.get("name") instanceof String ? (String) root.get("name")
                : root.get("id") instanceof String ? (String) root.get("id") : fallbackName;
        Object frame = root.get("frame");
        String convention = frame instanceof Map ? Json.str((Map<String, Object>) frame, "convention") : null;
        boolean turned = turnsLayout(convention);
        Object list = root.get("tags");
        if (!(list instanceof List)) throw new IllegalArgumentException("it has no tags list");
        List<Tag> tags = new ArrayList<Tag>();
        int skipped = 0;
        for (Object o : (List<Object>) list) {
            if (!(o instanceof Map)) throw new IllegalArgumentException("a tag is not an object");
            Map<String, Object> t = (Map<String, Object>) o;
            Double id = Json.num(t, "id"), size = Json.num(t, "size");
            if (id == null || size == null || !(size > 0)) {
                throw new IllegalArgumentException("each tag needs an id and a size in inches");
            }
            Object pose = t.get("pose");
            if (!(pose instanceof Map)) {
                skipped++;
                continue;
            }
            Map<String, Object> p = (Map<String, Object>) pose;
            double[] v = new double[7];
            String[] keys = {"x", "y", "z", "qw", "qx", "qy", "qz"};
            for (int i = 0; i < keys.length; i++) {
                Double d = Json.num(p, keys[i]);
                if (d == null || Double.isNaN(d) || Double.isInfinite(d)) {
                    throw new IllegalArgumentException("tag " + id.intValue() + " has no pose " + keys[i]);
                }
                v[i] = d;
            }
            tags.add(toPedroTag(id.intValue(), v, size, turned, fieldIn));
        }
        return new Layout(name, tags.toArray(new Tag[0]), skipped, turned);
    }

    /** One layout tag ({x, y, z, qw, qx, qy, qz} in the FTC frame) as a {@link Tag} in the Pedro frame. */
    static Tag toPedroTag(int id, double[] v, double size, boolean turned, double fieldIn) {
        double x = v[0], y = v[1];
        double[] n = tagNormal(v[3], v[4], v[5], v[6]);
        if (turned) {
            x = -x;
            y = -y;
            n[0] = -n[0];
            n[1] = -n[1];
        }
        double[] p = KineticFrames.toPedro(KineticFrames.FTC, fieldIn, x, y);
        double flat = Math.hypot(n[0], n[1]);
        double nx = 0, ny = 0;
        if (flat > 1e-9) {
            double yaw = Math.toRadians(KineticFrames.rotationToPedro(KineticFrames.FTC,
                    Math.toDegrees(Math.atan2(n[1], n[0]))));
            nx = flat * Math.cos(yaw);
            ny = flat * Math.sin(yaw);
        }
        return new Tag(id, p[0], p[1], v[2], nx, ny, n[2], size);
    }

    /**
     * The image corners {u0, v0, ..., u3, v3} of an observation scaled to a {@code frameW} x {@code frameH} picture of
     * this camera's image (the fake stream draws them on its 320 x 240 frame), rounded to whole pixels into {@code xs}
     * and {@code ys}. Returns false when a corner is behind the camera (leaving them) or when the whole quad lies
     * outside the frame (nothing of it would show).
     */
    public boolean quadInFrame(double[] corners, int frameW, int frameH, int[] xs, int[] ys) {
        double sx = frameW / (double) widthPx, sy = frameH / (double) heightPx;
        for (int k = 0; k < 4; k++) {
            if (Double.isNaN(corners[2 * k]) || Double.isNaN(corners[2 * k + 1])) return false;
        }
        int minX = Integer.MAX_VALUE, maxX = Integer.MIN_VALUE, minY = Integer.MAX_VALUE, maxY = Integer.MIN_VALUE;
        for (int k = 0; k < 4; k++) {
            xs[k] = (int) Math.round(corners[2 * k] * sx);
            ys[k] = (int) Math.round(corners[2 * k + 1] * sy);
            minX = Math.min(minX, xs[k]);
            maxX = Math.max(maxX, xs[k]);
            minY = Math.min(minY, ys[k]);
            maxY = Math.max(maxY, ys[k]);
        }
        return maxX >= 0 && minX < frameW && maxY >= 0 && minY < frameH;
    }
    // --- end v1-simll ---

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

        /**
         * Tags in a row along one sticker centered at (x, y, z), facing along (nx, ny, nz), {@code size} inches on a
         * side: tag {@code firstId + i} sits {@code offsetsIn[i]} inches from the center along the tag's right axis (as
         * seen from the front). This is how the app's 3D field places a cell's tags ({@code fieldModel.ts}
         * {@code stickerTags}: the plate center plus the SDK offsets along the sticker's right axis).
         */
        public static Tag[] row(int firstId, double x, double y, double z, double nx, double ny, double nz,
                double size, double[] offsetsIn) {
            Tag probe = new Tag(firstId, x, y, z, nx, ny, nz, size);
            Tag[] out = new Tag[offsetsIn.length];
            for (int i = 0; i < out.length; i++) {
                double s = offsetsIn[i];
                out[i] = new Tag(firstId + i, x + s * probe.right[0], y + s * probe.right[1], z + s * probe.right[2],
                        nx, ny, nz, size);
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
        /** Angles to the tag center: tx positive to the right, ty positive up (degrees; pinhole, the camera frame). */
        public double txDeg, tyDeg;
        /** The angles the sim's Limelight reports for the tag center (degrees; the class comment's convention). */
        public double limelightTxDeg, limelightTyDeg;
        /** The tag's center in the field frame, {x, y, z} (inches). */
        public final double[] center = new double[3];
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
