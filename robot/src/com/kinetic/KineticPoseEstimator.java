// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticFrames;

/**
 * Fuses odometry with vision poses: a time-buffered estimator with latency compensation, a per-axis gain, and gates
 * that reject frames you should not trust. Pure Java (no vendor or Android types). Create one, configure it once, and
 * feed it every loop. Start in SHADOW (the default): it computes and publishes the fused pose, but your localizer stays
 * as it is.
 *
 * <pre>
 *   KineticPoseEstimator est = new KineticPoseEstimator("Fused").frame("pedro").visionFrame("ftc");
 *   est.reset(startX, startY, startHeading);
 *   // every loop:
 *   Pose p = follower.getPose();
 *   est.addOdometry(p.getX(), p.getY(), p.getHeading(), System.nanoTime());
 *   if (fresh) est.addVision(vx, vy, vHeading, captureNanoTime, tagCount, avgRangeIn, area);
 *   est.send();
 * </pre>
 *
 * <p>When the Field card shows the fused pose tracking the robot, switch to APPLY and apply the correction with your
 * own localizer call (Kinetic never calls a vendor localizer):
 *
 * <pre>
 *   est.mode(KineticPoseEstimator.APPLY);
 *   // every loop, after addVision:
 *   if (est.correctedThisLoop()) follower.setPose(new Pose(est.x(), est.y(), est.heading()));
 * </pre>
 *
 * <p>Road Runner works the same way with {@code localizer.setPose(...)}. Apply the correction in the loop it was made.
 * In APPLY the estimator notices that the next odometry pose jumped by the correction (to the fused pose, or by this
 * loop's correction only), so it does not count the correction twice. A jump that is lost in odometry noise or a sharp
 * start counts as applied when your code clearly applied the corrections before it. The first two can still be missed:
 * such a correction then counts twice until the next frames remove it.
 *
 * <p>Write back the whole pose as above, and only when {@link #correctedThisLoop()} is true. Do not add
 * {@link #correctionX()} and {@link #correctionY()} to your own pose: they say how far vision moved the fused pose, not
 * how far your pose is from it, so your pose drifts, also when you add {@link #correctionHeading()} too. Do not write
 * back only x() and y() with your own heading either. To keep your own heading, for example from a gyro you trust,
 * call {@code odometryStdDevs(1, 1, 0)} before the first loop and still write back the whole pose: heading() is then
 * your own. When the odometry you give to addOdometry is never corrected, write nothing back, and use x(), y(), and
 * heading() as the robot's pose in every loop.
 *
 * <p>Publishing ({@link #send()}): "Field/&lt;name&gt;" (role {@link KineticRoles#FUSED_POSE}, with {@code meta.frame}),
 * "&lt;name&gt;/decision" (role {@link KineticRoles#VISION_DECISION}: {@link #reasonName(int)} of the latest frame),
 * "&lt;name&gt;/correction" [dx, dy, dHeading] (the would-be correction of this loop, in both modes), and
 * "&lt;name&gt;/counts" (one count per reason, indexed by the reason constants), "&lt;name&gt;/mode" ("shadow" or
 * "apply"), "&lt;name&gt;/fieldSizeIn" (the field size S that converts the poses), and "&lt;name&gt;/stdDevs"
 * [vision x, y, heading, odometry x, y, heading] in inches and radians (the vision std devs of the latest accepted frame, or the base {@link #visionStdDevs(double, double, double)} before one, and the
 * {@link #odometryStdDevs(double, double, double)}). The default name is "Fused". The name must not equal a vision
 * instance name, or their leaves would share a prefix.
 *
 * <p>Units: inches and radians, heading counter-clockwise. Odometry poses and the output are in {@link #frame(String)};
 * vision poses are in {@link #visionFrame(String)} (default "ftc", what the Limelight and AprilTag adapters publish).
 * Each vision pose is converted to the estimator's frame before any gate runs, through {@link KineticFrames} with field
 * size S: {@link #fieldSizeIn(double)}, else 2 x halfWidthIn when {@link #fieldBounds(double, double, double)} is set, else
 * the fieldSizeIn of the kinetic.project.json that is on the robot when the estimator is made, else 144 in.
 *
 * <p>The order of the math, which the app's TypeScript port follows step for step:
 * <ol>
 *   <li>addOdometry stores the pose in a ring buffer (100 Hz x {@link #bufferSeconds(double)} entries). The fused pose
 *       is that odometry pose turned by the heading offset oh and then moved: x cos(oh) - y sin(oh) + ox,
 *       x sin(oh) + y cos(oh) + oy, and wrap(heading + oh). So the fused pose drives where the fused heading points, as
 *       a localizer does after setPose(fused).</li>
 *   <li>addVision checks, in this order: DISABLED, NO_TAGS, frame conversion (a non-finite pose is OUT_OF_FIELD),
 *       STALE (age = newest odometry time minus capture), TOO_OLD_FOR_BUFFER (capture before the oldest buffered pose,
 *       or age over bufferSeconds either way, so a capture time on the wrong clock is refused), OUT_OF_ORDER (capture
 *       at or before the newest accepted capture), SPINNING and MOVING (odometry rates over 50 ms either side of the
 *       capture), LOW_AREA, TAG_NOT_ALLOWED, HIGH_STDDEV (a range that is not a number, a single tag beyond
 *       maxRangeIn, or std devs that cannot be used), OUT_OF_FIELD, RATE_LIMIT (capture minus the newest accepted
 *       capture), and last JUMP (distance from the fused pose at capture time: the interpolated odometry pose with
 *       the offset, or the heading difference from it). A JUMP frame agrees with the one before it when it is within the
     *       same limits of that frame's pose moved on by the robot's own motion between the two captures: the fused
     *       motion, turned by that frame's heading error (not turned when headings are not checked).</li>
 *   <li>An accepted frame gets std devs: the caller's, or visionStdDevs x (1 + d^2 / kd), times multiTagScale when
 *       tagCount is 2 or more. Per axis, r = std^2, q = odometryStd^2 x (1 + seconds since the last accepted capture),
 *       and the gain g = q / (q + sqrt(q r)) (1 when r is 0; 0 when q is 0).</li>
 *   <li>The error e = vision minus the fused pose at capture time (heading wrapped). The offset changes so that the
 *       current fused pose moves by g x e on each axis.</li>
 *   <li>APPLY only, in the next addOdometry: the new pose is compared with a linear (two poses) and a quadratic (three
 *       poses) prediction. When the jump from either prediction matches the whole offset, or this loop's correction,
 *       within 20% of its size (heading counted as 10 in per radian; corrections under 0.002 in are skipped), the
 *       buffer turns and moves by that amount and the offset shrinks by it. When neither that nor "no jump" fits within
 *       20%, the nearer of the two counts, if clear matches lead clear misses by two or more (each counted to 3 at
 *       most). Replayed odometry that was never corrected gives the
 *       same fused pose in SHADOW and APPLY.</li>
 * </ol>
 *
 * <p>Non-finite inputs never change the state: a non-finite odometry pose is ignored, a non-finite vision pose is
 * OUT_OF_FIELD, and a non-finite range or std dev is HIGH_STDDEV. One instance per name, used from one thread. No
 * allocation per loop (publishing allocates one array only when a value changed). Never throws. In competition mode the
 * math still runs and {@link #send()} publishes nothing.
 */
