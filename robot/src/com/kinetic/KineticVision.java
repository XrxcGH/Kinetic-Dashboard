// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Vision readouts for the app's vision card, camera crosshair, Field widget, and shooter pages. Get one with
 * {@link Kinetic#vision(String)}; stage values each loop, then {@link #send()}:
 *
 * <pre>
 *   KineticVision ll = Kinetic.vision("Limelight");
 *   // every loop:
 *   if (result != null &amp;&amp; result.isValid()) {
 *       ll.valid(true).target(result.getTx(), result.getTy(), result.getTa()).tags(ids, n)
 *         .tag(nearestId, rangeIn, bearingDeg, yawDeg).latencyMs(latency).robotPose(x, y, heading);
 *   } else {
 *       ll.noTarget();
 *   }
 *   ll.status("OK").send();
 * </pre>
 *
 * <p>Default leaves under "&lt;name&gt;/" (each with {@code meta.group = name} and its role, except that
 * {@code cluster}, {@code clusterPct}, {@code imageW}, and {@code imageH} have no role): {@code valid}, {@code tx},
 * {@code ty}, {@code ta}, {@code tags}, {@code tagCount}, {@code tagId}, {@code rangeIn}, {@code bearingDeg},
 * {@code yawDeg}, {@code latencyMs}, {@code fps}, {@code status}, {@code stdDevs}, {@code captureAgeMs}, {@code pipeline},
 * {@code cluster}, {@code clusterPct}, {@code imageW}, and {@code imageH}; {@link #robotPose} publishes
 * "Field/&lt;name&gt;" (kind pose, role visionPose) for the Field widget's compare ghost, and {@link #robotPoseAlt}
 * publishes "Field/&lt;name&gt; MT1" (kind pose, role visionPoseAlt). Rename a leaf with {@link #leaf(String, String)}
 * (before the first send), for example {@code leaf(KineticRoles.LATENCY_MS, "ageMs")}. Only leaves you set are created.
 *
 * <p>Per-detection values: each {@link #detection} call adds one entry to the parallel number arrays under
 * "&lt;name&gt;/det/" ({@code id}, {@code x}, {@code y}, {@code z}, {@code yaw}, {@code pitch}, {@code roll},
 * {@code margin}, and, once {@link #detectionRobotPose} is used, {@code rx}, {@code ry}, and {@code rh}), and each
 * {@link #box} call adds one entry to the arrays under "&lt;name&gt;/box/" ({@code cx}, {@code cy}, {@code w}, {@code h},
 * and {@code angle}). These arrays have no role; their {@code meta.group} is "&lt;name&gt;/detections". Up to
 * {@value #MAX_DETECTIONS} entries each per loop; extra calls are dropped and logged once.
 *
 * <p>Conventions: {@code tx} is positive when the target is to the RIGHT (Limelight); {@code bearing} is positive to the
 * LEFT (FTC SDK {@code ftcPose.bearing}). Angles in degrees; lengths in inches (converted from {@link #inMeters()} or
 * {@link #inMillimeters()}).
 *
 * <p>One instance per name, used from one thread. No allocation per loop when values are unchanged ({@code tags(int[],
 * int)} reuses your array; detections and boxes use preallocated storage). Never throws; a no-op in competition mode.
 */
public final class KineticVision {
    /** The most detections, and the most boxes, one loop can publish; extra calls are dropped. */
    public static final int MAX_DETECTIONS = 16;

    static final int VALID = 0, TX = 1, TY = 2, TA = 3, TAGS = 4, TAG_COUNT = 5, TAG_ID = 6, RANGE = 7, BEARING = 8,
            YAW = 9, LATENCY = 10, FPS = 11, STATUS = 12, STDDEVS = 13, CAPTURE_AGE = 14, PIPELINE = 15, CLUSTER = 16,
            CLUSTER_PCT = 17, IMAGE_W = 18, IMAGE_H = 19, LEAVES = 20;
    static final String[] ROLES = {KineticRoles.VISION_VALID, KineticRoles.TX, KineticRoles.TY, KineticRoles.TA,
            KineticRoles.TAG_IDS, KineticRoles.TAG_COUNT, KineticRoles.TAG_ID, KineticRoles.TARGET_RANGE,
            KineticRoles.BEARING, KineticRoles.TAG_YAW, KineticRoles.LATENCY_MS, KineticRoles.FPS,
            KineticRoles.VISION_STATUS, KineticRoles.VISION_STDDEVS, KineticRoles.VISION_CAPTURE_AGE,
            KineticRoles.PIPELINE_INDEX, null, null, null, null};
    static final String[] DEFAULT_LEAVES = {"valid", "tx", "ty", "ta", "tags", "tagCount", "tagId", "rangeIn",
            "bearingDeg", "yawDeg", "latencyMs", "fps", "status", "stdDevs", "captureAgeMs", "pipeline", "cluster",
            "clusterPct", "imageW", "imageH"};
    static final String[] UNITS = {null, "deg", "deg", "%", null, null, null, "in", "deg", "deg", "ms", "Hz", null, null,
            "ms", null, null, "%", "px", "px"};
    private static final int POSE = 1 << LEAVES, POSE_ALT = 1 << (LEAVES + 1), DET = 1 << (LEAVES + 2),
            DET_POSE = 1 << (LEAVES + 3), BOX = 1 << (LEAVES + 4);
    /** Leaves noTarget() keeps: camera health readings, not target data. */
    private static final int KEEP_ON_NO_TARGET = 1 << STATUS | 1 << FPS | 1 << LATENCY | 1 << CAPTURE_AGE
            | 1 << PIPELINE | 1 << IMAGE_W | 1 << IMAGE_H;

    static final int D_ID = 0, D_X = 1, D_Y = 2, D_Z = 3, D_YAW = 4, D_PITCH = 5, D_ROLL = 6, D_MARGIN = 7, D_RX = 8,
            D_RY = 9, D_RH = 10, DET_ARRAYS = 11;
    static final String[] DET_LEAVES = {"id", "x", "y", "z", "yaw", "pitch", "roll", "margin", "rx", "ry", "rh"};
    static final String[] DET_UNITS = {null, "in", "in", "in", "deg", "deg", "deg", null, "in", "in", "deg"};
    static final int B_CX = 0, B_CY = 1, B_W = 2, B_H = 3, B_ANGLE = 4, BOX_ARRAYS = 5;
    static final String[] BOX_LEAVES = {"cx", "cy", "w", "h", "angle"};
    static final String[] BOX_UNITS = {"px", "px", "px", "px", "deg"};

    private final String name;
    private final String detGroup;
    private final String[] leaves = DEFAULT_LEAVES.clone();
    private final KineticTopic[] handles = new KineticTopic[LEAVES];
    private final FieldPose pose, poseAlt;
    private double lin = 1;
    private boolean poseDegrees;
    private String frame;

    private int set; // bit per leaf, plus POSE, POSE_ALT, DET, DET_POSE, and BOX
    private boolean valid, countExplicit;
    private double tx, ty, ta, tagId, range, bearing, yaw, latency, fps, px, py, ph, ax, ay, ah;
    private double captureAge, pipeline, clusterPct, imageW, imageH;
    private int tagCount, poseTags;
    private double[] tagBuf = new double[8];
    private int tagN;
    private String status, cluster;
    private final double[] stdDevs = new double[3];

    private final double[][] det = new double[DET_ARRAYS][MAX_DETECTIONS];
    private final KineticTopic[] detHandles = new KineticTopic[DET_ARRAYS];
    private int detN;
    private boolean detLastDropped, detCapLogged, detPoseLogged;
    private final double[][] box = new double[BOX_ARRAYS][MAX_DETECTIONS];
    private final KineticTopic[] boxHandles = new KineticTopic[BOX_ARRAYS];
    private int boxN;
    private boolean boxCapLogged;

    KineticVision(String name) {
        this.name = name;
        detGroup = name == null ? null : name + "/detections";
        pose = name == null ? null : new FieldPose(name, KineticRoles.VISION_POSE, name);
        poseAlt = name == null ? null : new FieldPose(name + " MT1", KineticRoles.VISION_POSE_ALT, name);
    }

    /** The name given to {@link Kinetic#vision(String)}. */
    public String name() {
        return name;
    }

    /**
     * Renames one leaf ("&lt;name&gt;/&lt;leafName&gt;"), e.g. {@code leaf(KineticRoles.LATENCY_MS, "ageMs")}. For
     * {@link KineticRoles#VISION_POSE} the pose topic becomes "Field/&lt;leafName&gt;", and for
     * {@link KineticRoles#VISION_POSE_ALT} the second pose topic does (for example {@code leaf(KineticRoles.VISION_POSE_ALT,
     * "Limelight MT2")} when the main pose is MegaTag 1). Call before the first send; a topic already published under the
     * old name stays as it was. Leaves without a role ({@code cluster}, {@code clusterPct}, {@code imageW},
     * {@code imageH}, and the {@code det/} and {@code box/} arrays) keep their names.
     */
    public KineticVision leaf(String role, String leafName) {
        if (role == null || leafName == null || leafName.isEmpty()) return this;
        if (KineticRoles.VISION_POSE.equals(role)) {
            if (pose != null) pose.rename(leafName);
            return this;
        }
        if (KineticRoles.VISION_POSE_ALT.equals(role)) {
            if (poseAlt != null) poseAlt.rename(leafName);
            return this;
        }
        for (int i = 0; i < LEAVES; i++) {
            if (role.equals(ROLES[i])) {
                if (!leafName.equals(leaves[i])) {
                    leaves[i] = leafName;
                    handles[i] = null;
                }
                return this;
            }
        }
        Kinetic.logOnce("vision-leaf:" + name + ":" + role, "warn", "Kinetic.vision(" + name + ").leaf: '" + role
                + "' is not a vision role; ignored");
        return this;
    }

    /** Lengths you pass (range, robot poses, detections, and std devs) are in inches (the default). */
    public KineticVision inInches() {
        lin = 1;
        return this;
    }

    /** Lengths you pass (range, robot poses, detections, and std devs) are in meters. */
    public KineticVision inMeters() {
        lin = Kinetic.Units.IN_PER_M;
        return this;
    }

    /** Lengths you pass (range, robot poses, detections, and std devs) are in millimeters. */
    public KineticVision inMillimeters() {
        lin = Kinetic.Units.IN_PER_MM;
        return this;
    }

    /** The robot-pose heading you pass is in degrees (true) or radians (false, the default). */
    public KineticVision poseDegrees(boolean headingInDegrees) {
        poseDegrees = headingInDegrees;
        return this;
    }

    /**
     * The field frame of the robot-pose topics ("pedro" or "ftc"); null follows {@link Kinetic#setFieldFrame}. It
     * applies to {@link #robotPose}, {@link #robotPoseAlt}, and {@link #detectionRobotPose} (as {@code meta.frame} of
     * {@code det/rx}, {@code det/ry}, and {@code det/rh}).
     */
    public KineticVision frame(String pedroOrFtc) {
        if (pose != null) pose.frame(pedroOrFtc);
        if (poseAlt != null) poseAlt.frame(pedroOrFtc);
        String f = pedroOrFtc == null ? null : ("ftc".equalsIgnoreCase(pedroOrFtc) ? "ftc" : "pedro");
        if (f == null ? frame != null : !f.equals(frame)) {
            frame = f;
            for (int a = D_RX; a <= D_RH; a++) {
                if (detHandles[a] != null) detHandles[a].meta("frame", f);
            }
        }
        return this;
    }

    /** The camera sees a target. */
    public KineticVision valid(boolean v) {
        valid = v;
        set |= 1 << VALID;
        return this;
    }

    /** Target offsets: tx (deg, + = right), ty (deg, + = up), ta (% of the image). */
    public KineticVision target(double txDeg, double tyDeg, double taPct) {
        tx = txDeg;
        ty = tyDeg;
        ta = taPct;
        set |= (1 << TX) | (1 << TY) | (1 << TA);
        return this;
    }

    /** Ids of the tags in view. Varargs allocate an array per call: pass an int[] (or use {@link #tags(int[], int)}). */
    public KineticVision tags(int... ids) {
        return tags(ids, ids == null ? 0 : ids.length);
    }

    /** The first {@code count} ids of {@code ids} (reuse one array; no allocation). Sets tagCount unless set explicitly. */
    public KineticVision tags(int[] ids, int count) {
        int n = ids == null ? 0 : Math.max(0, Math.min(count, ids.length));
        if (tagBuf.length < n) tagBuf = new double[Math.max(n, tagBuf.length * 2)];
        for (int i = 0; i < n; i++) tagBuf[i] = ids[i];
        tagN = n;
        set |= 1 << TAGS;
        if (!countExplicit) {
            tagCount = n;
            set |= 1 << TAG_COUNT;
        }
        return this;
    }

    /** How many tags are in view (set automatically by tags(...) unless this is called). */
    public KineticVision tagCount(int n) {
        tagCount = n;
        countExplicit = true;
        set |= 1 << TAG_COUNT;
        return this;
    }

    /** The nearest tag: id, range (your length unit; converted to inches), bearing (deg, + = left), yaw (deg). */
    public KineticVision tag(int id, double range, double bearingDeg, double yawDeg) {
        tagId = id;
        this.range = range * lin;
        bearing = bearingDeg;
        yaw = yawDeg;
        set |= (1 << TAG_ID) | (1 << RANGE) | (1 << BEARING) | (1 << YAW);
        return this;
    }

    /** Pipeline latency in milliseconds (processing only; see {@link #captureAgeMs(double)} for the total age). */
    public KineticVision latencyMs(double ms) {
        latency = ms;
        set |= 1 << LATENCY;
        return this;
    }

    /** Camera frames per second. */
    public KineticVision fps(double fps) {
        this.fps = fps;
        set |= 1 << FPS;
        return this;
    }

    /** Camera status text ("OK", "STALE", "DISCONNECTED", ...). */
    public KineticVision status(String s) {
        status = s;
        set |= 1 << STATUS;
        return this;
    }

    /** The robot pose measured by vision (your units; converted to inches and radians). */
    public KineticVision robotPose(double x, double y, double heading) {
        return robotPose(x, y, heading, -1);
    }

    /** Same, with the number of tags the pose is based on (the pose's 4th element; negative = leave it out). */
    public KineticVision robotPose(double x, double y, double heading, int tags) {
        px = x * lin;
        py = y * lin;
        ph = poseDegrees ? Math.toRadians(heading) : heading;
        poseTags = tags;
        set |= POSE;
        return this;
    }

    /**
     * A second robot pose from the same camera, the one your code did not pick, for example the other MegaTag pose of
     * a Limelight (your units, like {@link #robotPose(double, double, double)}; converted to inches and radians).
     * Publishes "Field/&lt;name&gt; MT1" (kind pose, role visionPoseAlt); rename it with
     * {@code leaf(KineticRoles.VISION_POSE_ALT, "<name> MT2")}. The app never draws it as the main pose while another
     * pose exists.
     */
    public KineticVision robotPoseAlt(double x, double y, double heading) {
        ax = x * lin;
        ay = y * lin;
        ah = poseDegrees ? Math.toRadians(heading) : heading;
        set |= POSE_ALT;
        return this;
    }

    /**
     * How much to trust this loop's vision pose: standard deviations of x and y (your length unit; converted to inches)
     * and of the heading (radians). Publishes {@code stdDevs} (role visionStdDevs) as {@code [x, y, heading]}.
     */
    public KineticVision stdDevs(double x, double y, double headingRad) {
        stdDevs[0] = x * lin;
        stdDevs[1] = y * lin;
        stdDevs[2] = headingRad;
        set |= 1 << STDDEVS;
        return this;
    }

    /**
     * The total age of this loop's camera frame when it is published, in milliseconds (capture, processing, and
     * staleness). Publishes {@code captureAgeMs} (role visionCaptureAge); {@link #latencyMs(double)} stays the
     * pipeline latency. The Field widget fades the vision ghost by it.
     */
    public KineticVision captureAgeMs(double ms) {
        captureAge = ms;
        set |= 1 << CAPTURE_AGE;
        return this;
    }

    /** The camera's active pipeline index. Publishes {@code pipeline} (role pipelineIndex). */
    public KineticVision pipeline(int index) {
        pipeline = index;
        set |= 1 << PIPELINE;
        return this;
    }

    /**
     * A tag cluster seen as one target (for example the FTC SDK's {@code AprilTagClusterDetection}, which has no id,
     * corners, or decision margin): its name and the percentage of its tags that were found. Publishes {@code cluster}
     * (text) and {@code clusterPct} (%).
     */
    public KineticVision cluster(String clusterName, double percentFound) {
        cluster = clusterName;
        clusterPct = percentFound;
        set |= (1 << CLUSTER) | (1 << CLUSTER_PCT);
        return this;
    }

    /**
     * The camera image size in pixels, which the app needs to scale {@link #box} overlays. Publishes {@code imageW}
     * and {@code imageH}.
     */
    public KineticVision imageSize(int widthPx, int heightPx) {
        imageW = widthPx;
        imageH = heightPx;
        set |= (1 << IMAGE_W) | (1 << IMAGE_H);
        return this;
    }

    /**
     * Adds one detected tag to this loop's parallel arrays under "&lt;name&gt;/det/": its id, its position (your length
     * unit; converted to inches) and rotation (degrees) in the camera frame you chose, and its decision margin. Call
     * once per detection; up to {@value #MAX_DETECTIONS} per loop, and extra calls are dropped (logged once).
     */
    public KineticVision detection(int id, double x, double y, double z, double yawDeg, double pitchDeg,
            double rollDeg, double decisionMargin) {
        int i = detN;
        if (i >= MAX_DETECTIONS) {
            detLastDropped = true;
            if (!detCapLogged) {
                detCapLogged = true;
                Kinetic.logOnce("vision-det-cap:" + name, "warn", "Kinetic.vision(" + name + ").detection: more than "
                        + MAX_DETECTIONS + " detections in one loop; the extra ones are dropped");
            }
            return this;
        }
        double[][] d = det;
        d[D_ID][i] = id;
        d[D_X][i] = x * lin;
        d[D_Y][i] = y * lin;
        d[D_Z][i] = z * lin;
        d[D_YAW][i] = yawDeg;
        d[D_PITCH][i] = pitchDeg;
        d[D_ROLL][i] = rollDeg;
        d[D_MARGIN][i] = decisionMargin;
        d[D_RX][i] = Double.NaN;
        d[D_RY][i] = Double.NaN;
        d[D_RH][i] = Double.NaN;
        detN = i + 1;
        detLastDropped = false;
        set |= DET;
        return this;
    }

    /**
     * The robot pose that the last {@link #detection} gives on its own (your length unit; converted to inches; heading
     * in degrees). Publishes {@code det/rx}, {@code det/ry}, and {@code det/rh}; detections without it (for example a
     * tag with no field pose) read NaN there. Ignored when that detection was dropped.
     */
    public KineticVision detectionRobotPose(double x, double y, double headingDeg) {
        if (detLastDropped) return this;
        int i = detN - 1;
        if (i < 0) {
            if (!detPoseLogged) {
                detPoseLogged = true;
                Kinetic.logOnce("vision-det-pose:" + name, "warn", "Kinetic.vision(" + name
                        + ").detectionRobotPose: call detection(...) first; ignored");
            }
            return this;
        }
        det[D_RX][i] = x * lin;
        det[D_RY][i] = y * lin;
        det[D_RH][i] = headingDeg;
        set |= DET_POSE;
        return this;
    }

    /**
     * Adds one 2D target (for example a color blob) to this loop's parallel arrays under "&lt;name&gt;/box/": its center,
     * width, and height in image pixels and its angle in degrees. Set the image size with {@link #imageSize(int, int)}.
     * Up to {@value #MAX_DETECTIONS} per loop; extra calls are dropped (logged once).
     */
    public KineticVision box(double cxPx, double cyPx, double wPx, double hPx, double angleDeg) {
        int i = boxN;
        if (i >= MAX_DETECTIONS) {
            if (!boxCapLogged) {
                boxCapLogged = true;
                Kinetic.logOnce("vision-box-cap:" + name, "warn", "Kinetic.vision(" + name + ").box: more than "
                        + MAX_DETECTIONS + " boxes in one loop; the extra ones are dropped");
            }
            return this;
        }
        double[][] b = box;
        b[B_CX][i] = cxPx;
        b[B_CY][i] = cyPx;
        b[B_W][i] = wPx;
        b[B_H][i] = hPx;
        b[B_ANGLE][i] = angleDeg;
        boxN = i + 1;
        set |= BOX;
        return this;
    }

    /**
     * No target this loop: valid(false) and nothing else. Target values staged earlier in this loop (offsets, tags,
     * poses, std devs, cluster, detections, and boxes) are dropped; camera health readings (status, fps, latency,
     * capture age, pipeline, and image size) are kept. The pose topics keep their last value.
     */
    public KineticVision noTarget() {
        valid = false;
        set = 1 << VALID | (set & KEEP_ON_NO_TARGET);
        detN = 0;
        boxN = 0;
        detLastDropped = false;
        return this;
    }

    private KineticTopic handle(int i) {
        KineticTopic h = handles[i];
        if (h == null) {
            h = Kinetic.topic(name + "/" + leaves[i]).role(ROLES[i]).group(name).units(UNITS[i]);
            handles[i] = h;
        }
        return h;
    }

    private KineticTopic detHandle(int i) {
        KineticTopic h = detHandles[i];
        if (h == null) {
            h = Kinetic.topic(name + "/det/" + DET_LEAVES[i]).group(detGroup).units(DET_UNITS[i]);
            if (i >= D_RX && frame != null) h.meta("frame", frame);
            detHandles[i] = h;
        }
        return h;
    }

    private KineticTopic boxHandle(int i) {
        KineticTopic h = boxHandles[i];
        if (h == null) {
            h = Kinetic.topic(name + "/box/" + BOX_LEAVES[i]).group(detGroup).units(BOX_UNITS[i]);
            boxHandles[i] = h;
        }
        return h;
    }

    /** Publishes what was set since the last send, then forgets it. */
    public void send() {
        int s = set;
        int dn = detN, bn = boxN;
        set = 0;
        detN = 0;
        boxN = 0;
        detLastDropped = false;
        countExplicit = false;
        if (name == null || s == 0 || Kinetic.off()) return;
        try {
            if ((s & 1 << VALID) != 0) handle(VALID).put(valid);
            if ((s & 1 << TX) != 0) handle(TX).put(tx);
            if ((s & 1 << TY) != 0) handle(TY).put(ty);
            if ((s & 1 << TA) != 0) handle(TA).put(ta);
            if ((s & 1 << TAGS) != 0) handle(TAGS).putDoubles(tagBuf, tagN);
            if ((s & 1 << TAG_COUNT) != 0) handle(TAG_COUNT).put((double) tagCount);
            if ((s & 1 << TAG_ID) != 0) handle(TAG_ID).put(tagId);
            if ((s & 1 << RANGE) != 0) handle(RANGE).put(range);
            if ((s & 1 << BEARING) != 0) handle(BEARING).put(bearing);
            if ((s & 1 << YAW) != 0) handle(YAW).put(yaw);
            if ((s & 1 << LATENCY) != 0) handle(LATENCY).put(latency);
            if ((s & 1 << FPS) != 0) handle(FPS).put(fps);
            if ((s & 1 << STATUS) != 0) handle(STATUS).put(status);
            if ((s & 1 << STDDEVS) != 0) handle(STDDEVS).putDoubles(stdDevs, 3);
            if ((s & 1 << CAPTURE_AGE) != 0) handle(CAPTURE_AGE).put(captureAge);
            if ((s & 1 << PIPELINE) != 0) handle(PIPELINE).put(pipeline);
            if ((s & 1 << CLUSTER) != 0) handle(CLUSTER).put(cluster);
            if ((s & 1 << CLUSTER_PCT) != 0) handle(CLUSTER_PCT).put(clusterPct);
            if ((s & 1 << IMAGE_W) != 0) handle(IMAGE_W).put(imageW);
            if ((s & 1 << IMAGE_H) != 0) handle(IMAGE_H).put(imageH);
            if ((s & DET) != 0) {
                // rx, ry, and rh join the arrays once any detection had a robot pose, so the arrays stay parallel
                int arrays = (s & DET_POSE) != 0 || detHandles[D_RX] != null ? DET_ARRAYS : D_RX;
                for (int a = 0; a < arrays; a++) detHandle(a).putDoubles(det[a], dn);
            }
            if ((s & BOX) != 0) {
                for (int a = 0; a < BOX_ARRAYS; a++) boxHandle(a).putDoubles(box[a], bn);
            }
            if ((s & POSE) != 0 && pose != null) pose.send(px, py, ph, poseTags);
            if ((s & POSE_ALT) != 0 && poseAlt != null) poseAlt.send(ax, ay, ah, -1);
        } catch (Throwable t) {
            Kinetic.failOnce("vision.send", name, t);
        }
    }

    @Override
    public String toString() {
        return "KineticVision(" + name + ")";
    }
}
