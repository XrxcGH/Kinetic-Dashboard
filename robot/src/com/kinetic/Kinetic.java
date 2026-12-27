// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.KineticCore;
import com.kinetic.core.LimelightLink;
import com.kinetic.core.TopicStore;
import com.kinetic.core.Tunables;
import com.kinetic.tuning.TuneLimits;

import java.util.List;
import java.util.Map;

/**
 * Kinetic: a live dashboard for FTC robots. Static, thread-safe, and cheap to call from OpMode loops; every method may be
 * called before the server starts, and none of them ever throws into robot code.
 *
 * <pre>
 *   Kinetic.put("Shooter/Velocity", flywheel.getVelocity());
 *   Kinetic.put("Shooter/Velocity", flywheel.getVelocity(), "ticks/s");   // with units
 *   Kinetic.pose("Robot", x, y, heading);              // or pose("Robot", x, y, heading, tagsInView)
 *   Kinetic.path("Target", xy, "ftc");                 // a frame on one topic wins over setFieldFrame
 *   Kinetic.targetPose(tx, ty, th);                    // where the robot is driving to: a dashed "Target" outline
 *   Kinetic.route("Auto").start(x0, y0, h0).drive(path).park(x1, y1, h1).send();
 *   double kP = Kinetic.number("Tuning/kP", 0.02);
 *   String route = Kinetic.chooser("Auto/Route", new String[]{"Near", "Far"}, "Near");
 *   if (Kinetic.button("Shooter/Record row")) { ... }
 *   Kinetic.tunables(MyConstants.class);
 *
 *   // structured helpers: your names, Kinetic's roles, so every app card finds the data
 *   Kinetic.mechanism("Shooter").units("ticks/s").tolerance(40).setpoint(target).measured(velocity).send();
 *   Kinetic.vision("Limelight").valid(ok).target(tx, ty, ta).tags(ids).send();
 *   Kinetic.odometry("Robot").pose(x, y, heading).velocity(vx, vy, omega).send();
 *   Kinetic.drive("Drive").wheels(fl, fr, bl, br).send();
 *   KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1);
 *   Kinetic.controls("TeleOp").driver("left_stick", "Drive").driver("rb", "Intake").hold();
 *   Kinetic.status("warn", "Battery low");
 * </pre>
 *
 * <p><b>Cost.</b> Plain value writes ({@code put} of a number, boolean, string, or enum) allocate nothing when the value
 * is unchanged, and one boxed {@code Double} when a number changes. Handles ({@link #topic}, {@link #group},
 * {@link #mechanism}, {@link #vision}, {@link #odometry}, {@link #drive}, {@link #pidf}, {@link #controls}) are cached
 * per name: after the first call for a name, getting one is a single map lookup. {@code put} of a List, Map, or Object
 * converts (allocates); keep those out of tight loops.
 *
 * <p><b>Competition mode.</b> FTC rules R704 and R904 allow only the Driver Station on the robot's network during
 * matches. While competition mode is on ({@link #competitionMode(boolean)}, the flag file
 * {@code /sdcard/FIRST/kinetic.competition}, the app's command, or the Driver Station OpMode "Kinetic Competition Mode"),
 * the server does not run and every call here returns after one volatile read: inputs return their default, buttons
 * return false. Saved tunables still apply and logs still reach the robot's log file.
 *
 * <p><b>Overloads.</b> A boxed number ({@code Integer}, {@code Double}) resolves to {@link #put(String, Object)}, which
 * publishes it as a double topic, like a primitive number. {@code Kinetic.put(name, null)} is ambiguous: write
 * {@code Kinetic.put(name, (String) null)}.
 */
public final class Kinetic {
    static {
        core().addCycleHook(MatchState.ALLIANCE_HOOK); // from the start of the robot app, so a pick always reaches it
    }

    private Kinetic() {
    }

    /**
     * Address of the Limelight on the Control Hub's USB network (camera proxy and port forwarding). With the default,
     * the camera and the 5800/5801 forwarders exist only while the active configuration has a Limelight 3A; another
     * address turns them on regardless, and null turns them off.
     */
    public static volatile String limelightHost = LimelightLink.DEFAULT_HOST;

    /** Same as {@link TunableListener}, for code that prefers {@code Kinetic.TunableListener}. */
    public interface TunableListener extends com.kinetic.TunableListener {
    }

    static KineticCore core() {
        return KineticCore.get();
    }

    static TopicStore store() {
        return KineticCore.get().topics();
    }

    /** True while competition mode is on (one volatile read). */
    static boolean off() {
        return KineticCore.get().off();
    }

    /** See {@link ApiLog#failOnce}. */
    static void failOnce(String what, String name, Throwable t) {
        ApiLog.failOnce(what, name, t);
    }

    /** See {@link ApiLog#logOnce}. */
    static void logOnce(String key, String level, String msg) {
        ApiLog.logOnce(key, level, msg);
    }

    static boolean sameBits(double a, double b) {
        return Double.doubleToLongBits(a) == Double.doubleToLongBits(b);
    }

    // ------------------------------------------------------------------------------------------------ values

    /** Publishes a number: topic type double. No allocation when the value is unchanged. */
    public static void put(String name, double v) {
        TopicValues.put(name, v);
    }

    /** Publishes a float as a double topic. */
    public static void put(String name, float v) {
        put(name, (double) v);
    }

    /** Publishes an int as a double topic (the same topic an int published before this overload existed). */
    public static void put(String name, int v) {
        put(name, (double) v);
    }

    /** Publishes a long as a double topic (exact up to 2^53). */
    public static void put(String name, long v) {
        put(name, (double) v);
    }

    /** Publishes a boolean: topic type boolean. */
    public static void put(String name, boolean v) {
        TopicValues.put(name, v);
    }

    /** Publishes a string: topic type string (null is sent as ""). */
    public static void put(String name, String v) {
        TopicValues.put(name, v);
    }

    /** Publishes an enum constant's {@code name()} as a string topic (null is sent as ""). */
    public static void put(String name, Enum<?> v) {
        put(name, v == null ? "" : v.name());
    }

    /** Publishes a double array (copied: the caller may reuse its array). Null is sent as an empty array. */
    public static void put(String name, double[] v) {
        TopicValues.put(name, v);
    }

    /** Publishes a float array as a double array. */
    public static void put(String name, float[] v) {
        TopicValues.put(name, v);
    }

    /** Publishes an int array as a double array. */
    public static void put(String name, int[] v) {
        TopicValues.put(name, v);
    }

    /** Publishes a long array as a double array (exact up to 2^53). */
    public static void put(String name, long[] v) {
        TopicValues.put(name, v);
    }

    /** Publishes a boolean array: topic type boolean[]. */
    public static void put(String name, boolean[] v) {
        TopicValues.put(name, v);
    }

    /** Publishes a string array: topic type string[]. */
    public static void put(String name, String[] v) {
        TopicValues.put(name, v);
    }