public final class KineticPoseEstimator {
    /** The frame was used. */
    public static final int ACCEPTED = 0;
    /** The frame saw no tags. */
    public static final int NO_TAGS = 1;
    /** The frame is older than {@link #maxAgeMs(double)}. */
    public static final int STALE = 2;
    /**
     * The frame is older than the odometry buffer, so its pose cannot be compensated (also a capture time more than
     * {@link #bufferSeconds(double)} after the newest odometry pose, which means the clocks do not match).
     */
    public static final int TOO_OLD_FOR_BUFFER = 3;
    /** The frame was captured at or before a frame already accepted. */
    public static final int OUT_OF_ORDER = 4;
    /**
     * The frame is farther than {@link #maxJumpIn(double, int)} from the fused pose, or turned more than
     * {@link #maxHeadingJumpDeg(double)} from it.
     */
    public static final int JUMP = 5;
    /** The robot turned faster than {@link #maxSpinDegPerSec(double)} around the capture. */
    public static final int SPINNING = 6;
    /** The robot drove faster than {@link #maxSpeedInPerSec(double)} around the capture. */
    public static final int MOVING = 7;
    /** The target area is under {@link #minArea(double)}. */
    public static final int LOW_AREA = 8;
    /** A tag in view is not in {@link #allowedTags(int[])}. */
    public static final int TAG_NOT_ALLOWED = 9;
    /** A single tag beyond {@link #maxRangeIn(double)}, or std devs that cannot be used. */
    public static final int HIGH_STDDEV = 10;
    /** The pose is outside {@link #fieldBounds(double, double, double)}, or not a number. */
    public static final int OUT_OF_FIELD = 11;
    /** The frame came sooner than {@link #minIntervalMs(double)} after the last accepted frame. */
    public static final int RATE_LIMIT = 12;
    /** {@link #enabled(boolean) enabled(false)}: every frame is refused. */
    public static final int DISABLED = 13;
    /** Computes and publishes the fused pose, but the corrections read 0 (the default). */
    public static final int SHADOW = 0;
    /** Corrections read their real values for your code to apply. */
    public static final int APPLY = 1;

    private static final int REASONS = 14;
    private static final String[] NAMES = {"accepted", "noTags", "stale", "tooOldForBuffer", "outOfOrder", "jump",
            "spinning", "moving", "lowArea", "tagNotAllowed", "highStdDev", "outOfField", "rateLimit", "disabled"};
    private static final String[] MODE_NAMES = {"shadow", "apply"};
    private static final String DEFAULT_NAME = "Fused";
    /** The field size without a project file, as in Pedro Pathing. */
    private static final double DEFAULT_S = 144;
    private static final double TWO_PI = 2 * Math.PI;
    /** Odometry rates (SPINNING, MOVING) use the poses this far either side of the capture. */
    private static final long RATE_WINDOW_NS = 50000000L;
    /** Ring buffer entries per second of {@link #bufferSeconds(double)}. */
    private static final int BUFFER_HZ = 100;
    /** APPLY: inches that one radian of heading counts as when the estimator looks for an applied correction. */
    private static final double HEADING_IN_PER_RAD = 10;
    /** APPLY: a correction smaller than this (inches, heading counted as above) is never looked for. */
    private static final double APPLIED_MIN_IN = 0.002;
    /** APPLY: how closely the odometry's jump must match the correction, as a share of the correction's size. */
    private static final double APPLIED_TOLERANCE = 0.2;
    /** JUMP recovery on a robot that moved, away from a pose that vision had confirmed: this many times the frames. */
    private static final int MOVING_RECOVERY = 3;
    /** JUMP recovery: a robot that went or turned less than this during the run of frames stood still. */
    private static final double STILL_IN = 1, STILL_RAD = Math.toRadians(3);

    private final String name;
    private final FieldPose pose;
    private KineticTopic decisionTopic, correctionTopic, countsTopic, modeTopic, stdDevsTopic, sizeTopic;
    private double sentSize = Double.NaN;

    // configuration
    private int mode = SHADOW;
    private String frame; // null = follow Kinetic.setFieldFrame
    private String visionFrame = KineticFrames.FTC;
    private boolean tunable;
    private double bufferSeconds = 1.5;
    private double odoSx = 1, odoSy = 1, odoSh = 0.05;
    private double visSx = 8, visSy = 8, visSh = 0.5;
    private double multiTagScale = 0.25;
    private double kd = 46500;
    private double maxRangeIn = 120;
    private double maxAgeMs = 250;
    private double maxJumpIn = 12;
    private double maxHeadingJumpDeg = 30;
    private int recoverFrames = 3;
    private double maxSpinDegPerSec = 180;
    private double maxSpeedInPerSec;
    private double minArea;
    private int[] allowedTags;
    private boolean bounds;
    private double halfWidthIn, halfLengthIn, marginIn;
    private final double projectSizeIn;
    private double fieldSizeIn; // 0 = not set
    private double minIntervalMs;
    private boolean enabled = true;

    // ring buffer of odometry poses (preallocated; reallocated only by bufferSeconds)
    private long[] rt;
    private double[] rx, ry, rh;
    private int head = -1, size;

    // state
    // fused = the odometry pose turned by oh (about the origin), then moved by ox and oy
    private double ox, oy, oh, cosOh = 1, sinOh;
    private boolean resetPending;
    private double resetX, resetY, resetH;
    private long corrBase;
    private boolean hasAccepted;
    private long lastAccepted;
    private int jumpRun;
    private double jumpX, jumpY, jumpH; // the newest JUMP frame, and the fused pose at its capture
    private double jumpFx, jumpFy, jumpFh;
    private double runFx, runFy, runFh; // the fused pose at the capture of the run's first JUMP frame
    private boolean runMoved, runStray; // runStray: the run left out its one frame that did not agree
    /** Clear matches minus clear misses of applied corrections, from -3 to 3. */
    private int applied;
    private int confirmed; // frames accepted since the last recovery or reset, up to recoverFrames
    private int[] tagIds;
    private int tagCount;
    private boolean tagsSet;
    private double cx, cy, ch;
    private boolean corrected;
    private int decision = -1;
    private final long[] counts = new long[REASONS];
    // the vision std devs of the latest accepted frame (published in stdDevs; the base ones until a frame is accepted)
    private boolean hasStd;
    private double lastSx, lastSy, lastSh;

    // scratch (no allocation per loop)
    private final double[] pt = new double[2];
    private final double[] a = new double[3];
    private final double[] b = new double[3];
    private final double[] countsOut = new double[REASONS];
    private final double[] correctionOut = new double[3];
    private final double[] stdDevsOut = new double[6];

