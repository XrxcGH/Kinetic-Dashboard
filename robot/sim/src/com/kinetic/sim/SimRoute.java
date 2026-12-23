// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Shooter;
import com.kinetic.sim.DemoConstants.Vision;

import java.util.ArrayList;
import java.util.List;

import static com.kinetic.sim.KineticSim.FIELD;
import static com.kinetic.sim.KineticSim.PATH_FORWARD;
import static com.kinetic.sim.KineticSim.PATH_STRAFE;
import static com.kinetic.sim.KineticSim.RED_GOAL_X;
import static com.kinetic.sim.KineticSim.RED_GOAL_Y;
import static com.kinetic.sim.KineticSim.RED_START_H;
import static com.kinetic.sim.KineticSim.RED_START_X;
import static com.kinetic.sim.KineticSim.RED_START_Y;
import static com.kinetic.sim.SimMath.round2;
import static com.kinetic.sim.SimMath.wrap;

/**
 * The demo robot's autonomous routes: the choosers that pick the route and the alliance, and each route's steps with
 * planned times. {@link RouteFollower} drives and publishes them.
 */
final class SimRoute {
    // RED poses the sim routes share (BLUE is the half-turn image). They keep clear of the HIVE frame (x 45.9..95.4,
    // y 51.2..90.1).
    /** Left corridor x and the y at which the robot slides along the audience wall (front edge about 7 in off it). */
    static final double CORRIDOR_X = 28.0, SLIDE_Y = 16.0, CORRIDOR_END_Y = 84.0;
    /** Park in the RED LOADING ZONE (x 0..11.573, y 94.6..117.3): facing +x, about 5 in off the red wall. */
    static final double PARK_X = 14.0, PARK_Y = 106.0, PARK_H = 0.0;
    /** The FLOWER on the RED wall and the stance in front of it (front edge about 6.25 in off the wall, facing it). */
    static final double FLOWER_X = 2.634, FLOWER_Y = 47.281, FLOWER_STANCE_X = 15.0;

    private SimRoute() {
    }

    static final String[] ROUTES = {"shoot_only", "shoot_and_leave", "shoot_and_park", "shoot_pickup_shoot"};
    static final String[] ALLIANCES = {"Red", "Blue"};
    /** The match-wide alliance last copied into the "Auto/Alliance" chooser (static: the chooser is too). */
    private static String allianceMirrored;
    /** The "Auto/Alliance" chooser's dashboard set count seen last (-1 = not read yet). */
    private static long allianceChooserSets = -1;

    /** The "Auto/Route" chooser: which sim route the Route Chooser Auto runs. */
    static String route() {
        return Kinetic.chooser("Auto/Route", ROUTES, ROUTES[0]);
    }

    /**
     * The "Auto/Alliance" chooser (Red or Blue, like KineticAuto's), kept in step with the match-wide
     * {@link Kinetic#alliance()}: a pick on the chooser while no OpMode runs becomes the match-wide alliance, and a new
     * match-wide alliance (the app's alliance chip) is copied into the chooser.
     */
    static String alliance() {
        String v = Kinetic.chooser("Auto/Alliance", ALLIANCES, ALLIANCES[0]);
        String match = Kinetic.alliance();
        Topic t = Kinetic.isCompetitionMode() ? null : KineticCore.get().topics().get("Auto/Alliance");
        if (t == null) return v;
        long sets = t.dashboardSetCount();
        if (allianceChooserSets >= 0 && sets != allianceChooserSets
                && !"RUNNING".equals(KineticCore.get().opModeState())) {
            String picked = isBlue(v) ? "blue" : "red";
            if (!picked.equals(match)) {
                Kinetic.setAlliance(picked);
                match = picked;
            }
        }
        allianceChooserSets = sets;
        if (match != null && !match.equals(allianceMirrored)) {
            allianceMirrored = match;
            String option = "blue".equals(match) ? ALLIANCES[1] : ALLIANCES[0];
            if (!option.equalsIgnoreCase(v)) {
                KineticCore.get().topics().setValue(t, option, KineticCore.now());
                v = option;
            }
        }
        return v;
    }

    /** True for the blue alliance's chooser option (any case). */
    static boolean isBlue(String alliance) {
        return "blue".equalsIgnoreCase(alliance);
    }

