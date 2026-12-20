// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/**
 * Odometry for the app's Field widgets and speed readouts, with unit conversion. Get one with
 * {@link Kinetic#odometry(String)}; stage values each loop, then {@link #send()}:
 *
 * <pre>
 *   KineticOdometry odo = Kinetic.odometry("Robot").inMeters().degrees().frame("ftc");   // once
 *   // every loop:
 *   odo.pose(x, y, headingDeg).velocity(vx, vy, omegaDegPerSec).tagsInView(tags).send();
 * </pre>
 *
 * <p>{@code send()} publishes what was set since the last {@code send()}, always in inches and radians:
 * <ul>
 *   <li>"Field/&lt;name&gt;" = [x, y, heading] or [x, y, heading, tagsInView] (kind pose, {@code meta.group = name}),
 *       the same topic {@link Kinetic#pose(String, double, double, double)} writes;</li>
 *   <li>"&lt;name&gt;/Velocity" = [vx, vy, omega] (role chassisSpeeds, in/s and rad/s, {@code meta.relative} field or
 *       robot);</li>
 *   <li>"&lt;name&gt;/HeadingDeg" (role heading, degrees), unless {@link #publishHeading(boolean) publishHeading(false)}.</li>
 * </ul>
 * {@code Kinetic.odometry("Robot")} gives "Field/Robot", "Robot/Velocity", and "Robot/HeadingDeg".
 *
 * <p>One instance per name, used from one thread (the OpMode thread). Do not also call {@code Kinetic.pose} for the same
 * name with a different frame. No allocation per loop when values are unchanged (one array per changed pose or
 * velocity). Never throws; a no-op in competition mode.
 */
public final class KineticOdometry {
    private final String name;
    private final FieldPose pose;
    private final KineticTopic velocity, heading;
    private double lin = 1, ang = 1;
    private boolean publishHeading = true;

    private double x, y, h, vx, vy, omega;
    private int tags = -1;
    private boolean hasPose, hasVel, hasTags, robotRelative;

    KineticOdometry(String name) {
        this.name = name;
        if (name == null) {
            pose = null;
            velocity = Kinetic.topic(null);
            heading = Kinetic.topic(null);
        } else {
            pose = new FieldPose(name, null, name);
            velocity = Kinetic.topic(name + "/Velocity").role(KineticRoles.CHASSIS_SPEEDS).group(name)
                    .units("in/s, in/s, rad/s").meta(KineticRoles.META_RELATIVE, "field");
            heading = Kinetic.topic(name + "/HeadingDeg").role(KineticRoles.HEADING).group(name).units("deg");
        }
    }

    /** The name given to {@link Kinetic#odometry(String)}. */
    public String name() {
        return name;
    }

    /** The pose topic, "Field/&lt;name&gt;". */
    public String poseTopic() {
        return pose == null ? null : pose.name();
    }

    /** Positions and speeds you pass are in inches (the default). */
    public KineticOdometry inInches() {
        lin = 1;
        return this;
    }

    /** Positions and speeds you pass are in meters (and m/s). */
    public KineticOdometry inMeters() {
        lin = Kinetic.Units.IN_PER_M;
        return this;
    }

    /** Positions and speeds you pass are in millimeters (and mm/s). */
    public KineticOdometry inMillimeters() {
        lin = Kinetic.Units.IN_PER_MM;
        return this;
    }

    /** Positions and speeds you pass are in centimeters (and cm/s). */
    public KineticOdometry inCentimeters() {
        lin = Kinetic.Units.IN_PER_CM;
        return this;
    }

    /** Positions and speeds you pass are in feet (and ft/s). */
    public KineticOdometry inFeet() {
        lin = Kinetic.Units.IN_PER_FT;
        return this;
    }

    /** Headings and turn rates you pass are in radians (the default). */
    public KineticOdometry radians() {
        ang = 1;
        return this;
    }

    /** Headings and turn rates you pass are in degrees (and deg/s). */
    public KineticOdometry degrees() {
        ang = Math.PI / 180.0;
        return this;
    }

    /** The field frame of this pose ("pedro" or "ftc", sent as meta.frame); null follows {@link Kinetic#setFieldFrame}. */
    public KineticOdometry frame(String pedroOrFtc) {
        if (pose != null) pose.frame(pedroOrFtc);
        return this;
    }

    /** Whether send() also publishes "&lt;name&gt;/HeadingDeg" (default true). */
    public KineticOdometry publishHeading(boolean on) {
        publishHeading = on;
        return this;
    }

    /** The robot's pose (your units; converted to inches and radians). */
    public KineticOdometry pose(double x, double y, double heading) {
        this.x = x * lin;
        this.y = y * lin;
        this.h = heading * ang;
        hasPose = true;
        return this;
    }

    /** Field-relative velocity (your units per second; meta.relative = field). */
    public KineticOdometry velocity(double vx, double vy, double omega) {
        this.vx = vx * lin;
        this.vy = vy * lin;
        this.omega = omega * ang;
        robotRelative = false;
        hasVel = true;
        return this;
    }

    /** Robot-relative velocity: vx forward, vy left (meta.relative = robot). */
    public KineticOdometry robotVelocity(double vx, double vy, double omega) {
        velocity(vx, vy, omega);
        robotRelative = true;
        return this;
    }

    /**
     * AprilTags the pose is checked against right now: the pose's 4th element (1 or more = a tag fix, 0 = odometry
     * only). Negative = unknown (3-element pose). Applies to this send only.
     */
    public KineticOdometry tagsInView(int n) {
        tags = n;
        hasTags = true;
        return this;
    }

    /** Same as {@code tagsInView(fix ? 1 : 0)}. */
    public KineticOdometry visionFix(boolean fix) {
        return tagsInView(fix ? 1 : 0);
    }

    /** Publishes what was set since the last send, then forgets it. */
    public void send() {
        boolean p = hasPose, v = hasVel;
        int tg = hasTags ? tags : -1;
        hasPose = false;
        hasVel = false;
        hasTags = false;
        if (pose == null || Kinetic.off()) return;
        try {
            if (p) {
                pose.send(x, y, h, tg);
                if (publishHeading) heading.put(Math.toDegrees(h));
            }
            if (v) {
                velocity.meta(KineticRoles.META_RELATIVE, robotRelative ? "robot" : "field");
                velocity.putVector(vx, vy, omega);
            }
        } catch (Throwable t) {
            Kinetic.failOnce("odometry.send", name, t);
        }
    }

    @Override
    public String toString() {
        return "KineticOdometry(" + name + ")";
    }
}