    // tunables (built by tunable(true))
    private Knob[] knobs;

    // one warning per instance for each kind of ignored odometry (no string building on every bad loop)
    private boolean warnedNonFinite, warnedBackward;

    /**
     * An estimator named {@code name} (null or empty = "Fused"), publishing "Field/&lt;name&gt;" and
     * "&lt;name&gt;/...". Example: {@code KineticPoseEstimator est = new KineticPoseEstimator("Fused");}
     */
    public KineticPoseEstimator(String name) {
        this.name = name == null || name.isEmpty() ? DEFAULT_NAME : name;
        pose = new FieldPose(this.name, KineticRoles.FUSED_POSE, this.name);
        allocate(capacityFor(bufferSeconds));
        double s = KineticAuto.fieldSizeIn(DEFAULT_S);
        projectSizeIn = s > 0 && !Double.isInfinite(s) ? s : DEFAULT_S;
    }

    /** The estimator's name. Example: {@code est.name()} is "Fused" for {@code new KineticPoseEstimator(null)}. */
    public String name() {
        return name;
    }

    // ------------------------------------------------------------------------------------------------ configuration

    /**
     * {@link #SHADOW} (the default) or {@link #APPLY}; other values are ignored. Both modes run every gate and publish
     * the fused pose; only APPLY returns real corrections. Example: {@code est.mode(KineticPoseEstimator.APPLY);}
     */
    public KineticPoseEstimator mode(int shadowOrApply) {
        if (shadowOrApply == SHADOW || shadowOrApply == APPLY) mode = shadowOrApply;
        return this;
    }

    /**
     * The frame of odometry poses and the output: "pedro" or "ftc"; null (the default) follows
     * {@link Kinetic#setFieldFrame(String)}. Example: {@code est.frame("pedro");}
     */
    public KineticPoseEstimator frame(String pedroOrFtc) {
        frame = pedroOrFtc == null ? null : normalize(pedroOrFtc);
        return this;
    }

    /**
     * The frame of the poses passed to addVision: "pedro" or "ftc" (the default, also for null). Example:
     * {@code est.visionFrame("ftc");}
     */
    public KineticPoseEstimator visionFrame(String pedroOrFtc) {
        visionFrame = pedroOrFtc == null ? KineticFrames.FTC : normalize(pedroOrFtc);
        return this;
    }

    /**
     * True publishes the gates and weights as tunables under "&lt;name&gt;/" (maxAgeMs, maxRangeIn, maxJumpIn,
     * recoverFrames, maxSpinDegPerSec, maxSpeedInPerSec, minArea, minIntervalMs, multiTagScale, distanceScaleIn2,
     * maxHeadingJumpDeg), so the app can change them. Default false, so nothing changes from the app by accident. Example:
     * {@code est.tunable(true);}
     */
    public KineticPoseEstimator tunable(boolean on) {
        tunable = on;
        if (on && knobs == null) {
            String[] leaves = {"maxAgeMs", "maxRangeIn", "maxJumpIn", "recoverFrames", "maxSpinDegPerSec",
                    "maxSpeedInPerSec", "minArea", "minIntervalMs", "multiTagScale", "distanceScaleIn2",
                    "maxHeadingJumpDeg"};
            String[] units = {"ms", "in", "in", null, "deg/s", "in/s", "%", "ms", null, "in^2", "deg"};
            Knob[] k = new Knob[leaves.length];
            for (int i = 0; i < k.length; i++) {
                k[i] = new Knob(i, name + "/" + leaves[i]);
                try {
                    Kinetic.topic(k[i].topic).group(name).units(units[i]);
                } catch (Throwable t) {
                    Kinetic.failOnce("poseEstimator.tunable", name, t);
                }
            }
            knobs = k;
        }
        return this;
    }

    /**
     * How far back a frame can be compensated, in seconds (default 1.5). The ring buffer holds 100 entries per second
     * and is reallocated only here; the newest poses are kept. Values that are not positive are ignored. Example:
     * {@code est.bufferSeconds(1.0);}
     */
    public KineticPoseEstimator bufferSeconds(double s) {
        if (!(s > 0) || Double.isInfinite(s)) return this;
        bufferSeconds = s;
        int cap = capacityFor(s);
        if (cap != rt.length) {
            long[] ot = rt;
            double[] ox0 = rx, oy0 = ry, oh0 = rh;
            int oldHead = head, oldSize = size, oldCap = ot.length;
            allocate(cap);
            int keep = Math.min(oldSize, cap);
            for (int k = keep - 1; k >= 0; k--) {
                int src = ((oldHead - k) % oldCap + oldCap) % oldCap;
                push(ot[src], ox0[src], oy0[src], oh0[src]);
            }
        }
        return this;
    }

    /**
     * The odometry std devs (inches, inches, radians) one second after a correction; the variance grows with the time
     * since the last accepted frame. Default (1, 1, 0.05), a starting guess. Example:
     * {@code est.odometryStdDevs(1, 1, 0.05);}
     */
    public KineticPoseEstimator odometryStdDevs(double xIn, double yIn, double headingRad) {
        if (nonNegative(xIn) && nonNegative(yIn) && nonNegative(headingRad)) {
            odoSx = xIn;
            odoSy = yIn;
            odoSh = headingRad;
        }
        return this;
    }

    /**
     * The base vision std devs for one tag at close range (inches, inches, radians), default (8, 8, 0.5). They grow with
     * {@link #distanceScaleIn2(double)} and shrink with {@link #multiTagScale(double)}. Example:
     * {@code est.visionStdDevs(8, 8, 0.5);}
     */
    public KineticPoseEstimator visionStdDevs(double xIn, double yIn, double headingRad) {
        if (nonNegative(xIn) && nonNegative(yIn) && nonNegative(headingRad)) {
            visSx = xIn;
            visSy = yIn;
            visSh = headingRad;
        }
        return this;
    }

    /**
     * Vision std devs are multiplied by this when tagCount is 2 or more (default 0.25). Example: {@code
     * est.multiTagScale(0.25);}
     */
    public KineticPoseEstimator multiTagScale(double factor) {
        if (nonNegative(factor)) multiTagScale = factor;
        return this;
    }

    /**
     * Vision std devs are multiplied by (1 + d^2 / kd), d = the average tag range in inches. Default 46,500 in^2 (about
     * 1.08 at 60 in and 1.53 at 157 in). Values that are not positive are ignored. Example:
     * {@code est.distanceScaleIn2(46500);}
     */
    public KineticPoseEstimator distanceScaleIn2(double kd) {
        if (kd > 0 && !Double.isInfinite(kd)) this.kd = kd;
        return this;
    }

    /**
     * A single tag farther than this (inches) is HIGH_STDDEV (default 120; 0 = off). Example: {@code
     * est.maxRangeIn(120);}
     */
    public KineticPoseEstimator maxRangeIn(double in) {
        if (nonNegative(in)) maxRangeIn = in;
        return this;
    }

