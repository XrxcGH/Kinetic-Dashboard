// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadState;
import com.kinetic.core.KineticCore;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import static com.kinetic.sim.SimMath.fmt0;
import static com.kinetic.sim.SimMath.round2;

/** The Driver Station lines of the demo robot's OpModes, like telemetry.update() in a team's OpMode loop. */
final class SimTelemetry {
    private SimTelemetry() {
    }

    /** One loop's lines for the active OpMode; {@code range} is the distance to the goal (in). */
    static void publish(KineticSim sim, GamepadState g1, double range, String route, String alliance) {
        List<String[]> items = new ArrayList<String[]>();
        List<Object[]> caps = new ArrayList<Object[]>();
        boolean init = "INIT".equals(sim.state);
        // the built-in OpModes and Kinetic autos write their own lines, as on a robot (no generic status line)
        boolean builtIn = KineticSim.isKineticAuto(sim.active) || KineticCore.DEVICE_TESTER_OPMODE.equals(sim.active)
                || (sim.mechRig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(sim.active))
                || (sim.driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(sim.active));
        if (init && !builtIn) {
            add(items, caps, "Status", "Initialized; press START", null);
            if (KineticSim.isAuto(sim.active)) {
                add(items, caps, "Route", route, null);
                add(items, caps, "Alliance", alliance, null);
            }
        }
        if (KineticSim.isKineticAuto(sim.active)) sim.simAuto.telemetry(items, caps, init);
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(sim.active)) {
            sim.tester.telemetry(items, caps, init);
        } else if (sim.mechRig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(sim.active)) {
            items.add(new String[]{null, sim.mechRig.telemetryLine(!init)});
            sim.solo.lines(items, sim.mechRig.soloPrompt);
        } else if (sim.driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(sim.active)) {
            items.add(new String[]{null, sim.driveRig.telemetryLine(!init)});
            sim.solo.lines(items, sim.driveRig.soloPrompt);
        } else {
            add(items, caps, "Flywheel", String.format(Locale.US, "%.0f / %.0f tps%s", sim.flywheelTps, sim.targetTps,
                    sim.atSpeed ? " (at speed)" : ""), null);
            add(items, caps, "Target speed (tps)", fmt0(sim.targetTps), sim.targetTps);
            add(items, caps, "Flywheel (tps)", fmt0(sim.flywheelTps), sim.flywheelTps);
            add(items, caps, "IMU yaw / pitch / roll (deg)", String.format(Locale.US, "%.1f / %.1f / %.1f",
                    Math.toDegrees(sim.heading), sim.rnd.nextGaussian() * 0.2, sim.rnd.nextGaussian() * 0.2), null);
            int[] ids = sim.vision.llTagIds;
            int lo = Integer.MAX_VALUE, hi = Integer.MIN_VALUE; // the ids come nearest first, not in order
            for (int id : ids) {
                lo = Math.min(lo, id);
                hi = Math.max(hi, id);
            }
            String tagIds = ids.length == 0 ? "" : ids.length == 1 ? "tag " + ids[0]
                    : ids.length + " tags (" + lo + "-" + hi + ")";
            add(items, caps, "Limelight", ids.length > 0 ? String.format(Locale.US, "%s, tx %.1f, goal %.1f in",
                    tagIds, sim.vision.llTx, range) : "no tag (odometry only)", null);
            add(items, caps, "Frame", alliance, null);
            add(items, caps, "Pose", String.format(Locale.US, "(%.1f, %.1f, %.0f deg)", sim.poseX, sim.poseY,
                    Math.toDegrees(sim.heading)), null);
            add(items, caps, "Shots", String.valueOf(sim.shots), sim.shots);
            add(items, caps, "Battery", String.format(Locale.US, "%.2f V", sim.battery), round2(sim.battery));
            add(items, caps, "Loop (ms)", String.format(Locale.US, "%.1f", sim.loopMs), sim.loopMs);
            // a multi-item line, like telemetry.addLine().addData(...).addData(...)
            items.add(new String[]{null, String.format(Locale.US, "Gamepad LT : %.2f | RT : %.2f | A : %s",
                    g1.left_trigger, g1.right_trigger, g1.a)});
            caps.add(new Object[]{"LT", (double) g1.left_trigger});
            caps.add(new Object[]{"RT", (double) g1.right_trigger});
            caps.add(new Object[]{"A", g1.a});
            if ("RUNNING".equals(sim.state) && KineticSim.isAuto(sim.active)) {
                add(items, caps, "Auto time", String.format(Locale.US, "%.1f s", sim.t() - sim.stateT0),
                        sim.t() - sim.stateT0);
                if (sim.follower.steps != null && sim.follower.stepIdx < sim.follower.steps.size()) {
                    SimRoute.Step st = sim.follower.steps.get(sim.follower.stepIdx);
                    add(items, caps, "Route step", String.format(Locale.US, "%d/%d %s%s", sim.follower.stepIdx + 1,
                            sim.follower.steps.size(), st.kind, st.label != null ? ": " + st.label : ""), null);
                }
            }
        }
        sim.core.publishTelemetry(sim.active, items, caps);
    }

    /** One "key : value" line and its caption topic; {@code raw} (null: the text) is the topic's value. */
    static void add(List<String[]> items, List<Object[]> caps, String k, String v, Object raw) {
        items.add(new String[]{k, v});
        caps.add(new Object[]{k, raw != null ? raw : v});
    }
}