    /**
     * Publishes a list: all numbers → double[]; all strings (CharSequence) → string[]; all booleans → boolean[];
     * anything else (mixed, nested, null elements) → a JSON array. An empty list keeps the topic's current array type
     * (double[] for a new topic). Converts on every call; not for tight loops.
     */
    public static void put(String name, List<?> v) {
        put(name, (Object) v);
    }

    /** Publishes a map as a JSON object (keys as given, values written as JSON). Converts on every call. */
    public static void put(String name, Map<String, ?> v) {
        put(name, (Object) v);
    }

    /**
     * Publishes any value: null → "" (string); Number → double; Boolean; CharSequence and Character → string; Enum →
     * its name; arrays → the matching array type (Object[] follows the List rule); Collection → the List rule; Map → JSON
     * object; JSON-writable objects → JSON; anything else → {@code String.valueOf(v)}. A RoutePlan or FieldDraw is
     * refused with a log line (publish those with their {@code send()}).
     */
    public static void put(String name, Object v) {
        TopicValues.put(name, v);
    }

    /**
     * Publishes a number with its units ("ticks/s", "in", "deg", "V"); the units are sent once as {@code meta.units}
     * (re-announced only when they change). Same cost as {@link #put(String, double)} after the first call.
     */
    public static void put(String name, double v, String units) {
        if (off()) return;
        topic(name).units(units).put(v);
    }

    /** Publishes a JSON value (must be valid JSON; invalid JSON is logged and ignored). */
    public static void putJson(String name, String json) {
        TopicValues.putJson(name, json);
    }

    /**
     * A handle on one topic: metadata (units, role, group, label, description, range) and allocation-free writes.
     * Cached: the same instance for the same name. See {@link KineticTopic}.
     */
    public static KineticTopic topic(String name) {
        return Handles.topic(name);
    }

    /**
     * A name prefix over the whole value and input API: {@code Kinetic.group("Shooter").put("Velocity", v)} publishes
     * "Shooter/Velocity". "Shooter" and "Shooter/" are the same group. Cached per prefix. See {@link KineticGroup}.
     */
    public static KineticGroup group(String prefix) {
        return Handles.group(prefix);
    }

    // ---- inputs objects (Kinetic.inputs)

    /**
     * Publishes an inputs object (AdvantageKit style) in one call: every public instance field of {@code inputs} becomes
     * the topic {@code group + "/" + field name} ("Lift" and "Lift/" are the same group). An optional
     * {@link KineticInput @KineticInput(role, units)} on a field sets its role and units (a field with a role also gets
     * {@code meta.group} = the group name).
     *
     * <pre>
     *   public static class LiftInputs {
     *       &#64;KineticInput(role = KineticRoles.POSITION, units = "in") public double position;
     *       &#64;KineticInput(role = KineticRoles.VELOCITY, units = "in/s") public double velocity;
     *       public boolean atBottom;
     *       public LiftState state;   // an enum, published by name
     *   }
     *   // every loop:
     *   io.updateInputs(inputs);
     *   Kinetic.inputs("Lift", inputs);   // Lift/position, Lift/velocity, Lift/atBottom, Lift/state
     * </pre>
     *
     * <p>Supported field types: {@code double}, {@code float}, {@code long}, {@code int}, {@code short}, and
     * {@code byte} (double topics); {@code boolean}; {@code String}; enums (by {@code name()}); {@code double[]},
     * {@code float[]}, {@code long[]}, and {@code int[]} (double[] topics); {@code boolean[]}; {@code String[]}; and a
     * nested inputs object one level deep ({@code group/field/nestedField}). Other fields are skipped with one log line
     * per class. Static fields are never published.
     *
     * <p>Cost: the field list is read by reflection once per class, and the topic handles are made once per class and
     * group. After that, a call with nothing changed allocates nothing, and only changed values are put. In competition
     * mode it does nothing. Never throws.
     *
     * @param group  the topic prefix (null or "" publishes the bare field names)
     * @param inputs the object whose public fields are published (null publishes nothing, logged once)
     */
    public static void inputs(String group, Object inputs) {
        if (off()) return;
        try {
            com.kinetic.core.InputsPublisher.publish(group, inputs);
        } catch (Throwable t) {
            failOnce("inputs", group == null ? "" : group, t);
        }
    }

    // ------------------------------------------------------------------------------------------------ field

    /**
     * Names the field frame of every pose, path, field, and route topic (and of route and overlay JSON):
     * "pedro" = Pedro Pathing's frame, origin in the red alliance wall / audience corner, +x toward blue, 0..144 in;
     * "ftc" = the official FTC field frame (Road Runner, SparkFun OTOS, SDK AprilTag poses), origin at the field center,
     * +y from the red wall toward blue, -72..72 in. Headings are radians, counter-clockwise, 0 = +x of that frame.
     * Without this call the topics carry no frame and the dashboard's Frame setting decides (Automatic = Pedro).
     * A frame set on one topic ({@link KineticOdometry#frame}, {@link KineticVision#frame}, or the frame overloads such
     * as {@link #pose(String, double, double, double, String)}) wins over this one. Every Field/ pose, path, field, and
     * route topic that already exists is re-announced with the new frame right away (once, and only when it changes).
     */
    public static void setFieldFrame(String frame) {
        FieldMeta.setFieldFrame(frame);
    }

    /** The frame named with {@link #setFieldFrame(String)}, or null when the robot code has not named one. */
    public static String fieldFrame() {
        return FieldMeta.fieldFrame();
    }

    /**
     * The robot's footprint in inches (width = side to side, length = front to back), sent as {@code meta.robot} on every
     * pose topic and drawn by the dashboard's Field cards unless a field overrides it. Without this call the dashboard
     * uses a route's robot size, its own setting, or 18 x 18 in. Field/ topics that already exist are re-announced with
     * the new size right away (once, and only when it changes). The box is centered on the pose; for a robot that turns
     * about another point, use {@link #setRobotExtents(double, double, double, double)}. The size is also published on
     * its own as {@link #ROBOT_SIZE_TOPIC}, so the dashboard knows it before the robot code sends any pose.
     */
    public static void setRobotSize(double widthIn, double lengthIn) {
        FieldMeta.setRobotSize(widthIn, lengthIn);
    }

    /**
     * The robot's footprint as distances in inches from the point it turns about (the point its pose names, usually
     * the odometry or drivetrain center) to each side of the box: front, rear, left, and right. Use it when that point
     * is not the center of the box, so the Field cards draw the box where the robot really is; for example
     * {@code setRobotExtents(10.5, 7.5, 9, 9)} for an 18 x 18 in box whose turning point is 1.5 in behind its center.
     * {@link #setRobotSize(double, double)} is the same with equal halves. Sent as {@code meta.robot} = {w, l, front,
     * rear, left, right} with w = left + right and l = front + rear, so a dashboard that does not know the extents
     * still draws a centered box of the right size. Each distance must be 0 or more and finite, and front + rear and
     * left + right must be more than 0; other values are ignored. Like setRobotSize, Field/ topics that already exist
     * are re-announced right away (once, and only when it changes), {@link #ROBOT_SIZE_TOPIC} is published, and the
     * last call of the two wins.
     */
    public static void setRobotExtents(double frontIn, double rearIn, double leftIn, double rightIn) {
        FieldMeta.setRobotExtents(frontIn, rearIn, leftIn, rightIn);
    }