    /** A frame older than this (milliseconds) is STALE (default 250; 0 = off). Example: {@code est.maxAgeMs(250);} */
    public KineticPoseEstimator maxAgeMs(double ms) {
        if (nonNegative(ms)) maxAgeMs = ms;
        return this;
    }

    /**
     * A frame farther than {@code in} inches from the fused pose is JUMP (default 12; 0 = off). After
     * {@code recoverFrames} JUMP frames in a row that agree with each other within {@code in}, apart from the robot's
     * own motion between them, the next agreeing frame is accepted, so a robot that was bumped recovers (default 3; 0 =
     * never). It takes three times as many when the robot moved or turned during those frames and vision had confirmed
     * its pose ({@code recoverFrames} frames accepted since the last reset or recovery): a camera that is wrong a few
     * frames in a row must not move the pose of a robot that drives. That longer run leaves out one frame that does not
     * agree; a second one starts the count again. Example: {@code est.maxJumpIn(12, 3);}
     */
    public KineticPoseEstimator maxJumpIn(double in, int recoverFrames) {
        if (nonNegative(in)) maxJumpIn = in;
        if (recoverFrames >= 0) this.recoverFrames = recoverFrames;
        return this;
    }

    /**
     * A frame whose heading is more than this (degrees) from the fused heading is JUMP too, even when its position fits
     * (default 30; 0 = off). It recovers like {@link #maxJumpIn(double, int)}, after as many frames in a row whose
     * positions and headings agree. Not checked when the heading std dev in use is over half a turn, or the odometry's
     * is 0: then the frame's heading has no say anyway. Example: {@code est.maxHeadingJumpDeg(30);}
     */
    public KineticPoseEstimator maxHeadingJumpDeg(double deg) {
        if (nonNegative(deg)) maxHeadingJumpDeg = deg;
        return this;
    }

    /**
     * Frames while odometry turns faster than this (deg/s) are SPINNING (default 180; 0 = off). Example: {@code
     * est.maxSpinDegPerSec(180);}
     */
    public KineticPoseEstimator maxSpinDegPerSec(double v) {
        if (nonNegative(v)) maxSpinDegPerSec = v;
        return this;
    }

    /**
     * Frames while odometry drives faster than this (in/s) are MOVING (default 0 = off). Example: {@code
     * est.maxSpeedInPerSec(40);}
     */
    public KineticPoseEstimator maxSpeedInPerSec(double v) {
        if (nonNegative(v)) maxSpeedInPerSec = v;
        return this;
    }

    /**
     * Frames with a target area under this (percent of the image) are LOW_AREA (default 0 = off). Example: {@code
     * est.minArea(0.1);}
     */
    public KineticPoseEstimator minArea(double ta) {
        if (nonNegative(ta)) minArea = ta;
        return this;
    }

    /**
     * Only these tag ids may be in view (null, the default, allows all). Checked only for frames that come after
     * {@link #visionTags(int[], int)}. The array is copied. Example: {@code est.allowedTags(new int[]{1, 2, 3, 4});}
     */
    public KineticPoseEstimator allowedTags(int[] ids) {
        allowedTags = ids == null ? null : ids.clone();
        return this;
    }

    /**
     * The field rectangle in the FTC frame (center origin): a pose with |x| over halfWidthIn + marginIn or |y| over
     * halfLengthIn + marginIn is OUT_OF_FIELD. Also sets the field size S = 2 x halfWidthIn for frame conversion. Off by
     * default; a halfWidthIn or halfLengthIn that is not positive turns it off. Example:
     * {@code est.fieldBounds(72, 72, 6);}
     */
    public KineticPoseEstimator fieldBounds(double halfWidthIn, double halfLengthIn, double marginIn) {
        if (Double.isNaN(halfWidthIn) || Double.isNaN(halfLengthIn) || !nonNegative(marginIn)
                || Double.isInfinite(halfWidthIn) || Double.isInfinite(halfLengthIn)) {
            return this;
        }
        if (halfWidthIn <= 0 || halfLengthIn <= 0) {
            bounds = false;
            return this;
        }
        bounds = true;
        this.halfWidthIn = halfWidthIn;
        this.halfLengthIn = halfLengthIn;
        this.marginIn = marginIn;
        return this;
    }

    /**
     * The field size S (inches, one side) for frame conversion, when it is not the project's: poses near the walls are
     * off by half of any difference on each axis. It turns no gate on. 0 (the default) = 2 x halfWidthIn of
     * {@link #fieldBounds(double, double, double)}, else the project's fieldSizeIn, else 144. Example:
     * {@code est.fieldSizeIn(141.348);}
     */
    public KineticPoseEstimator fieldSizeIn(double in) {
        if (nonNegative(in) && !Double.isInfinite(in)) fieldSizeIn = in;
        return this;
    }

    /**
     * A frame captured sooner than this (milliseconds) after the last accepted one is RATE_LIMIT (default 0 = off).
     * Example: {@code est.minIntervalMs(100);}
     */
    public KineticPoseEstimator minIntervalMs(double ms) {
        if (nonNegative(ms)) minIntervalMs = ms;
        return this;
    }

    /**
     * False refuses every frame with DISABLED until enabled again (SHADOW is not DISABLED). Default true. Example:
     * {@code est.enabled(!gamepad1.back);}
     */
    public KineticPoseEstimator enabled(boolean on) {
        enabled = on;
        return this;
    }

    // ------------------------------------------------------------------------------------------------ per loop

    /**
     * The localizer's own pose this loop (in {@link #frame(String)}) and when it was read ({@code System.nanoTime()}).
     * Call it first each loop. A non-finite pose, or a time before the newest pose, is ignored. Example:
     * {@code est.addOdometry(p.getX(), p.getY(), p.getHeading(), System.nanoTime());}
     */
    public void addOdometry(double xIn, double yIn, double headingRad, long nanoTime) {
        try {
            if (!finite(xIn) || !finite(yIn) || !finite(headingRad)) {
                if (!warnedNonFinite) {
                    warnedNonFinite = true;
                    Kinetic.logOnce("poseEstimator-odometry:" + name, "warn", "KineticPoseEstimator(" + name
                            + ").addOdometry: a pose that is not a number was ignored");
                }
                return;
            }
            double h = wrap(headingRad);
            if (size > 0 && nanoTime <= rt[head]) {
                if (nanoTime == rt[head]) {
                    rx[head] = xIn;
                    ry[head] = yIn;
                    rh[head] = h;
                } else if (!warnedBackward) {
                    warnedBackward = true;
                    Kinetic.logOnce("poseEstimator-time:" + name, "warn", "KineticPoseEstimator(" + name
                            + ").addOdometry: a time before the newest pose was ignored");
                }
                return;
            }
            if (resetPending) {
                offsetTo(wrap(resetH - h), xIn, yIn, resetX, resetY);
                resetPending = false;
                corrBase = nanoTime;
            } else if (size == 0) {
                corrBase = nanoTime;
            } else if (corrected && mode == APPLY) {
                absorbApplied(xIn, yIn, h, nanoTime);
            }
            cx = 0;
            cy = 0;
            ch = 0;
            corrected = false;
            push(nanoTime, xIn, yIn, h);
        } catch (Throwable t) {
            Kinetic.failOnce("poseEstimator.addOdometry", name, t);
        }
    }

