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
 * <p>Default leaves under "&lt;name&gt;/" (each with its role and {@code meta.group = name}): {@code valid}, {@code tx},
 * {@code ty}, {@code ta}, {@code tags}, {@code tagCount}, {@code tagId}, {@code rangeIn}, {@code bearingDeg},
 * {@code yawDeg}, {@code latencyMs}, {@code fps}, {@code status}; {@link #robotPose} publishes "Field/&lt;name&gt;" (kind
 * pose, role visionPose) for the Field widget's compare ghost. Rename a leaf with {@link #leaf(String, String)} (before the
 * first send), for example {@code leaf(KineticRoles.LATENCY_MS, "ageMs")}. Only leaves you set are created.
 *
 * <p>Conventions: {@code tx} is positive when the target is to the RIGHT (Limelight); {@code bearing} is positive to the
 * LEFT (FTC SDK {@code ftcPose.bearing}). Angles in degrees; range in inches (converted from {@link #inMeters()} or
 * {@link #inMillimeters()}).
 *
 * <p>One instance per name, used from one thread. No allocation per loop when values are unchanged ({@code tags(int[],
 * int)} reuses your array). Never throws; a no-op in competition mode.
 */
public final class KineticVision {
    static final int VALID = 0, TX = 1, TY = 2, TA = 3, TAGS = 4, TAG_COUNT = 5, TAG_ID = 6, RANGE = 7, BEARING = 8,
            YAW = 9, LATENCY = 10, FPS = 11, STATUS = 12, LEAVES = 13;
    static final String[] ROLES = {KineticRoles.VISION_VALID, KineticRoles.TX, KineticRoles.TY, KineticRoles.TA,
            KineticRoles.TAG_IDS, KineticRoles.TAG_COUNT, KineticRoles.TAG_ID, KineticRoles.TARGET_RANGE,
            KineticRoles.BEARING, KineticRoles.TAG_YAW, KineticRoles.LATENCY_MS, KineticRoles.FPS,
            KineticRoles.VISION_STATUS};
    static final String[] DEFAULT_LEAVES = {"valid", "tx", "ty", "ta", "tags", "tagCount", "tagId", "rangeIn",
            "bearingDeg", "yawDeg", "latencyMs", "fps", "status"};
    static final String[] UNITS = {null, "deg", "deg", "%", null, null, null, "in", "deg", "deg", "ms", "Hz", null};
    private static final int POSE = 1 << LEAVES;

    private final String name;
    private final String[] leaves = DEFAULT_LEAVES.clone();
    private final KineticTopic[] handles = new KineticTopic[LEAVES];
    private final FieldPose pose;
    private double lin = 1;
    private boolean poseDegrees;

    private int set; // bit per leaf, plus POSE
    private boolean valid, countExplicit;
    private double tx, ty, ta, tagId, range, bearing, yaw, latency, fps, px, py, ph;
    private int tagCount, poseTags;
    private double[] tagBuf = new double[8];
    private int tagN;
    private String status;

    KineticVision(String name) {
        this.name = name;
        pose = name == null ? null : new FieldPose(name, KineticRoles.VISION_POSE, name);
    }

    /** The name given to {@link Kinetic#vision(String)}. */
    public String name() {
        return name;
    }

    /**
     * Renames one leaf ("&lt;name&gt;/&lt;leafName&gt;"), e.g. {@code leaf(KineticRoles.LATENCY_MS, "ageMs")}. For
     * {@link KineticRoles#VISION_POSE} the pose topic becomes "Field/&lt;leafName&gt;". Call before the first send; a
     * topic already published under the old name stays as it was.
     */
    public KineticVision leaf(String role, String leafName) {
        if (role == null || leafName == null || leafName.isEmpty()) return this;
        if (KineticRoles.VISION_POSE.equals(role)) {
            if (pose != null) pose.rename(leafName);
            return this;
        }
        for (int i = 0; i < LEAVES; i++) {
            if (ROLES[i].equals(role)) {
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

    /** Range and robot-pose positions you pass are in inches (the default). */
    public KineticVision inInches() {
        lin = 1;
        return this;
    }

    /** Range and robot-pose positions you pass are in meters. */
    public KineticVision inMeters() {
        lin = Kinetic.Units.IN_PER_M;
        return this;
    }

    /** Range and robot-pose positions you pass are in millimeters. */
    public KineticVision inMillimeters() {
        lin = Kinetic.Units.IN_PER_MM;
        return this;
    }

    /** The robot-pose heading you pass is in degrees (true) or radians (false, the default). */
    public KineticVision poseDegrees(boolean headingInDegrees) {
        poseDegrees = headingInDegrees;
        return this;
    }

    /** The field frame of the robot-pose topic ("pedro" or "ftc"); null follows {@link Kinetic#setFieldFrame}. */
    public KineticVision frame(String pedroOrFtc) {
        if (pose != null) pose.frame(pedroOrFtc);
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

    /** Pipeline latency in milliseconds. */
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

    /** No target this loop: valid(false) and nothing else (values staged earlier in this loop are dropped). */
    public KineticVision noTarget() {
        valid = false;
        set = 1 << VALID | (set & (1 << STATUS | 1 << FPS | 1 << LATENCY));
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

    /** Publishes what was set since the last send, then forgets it. */
    public void send() {
        int s = set;
        set = 0;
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
            if ((s & POSE) != 0 && pose != null) pose.send(px, py, ph, poseTags);
        } catch (Throwable t) {
            Kinetic.failOnce("vision.send", name, t);
        }
    }

    @Override
    public String toString() {
        return "KineticVision(" + name + ")";
    }
}
