// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Builder for a planned autonomous route (topic kind "route", type json), drawn by the Field widget with a shaped marker
 * per step: start, drive legs (dashed), intake (diamond), score (star), wait (clock), park (flag), end (checkered flag),
 * and markers (pin). Units: inches and radians, in the current field frame ({@link Kinetic#setFieldFrame(String)}).
 * <pre>
 *   Kinetic.route("Auto").name("Near: shoot, intake, park").alliance("red").totalSec(30)
 *       .start(56, 8, Math.PI / 2)
 *       .drive(new double[]{56, 8, 60, 84}).times(0, 1.4)
 *       .score(60, 84, 2.3, 16, 132, 3, "Shoot 3").times(1.4, 4.0)
 *       .intake(40, 60, Math.PI, 24, 60, 3, "Intake row 2 (+3)").times(4.0, 6.5)
 *       .park(38, 33, Math.PI / 2).times(6.5, 8.0)
 *       .send();
 *   Kinetic.routeStep("Auto", stepIndex); // the step running now (0-based), -1 when the route is not running
 * </pre>
 * {@link #times(double, double)}, {@link #nominal()}, {@link #error()}, and {@link #note(String)} change the step added
 * last (they do nothing before the first step). Nothing here ever throws into robot code; build a new plan with
 * {@link Kinetic#route(String)} whenever the route changes and send it once (not every loop).
 */
public final class RoutePlan {
    private final String topicName;
    private final List<Map<String, Object>> steps = new ArrayList<Map<String, Object>>();
    private String name;
    private String id;
    private String alliance;
    private String color;
    private double robotW = Double.NaN;
    private double robotL = Double.NaN;
    private double totalSec = Double.NaN;

    RoutePlan(String topicName) {
        this.topicName = topicName;
    }

    // ------------------------------------------------------------------------------------------------ plan

    /** Title shown by the dashboard, for example "Shoot and park". */
    public RoutePlan name(String name) {
        this.name = name;
        return this;
    }

    /** Machine id, for example "shoot_and_park". */
    public RoutePlan id(String id) {
        this.id = id;
        return this;
    }

    /** "red" or "blue" (case-insensitive); the path ink defaults to the alliance color. Anything else clears it. */
    public RoutePlan alliance(String alliance) {
        if ("red".equalsIgnoreCase(alliance)) {
            this.alliance = "red";
        } else if ("blue".equalsIgnoreCase(alliance)) {
            this.alliance = "blue";
        } else {
            this.alliance = null;
        }
        return this;
    }

    /** Path ink override (any CSS color); null uses the alliance color. */
    public RoutePlan color(String color) {
        this.color = color;
        return this;
    }

    /** Robot footprint in inches (width, length); without it the widget uses its own robot size. */
    public RoutePlan robot(double widthIn, double lengthIn) {
        this.robotW = widthIn;
        this.robotL = lengthIn;
        return this;
    }

    /** Planned duration of the whole route, in seconds. */
    public RoutePlan totalSec(double seconds) {
        this.totalSec = seconds;
        return this;
    }

    // ------------------------------------------------------------------------------------------------ steps

    private RoutePlan add(Map<String, Object> step) {
        steps.add(step);
        return this;
    }

    private static double[] pose(double x, double y, double h) {
        return new double[]{x, y, h};
    }

    /** Starting pose (robot footprint with an "S" badge). */
    public RoutePlan start(double x, double y, double headingRad) {
        return add(Json.obj("kind", "start", "pose", pose(x, y, headingRad)));
    }

    /** A drive leg: sampled polyline [x0, y0, x1, y1, ...] drawn as a dashed line with direction arrows. */
    public RoutePlan drive(double[] xyPath) {
        return drive(xyPath, null);
    }

    /** A drive leg with a short label, for example "To the shooting spot". */
    public RoutePlan drive(double[] xyPath, String label) {
        Map<String, Object> step = Json.obj("kind", "drive");
        if (label != null) step.put("label", label);
        step.put("path", xyPath == null ? new double[0] : xyPath.clone());
        return add(step);
    }

    /**
     * Intake (diamond marker): the robot stands at (x, y, headingRad) and picks up {@code count} game pieces at
     * (targetX, targetY).
     */
    public RoutePlan intake(double x, double y, double headingRad, double targetX, double targetY, int count,
            String label) {
        return add(action("intake", x, y, headingRad, targetX, targetY, count, label));
    }

    /** Score (star marker): the robot stands at (x, y, headingRad) and launches {@code count} pieces at (aimX, aimY). */
    public RoutePlan score(double x, double y, double headingRad, double aimX, double aimY, int count, String label) {
        return add(action("score", x, y, headingRad, aimX, aimY, count, label));
    }

    private static Map<String, Object> action(String kind, double x, double y, double h, double tx, double ty, int count,
            String label) {
        Map<String, Object> step = Json.obj("kind", kind);
        if (label != null) step.put("label", label);
        step.put("pose", pose(x, y, h));
        step.put("target", new double[]{tx, ty});
        step.put("count", count);
        return step;
    }

    /** Wait (clock marker) at a pose for {@code seconds} (left out if NaN or infinite). */
    public RoutePlan waitAt(double x, double y, double headingRad, double seconds) {
        Map<String, Object> step = Json.obj("kind", "wait", "pose", pose(x, y, headingRad));
        if (finite(seconds)) step.put("seconds", seconds);
        return add(step);
    }

    /** Park (flag marker) at a pose. */
    public RoutePlan park(double x, double y, double headingRad) {
        return add(Json.obj("kind", "park", "pose", pose(x, y, headingRad)));
    }

    /**
     * Final pose (checkered flag). Optional: without it the dashboard ends the route at the last pose of the last step.
     */
    public RoutePlan end(double x, double y, double headingRad) {
        return add(Json.obj("kind", "end", "pose", pose(x, y, headingRad)));
    }

    /** A labeled pin at (x, y); its pose is [x, y, 0] (the heading is not used). */
    public RoutePlan marker(double x, double y, String label) {
        Map<String, Object> step = Json.obj("kind", "marker");
        if (label != null) step.put("label", label);
        step.put("pose", pose(x, y, 0));
        return add(step);
    }

    // ------------------------------------------------------------------------------------------------ last step

    private Map<String, Object> last() {
        return steps.isEmpty() ? null : steps.get(steps.size() - 1);
    }

    /**
     * Planned start and end of the last step, in seconds from the start of autonomous. A NaN or infinite time is left
     * out (the JSON would otherwise carry null where the dashboard expects a number).
     */
    public RoutePlan times(double t0, double t1) {
        Map<String, Object> s = last();
        if (s != null) {
            if (finite(t0)) s.put("t0", t0);
            if (finite(t1)) s.put("t1", t1);
        }
        return this;
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /** Marks the last step's pose as approximate (decided at run time); the dashboard draws it dashed. */
    public RoutePlan nominal() {
        Map<String, Object> s = last();
        if (s != null) s.put("nominal", Boolean.TRUE);
        return this;
    }

    /** Marks the last step as flagged by the robot code's own route checker (amber outline and a "!" badge). */
    public RoutePlan error() {
        Map<String, Object> s = last();
        if (s != null) s.put("error", Boolean.TRUE);
        return this;
    }

    /** A free-text note on the last step. */
    public RoutePlan note(String note) {
        Map<String, Object> s = last();
        if (s != null && note != null) s.put("note", note);
        return this;
    }

    // ------------------------------------------------------------------------------------------------ output

    /** Number of steps added so far. */
    public int size() {
        return steps.size();
    }

    /** The plan as JSON (the RoutePlan shape in app/shared/protocol.ts), with the current field frame. */
    public String toJson() {
        Map<String, Object> plan = Json.obj();
        if (name != null) plan.put("name", name);
        if (id != null) plan.put("id", id);
        plan.put("frame", Kinetic.fieldFrame());
        if (alliance != null) plan.put("alliance", alliance);
        if (color != null) plan.put("color", color);
        if (finite(robotW) && finite(robotL)) plan.put("robot", Json.obj("w", robotW, "l", robotL));
        if (finite(totalSec)) plan.put("totalSec", totalSec);
        plan.put("steps", steps);
        return Json.write(plan);
    }

    /** Publishes the plan as topic "Field/&lt;name&gt;" (kind "route"). */
    public void send() {
        try {
            FieldTopics.sendRoute(topicName, toJson());
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }
}