    /**
     * The tag ids in view for the next addVision (the first {@code count} of {@code ids}; the array is read, not
     * copied). Optional: TAG_NOT_ALLOWED is checked only after this call. Example: {@code est.visionTags(ids, n);}
     */
    public void visionTags(int[] ids, int count) {
        tagIds = ids;
        tagCount = ids == null ? 0 : Math.max(0, Math.min(count, ids.length));
        tagsSet = true;
    }

    /**
     * A vision pose (in {@link #visionFrame(String)}) captured at {@code captureNanoTime}, seen with {@code tagCount}
     * tags at an average range of {@code avgRangeIn} with target area {@code area} (percent). Returns ACCEPTED or the
     * reason it was refused. Example:
     * {@code int d = est.addVision(x, y, h, System.nanoTime() - latencyNs, n, rangeIn, ta);}
     */
    public int addVision(double xIn, double yIn, double headingRad, long captureNanoTime, int tagCount,
            double avgRangeIn, double area) {
        return vision(xIn, yIn, headingRad, captureNanoTime, tagCount, avgRangeIn, area, 0, 0, 0, false);
    }

    /**
     * Same as the seven-argument form, with your own std devs (inches, inches, radians), for example a Limelight's. They
     * are used as they are, without the distance and tag-count scaling; a negative or non-finite one is HIGH_STDDEV.
     * Example: {@code est.addVision(x, y, h, capture, n, rangeIn, ta, sx, sy, sh);}
     */
    public int addVision(double xIn, double yIn, double headingRad, long captureNanoTime, int tagCount,
            double avgRangeIn, double area, double sxIn, double syIn, double sHeadingRad) {
        return vision(xIn, yIn, headingRad, captureNanoTime, tagCount, avgRangeIn, area, sxIn, syIn, sHeadingRad,
                true);
    }

    /**
     * Sets the fused pose (in {@link #frame(String)}) and clears the buffer, the JUMP run, the newest accepted frame,
     * and the latest decision; the counts are kept. Call it with your start pose before the first loop. A non-finite
     * pose is ignored. Example: {@code est.reset(startX, startY, startHeading);}
     */
    public void reset(double xIn, double yIn, double headingRad) {
        if (!finite(xIn) || !finite(yIn) || !finite(headingRad)) return;
        resetX = xIn;
        resetY = yIn;
        resetH = wrap(headingRad);
        resetPending = true;
        size = 0;
        head = -1;
        offsetTo(0, 0, 0, 0, 0);
        hasAccepted = false;
        hasStd = false;
        jumpRun = 0;
        confirmed = 0;
        tagsSet = false;
        cx = 0;
        cy = 0;
        ch = 0;
        corrected = false;
        decision = -1;
    }

    /** The fused x now, in inches (in {@link #frame(String)}). Example: {@code double x = est.x();} */
    public double x() {
        if (resetPending || size == 0) return resetPending ? resetX : 0;
        return fusedX(rx[head], ry[head]);
    }

    /** The fused y now, in inches. Example: {@code double y = est.y();} */
    public double y() {
        if (resetPending || size == 0) return resetPending ? resetY : 0;
        return fusedY(rx[head], ry[head]);
    }

    /** The fused heading now, in radians (-pi..pi). Example: {@code double h = est.heading();} */
    public double heading() {
        if (resetPending || size == 0) return resetPending ? resetH : 0;
        return wrap(rh[head] + oh);
    }

    /**
     * How far vision moved the fused x this loop, in inches; 0 in SHADOW. It is a number to show or log. Do not add it to
     * your own pose, which drifts that way: write back x(), y(), and heading() together (see the class comment). Example:
     * {@code telemetry.addData("vision moved x", est.correctionX());}
     */
    public double correctionX() {
        return mode == APPLY ? cx : 0;
    }

    /**
     * How far vision moved the fused y this loop, in inches; 0 in SHADOW. To show or log, like {@link #correctionX()}.
     * Example: {@code double dy = est.correctionY();}
     */
    public double correctionY() {
        return mode == APPLY ? cy : 0;
    }

    /**
     * How far vision turned the fused heading this loop, in radians; 0 in SHADOW. To show or log, like
     * {@link #correctionX()}. Example: {@code double dh = est.correctionHeading();}
     */
    public double correctionHeading() {
        return mode == APPLY ? ch : 0;
    }

    /**
     * True in APPLY when a frame was accepted since the last addOdometry; always false in SHADOW. Example:
     * {@code if (est.correctedThisLoop()) follower.setPose(new Pose(est.x(), est.y(), est.heading()));}
     */
    public boolean correctedThisLoop() {
        return mode == APPLY && corrected;
    }

    /**
     * The decision for the latest frame (ACCEPTED or a reason), or -1 before the first frame. Example: {@code
     * est.lastDecision()}
     */
    public int lastDecision() {
        return decision;
    }

    /**
     * How many frames got {@code reason} since this estimator was made (0 for an unknown reason). Example: {@code
     * est.count(KineticPoseEstimator.JUMP)}
     */
    public long count(int reason) {
        return reason >= 0 && reason < REASONS ? counts[reason] : 0;
    }

    /**
     * The published name of a decision: "accepted", "noTags", "stale", "tooOldForBuffer", "outOfOrder", "jump",
     * "spinning", "moving", "lowArea", "tagNotAllowed", "highStdDev", "outOfField", "rateLimit", or "disabled"; null
     * for anything else. Example: {@code telemetry.addData("vision", KineticPoseEstimator.reasonName(d));}
     */
    public static String reasonName(int reason) {
        return reason >= 0 && reason < REASONS ? NAMES[reason] : null;
    }

