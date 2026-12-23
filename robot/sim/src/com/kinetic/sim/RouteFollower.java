// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticPidf;
import com.kinetic.RoutePlan;
import com.kinetic.sim.DemoConstants.Vision;

import java.util.ArrayList;
import java.util.List;

import static com.kinetic.sim.SimMath.clamp;
import static com.kinetic.sim.SimMath.wrap;

/**
 * Drives the demo robot along its {@link SimRoute}, keeps the route in step with the route and alliance choosers, and
 * publishes it as the route plan "Field/Auto". Sim thread only.
 */
final class RouteFollower {
    private final KineticSim sim;
    /** The steps the robot follows, or null before the first autonomous INIT. */
    List<SimRoute.Step> steps;
    int stepIdx;
    private int legIdx, shotsAtStep;
    private double stepT0;
    private String planKey;
    /** Live gains of the heading controller ("Aim/kP".."Aim/kF"). */
    private KineticPidf aimPid;
    /** The heading controller's readouts while a route runs ("Aim/Setpoint", "Aim/Measured", ...), in degrees. */
    private KineticMechanism aimMech;
    private double aimInt, aimPrevErr, aimLastT = Double.NEGATIVE_INFINITY;

    RouteFollower(KineticSim sim) {
        this.sim = sim;
    }

    /** The heading controller's gains and readouts. */
    void setUpTopics() {
        aimPid = Kinetic.pidf("Aim", 3, 0, 0, 0).range(0, 20).step(0.05)
                .description("Heading controller of the sim's autonomous routes (turn rate capped at 3 rad/s).");
        aimMech = Kinetic.mechanism("Aim").units("deg");
    }

    /** INIT: builds the route again at once, not on the next tick, because an INIT and a START can share a tick. */
    void init(boolean autoLive) {
        planKey = null;
        sync(autoLive);
    }

    /** START: the first step begins now. */
    void start() {
        stepIdx = 0;
        legIdx = 1;
        stepT0 = sim.t();
        shotsAtStep = sim.shots;
    }

    /**
     * Follows the route and alliance choosers, like a picker in init_loop(): when either changes (or {@link #init}
     * asks), rebuilds the route. With {@code autoLive} (an autonomous in INIT, or at START) the robot is also placed on
     * the start pose; otherwise the plan is only published as a preview. Not called while an autonomous runs, so the
     * route and alliance stay locked then.
     */
    void sync(boolean autoLive) {
        String route = SimRoute.route();
        String alliance = SimRoute.alliance();
        sim.blue = SimRoute.isBlue(alliance);
        String opMode = autoLive ? sim.active : KineticSim.ROUTE_AUTO;
        String key = opMode + "|" + route + "|" + alliance;
        if (key.equals(planKey)) return;
        planKey = key;
        if (autoLive) prepareAuto(opMode, route);
        else publishPlan(opMode, route, SimRoute.buildRoute(opMode, route, sim.blue));
    }

    /** Places the robot on the route's start pose and publishes the route (plan "Field/Auto" and path "Field/Path"). */
    void prepareAuto(String opMode, String routeId) {
        steps = SimRoute.buildRoute(opMode, routeId, sim.blue);
        SimRoute.Step s0 = steps.get(0);
        sim.poseX = s0.x;
        sim.poseY = s0.y;
        sim.heading = s0.h;
        if (sim.odometry.error != null) sim.odometry.error.reset();
        stepIdx = 0;
        legIdx = 1;
        List<double[]> pts = new ArrayList<double[]>();
        for (SimRoute.Step s : steps) {
            if (s.path == null) continue;
            for (int k = pts.isEmpty() ? 0 : 2; k + 1 < s.path.length; k += 2) pts.add(new double[]{s.path[k], s.path[k + 1]});
        }
        if (pts.isEmpty()) pts.add(new double[]{s0.x, s0.y});
        Kinetic.pathPoints("Path", pts);
        publishPlan(opMode, routeId, steps);
    }