    /**
     * The robot's size on its own, without a pose: topic "Kinetic/RobotSize" = {w, l, front, rear, left, right}
     * (double[], inches; setRobotSize sends equal halves), role {@link KineticRoles#ROBOT_SIZE}. Published by
     * setRobotSize and setRobotExtents, so a robot whose code sends no pose yet still shows its size. Like every topic,
     * it reaches each app that connects later. The Field/ topics' {@code meta.robot} is unchanged and wins over it.
     */
    public static final String ROBOT_SIZE_TOPIC = "Kinetic/RobotSize";

    /** Robot pose on the field: topic "Field/&lt;name&gt;" = [x, y, headingRad] (inches). */
    public static void pose(String name, double xIn, double yIn, double headingRad) {
        pose(name, xIn, yIn, headingRad, -1);
    }

    /**
     * Robot pose with its source: topic "Field/&lt;name&gt;" = [x, y, headingRad, tagsInView] (inches). tagsInView is the
     * number of AprilTags the pose is checked against right now: 1 or more draws the pose as a tag fix (the true
     * location), 0 as an odometry-only estimate. A negative count publishes the plain 3-element pose (source unknown).
     */
    public static void pose(String name, double xIn, double yIn, double headingRad, int tagsInView) {
        pose(name, xIn, yIn, headingRad, tagsInView, null);
    }

    /**
     * Robot pose in a named frame: like {@link #pose(String, double, double, double)}, sent with this topic's own
     * {@code meta.frame} ("pedro" or "ftc"; null = follow {@link #setFieldFrame}). The topic's frame wins over
     * setFieldFrame, so a pose computed in the FTC frame draws right whatever frame the team named. A later call
     * without a frame follows setFieldFrame again.
     */
    public static void pose(String name, double xIn, double yIn, double headingRad, String frame) {
        pose(name, xIn, yIn, headingRad, -1, frame);
    }

    /** Robot pose with its source ({@link #pose(String, double, double, double, int)}) in a named frame. */
    public static void pose(String name, double xIn, double yIn, double headingRad, int tagsInView, String frame) {
        FieldTopics.pose(name, xIn, yIn, headingRad, tagsInView, frame);
    }

    /** The name of {@link #targetPose(double, double, double)}'s topic: "Field/Target". */
    public static final String TARGET_POSE_NAME = "Target";

    /**
     * Where the robot is driving to now (a path follower's target, a point-to-point goal): topic "Field/Target" = [x, y,
     * headingRad] (inches), kind pose, {@code meta.role = "targetPose"} ({@link KineticRoles#TARGET_POSE}). The Field
     * card draws it as a long-dashed robot outline with a cross at its center, labeled Target, in the frame named with
     * {@link #setFieldFrame}. Call it every loop while the robot drives to a target, like {@link #pose}; no allocation
     * when the target did not change. Does nothing in competition mode.
     */
    public static void targetPose(double xIn, double yIn, double headingRad) {
        targetPose(TARGET_POSE_NAME, xIn, yIn, headingRad, null);
    }

    /**
     * {@link #targetPose(double, double, double)} in a named frame ("pedro" or "ftc"; null = follow
     * {@link #setFieldFrame}), which wins over setFieldFrame like the frame overloads of {@link #pose}.
     */
    public static void targetPose(double xIn, double yIn, double headingRad, String frame) {
        targetPose(TARGET_POSE_NAME, xIn, yIn, headingRad, frame);
    }

    /**
     * A named target pose: topic "Field/&lt;name&gt;", for a robot with more than one follower or goal. The Field card
     * colors it like the pose of the same group ({@code meta.group}, else the name without a "Target" ending), so
     * {@code targetPose("RobotTarget", ...)} sits next to {@code pose("Robot", ...)}.
     */
    public static void targetPose(String name, double xIn, double yIn, double headingRad) {
        targetPose(name, xIn, yIn, headingRad, null);
    }

    /** A named target pose ({@link #targetPose(String, double, double, double)}) in a named frame. */
    public static void targetPose(String name, double xIn, double yIn, double headingRad, String frame) {
        FieldTopics.targetPose(name, xIn, yIn, headingRad, frame);
    }

    /** Path on the field: topic "Field/&lt;name&gt;" = [x0, y0, x1, y1, ...] (inches). */
    public static void path(String name, double[] xyIn) {
        path(name, xyIn, null);
    }

    /**
     * Path in a named frame: like {@link #path(String, double[])}, sent with this topic's own {@code meta.frame}
     * ("pedro" or "ftc"; null = follow {@link #setFieldFrame}), which wins over setFieldFrame. A later call without a
     * frame follows setFieldFrame again.
     */
    public static void path(String name, double[] xyIn, String frame) {
        FieldTopics.path(name, xyIn, frame);
    }

    /** Same as {@link #path(String, double[])} with a list of {x, y} points. */
    public static void pathPoints(String name, List<double[]> xyPoints) {
        pathPoints(name, xyPoints, null);
    }

    /** Same as {@link #path(String, double[], String)} with a list of {x, y} points. */
    public static void pathPoints(String name, List<double[]> xyPoints, String frame) {
        FieldTopics.pathPoints(name, xyPoints, frame);
    }

    /** Starts a field overlay drawing; call {@link FieldDraw#send()} to publish it as topic "Field/&lt;name&gt;". */
    public static FieldDraw field(String name) {
        return field(name, null);
    }

    /**
     * Starts a field overlay drawing whose points are in a named frame ("pedro" or "ftc"; null = follow
     * {@link #setFieldFrame}): {@link FieldDraw#send()} publishes it with that {@code meta.frame}, which wins over
     * setFieldFrame. Starting a drawing of the same name without a frame follows setFieldFrame again.
     */
    public static FieldDraw field(String name, String frame) {
        FieldMeta.ownFrame(name, frame);
        return new FieldDraw(name);
    }

    /**
     * Starts a planned autonomous route; call {@link RoutePlan#send()} to publish it as topic "Field/&lt;name&gt;" (kind
     * "route"). Send it when the route changes, not every loop.
     */
    public static RoutePlan route(String name) {
        return route(name, null);
    }

    /**
     * Starts a planned route whose points are in a named frame ("pedro" or "ftc"; null = follow {@link #setFieldFrame}):
     * {@link RoutePlan#send()} publishes it with that {@code meta.frame}, which wins over setFieldFrame. Starting a
     * route of the same name without a frame follows setFieldFrame again.
     */
    public static RoutePlan route(String name, String frame) {
        FieldMeta.ownFrame(name, frame);
        return new RoutePlan(name);
    }