    /**
     * Publishes the fused pose, the latest decision, this loop's would-be correction, the counts, the mode, and the std
     * devs (and syncs the tunables after {@link #tunable(boolean) tunable(true)}). Values are sent only when they change.
     * Publishes nothing in competition mode. Example:
     * {@code est.send();}
     */
    public void send() {
        if (Kinetic.off()) return;
        try {
            if (tunable && knobs != null) {
                for (Knob k : knobs) Kinetic.tunable(k.topic, k, k);
            }
            pose.frame(estimatorFrame()); // meta.frame is always the frame the output is in
            if (resetPending || size > 0) pose.send(x(), y(), heading(), -1);
            if (decisionTopic == null) {
                decisionTopic = Kinetic.topic(name + "/decision").role(KineticRoles.VISION_DECISION).group(name);
                correctionTopic = Kinetic.topic(name + "/correction").group(name).units("in, in, rad");
                countsTopic = Kinetic.topic(name + "/counts").group(name);
                modeTopic = Kinetic.topic(name + "/mode").group(name);
                sizeTopic = Kinetic.topic(name + "/fieldSizeIn").group(name).units("in");
                stdDevsTopic = Kinetic.topic(name + "/stdDevs").group(name).units("in, in, rad, in, in, rad");
            }
            if (decision >= 0) decisionTopic.put(NAMES[decision]);
            correctionOut[0] = cx;
            correctionOut[1] = cy;
            correctionOut[2] = ch;
            correctionTopic.putDoubles(correctionOut, 3);
            for (int i = 0; i < REASONS; i++) countsOut[i] = counts[i];
            countsTopic.putDoubles(countsOut, REASONS);
            double fieldIn = fieldSize();
            if (fieldIn != sentSize) sizeTopic.put(sentSize = fieldIn); // each put of a number stores a sample
            modeTopic.put(MODE_NAMES[mode]); // a static string: the store sends it only when it changes
            stdDevsOut[0] = hasStd ? lastSx : visSx;
            stdDevsOut[1] = hasStd ? lastSy : visSy;
            stdDevsOut[2] = hasStd ? lastSh : visSh;
            stdDevsOut[3] = odoSx;
            stdDevsOut[4] = odoSy;
            stdDevsOut[5] = odoSh;
            stdDevsTopic.putDoubles(stdDevsOut, 6);
        } catch (Throwable t) {
            Kinetic.failOnce("poseEstimator.send", name, t);
        }
    }

    @Override
    public String toString() {
        return "KineticPoseEstimator(" + name + ")";
    }

    // ------------------------------------------------------------------------------------------------ math

    private int vision(double vx0, double vy0, double vh0, long capture, int tags, double range, double area,
            double sx, double sy, double sh, boolean callerStd) {
        int d;
        try {
            d = decide(vx0, vy0, vh0, capture, tags, range, area, sx, sy, sh, callerStd);
        } catch (Throwable t) {
            Kinetic.failOnce("poseEstimator.addVision", name, t);
            d = DISABLED;
        }
        tagsSet = false;
        decision = d;
        counts[d]++;
        return d;
    }

    private int decide(double vx0, double vy0, double vh0, long capture, int tags, double range, double area,
            double sx, double sy, double sh, boolean callerStd) {
        // 1. DISABLED, NO_TAGS
        if (!enabled) return DISABLED;
        if (tags <= 0) return NO_TAGS;

        // 2. the vision pose in the estimator's frame (before every other gate)
        String est = estimatorFrame();
        double s = fieldSize();
        double vx = vx0, vy = vy0, vh = vh0;
        if (!KineticFrames.sameFrame(visionFrame, est)) {
            KineticFrames.toPedroInto(visionFrame, s, vx0, vy0, pt, 0);
            KineticFrames.fromPedroInto(est, s, pt[0], pt[1], pt, 0);
            vx = pt[0];
            vy = pt[1];
            double hp = KineticFrames.isFtc(visionFrame) ? vh0 - Math.PI / 2 : vh0;
            vh = KineticFrames.isFtc(est) ? hp + Math.PI / 2 : hp;
        }
        if (!finite(vx) || !finite(vy) || !finite(vh)) return OUT_OF_FIELD;
        vh = wrap(vh);

        // 3. STALE, TOO_OLD_FOR_BUFFER, OUT_OF_ORDER
        if (size == 0) return TOO_OLD_FOR_BUFFER;
        long newest = rt[head];
        double ageMs = (newest - capture) / 1e6;
        if (maxAgeMs > 0 && ageMs > maxAgeMs) return STALE;
        // a capture more than bufferSeconds after the newest pose is a clock mix-up: accepting it would make every
        // later frame OUT_OF_ORDER
        if (capture < rt[oldest()] || Math.abs(ageMs) > bufferSeconds * 1000) return TOO_OLD_FOR_BUFFER;
        if (hasAccepted && capture <= lastAccepted) return OUT_OF_ORDER;

        // 4. SPINNING, MOVING: odometry rates over RATE_WINDOW_NS either side of the capture
        if (maxSpinDegPerSec > 0 || maxSpeedInPerSec > 0) {
            long t0 = Math.max(capture - RATE_WINDOW_NS, rt[oldest()]);
            long t1 = Math.min(capture + RATE_WINDOW_NS, newest);
            if (t1 > t0) {
                interpolate(t0, a);
                interpolate(t1, b);
                double dt = (t1 - t0) / 1e9;
                double spin = Math.toDegrees(Math.abs(wrap(b[2] - a[2]))) / dt;
                double speed = Math.hypot(b[0] - a[0], b[1] - a[1]) / dt;
                if (maxSpinDegPerSec > 0 && spin > maxSpinDegPerSec) return SPINNING;
                if (maxSpeedInPerSec > 0 && speed > maxSpeedInPerSec) return MOVING;
            }
        }

        // 5. LOW_AREA, TAG_NOT_ALLOWED
        if (minArea > 0 && !(area >= minArea)) return LOW_AREA;
        if (tagsSet && allowedTags != null && strayTag()) return TAG_NOT_ALLOWED;

        // 6. HIGH_STDDEV: a far single tag, or std devs that cannot be used
        if (!finite(range)) return HIGH_STDDEV;
        if (maxRangeIn > 0 && tags == 1 && range > maxRangeIn) return HIGH_STDDEV;
        double stdX, stdY, stdH;
        if (callerStd) {
            if (!nonNegative(sx) || !nonNegative(sy) || !nonNegative(sh)) return HIGH_STDDEV;
            stdX = sx;
            stdY = sy;
            stdH = sh;
        } else {
            double f = distanceFactor(range) * (tags >= 2 ? multiTagScale : 1);
            stdX = visSx * f;
            stdY = visSy * f;
            stdH = visSh * f;
            if (!finite(stdX) || !finite(stdY) || !finite(stdH)) return HIGH_STDDEV;
        }

        // 7. OUT_OF_FIELD (bounds in the FTC frame), RATE_LIMIT
        if (bounds) {
            double fx = vx, fy = vy;
            if (!KineticFrames.isFtc(est)) {
                KineticFrames.fromPedroInto(KineticFrames.FTC, s, vx, vy, pt, 0);
                fx = pt[0];
                fy = pt[1];
            }
            if (Math.abs(fx) > halfWidthIn + marginIn || Math.abs(fy) > halfLengthIn + marginIn) return OUT_OF_FIELD;
        }
        if (minIntervalMs > 0 && hasAccepted && (capture - lastAccepted) / 1e6 < minIntervalMs) return RATE_LIMIT;

        // 8. JUMP against the fused pose at capture time, with recovery
        interpolate(Math.min(capture, newest), a);
        double fx = fusedX(a[0], a[1]), fy = fusedY(a[0], a[1]), fh = wrap(a[2] + oh);
        double maxTurn = stdH <= Math.PI && odoSh > 0 ? Math.toRadians(maxHeadingJumpDeg) : 0;
        boolean recovered = false;
        if (jumps(vx - fx, vy - fy, vh - fh, maxTurn)) {
            boolean agrees = false;
            if (jumpRun > 0) { // the robot moved between the two captures: move the older frame's pose along with it
                double mx = fx - jumpFx, my = fy - jumpFy, turn = maxTurn > 0 ? jumpH - jumpFh : 0;
                double c = Math.cos(turn), sn = Math.sin(turn);
                agrees = !jumps(vx - (jumpX + mx * c - my * sn), vy - (jumpY + mx * sn + my * c),
                        vh - (jumpH + fh - jumpFh), maxTurn);
            }
            // one wrong frame does not end the long run of a moving robot; a second one does, also right after it
            if (!agrees && jumpRun > 1 && !runStray && confirmed >= recoverFrames && (runMoved || moved(fx, fy, fh))) {
                runStray = true;
                return JUMP;
            }
            if (!agrees) {
                runStray = false;
                runFx = fx;
                runFy = fy;
                runFh = fh;
                runMoved = false;
            }
            runMoved |= moved(fx, fy, fh);
            int need = runMoved && confirmed >= recoverFrames ? MOVING_RECOVERY * recoverFrames : recoverFrames;
            if (!(agrees && recoverFrames > 0 && jumpRun >= need)) {
                jumpRun = agrees ? jumpRun + 1 : 1;
                jumpX = vx;
                jumpY = vy;
                jumpH = vh;
                jumpFx = fx;
                jumpFy = fy;
                jumpFh = fh;
                return JUMP;
            }
            recovered = true;
        }
        jumpRun = 0;
        confirmed = recovered ? 0 : Math.min(confirmed + 1, recoverFrames);

        // 9. ACCEPTED: per-axis gain, then the correction at capture time added to the current pose
        double grow = 1 + Math.max(0, capture - corrBase) / 1e9;
        double gx = gain(odoSx * odoSx * grow, stdX * stdX);
        double gy = gain(odoSy * odoSy * grow, stdY * stdY);
        double gh = gain(odoSh * odoSh * grow, stdH * stdH);
        double dx = gx * (vx - fx), dy = gy * (vy - fy), dh = gh * wrap(vh - fh);
        offsetTo(wrap(oh + dh), rx[head], ry[head], fusedX(rx[head], ry[head]) + dx, fusedY(rx[head], ry[head]) + dy);
        cx += dx;
        cy += dy;
        ch += dh;
        corrected = true;
        hasStd = true;
        lastSx = stdX;
        lastSy = stdY;
        lastSh = stdH;
        hasAccepted = true;
        lastAccepted = capture;
        corrBase = capture;
        return ACCEPTED;
    }

