// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * A distance sensor (time of flight, ultrasonic, or any sensor that measures a straight-line distance) on the Field
 * widget: a line from the sensor to the point it measured. Create one per sensor, say once where it sits on the robot,
 * then each loop give it the robot pose and either the reading your code uses or the reason it does not use one:
 *
 * <pre>
 *   KineticRangeSensor front = new KineticRangeSensor("Front distance").mount(7, 0, 0).maxRangeIn(48);
 *   // every loop:
 *   double d = frontSensor.getDistance(DistanceUnit.INCH);
 *   if (d &lt; 48) front.reading(d);
 *   else front.reject("Out of range");          // your words: Kinetic never decides why
 *   front.robotPose(pose.getX(), pose.getY(), pose.getHeading()).send();
 * </pre>
 *
 * <p>Publishing ({@link #send()}), each leaf with {@code meta.group = name}: "&lt;name&gt;/valid" (true after
 * {@link #reading}, false after {@link #reject}), "&lt;name&gt;/distanceIn" (units "in", only after a reading), and
 * "&lt;name&gt;/reason" (the text given to {@link #reject}, or "" after a reading). "Field/&lt;name&gt;" is a field
 * drawing made only of {@link FieldDraw} operations: after a reading, a solid line from the sensor to the measured point
 * and a small circle there; after a rejection, a dashed line as long as {@link #maxRangeIn(double)} (none without it)
 * and the reason as a label at its end, or at the sensor. Nothing is drawn until the first {@link #robotPose}, and the
 * drawing is sent again only when it changes.
 *
 * <p>Units: inches, with the robot heading in radians counter-clockwise (what Pedro Pathing and Road Runner report) and
 * the mount angle in degrees. Robot poses are in {@link #frame(String)}. Kinetic reads the values you give it and
 * changes nothing on the robot.
 *
 * <p>One instance per sensor, used from one thread (the OpMode thread). Never throws. A loop whose values did not change
 * allocates nothing; a loop that changes the drawing builds one {@link FieldDraw}. In competition mode {@link #send()}
 * publishes nothing, and {@link #hitX()} and {@link #hitY()} still work.
 */
public final class KineticRangeSensor {
    /** The radius, in inches, of the circle drawn at a measured point. */
    public static final double HIT_RADIUS_IN = 1.5;

    private static final int VALID = 0, DISTANCE = 1, REASON = 2, LEAVES = 3;
    private static final String[] LEAF_NAMES = {"valid", "distanceIn", "reason"};
    private static final String[] UNITS = {null, "in", null};

    private final String name;
    private final KineticTopic[] handles = new KineticTopic[LEAVES];

    // configuration
    private double fwd, left, facing; // inches, inches, radians
    private double maxRange = Double.NaN;
    private String color, frame;

    // the latest values (kept across sends)
    private boolean hasPose, hasState, valid;
    private double rx, ry, rh, distance = Double.NaN;
    private String reason = "";
    private boolean staged; // a reading or a rejection since the last send

    // the drawing last sent
    private boolean drawn, drawnValid;
    private double dsx, dsy, dex, dey;
    private String drawnReason, drawnColor;
    private boolean configChanged = true; // the frame changed (mount, range, and color show in the compared values)
    private boolean poseLogged, readingLogged;

    /**
     * A range sensor that publishes under "&lt;name&gt;/" and draws "Field/&lt;name&gt;". The name must differ from
     * every other Kinetic name that publishes leaves or a field drawing (a vision camera, a pose estimator, or another
     * sensor), because a name is one set of topics. A null name publishes nothing.
     */
    public KineticRangeSensor(String name) {
        this.name = name;
    }

    /** The name given to the constructor. */
    public String name() {
        return name;
    }

    /**
     * Where the sensor sits on the robot and the way it points, measured from the point your robot pose describes
     * (usually the robot's center).
     *
     * @param forwardIn toward the robot's front (inches; negative = behind)
     * @param leftIn    toward the robot's left side (inches; negative = right)
     * @param facingDeg the direction the sensor points, in degrees counter-clockwise from the robot's front: 0 points
     *                  forward, 90 left, 180 back, and -90 right
     * @return this sensor
     */
    public KineticRangeSensor mount(double forwardIn, double leftIn, double facingDeg) {
        if (!finite(forwardIn) || !finite(leftIn) || !finite(facingDeg)) {
            Kinetic.logOnce("range-mount:" + name, "warn", "KineticRangeSensor(" + name
                    + ").mount: a value is NaN or infinite; ignored");
            return this;
        }
        fwd = forwardIn;
        left = leftIn;
        facing = Math.toRadians(facingDeg);
        return this;
    }

    /**
     * The longest distance the sensor measures, in inches. A rejected reading is then drawn as a dashed line this long,
     * so you can see where the sensor points. Zero, a negative value, NaN, or infinity clears it (the default: a
     * rejected reading draws only its reason).
     */
    public KineticRangeSensor maxRangeIn(double in) {
        maxRange = in > 0 && !Double.isInfinite(in) ? in : Double.NaN;
        return this;
    }

    /** The drawing's color: a CSS color such as {@code "#7cc69a"}; null (the default) uses the dashboard's default. */
    public KineticRangeSensor color(String css) {
        color = css;
        return this;
    }

    /**
     * The field frame of the robot poses you pass ("pedro" or "ftc"); null (the default) follows
     * {@link Kinetic#setFieldFrame}. The drawing is published with it as {@code meta.frame}.
     */
    public KineticRangeSensor frame(String pedroOrFtc) {
        String f = pedroOrFtc == null ? null : ("ftc".equalsIgnoreCase(pedroOrFtc) ? "ftc" : "pedro");
        if (f == null ? frame != null : !f.equals(frame)) {
            frame = f;
            configChanged = true;
        }
        return this;
    }

    /**
     * The robot pose this loop: x and y in inches and the heading in radians, counter-clockwise, in
     * {@link #frame(String)}. A pose with a value that is not a number is ignored, and the last good pose is kept.
     */
    public KineticRangeSensor robotPose(double x, double y, double headingRad) {
        if (!finite(x) || !finite(y) || !finite(headingRad)) return this;
        rx = x;
        ry = y;
        rh = headingRad;
        hasPose = true;
        return this;
    }

    /**
     * A reading your code uses, in inches from the sensor's face. A negative value, NaN, or infinity is ignored (logged
     * once): check the reading first, and call {@link #reject(String)} for one you do not use.
     */
    public KineticRangeSensor reading(double distanceIn) {
        if (!(distanceIn >= 0) || Double.isInfinite(distanceIn)) {
            if (!readingLogged) {
                readingLogged = true;
                Kinetic.logOnce("range-reading:" + name, "warn", "KineticRangeSensor(" + name + ").reading: "
                        + distanceIn + " is not a distance; ignored. Call reject(reason) for a reading you do not use");
            }
            return this;
        }
        valid = true;
        distance = distanceIn;
        reason = "";
        hasState = true;
        staged = true;
        return this;
    }

    /**
     * No reading your code uses this loop, and why, in your own words (for example "Out of range" or "Sees the
     * robot's own arm"). Kinetic publishes and draws the text as given; null or "" gives no reason.
     */
    public KineticRangeSensor reject(String why) {
        valid = false;
        reason = why == null ? "" : why;
        hasState = true;
        staged = true;
        return this;
    }

    /** True when the latest call was {@link #reading(double)}, false after {@link #reject(String)} or before either. */
    public boolean valid() {
        return hasState && valid;
    }

    /** The latest reading in inches, or NaN after a rejection or before any reading. */
    public double distanceIn() {
        return valid() ? distance : Double.NaN;
    }

    /** The reason given to the latest {@link #reject(String)}, or "" after a reading. */
    public String reason() {
        return reason;
    }

    /** The field x (inches) of the point the latest reading measured, from the latest robot pose; NaN without both. */
    public double hitX() {
        return valid() && hasPose ? sensorX() + distance * Math.cos(rh + facing) : Double.NaN;
    }

    /** The field y (inches) of the point the latest reading measured, from the latest robot pose; NaN without both. */
    public double hitY() {
        return valid() && hasPose ? sensorY() + distance * Math.sin(rh + facing) : Double.NaN;
    }

    private double sensorX() {
        return rx + fwd * Math.cos(rh) - left * Math.sin(rh);
    }

    private double sensorY() {
        return ry + fwd * Math.sin(rh) + left * Math.cos(rh);
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    private KineticTopic handle(int i) {
        KineticTopic h = handles[i];
        if (h == null) {
            h = Kinetic.topic(name + "/" + LEAF_NAMES[i]).group(name).units(UNITS[i]);
            handles[i] = h;
        }
        return h;
    }

    /**
     * Publishes the reading or rejection given since the last send, and the drawing when it changed. A loop with
     * neither keeps the last published values.
     */
    public void send() {
        boolean s = staged;
        staged = false;
        if (name == null || Kinetic.off()) return;
        try {
            if (s) {
                handle(VALID).put(valid);
                if (valid) handle(DISTANCE).put(distance);
                handle(REASON).put(reason);
            }
            draw();
        } catch (Throwable t) {
            Kinetic.failOnce("rangeSensor.send", name, t);
        }
    }

    private void draw() {
        if (!hasState) return;
        if (!hasPose) {
            if (!poseLogged) {
                poseLogged = true;
                Kinetic.logOnce("range-pose:" + name, "info", "KineticRangeSensor(" + name
                        + "): call robotPose(x, y, heading) each loop to draw it on the field");
            }
            return;
        }
        double sx = sensorX(), sy = sensorY();
        double a = rh + facing;
        double len = valid ? distance : maxRange; // NaN: a rejection with no maximum range draws no line
        double ex = sx + len * Math.cos(a), ey = sy + len * Math.sin(a);
        if (drawn && !configChanged && drawnValid == valid && Kinetic.sameBits(dsx, sx) && Kinetic.sameBits(dsy, sy)
                && Kinetic.sameBits(dex, ex) && Kinetic.sameBits(dey, ey) && reason.equals(drawnReason)
                && (color == null ? drawnColor == null : color.equals(drawnColor))) {
            return;
        }
        FieldDraw d = Kinetic.field(name, frame);
        if (valid) {
            d.line(new double[]{sx, sy, ex, ey}, color).circle(ex, ey, HIT_RADIUS_IN, color);
        } else {
            boolean ray = !Double.isNaN(len);
            if (ray) d.line(new double[]{sx, sy, ex, ey}, color, Double.NaN, true);
            if (!reason.isEmpty()) d.text(ray ? ex : sx, ray ? ey : sy, reason, color);
        }
        d.send();
        drawn = true;
        configChanged = false;
        drawnValid = valid;
        dsx = sx;
        dsy = sy;
        dex = ex;
        dey = ey;
        drawnReason = reason;
        drawnColor = color;
    }

    @Override
    public String toString() {
        return "KineticRangeSensor(" + name + ")";
    }
}