    /** Publishes the steps as the route plan "Field/Auto" (shapes on the Field widget, the list on the Autos page). */
    void publishPlan(String opMode, String routeId, List<SimRoute.Step> route) {
        boolean picker = KineticSim.ROUTE_AUTO.equals(opMode);
        RoutePlan p = Kinetic.route("Auto").name(SimRoute.routeTitle(opMode, routeId)).id(picker ? routeId : opMode)
                .alliance(sim.blue ? "blue" : "red")
                .robot(DemoConstants.Robot.WIDTH_IN, DemoConstants.Robot.LENGTH_IN)
                .totalSec(route.isEmpty() ? 0 : route.get(route.size() - 1).t1);
        for (SimRoute.Step s : route) {
            if ("start".equals(s.kind)) p.start(s.x, s.y, s.h);
            else if ("drive".equals(s.kind)) p.drive(s.path, s.label);
            else if ("intake".equals(s.kind)) p.intake(s.x, s.y, s.h, s.tx, s.ty, s.count, s.label);
            else if ("score".equals(s.kind)) p.score(s.x, s.y, s.h, s.tx, s.ty, s.count, s.label);
            else if ("wait".equals(s.kind)) p.waitAt(s.x, s.y, s.h, s.seconds);
            else if ("park".equals(s.kind)) p.park(s.x, s.y, s.h);
            else p.end(s.x, s.y, s.h);
            p.times(s.t0, s.t1);
            if (s.error) p.error();
            if (s.note != null) p.note(s.note);
        }
        p.send();
    }

    /**
     * Runs the current route step: returns {vx, vy, omega (robot frame), spin, feed, intake}. Drive legs are holonomic:
     * the robot turns toward the leg's end heading while it translates. Steps end on what the robot did (arrived, shots
     * fired, pieces taken, time waited), so the progress topic follows the real motion.
     */
    double[] follow(double tableTps, double now) {
        double[] out = new double[6];
        if (steps == null || steps.isEmpty()) return out;
        if (stepIdx >= steps.size()) stepIdx = steps.size() - 1;
        SimRoute.Step s = steps.get(stepIdx);
        double el = now - stepT0;
        boolean spinNext = SimRoute.scoresNext(steps, stepIdx);
        if ("start".equals(s.kind)) {
            advance(now);
        } else if ("drive".equals(s.kind)) {
            int n = s.path.length / 2;
            if (legIdx < 1) legIdx = 1;
            if (n < 2 || legIdx > n - 1) {
                advance(now);
                return out;
            }
            double px = s.path[2 * legIdx], py = s.path[2 * legIdx + 1];
            double d = Math.hypot(px - sim.poseX, py - sim.poseY);
            while (legIdx < n - 1 && d < 3) {
                // pass through intermediate waypoints without stopping
                legIdx++;
                px = s.path[2 * legIdx];
                py = s.path[2 * legIdx + 1];
                d = Math.hypot(px - sim.poseX, py - sim.poseY);
            }
            boolean lastPt = legIdx >= n - 1;
            if (lastPt && d < 1.0 && Math.abs(wrap(s.h - sim.heading)) < 0.06) {
                advance(now);
            } else {
                double v = lastPt ? Math.min(DemoConstants.Auto.CRUISE_SPEED_IN_PER_SEC, d * 3)
                        : DemoConstants.Auto.CRUISE_SPEED_IN_PER_SEC;
                double fx = d > 1e-6 ? (px - sim.poseX) / d * v : 0, fy = d > 1e-6 ? (py - sim.poseY) / d * v : 0;
                toRobotFrame(out, fx, fy);
                out[2] = turnToward(s.h);
            }
            out[3] = spinNext ? 1 : 0;
        } else if ("intake".equals(s.kind)) {
            hold(out, s.x, s.y, s.h);
            out[5] = 1;
            if (el >= s.count * DemoConstants.Auto.INTAKE_SEC_PER_PIECE) advance(now);
        } else if ("score".equals(s.kind)) {
            // turn the shooter (back of the robot, camera side) toward the aim point, settle, feed while at speed
            double want = wrap(Math.atan2(s.ty - sim.poseY, s.tx - sim.poseX) - Math.toRadians(Vision.CAMERA_YAW_DEG));
            hold(out, s.x, s.y, want);
            out[3] = 1;
            boolean aimed = Math.abs(wrap(want - sim.heading)) < 0.05;
            out[4] = el >= DemoConstants.Auto.SETTLE_SEC && aimed && sim.atSpeed ? 1 : 0;
            if (sim.shots - shotsAtStep >= s.count) {
                advance(now);
                out[4] = 0;
            } else if (el > s.t1 - s.t0 + 4) {
                sim.core.log("warn", "auto", "Score step " + (stepIdx + 1) + " timed out after "
                        + (sim.shots - shotsAtStep) + " of " + s.count + " shots");
                advance(now);
                out[4] = 0;
            }
        } else if ("wait".equals(s.kind)) {
            hold(out, s.x, s.y, s.h);
            out[3] = spinNext ? 1 : 0;
            if (el >= s.seconds) advance(now);
        } else if ("park".equals(s.kind)) {
            hold(out, s.x, s.y, s.h);
            if (el >= 0.3) advance(now);
        } else {
            hold(out, s.x, s.y, s.h); // end: hold the final pose
        }
        if (out[3] > 0) sim.targetTps = tableTps;
        return out;
    }