    private double fusedX(double x, double y) {
        return x * cosOh - y * sinOh + ox;
    }

    private double fusedY(double x, double y) {
        return x * sinOh + y * cosOh + oy;
    }

    /** Sets the offset: headings turn by turn, and the odometry position (x, y) becomes the fused (toX, toY). */
    private void offsetTo(double turn, double x, double y, double toX, double toY) {
        oh = turn;
        cosOh = Math.cos(turn);
        sinOh = Math.sin(turn);
        ox = toX - (x * cosOh - y * sinOh);
        oy = toY - (x * sinOh + y * cosOh);
    }

    /** True when the fused pose left the place where the JUMP run started. */
    private boolean moved(double fx, double fy, double fh) {
        return Math.hypot(fx - runFx, fy - runFy) > STILL_IN || Math.abs(wrap(fh - runFh)) > STILL_RAD;
    }

    /** True when a difference is over maxJumpIn or maxTurn (radians); a limit of 0 is off. */
    private boolean jumps(double dx, double dy, double dh, double maxTurn) {
        return (maxJumpIn > 0 && Math.hypot(dx, dy) > maxJumpIn) || (maxTurn > 0 && Math.abs(wrap(dh)) > maxTurn);
    }

    /** The vision std dev factor for an average tag range: 1 + d^2 / kd. */
    double distanceFactor(double rangeIn) {
        return 1 + rangeIn * rangeIn / kd;
    }

    /** The per-axis gain q / (q + sqrt(q r)): 1 when r is 0 (vision is exact), 0 when q is 0 (odometry is exact). */
    static double gain(double q, double r) {
        if (!(r > 0)) return 1;
        if (!(q > 0)) return 0;
        return q / (q + Math.sqrt(q * r));
    }