    /**
     * One step of a sim route. The same list drives the sim robot ({@link RouteFollower#follow}) and is published as
     * the route plan "Field/Auto" ({@link RouteFollower#publishPlan}), so the drawing matches the motion.
     */
    static final class Step {
        final String kind; // start, drive, intake, score, wait, park, end (the RouteStepKind names)
        String label;
        String note;
        double[] path;     // drive: [x0, y0, x1, y1, ...]; the first point is where the leg starts
        double x, y, h;    // pose during the step (drive: the pose at the end of the leg)
        double tx, ty;     // intake: where the pieces are; score: the aim point
        int count;         // pieces taken (intake) or launched (score)
        double seconds;    // wait
        double t0, t1;     // planned start and end (s from the start of autonomous)
        boolean error;

        Step(String kind, double x, double y, double h) {
            this.kind = kind;
            this.x = x;
            this.y = y;
            this.h = h;
        }
    }

    /** Builds a RED route step by step, tracking the robot pose after each step. */
    static final class Builder {
        final List<Step> steps = new ArrayList<Step>();
        double x, y, h;

        private Builder add(Step s) {
            steps.add(s);
            x = s.x;
            y = s.y;
            h = s.h;
            return this;
        }

        Builder start(double sx, double sy, double sh) {
            return add(new Step("start", sx, sy, sh));
        }

        /** Drives through the waypoints (x1, y1, x2, y2, ...) while turning to {@code endH}. */
        Builder drive(String label, double endH, double... xy) {
            Step s = new Step("drive", xy[xy.length - 2], xy[xy.length - 1], endH);
            s.label = label;
            s.path = new double[xy.length + 2];
            s.path[0] = x;
            s.path[1] = y;
            System.arraycopy(xy, 0, s.path, 2, xy.length);
            return add(s);
        }

        /** Picks up {@code n} pieces at (px, py) from the current pose. */
        Builder intake(double px, double py, int n, String label) {
            Step s = new Step("intake", x, y, h);
            s.tx = px;
            s.ty = py;
            s.count = n;
            s.label = label;
            return add(s);
        }

        /**
         * Launches {@code n} pieces at (ax, ay) from the current spot, the shooter (the back, camera side) toward it.
         */
        Builder score(double ax, double ay, int n, String label) {
            double sh = wrap(Math.atan2(ay - y, ax - x) - Math.toRadians(Vision.CAMERA_YAW_DEG));
            Step s = new Step("score", x, y, sh);
            s.tx = ax;
            s.ty = ay;
            s.count = n;
            s.label = label;
            return add(s);
        }

        Builder waitHere(double sec) {
            Step s = new Step("wait", x, y, h);
            s.seconds = sec;
            return add(s);
        }

        Builder park() {
            return add(new Step("park", x, y, h));
        }

        Builder end() {
            return add(new Step("end", x, y, h));
        }

        Builder note(String n) {
            steps.get(steps.size() - 1).note = n;
            return this;
        }

        Builder error() {
            steps.get(steps.size() - 1).error = true;
            return this;
        }
    }

    /** Title of each sim route (what the plan's "name" shows). */
    static String routeTitle(String opMode, String routeId) {
        if (PATH_FORWARD.equals(opMode)) return "Pedro: 48 in straight off the wall";
        if (PATH_STRAFE.equals(opMode)) return "Pedro: 48 in strafe along the wall";
        if ("shoot_only".equals(routeId)) return "Shoot 4 from the start, no drive";
        if ("shoot_and_leave".equals(routeId)) return "Shoot 4 and step off the wall";
        if ("shoot_and_park".equals(routeId)) return "Shoot 4, up the corridor, park in the LOADING ZONE";
        return "Wait, shoot 4, take 3 at the FLOWER, shoot 3";
    }