    /**
     * Route progress: topic "Field/&lt;name&gt;Step" = index of the step of route "Field/&lt;name&gt;" the robot is doing now
     * (0-based); -1 = the route is not running. Cheap enough to call every loop.
     */
    public static void routeStep(String name, int index) {
        FieldTopics.routeStep(name, index);
    }

    /**
     * Odometry for the Field cards and the app's speed readouts, with unit conversion: {@code pose}, {@code velocity},
     * and {@code tagsInView} published by one {@code send()} as "Field/&lt;name&gt;" (kind pose), "&lt;name&gt;/Velocity"
     * (role chassisSpeeds), and "&lt;name&gt;/HeadingDeg" (role heading). Cached per name. See {@link KineticOdometry}.
     */
    public static KineticOdometry odometry(String name) {
        return Handles.odometry(name);
    }

    /**
     * Vision readouts (valid, tx, ty, ta, tags, nearest tag, latency, fps, status, robot pose) under "&lt;name&gt;/",
     * each with its role and {@code meta.group = name}, so the app's vision card and Field card find them. Cached per
     * name. See {@link KineticVision}.
     */
    public static KineticVision vision(String name) {
        return Handles.vision(name);
    }

    /**
     * A mechanism's setpoint, measured value, output, at-target flag, error, position, velocity, and current under
     * "&lt;name&gt;/", each with its role, so the app's tuners and graphs find them. Cached per name. See
     * {@link KineticMechanism}.
     */
    public static KineticMechanism mechanism(String name) {
        return Handles.mechanism(name);
    }

    /**
     * A mechanism controller (motion profile, feedforward, PID, and limits; power from volts and the battery) that
     * publishes through {@link #mechanism(String)} with the same name. Cached per name: later calls return the first
     * controller, whatever type they pass. {@code new KineticMechanismControl(name, type)} makes an uncached one. The
     * control math runs in competition mode too; only publishing stops. See {@link KineticMechanismControl}.
     *
     * <pre>
     *   KineticMechanismControl lift = Kinetic.mechanismControl("Lift", KineticMechanismControl.Type.LIFT)
     *           .units("in").ticksPerUnit(TICKS_PER_IN).softLimits(0, 30).tolerance(0.5).profile(30, 60);
     *   // every loop:
     *   motor.setPower(lift.update(motor.getCurrentPosition(), motor.getVelocity(), battery()));
     * </pre>
     */
    public static KineticMechanismControl mechanismControl(String name, KineticMechanismControl.Type type) {
        return Handles.mechanismControl(name, type);
    }

    // ---- mechanism view (a Mechanism2d-style builder)

    /**
     * A Mechanism2d-style drawing for the app's mechanism view card: roots on a canvas, ligaments with angles relative
     * to their parent, and wheels, published as "&lt;name&gt;/State" (role mechanismView; the structure once as
     * {@code meta.mech}, the live lengths, angles, and targets as one {@code double[]}). Cached per name: a later call
     * returns the same view with the new canvas size. See {@link KineticMechanismView}.
     *
     * <pre>
     *   KineticMechanismView v = Kinetic.mechanismView("Lift", 24, 40);   // canvas in inches, origin bottom left
     *   KineticMechanismView.Ligament stage = v.root("Base", 12, 2).ligament("Stage", 6, 90);
     *   // every loop:
     *   stage.length(liftIn).targetLength(liftTargetIn);
     *   v.send();
     * </pre>
     *
     * @param name   the view's name (the topic prefix and {@code meta.group})
     * @param width  canvas width in the canvas units (inches unless {@link KineticMechanismView#units(String)} says)
     * @param height canvas height in the canvas units
     */
    public static KineticMechanismView mechanismView(String name, double width, double height) {
        return KineticMechanismView.forName(name, width, height);
    }

    /**
     * Wheel powers and velocities, measured chassis speeds, and the drive command under "&lt;name&gt;/", each with its role
     * (the app's Mecanum card reads them). Cached per name. See {@link KineticDrive}.
     */
    public static KineticDrive drive(String name) {
        return Handles.drive(name);
    }

    /**
     * Action labels for the gamepads (the app's Controllers page and controller sheet): {@code Kinetic.controls("TeleOp")
     * .driver("left_stick", "Drive").operator("dpad_up", "Arm up").hold()}, published as "Kinetic/Controls/&lt;name&gt;".
     * Cached per name; at most 32 maps. See {@link KineticControls}.
     */
    public static KineticControls controls(String name) {
        return Handles.controls(name);
    }

    /** The map named "Default": {@code controls("Default")}. See {@link #controls(String)}. */
    public static KineticControls controls() {
        return controls(KineticControls.DEFAULT_NAME);
    }

    /**
     * Publishes a motor's (or servo's) state through reflection, so no SDK type is needed here: {@code getPower()} →
     * "&lt;name&gt;/power" (role output), {@code getCurrentPosition()} → "&lt;name&gt;/position" (role position, ticks),
     * {@code getVelocity()} → "&lt;name&gt;/velocity" (role velocity, ticks/s; DcMotorEx only). A Servo publishes
     * {@code getPosition()} as "&lt;name&gt;/position" (0..1); a CRServo its power. Lowercase leaves match the hardware
     * monitor's {@code HW/<device>/<prop>}.
     *
     * <p>Cost: each read is a hub transaction unless the team enabled bulk caching. Methods are looked up once per class.
     */
    public static void motor(String name, Object motor) {
        motor(name, motor, false);
    }

    /**
     * Same as {@link #motor(String, Object)}; with {@code current = true} also {@code getCurrent(CurrentUnit.AMPS)} →
     * "&lt;name&gt;/current" (role current, A). Current is never in bulk data: one extra hub command (about 1 to 3 ms).
     */
    public static void motor(String name, Object motor, boolean current) {
        if (off() || name == null || motor == null) return;
        KineticMotors.publish(name, motor, current);
    }