    /**
     * APPLY: if the new odometry pose sits where the localizer would be after the team applied the last correction
     * (the whole offset, or only this loop's correction), the buffer moves by that amount and the offset shrinks by it,
     * so the correction is not counted twice. A jump that cannot be told from odometry noise counts as applied when the
     * team clearly applied the corrections before it.
     */
    private void absorbApplied(double x, double y, double h, long t) {
        // two predictions of the pose now, times relative to the newest pose: linear from the last two poses (a), and
        // quadratic from the last three (b; the same as a with fewer poses)
        int cap = rt.length;
        int i2 = head, i1 = (head - 1 + cap) % cap, i0 = (head - 2 + cap) % cap;
        double u = (t - rt[i2]) / 1e9;
        a[0] = rx[i2];
        a[1] = ry[i2];
        a[2] = rh[i2];
        if (size >= 2) {
            double s1 = (rt[i1] - rt[i2]) / 1e9;
            a[0] += (rx[i1] - rx[i2]) * u / s1;
            a[1] += (ry[i1] - ry[i2]) * u / s1;
            a[2] = wrap(a[2] + wrap(rh[i1] - rh[i2]) * u / s1);
        }
        b[0] = a[0];
        b[1] = a[1];
        b[2] = a[2];
        if (size >= 3) {
            double s1 = (rt[i1] - rt[i2]) / 1e9, s0 = (rt[i0] - rt[i2]) / 1e9;
            double l0 = u * (u - s1) / (s0 * (s0 - s1));
            double l1 = u * (u - s0) / (s1 * (s1 - s0));
            double l2 = (u - s0) * (u - s1) / (s0 * s1);
            b[0] = l0 * rx[i0] + l1 * rx[i1] + l2 * rx[i2];
            b[1] = l0 * ry[i0] + l1 * ry[i1] + l2 * ry[i2];
            b[2] = wrap(rh[i2] + l0 * wrap(rh[i0] - rh[i2]) + l1 * wrap(rh[i1] - rh[i2]));
        }
        // the localizer after setPose drives where its new heading points: this loop's correction turns by ch about the
        // newest pose (px, py), then moves by (cx, cy)
        double px = rx[i2], py = ry[i2], fx = fusedX(px, py), fy = fusedY(px, py);
        double c = Math.cos(ch), sn = Math.sin(ch);
        double lx = px + cx - (px * c - py * sn), ly = py + cy - (px * sn + py * c);
        // the jump (new pose minus a prediction) must match the correction within APPLIED_TOLERANCE of its size
        double full = poseDistance(fx - px, fy - py, oh), loop = poseDistance(cx, cy, ch);
        double eFull = Math.min(poseDistance(x - fusedX(a[0], a[1]), y - fusedY(a[0], a[1]), h - a[2] - oh),
                poseDistance(x - fusedX(b[0], b[1]), y - fusedY(b[0], b[1]), h - b[2] - oh));
        double eLoop = Math.min(poseDistance(x - (a[0] * c - a[1] * sn + lx), y - (a[0] * sn + a[1] * c + ly),
                h - a[2] - ch), poseDistance(x - (b[0] * c - b[1] * sn + lx), y - (b[0] * sn + b[1] * c + ly),
                h - b[2] - ch));
        boolean fullFits = full >= APPLIED_MIN_IN && eFull <= APPLIED_TOLERANCE * full;
        boolean loopFits = loop >= APPLIED_MIN_IN && eLoop <= APPLIED_TOLERANCE * loop;
        double none = Math.min(poseDistance(x - a[0], y - a[1], h - a[2]), poseDistance(x - b[0], y - b[1], h - b[2]));
        if (fullFits || loopFits) {
            if (applied < 3) applied++;
        } else if (loop >= APPLIED_MIN_IN && none <= APPLIED_TOLERANCE * loop) {
            if (applied > -3) applied--; // no jump: the team did not apply this correction
            return;
        } else if (applied >= 2) { // lost in noise or a sharp start: a team that applies its corrections did so again
            fullFits = eFull <= eLoop;
            loopFits = !fullFits;
        }
        double sh;
        if (fullFits && (!loopFits || eFull <= eLoop)) {
            c = cosOh;
            sn = sinOh;
            lx = ox;
            ly = oy;
            sh = oh;
        } else if (loopFits) {
            sh = ch;
        } else {
            return;
        }
        for (int k = 0; k < size; k++) {
            int i = ((head - k) % rt.length + rt.length) % rt.length;
            double x0 = rx[i], y0 = ry[i];
            rx[i] = x0 * c - y0 * sn + lx;
            ry[i] = x0 * sn + y0 * c + ly;
            rh[i] = wrap(rh[i] + sh);
        }
        offsetTo(wrap(oh - sh), rx[head], ry[head], fx, fy); // the fused pose stays where it was
    }

    private static double poseDistance(double dx, double dy, double dh) {
        return Math.hypot(dx, dy) + HEADING_IN_PER_RAD * Math.abs(wrap(dh));
    }

    /** The odometry pose at time t (clamped to the buffer), heading on the short way, into out {x, y, heading}. */
    private void interpolate(long t, double[] out) {
        int cap = rt.length;
        int i = head;
        if (t >= rt[head]) {
            out[0] = rx[head];
            out[1] = ry[head];
            out[2] = rh[head];
            return;
        }
        for (int k = 1; k < size; k++) {
            int j = (i - 1 + cap) % cap;
            if (rt[j] <= t) {
                double u = (double) (t - rt[j]) / (double) (rt[i] - rt[j]);
                out[0] = rx[j] + (rx[i] - rx[j]) * u;
                out[1] = ry[j] + (ry[i] - ry[j]) * u;
                out[2] = wrap(rh[j] + wrap(rh[i] - rh[j]) * u);
                return;
            }
            i = j;
        }
        out[0] = rx[i];
        out[1] = ry[i];
        out[2] = rh[i];
    }

    private boolean strayTag() {
        int[] ids = tagIds;
        for (int k = 0; k < tagCount; k++) {
            int id = ids[k];
            boolean ok = false;
            for (int allowed : allowedTags) {
                if (allowed == id) {
                    ok = true;
                    break;
                }
            }
            if (!ok) return true;
        }
        return false;
    }

    private String estimatorFrame() {
        if (frame != null) return frame;
        return KineticFrames.FTC.equals(Kinetic.fieldFrame()) ? KineticFrames.FTC : KineticFrames.PEDRO;
    }

    private double fieldSize() {
        return fieldSizeIn > 0 ? fieldSizeIn : bounds ? 2 * halfWidthIn : projectSizeIn;
    }

    private int oldest() {
        return ((head - size + 1) % rt.length + rt.length) % rt.length;
    }

    private void push(long t, double x, double y, double h) {
        head = (head + 1) % rt.length;
        rt[head] = t;
        rx[head] = x;
        ry[head] = y;
        rh[head] = h;
        if (size < rt.length) size++;
    }

    private void allocate(int cap) {
        rt = new long[cap];
        rx = new double[cap];
        ry = new double[cap];
        rh = new double[cap];
        head = -1;
        size = 0;
    }

    private static int capacityFor(double seconds) {
        return (int) Math.max(2, Math.min(100000, Math.ceil(BUFFER_HZ * seconds - 1e-9)));
    }

    private static String normalize(String f) {
        return KineticFrames.FTC.equalsIgnoreCase(f) ? KineticFrames.FTC : KineticFrames.PEDRO;
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    private static boolean nonNegative(double v) {
        return v >= 0;
    }

    static double wrap(double r) {
        if (r >= -Math.PI && r <= Math.PI) return r;
        r = r % TWO_PI;
        if (r > Math.PI) r -= TWO_PI;
        if (r < -Math.PI) r += TWO_PI;
        return r;
    }

    // ------------------------------------------------------------------------------------------------ tunables

    /** One gate or weight as an app tunable: reads and writes through the configuration methods (which validate). */
    private final class Knob implements KineticDoubleGetter, KineticDoubleSetter {
        final int index;
        final String topic;

        Knob(int index, String topic) {
            this.index = index;
            this.topic = topic;
        }

        @Override
        public double get() {
            switch (index) {
                case 0: return maxAgeMs;
                case 1: return maxRangeIn;
                case 2: return maxJumpIn;
                case 3: return recoverFrames;
                case 4: return maxSpinDegPerSec;
                case 5: return maxSpeedInPerSec;
                case 6: return minArea;
                case 7: return minIntervalMs;
                case 8: return multiTagScale;
                case 10: return maxHeadingJumpDeg;
                default: return kd;
            }
        }

        @Override
        public void set(double v) {
            switch (index) {
                case 0: maxAgeMs(v); break;
                case 1: maxRangeIn(v); break;
                case 2: maxJumpIn(v, recoverFrames); break;
                case 3: if (v >= 0 && v <= 1000) recoverFrames = (int) Math.round(v); break;
                case 4: maxSpinDegPerSec(v); break;
                case 5: maxSpeedInPerSec(v); break;
                case 6: minArea(v); break;
                case 7: minIntervalMs(v); break;
                case 8: multiTagScale(v); break;
                case 10: maxHeadingJumpDeg(v); break;
                default: distanceScaleIn2(v); break;
            }
        }
    }
}