    /**
     * The steps of a sim route for an OpMode (the Route Chooser Auto uses {@code routeId}) and alliance, with planned
     * times. Built for RED, then turned half a turn for BLUE (x' = FIELD - x, y' = FIELD - y, h' = h + PI).
     */
    static List<Step> buildRoute(String opMode, String routeId, boolean blueAlliance) {
        Builder b = new Builder().start(RED_START_X, RED_START_Y, RED_START_H);
        b.note("Start: front edge near the audience wall, in line with the HIVE, facing the wall.");
        if (PATH_FORWARD.equals(opMode)) {
            b.drive("48 in off the wall", RED_START_H, RED_START_X, RED_START_Y + 48).end();
        } else if (PATH_STRAFE.equals(opMode)) {
            b.drive("48 in along the wall", RED_START_H, RED_START_X + 48, RED_START_Y).end();
        } else if ("shoot_only".equals(routeId)) {
            b.score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell").end()
                    .note("Stays at the start (no drive).");
        } else if ("shoot_and_leave".equals(routeId)) {
            b.score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell")
                    .drive("Off the wall", RED_START_H, CORRIDOR_X, SLIDE_Y)
                    .note("Slides sideways along the audience wall, the front still toward it, to about 7 in off the wall.")
                    .end();
        } else if ("shoot_and_park".equals(routeId)) {
            b.score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell")
                    .drive("Along the wall", RED_START_H, CORRIDOR_X, SLIDE_Y)
                    .drive("Up the corridor", RED_START_H, CORRIDOR_X, CORRIDOR_END_Y)
                    .note("Backward (the shooter end first) up the left corridor, clear of the HIVE.")
                    .drive("Into the LOADING ZONE", PARK_H, PARK_X, PARK_Y)
                    .park().note("In the LOADING ZONE, about 5 in off the alliance wall.");
        } else {
            // shoot_pickup_shoot: waits for a partner, then a volley, a FLOWER pick-up, and a second volley
            b.waitHere(1.5).note("Waits for the partner's volley.")
                    .score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell")
                    .drive("To the FLOWER on the alliance wall", Math.PI, CORRIDOR_X, 30, FLOWER_STANCE_X, FLOWER_Y)
                    .intake(FLOWER_X, FLOWER_Y, 3, "Intake FLOWER (+3)").error()
                    .note("Demo: this step is marked as an error to show how the Autos page draws a flagged step.")
                    .drive("Back to the shooting spot", RED_START_H, CORRIDOR_X, 30, RED_START_X, RED_START_Y + 4)
                    .score(RED_GOAL_X, RED_GOAL_Y, 3, "Shoot 3 at the UP cell")
                    .end();
        }
        List<Step> steps = b.steps;
        planTimes(steps);
        if (blueAlliance) {
            for (Step s : steps) {
                s.x = FIELD - s.x;
                s.y = FIELD - s.y;
                s.h = wrap(s.h + Math.PI);
                s.tx = FIELD - s.tx;
                s.ty = FIELD - s.ty;
                if (s.path != null) for (int i = 0; i < s.path.length; i++) s.path[i] = FIELD - s.path[i];
            }
        }
        return steps;
    }

    /** True when the next step after {@code i} that is not a wait is a score (spin the flywheel up early). */
    static boolean scoresNext(List<Step> steps, int i) {
        for (int k = i + 1; k < steps.size(); k++) {
            String kind = steps.get(k).kind;
            if ("score".equals(kind)) return true;
            if (!"wait".equals(kind)) return false;
        }
        return false;
    }

    /** Time to turn {@code a} radians with the follower's turn law (3 rad/s cap, gain 3 /s, done at 0.06 rad). */
    static double turnSec(double a) {
        if (a < 0.06) return 0;
        return Math.max(0, a - 1) / 3 + Math.log(Math.min(a, 1) / 0.06) / 3;
    }

    /** Fills t0 and t1 of each step from the sim's speeds: a rough plan, like a real robot's estimate. */
    static void planTimes(List<Step> steps) {
        double t = 0, h = 0;
        boolean spun = false;
        for (int i = 0; i < steps.size(); i++) {
            Step s = steps.get(i);
            double dur = 0;
            boolean spinning = false;
            if ("drive".equals(s.kind)) {
                double d = 0;
                for (int k = 2; k + 1 < s.path.length; k += 2) {
                    d += Math.hypot(s.path[k] - s.path[k - 2], s.path[k + 1] - s.path[k - 1]);
                }
                dur = Math.max(d / DemoConstants.Auto.CRUISE_SPEED_IN_PER_SEC + 0.5, turnSec(Math.abs(wrap(s.h - h))));
                spinning = scoresNext(steps, i);
            } else if ("intake".equals(s.kind)) {
                dur = s.count * DemoConstants.Auto.INTAKE_SEC_PER_PIECE;
            } else if ("score".equals(s.kind)) {
                // the flywheel needs about 1 s from rest; then one piece every FEED_SECONDS_PER_SHOT
                dur = (spun ? DemoConstants.Auto.SETTLE_SEC : Math.max(DemoConstants.Auto.SETTLE_SEC, 1.0))
                        + Math.max(0, s.count - 1) * Shooter.FEED_SECONDS_PER_SHOT + 0.1;
            } else if ("wait".equals(s.kind)) {
                dur = s.seconds;
                spinning = scoresNext(steps, i);
            } else if ("park".equals(s.kind)) {
                dur = 0.3;
            }
            s.t0 = round2(t);
            t += dur;
            s.t1 = round2(t);
            h = s.h;
            spun = spinning;
        }
    }
}