    /** Removes a camera registered with {@link #camera(String, String)}; false if none had that name. */
    public static boolean removeCamera(String name) {
        try {
            return core().removeCamera(name);
        } catch (Throwable t) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ inputs

    /** A number the dashboard can edit; returns the current value (def until changed). */
    public static double number(String name, double def) {
        return InputTopics.number(name, def);
    }

    /**
     * A number the dashboard can edit within a range: {@code meta.min}, {@code meta.max}, and {@code meta.step} are sent
     * with it, the robot refuses a set outside {@code [min, max]} ("Shooter/kP must be between 0 and 2, not 3"), and the
     * value returned is clamped to the range (NaN returns def). Use NaN for an open end. Invalid arguments (min &gt; max,
     * infinite bounds, a negative or non-finite step) are logged once and the plain {@link #number(String, double)} is
     * used instead.
     */
    public static double number(String name, double def, double min, double max, double step) {
        return InputTopics.number(name, def, min, max, step);
    }

    /** An on/off switch the dashboard can flip. */
    public static boolean toggle(String name, boolean def) {
        return InputTopics.toggle(name, def);
    }

    /** A text field the dashboard can edit. */
    public static String text(String name, String def) {
        return InputTopics.text(name, def);
    }

    /** A drop-down chooser (like FRC's SendableChooser); returns the selected option. */
    public static String chooser(String name, String[] options, String def) {
        return InputTopics.chooser(name, options, def);
    }

    /**
     * A drop-down of an enum's constants (by {@code name()}); returns the selected constant, or def when nothing valid is
     * selected. The option list is built once per enum class. def null returns null (logged once).
     */
    public static <E extends Enum<E>> E chooser(String name, E def) {
        return InputTopics.chooser(name, def);
    }

    /** True once per dashboard press (the topic is reset to false when this returns true). */
    public static boolean button(String name) {
        return InputTopics.button(name);
    }

    // ------------------------------------------------------------------------------------------------ match

    /**
     * The match-wide alliance: "red", "blue", or "" while none is known (role {@link KineticRoles#MATCH_ALLIANCE}).
     * It exists from the start of the robot app. The dashboard's alliance chip writes it while no OpMode runs; see
     * {@link #alliance()}.
     */
    public static final String ALLIANCE_TOPIC = "Match/Alliance";
    /**
     * The drive mode the robot code uses: "field" or "robot" (role {@link KineticRoles#DRIVE_MODE}); see
     * {@link #driveMode()}. Its meta names the request topic ({@code request}) and, once {@link #driveHeading(double)}
     * runs, the Reset heading button ({@code reset}).
     */
    public static final String DRIVE_MODE_TOPIC = "Drive/Mode";
    /** The dashboard's drive mode request: "field" or "robot", cleared to "" once {@link #driveMode()} applies it. */
    public static final String DRIVE_MODE_REQUEST_TOPIC = "Drive/Mode request";
    /** The dashboard's Reset heading button (defined by {@link #driveHeading(double)}). */
    public static final String RESET_HEADING_TOPIC = "Drive/Reset heading";

    /** How the team's TeleOp drives: field-centric (the stick is relative to the field) or robot-centric. */
    public enum DriveMode {
        FIELD("field"), ROBOT("robot");

        private final String wire;

        DriveMode(String wire) {
            this.wire = wire;
        }

        /** "field" or "robot": the value of {@link #DRIVE_MODE_TOPIC}. */
        public String wire() {
            return wire;
        }

        /** FIELD or ROBOT for "field" or "robot" (any case, spaces trimmed); null for anything else. */
        public static DriveMode parse(String s) {
            if (s == null) return null;
            String t = s.trim();
            if (t.equalsIgnoreCase("field")) return FIELD;
            if (t.equalsIgnoreCase("robot")) return ROBOT;
            return null;
        }
    }

    /**
     * The match-wide alliance, "red" or "blue", or null while none is known. It lasts for the robot app's session, so
     * the alliance picked for AUTO is still there in TeleOp. Set it from robot code with {@link #setAlliance(String)}
     * (a gamepad picker in INIT, for example) or from the dashboard's alliance chip, which writes
     * {@link #ALLIANCE_TOPIC} while no OpMode runs: a change sent while an OpMode runs is refused and the topic goes
     * back to the current alliance. {@code KineticAuto} reads it (after its own {@code setAlliance} and
     * {@code Options.alliance}), and {@link #driveHeading(double)} uses it for field-centric "forward". In competition
     * mode only robot code sets it. No allocation.
     */
    public static String alliance() {
        return MatchState.alliance();
    }

    /**
     * {@link #alliance()} for an OpMode with a default of its own ("red" or "blue" in any case): while nobody picked an
     * alliance, {@code def} becomes the match-wide alliance in place of the default of the OpMode before it, and the
     * dashboard shows it. A pick on the dashboard and {@link #setAlliance(String)} win over it until the robot app
     * restarts. Null is the same as {@link #alliance()}, and so is any other word, with a warning in the log. No
     * allocation once the alliance is known.
     */
    public static String alliance(String def) {
        return MatchState.alliance(def);
    }

    /**
     * Sets the match-wide alliance from robot code: "red" or "blue" in any case; null (or anything else) = not known.
     * Robot code may set it at any time (a gamepad picker in INIT, for example); only the dashboard is locked out while an
     * OpMode runs. Works in competition mode too (nothing is published then).
     */
    public static void setAlliance(String alliance) {
        MatchState.setAlliance(alliance);
    }

    /** {@link #driveMode(DriveMode)} with robot-centric as the default. */
    public static DriveMode driveMode() {
        return driveMode(DriveMode.ROBOT);
    }

    /**
     * The drive mode for the team's TeleOp: {@code def} until the dashboard's Drive mode card,
     * {@link #setDriveMode(DriveMode)}, or {@link #toggleDriveMode()} picks one; a pick lasts for the robot app's
     * session. Call it every loop: it applies the dashboard's request ({@link #DRIVE_MODE_REQUEST_TOPIC}) and publishes
     * the mode it returns on {@link #DRIVE_MODE_TOPIC}, so the dashboard always shows the mode the robot really uses.
     * Team code still does the driving; see {@link #driveHeading(double)}. In competition mode the dashboard is off and
     * only robot code switches the mode (a gamepad button). No allocation.
     *
     * <pre>
     *   if (gamepad1.back) Kinetic.resetHeading();
     *   double h = Kinetic.driveHeading(imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS));
     *   double x = -gamepad1.left_stick_y, y = -gamepad1.left_stick_x;
     *   if (Kinetic.driveMode(Kinetic.DriveMode.FIELD) == Kinetic.DriveMode.FIELD) {
     *       double c = Math.cos(-h), s = Math.sin(-h);
     *       double fx = x * c - y * s;
     *       y = x * s + y * c;
     *       x = fx;
     *   }
     * </pre>
     */
    public static DriveMode driveMode(DriveMode def) {
        return MatchState.driveMode(def);
    }

    /** Picks the drive mode from robot code (a gamepad toggle, for example); null is ignored. Lasts for the session. */
    public static void setDriveMode(DriveMode mode) {
        MatchState.setDriveMode(mode);
    }

    /** Switches between field-centric and robot-centric (from the mode in use) and returns the new mode. */
    public static DriveMode toggleDriveMode() {
        return MatchState.toggleDriveMode();
    }

    /**
     * Resets the field-centric heading from robot code (a gamepad button): the next {@link #driveHeading(double)} takes
     * the robot's heading at that moment as "forward". The dashboard's Reset heading button does the same.
     */
    public static void resetHeading() {
        MatchState.resetHeading();
    }

    /**
     * The robot's heading relative to field "forward", in radians (-pi to pi), for field-centric driving: rotate the
     * driver's stick by minus this value (see {@link #driveMode(DriveMode)}). Pass the heading the robot code drives
     * with, in radians, counter-clockwise.
     *
     * <p>"Forward" is the heading at the last reset ({@link #resetHeading()} or the dashboard's Reset heading button)
     * during this OpMode. Before a reset it is away from the team's alliance wall when {@link #alliance()} is known,
     * for a heading in the field frame ({@link #fieldFrame()}: 0 for red and pi for blue in the Pedro frame, pi/2 for
     * red and -pi/2 for blue in the FTC frame), as a pose carried over from AUTO is; else heading 0. A heading that is
     * not in the field frame (an IMU yaw zeroed when the OpMode starts) should be reset once at the start. A reset ends
     * with the OpMode. The first call defines the dashboard's Reset heading button. Works in competition mode (only robot
     * code resets then). No allocation.
     */
    public static double driveHeading(double headingRad) {
        return MatchState.driveHeading(headingRad);
    }

    // ------------------------------------------------------------------------------------------------ tuning

    /**
     * Four live gains under "&lt;name&gt;/" ({@code kP}, {@code kI}, {@code kD}, {@code kF}): writable numbers with role
     * gain, {@code meta.group = name}, and {@code meta.gain}, so the app's PID and flywheel tuners list them. The defaults
     * are used only when the topics are created; later calls for the same name return the cached handle. Values are
     * session-only: for values that survive a restart, use static fields with {@link #tunables(Class[])} and
     * {@code @KineticTunable(role = KineticRoles.GAIN)}.
     *
     * <pre>
     *   KineticPidf pid = Kinetic.pidf("Arm", 0.01, 0, 0.0005, 0.1);
     *   if (pid.changed()) controller.setPIDF(pid.p(), pid.i(), pid.d(), pid.f());
     * </pre>
     */
    public static KineticPidf pidf(String name, double kP, double kI, double kD, double kF) {
        return Handles.pidf(name, kP, kI, kD, kF);
    }

    /**
     * Seven live volt gains under "&lt;name&gt;/" ({@code kP}, {@code kI}, {@code kD}, {@code kS}, {@code kV},
     * {@code kA}, {@code kG}): writable numbers with role gain, {@code meta.group = name}, and {@code meta.gain}, so the
     * app's tuners and Mechanisms page edit them. Returns {@code defaults} itself, bound to those topics (a copy when it
     * is already bound to another name; a new zero set when null); the topics start at its current values. Cached per
     * name: later calls return the first object and ignore their defaults. App edits are copied in by
     * {@link KineticGains#poll()}, or by {@link KineticMechanismControl#update} once the object is given to
     * {@link KineticMechanismControl#useGains(KineticGains)}. Values are session-only; for values that survive a restart,
     * keep the gains in {@code @KineticTunable(role = KineticRoles.GAIN)} static fields and call
     * {@link KineticGains#set} every loop. In competition mode the topics are not created and edits are not copied in;
     * the gains still work. Do not use the same name for {@link #pidf} (both publish "&lt;name&gt;/kP").
     *
     * <pre>
     *   KineticGains armGains = Kinetic.gains("Arm", new KineticGains().pid(0.04, 0, 0.001).feedforward(0.18, 0.021, 0, 0.95));
     *   arm.useGains(armGains);   // a KineticMechanismControl; its update() copies app edits in
     * </pre>
     */
    public static KineticGains gains(String name, KineticGains defaults) {
        return Handles.gains(name, defaults);
    }

    /**
     * A writable number whose value the robot code owns: call it every loop. When the app set a new value since the last
     * call, {@code setter.set(v)} runs ON THE CALLING THREAD and v is returned; otherwise {@code getter.get()} is read,
     * published when it changed, and returned. No callback ever runs on a network thread. A getter or setter that throws
     * is logged once. Lambdas are fine: {@code Kinetic.tunable("Arm/kP", () -> pid.kP, v -> pid.kP = v)}.
     */
    public static double tunable(String name, KineticDoubleGetter getter, KineticDoubleSetter setter) {
        return InputTopics.tunable(name, getter, setter, Double.NaN, Double.NaN, Double.NaN, false);
    }

    /** Same as {@link #tunable(String, KineticDoubleGetter, KineticDoubleSetter)} with a range the robot enforces. */
    public static double tunable(String name, KineticDoubleGetter getter, KineticDoubleSetter setter, double min,
            double max, double step) {
        return InputTopics.tunable(name, getter, setter, min, max, step, true);
    }

    /**
     * Locks (false) or unlocks (true) live tuning: while locked, the app's set, tune, save, and revert commands are
     * refused with "Live tuning is locked by the robot code" (inputs keep returning their current values). Published as
     * the read-only topic "Kinetic/LiveTuning". Default true.
     */
    public static void liveTuning(boolean enabled) {
        try {
            core().setLiveTuning(enabled);
        } catch (Throwable t) {
            failOnce("liveTuning", "", t);
        }
    }

    /** False while robot code locked live tuning with {@link #liveTuning(boolean)}. */
    public static boolean isLiveTuning() {
        return core().liveTuning();
    }

    // ------------------------------------------------------------------------------------------------ tunables

    /**
     * Registers classes (and their nested classes) for live tuning; saved overrides are applied now. Fields may carry
     * {@link KineticTunable} (label, units, a range the robot enforces, step, description, role, whileRunning). Works in
     * competition mode too (registration and saved values are local files).
     */
    public static void tunables(Class<?>... classes) {
        try {
            core().tunables().register(classes);
        } catch (Throwable e) {
            failOnce("tunables", "", e);
        }
    }

    public static void addTunableListener(final com.kinetic.TunableListener l) {
        if (l == null) return;
        core().addTunableListener(new Tunables.Listener() {
            @Override
            public void onChanged(String id, Object value) {
                l.onTunableChanged(id, value);
            }
        });
    }

    /**
     * Registers one static field for live tuning as {@code <group>.<field name>}, for a field outside the classes given
     * to {@link #tunables(Class[])} (a private field works too). A field whose type is a plain class (a
     * {@code PARAMS}-style object) is walked as the nested group {@code <group>.<field name>}, its public non-final
     * fields up to three levels deep. A field registered twice (here and by a class walk, say) is registered once, under
     * its first name. Saved overrides apply now. Call it once at init; it works in competition mode too and never
     * throws (a problem is logged once).
     *
     * <pre>Kinetic.tunableField("Arm", ArmConstants.class.getDeclaredField("kP"));</pre>
     *
     * @param group the group shown in the app (null or empty: the field's class name)
     * @param field a static field
     */
    public static void tunableField(String group, java.lang.reflect.Field field) {
        try {
            core().tunables().registerField(group, null, field, null, Tunables.SOURCE_KINETIC);
        } catch (Throwable t) {
            failOnce("tunableField", group == null ? "" : group, t);
        }
    }

    /**
     * Registers one field of {@code owner} for live tuning as {@code <group>.<field name>}: the app reads and writes
     * that field on that object. A static field ignores {@code owner}. Call it again with a new object under the same
     * group (the next OpMode's subsystem, say) and the tunable moves to the new object, with any saved value applied to
     * it. Otherwise the same as {@link #tunableField(String, java.lang.reflect.Field)}.
     *
     * <pre>Kinetic.tunableField("Lift", lift, Lift.class.getField("kG"));</pre>
     *
     * @param group the group shown in the app (null or empty: the field's class name)
     * @param owner the object that holds the field
     * @param field a field of {@code owner}'s class
     */
    public static void tunableField(String group, Object owner, java.lang.reflect.Field field) {
        try {
            core().tunables().registerField(group, null, field, owner, Tunables.SOURCE_KINETIC);
        } catch (Throwable t) {
            failOnce("tunableField", group == null ? "" : group, t);
        }
    }

    /**
     * Adds the fields of every FTC Dashboard {@code @Config} class in the app as tunables, so values a team already
     * tunes in FTC Dashboard show in Kinetic too, without registering each class. The search runs once per app
     * process, on a background thread (never the loop), and reads only the app's own classes; calling this again does
     * nothing. It matches the annotation {@code com.acmerobotics.dashboard.config.Config} by name, so Kinetic never
     * needs FTC Dashboard to build. Each class is read the way FTC Dashboard reads it: the group is the
     * {@code @Config} value or the class's simple name, its public static non-final fields become tunables, and a
     * field whose type is a plain class is walked as a nested group. A field of a type Kinetic cannot tune yet is
     * skipped with one warning. A class that also has {@code @Disabled} is skipped. Panels' {@code @Configurable}
     * classes are not searched here. A field already registered (by {@link #tunables(Class[])} or
     * {@link #tunableField(String, java.lang.reflect.Field)}) keeps its first name, and each new field records that it
     * came from FTC Dashboard (source {@code ftcDashboard}). Saved overrides apply as each field is added. FTC
     * Dashboard and Kinetic can both change the same value and the last change wins, so tune in one tool at a time.
     *
     * <p>Call it once at init (an OpMode's {@code init}, say). It works in competition mode too and never throws. On
     * the simulator nothing is listed, so register those classes with {@link #tunables(Class[])} instead.
     *
     * <p>Not yet hub-tested: how the app's classes are listed on Robot Controller SDK 11 and 12 is still to be
     * confirmed on a Control Hub. If the listing fails, one warning is logged and nothing is added.
     *
     * <pre>Kinetic.tunablesFromAnnotations();</pre>
     */
    public static void tunablesFromAnnotations() {
        try {
            core().tunables().scanAnnotationsAsync();
        } catch (Throwable t) {
            failOnce("tunablesFromAnnotations", "", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ status and power

    /** One line of robot status for the app's status bar: topic "Robot/Status" (role status). The level is unchanged. */
    public static void status(String text) {
        StatusTopics.status(text);
    }

    /**
     * Status with a level that colors the app's status bar: "Robot/Status" plus "Robot/StatusLevel" (role statusLevel),
     * one of ok, info, warn, or error ("warning" → warn, "err"/"fail" → error, "good"/"success" → ok, anything else →
     * info).
     */
    public static void status(String level, String text) {
        StatusTopics.status(level, text);
    }

    /**
     * Battery voltage: topic "Robot/Battery" (role batteryVolts, units V), read by the app's connection bar, status bar,
     * Test Day page, and battery cards. On a Control Hub Kinetic already publishes the hub's voltage once a second; it
     * pauses that while robot code called this in the last 3 s, so the two never fight.
     */
    public static void battery(double volts) {
        StatusTopics.battery(volts);
    }

    /**
     * Call once per OpMode loop for an exact loop time: topics "Robot/LoopMs" (mean, role loopTime), "Robot/LoopMsP95",
     * "Robot/LoopMsMax" (ms), and "Robot/LoopHz", published once a second while the OpMode is in INIT or running.
     * Optional: without it Kinetic times {@code telemetry.update()}, which is right only when the OpMode calls it once per
     * loop. While robot code calls this, the telemetry timing is ignored (and resumes 3 s after the last call). While
     * robot code puts "Robot/LoopMs" itself, Kinetic leaves that topic (and its role) to robot code and still publishes
     * the other three; it takes "Robot/LoopMs" back about 3 s after robot code stops putting it. Cheap enough for every
     * loop: no allocation except the once-a-second publish.
     */
    public static void loop() {
        if (off()) return;
        try {
            core().loopTick(System.nanoTime(), com.kinetic.core.LoopTimer.SOURCE_CODE);
        } catch (Throwable t) {
            failOnce("loop", "Robot/LoopMs", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ logs and misc

    public static void log(String msg) {
        core().log("info", "robot", msg);
    }

    /** level: debug, info, warn, or error. src: a short tag shown in the dashboard log. */
    public static void log(String level, String src, String msg) {
        core().log(level, src, msg);
    }

    /** Same as {@code log("info", src, msg)}. */
    public static void info(String src, String msg) {
        core().log("info", src, msg);
    }

    /** Same as {@code log("warn", src, msg)}. */
    public static void warn(String src, String msg) {
        core().log("warn", src, msg);
    }

    /** Same as {@code log("error", src, msg)}. */
    public static void error(String src, String msg) {
        core().log("error", src, msg);
    }

    /** Shows a toast notification on the dashboard (level = color: info, warn, or error). */
    public static void notify(String level, String title, String body) {
        core().log(level, "notify", (title == null ? "" : title) + "\n" + (body == null ? "" : body));
    }

    /** Switches the dashboard to the tab with this name (case-insensitive). */
    public static void selectTab(String tabName) {
        core().log("info", "selectTab", tabName == null ? "" : tabName);
    }

    // ---- recording marks (Kinetic.mark)

    /**
     * Marks this moment in the app's recordings and live graphs: a log message with source {@code mark}, which the app
     * draws as a labeled tick of kind "Robot mark" on the Logs page graphs and the live tuning graphs. Use it for events
     * the robot code knows about and the app cannot see, such as a game piece taken in, a state machine step, or a path
     * segment starting. Keep the label short (the graphs show about 32 characters).
     *
     * <pre>
     *   if (pieceJustTakenIn) Kinetic.mark("Piece in");
     *   Kinetic.mark("Shoot from the far zone");
     * </pre>
     *
     * Call it on events, not every loop: each call is one log line. In competition mode it does nothing (nothing is
     * logged or sent, and nothing is allocated).
     *
     * @param label the text shown next to the mark (null is sent as an empty label)
     */
    public static void mark(String label) {
        if (off()) return;
        core().log("info", "mark", label == null ? "" : label);
    }

    public static boolean isDashboardConnected() {
        try {
            return core().isDashboardConnected();
        } catch (Throwable t) {
            return false;
        }
    }

    /** Registers an MJPEG camera; it is proxied at /camera/&lt;lowercase name&gt; on the Kinetic port. */
    public static void camera(String name, String upstreamMjpegUrl) {
        try {
            core().camera(name, upstreamMjpegUrl);
        } catch (Throwable e) {
            failOnce("camera", name, e);
        }
    }

    // ------------------------------------------------------------------------------------------------ test settings

    /**
     * Settings for Kinetic's own tests (the Drive Tuning and Mechanism Tuning OpModes, the Device Tester) and for
     * {@link KineticTestGuard}. Set them once in an {@code @OnCreateEventLoop} method, so they apply before Kinetic's
     * tuning OpModes run (a static block or the INIT of your own OpMode runs only when that OpMode does):
     *
     * <pre>
     *   &#64;OnCreateEventLoop
     *   public static void register(Context context, FtcEventLoop eventLoop) {
     *       Kinetic.tuning.maxPower(0.8);       // no Kinetic test drives a motor above 0.8
     *       Kinetic.tuning.requireHold(true);   // every powered test runs only while the button is held in the app
     *   }
     * </pre>
     */
    public static final Tuning tuning = new Tuning();

    /** The type of {@link Kinetic#tuning}. Thread-safe; both settings also apply while competition mode is on. */
    public static final class Tuning {
        /**
         * The output cap when your code sets none (the tuning OpModes show "Output cap 0.6 (Kinetic default)"). The
         * flywheel and roller Max speed test is exempt from it: it spins in place and runs up to its mentor power.
         */
        public static final double DEFAULT_MAX_POWER = TuneLimits.KINETIC_DEFAULT_MAX_POWER;
        /** The lowest and highest output cap {@link #maxPower(double)} accepts. */
        public static final double MIN_MAX_POWER = TuneLimits.TEAM_MAX_MIN, MAX_MAX_POWER = TuneLimits.TEAM_MAX_MAX;

        Tuning() {
        }

        /**
         * Your robot's output cap for every Kinetic test: no test drives a motor above it, whatever the app asks (each
         * test's own cap can only be lower). Accepts 0.1 to 1.0; a value outside that range is clamped into it (a
         * warning goes to the robot log), and NaN is ignored. Without this call the cap is {@link #DEFAULT_MAX_POWER},
         * except for the flywheel and roller Max speed test, which runs up to its mentor power; a cap you set here
         * applies to every test, Max speed included. {@link KineticTestGuard} uses the same cap.
         */
        public Tuning maxPower(double max) {
            try {
                if (Double.isNaN(max)) {
                    logOnce("tuning.maxPower.nan", "warn", "Kinetic.tuning.maxPower(NaN) was ignored.");
                    return this;
                }
                double v = TuneLimits.setTeamMax(max);
                if (v != max) {
                    logOnce("tuning.maxPower.range", "warn", "Kinetic.tuning.maxPower takes 0.1 to 1.0, so "
                            + max + " was set as " + v + ".");
                }
            } catch (Throwable t) {
                failOnce("tuning.maxPower", "", t);
            }
            return this;
        }

        /**
         * The output cap in effect: the value from {@link #maxPower(double)}, or {@link #DEFAULT_MAX_POWER} (which the
         * Max speed test is exempt from).
         */
        public double maxPower() {
            return TuneLimits.teamMax();
        }

        /**
         * True: every powered Kinetic test runs only while the person holds the button in the app (no countdown
         * start), and the robot refuses a test the app starts any other way, including every powered test from an app
         * too old to say how it started one. The app reads it when it connects.
         */
        public Tuning requireHold(boolean on) {
            try {
                core().setSoloRequireHold(on);
            } catch (Throwable t) {
                failOnce("tuning.requireHold", "", t);
            }
            return this;
        }

        /** The value from {@link #requireHold(boolean)} (false by default). */
        public boolean requireHold() {
            return core().soloRequireHold();
        }

        /** The tuning OpModes' INIT line: "Output cap 0.8", or "Output cap 0.6 (Kinetic default)" with no call. */
        public String outputCapLine() {
            return TuneLimits.outputCapLine();
        }
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    /**
     * Turns competition mode on or off from robot code. On: a running Kinetic server tells the app, then stops within a
     * quarter second, and every Kinetic call becomes a no-op (inputs return their defaults). {@code competitionMode(false)}
     * clears only the code's own request: the flag file ({@code /sdcard/FIRST/kinetic.competition}) or the app's command
     * keep it on until the file is deleted (Driver Station OpMode "Kinetic Competition Mode", or
     * {@code adb shell rm /sdcard/FIRST/kinetic.competition}). When nothing asks for it any more, the server starts again.
     *
     * <p>Why: FTC Competition Manual rules R704 and R904 allow only the Driver Station on the robot's network during
     * matches, and no third-party telemetry.
     */
    public static void competitionMode(boolean on) {
        try {
            core().setCompetitionVote(KineticCore.VOTE_CODE, on);
        } catch (Throwable t) {
            failOnce("competitionMode", "", t);
        }
    }

    /** True while competition mode is on, from any source (code, flag file, or the app). */
    public static boolean isCompetitionMode() {
        return off();
    }

    /**
     * True while the laptop gamepad is turned on for this gamepad (1 or 2) and its values arrive. For code that checks
     * whether a gamepad is connected: {@code gamepad1.getGamepadId()} is only about the Driver Station's gamepad, so it
     * says {@code ID_UNASSOCIATED} when only the laptop drives. False soon after the laptop gamepad is turned off or its
     * connection is lost (0.5 s), and always in competition mode. It stays true while a Driver Station gamepad in use
     * overrides the laptop's.
     */
    public static boolean laptopGamepadActive(int gamepad) {
        try {
            return core().laptopGamepadActive(gamepad);
        } catch (Throwable t) {
            failOnce("laptopGamepadActive", "", t);
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ units

    /**
     * Unit helpers. Kinetic's wire units for anything drawn on the field are inches and radians; the builders convert
     * from the team's units ({@link KineticOdometry#inMeters()}, {@link KineticVision#inMillimeters()}, ...).
     */
    public static final class Units {
        public static final double IN_PER_M = 39.37007874015748;
        public static final double IN_PER_CM = 0.3937007874015748;
        public static final double IN_PER_MM = 0.03937007874015748;
        public static final double IN_PER_FT = 12.0;

        private Units() {
        }

        public static double metersToInches(double m) {
            return m * IN_PER_M;
        }

        public static double millimetersToInches(double mm) {
            return mm * IN_PER_MM;
        }

        public static double inchesToMeters(double in) {
            return in / IN_PER_M;
        }

        /** Same as Math.toRadians, for symmetry. */
        public static double degreesToRadians(double deg) {
            return Math.toRadians(deg);
        }

        public static double radiansToDegrees(double rad) {
            return Math.toDegrees(rad);
        }

        /** An angle wrapped to (-pi, pi]. NaN and infinities stay NaN. */
        public static double wrapRadians(double rad) {
            if (Double.isNaN(rad) || Double.isInfinite(rad)) return Double.NaN;
            double a = rad % (2 * Math.PI);
            if (a <= -Math.PI) a += 2 * Math.PI;
            else if (a > Math.PI) a -= 2 * Math.PI;
            return a;
        }
    }
}