    /** Next step; the last step stays current (the robot holds its final pose until the period ends). */
    void advance(double now) {
        if (stepIdx >= steps.size() - 1) return;
        stepIdx++;
        stepT0 = now;
        legIdx = 1;
        shotsAtStep = sim.shots;
    }

    /** Field-frame velocity (in/s) into robot-frame commands out[0] (forward) and out[1] (left). */
    void toRobotFrame(double[] out, double fx, double fy) {
        double c = Math.cos(sim.heading), s = Math.sin(sim.heading);
        out[0] = fx * c + fy * s;
        out[1] = -fx * s + fy * c;
    }

    /** Holds (x, y) and turns to h. */
    void hold(double[] out, double x, double y, double h) {
        toRobotFrame(out, clamp((x - sim.poseX) * 4, -12, 12), clamp((y - sim.poseY) * 4, -12, 12));
        out[2] = turnToward(h);
    }

    /**
     * Turn rate (rad/s, capped at 3) toward heading {@code h}: a PIDF on the heading error with the live "Aim" gains
     * (kP 3 and the rest 0 by default). kF is a static push in the error's direction. The integral and derivative
     * restart when the controller was idle for a few ticks. Publishes the "Aim" readouts (degrees) so the app's PID
     * tuner can show the response to a gain change.
     */
    double turnToward(double h) {
        double err = wrap(h - sim.heading);
        double kP = 3, kI = 0, kD = 0, kF = 0;
        if (aimPid != null) {
            kP = aimPid.p();
            kI = aimPid.i();
            kD = aimPid.d();
            kF = aimPid.f();
        }
        if (sim.simTime - aimLastT > 2.5 * KineticSim.DT) {
            aimInt = 0;
            aimPrevErr = err;
        }
        aimLastT = sim.simTime;
        aimInt = clamp(aimInt + err * KineticSim.DT, -1, 1);
        double deriv = wrap(err - aimPrevErr) / KineticSim.DT;
        aimPrevErr = err;
        double w = clamp(kP * err + kI * aimInt + kD * deriv + kF * Math.signum(err), -3, 3);
        if (aimMech != null) {
            aimMech.setpoint(Math.toDegrees(wrap(h))).measured(Math.toDegrees(sim.heading)).error(Math.toDegrees(err))
                    .output(w / 3).atTarget(Math.abs(err) < 0.06).send();
        }
        return w;
    }
}
