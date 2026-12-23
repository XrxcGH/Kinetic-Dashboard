// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadState;
import com.kinetic.core.KineticCore;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneLimits;

import java.util.List;

/**
 * The robot library's solo rules in the simulator. The tests read gamepads through GamepadFeedback's platform: here the
 * gamepads a Kinetic virtual gamepad injects (never the demo pad), with every cue kept as a topic. The mechanism tests'
 * stall rule needs each motor's top speed, which a robot reads from its configuration's motor type
 * (KineticMechanismTuning); here it comes from the simulated motor (free speed times counts).
 */
final class SimSolo {
    private final KineticSim sim;
    private SimSoloPads pads;
    private boolean shutdownHook;

    SimSolo(KineticSim sim) {
        this.sim = sim;
    }

    /** Each INIT: the gamepad platform, the rated speeds (mechanism tuning), and the shutdown hook once. */
    void init() {
        if (pads == null) {
            pads = new SimSoloPads(new SimSoloPads.Pads() {
                @Override
                public GamepadState pad(int slot) {
                    return slot == 1 ? sim.gamepad1 : slot == 2 ? sim.gamepad2 : null;
                }
            }, new SimSoloPads.Clock() {
                @Override
                public double t() {
                    return sim.t();
                }
            });
        }
        pads.register();
        if (!shutdownHook) {
            shutdownHook = true;
            try {
                Runtime.getRuntime().addShutdownHook(new Thread(new Runnable() {
                    @Override
                    public void run() {
                        SimSolo.this.stop();
                    }
                }, "kinetic-sim-solo-pads"));
            } catch (Throwable ignored) {
                // a JVM already shutting down
            }
        }
        final MechanismRig rig = sim.mechRig;
        if (rig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(sim.active)) {
            MechanismTests.ratedSpeeds(new MechanismTests.RatedSpeeds() {
                @Override
                public double ratedTicksPerSecond(String motor) {
                    return rig.ratedTicksPerSecond(motor);
                }
            });
        } else {
            MechanismTests.ratedSpeeds(null);
        }
    }

    /** OpMode stop and simulator shutdown: the platform and the rated speeds go. */
    void stop() {
        SimSoloPads p = pads;
        if (p != null) p.unregister();
        MechanismTests.ratedSpeeds(null);
    }

    /** The output cap line (not in competition mode, as the robot's OpModes) and the robot's prompt while it waits. */
    void lines(List<String[]> items, SimSoloPads.Prompt prompt) {
        if (sim.core.off()) return;
        items.add(new String[]{null, TuneLimits.outputCapLine()});
        String line = prompt == null ? null : prompt.line();
        if (line != null) items.add(new String[]{null, "Gamepad: " + line});
    }
}
