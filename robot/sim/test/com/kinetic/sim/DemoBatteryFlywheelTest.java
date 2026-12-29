// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * The demo robot's battery and flywheel tell the truth at rest (1.9.13): the battery holds its resting volts while
 * nothing runs and sags and drains only under load, --low-battery rests below the warning levels, and a flywheel with no
 * command reads 0 (no noise), including after it coasts down from a run. Uses {@link HeadlessDeterminismTest}'s
 * headless demo robot, so the route's timers read simulated time.
 */
public class DemoBatteryFlywheelTest {
    /** 30 s idle: the battery reads its resting volts on every step, and the flywheel reads 0. */
    @Test
    public void anIdleRobotHoldsItsRestingVoltsAndAStoppedWheel() {
        KineticSim s = HeadlessDeterminismTest.headless(KineticSim.SIM_SEED, false);
        for (int tick = 0; tick < 1500; tick++) {
            s.loopOnce(tick);
            assertEquals("tick " + tick, KineticSim.BATTERY_REST_V, s.battery, 0);
            assertEquals("tick " + tick, 0, s.flywheelTps, 0);
        }
        assertEquals(KineticSim.BATTERY_REST_V, s.restingBatteryVolts(), 0);
        assertFalse(s.lowBatteryNotified);
    }

    /** The demo route sags the battery while it drives and shoots; after it, the wheel coasts to 0 and the volts hold. */
    @Test
    public void theBatterySagsAndDrainsOnlyUnderLoad() {
        KineticSim s = HeadlessDeterminismTest.headless(KineticSim.SIM_SEED, false);
        KineticSim.SimOpModeControl ops = s.new SimOpModeControl();
        ops.init(KineticSim.ROUTE_AUTO);
        s.loopOnce(0);
        ops.start(KineticSim.ROUTE_AUTO);
        double lowest = Double.POSITIVE_INFINITY, fastest = 0;
        for (int tick = 1; tick < 600; tick++) {
            s.loopOnce(tick);
            lowest = Math.min(lowest, s.battery);
            fastest = Math.max(fastest, s.flywheelTps);
        }
        ops.stop();
        assertTrue("the route spun the flywheel: " + fastest, fastest > 1000);
        assertTrue("the battery sagged under load: " + lowest, lowest < KineticSim.BATTERY_REST_V - 0.1);
        double drained = KineticSim.BATTERY_REST_V - s.restingBatteryVolts();
        assertTrue("the load drained the resting level a little: " + drained, drained > 0 && drained < 0.05);

        // the coast-down: the wheel slows with no noise and reads exactly 0 once it stops
        int tick = 600;
        double prev = s.flywheelTps;
        for (; tick < 600 + 1500 && s.flywheelTps > 0; tick++) {
            s.loopOnce(tick);
            assertTrue("tick " + tick + ": " + s.flywheelTps + " after " + prev, s.flywheelTps <= prev);
            prev = s.flywheelTps;
        }
        assertEquals(0, s.flywheelTps, 0);
        assertTrue("coasted down within 30 s: tick " + tick, tick < 600 + 1500);
        double rest = s.restingBatteryVolts();
        for (int i = 0; i < 250; i++, tick++) {
            s.loopOnce(tick);
            assertEquals(0, s.flywheelTps, 0);
            assertEquals(0, s.motors.get(Hardware.FLYWHEEL)[0], 0);
            assertEquals("at rest the battery holds", rest, s.battery, 0);
        }
        assertEquals(rest, s.restingBatteryVolts(), 0);
        assertFalse(s.lowBatteryNotified);
    }

    /** --low-battery: the resting volts start below the app's 12.6 V and the sim's 12.4 V notice, and the notice shows. */
    @Test
    public void lowBatteryRestsBelowTheWarningLevels() {
        KineticSim s = HeadlessDeterminismTest.headless(KineticSim.SIM_SEED, false);
        s.batteryRestV = KineticSim.LOW_BATTERY_REST_V;
        s.battery = KineticSim.LOW_BATTERY_REST_V;
        for (int tick = 0; tick < 100; tick++) s.loopOnce(tick);
        assertEquals(KineticSim.LOW_BATTERY_REST_V, s.battery, 0);
        assertTrue(s.battery < 12.6);
        assertTrue(s.battery < KineticSim.LOW_BATTERY_NOTICE_V);
        assertTrue(s.lowBatteryNotified);
        // the drain stops at the floor
        s.batteryDrainedV = 5;
        assertEquals(KineticSim.BATTERY_FLOOR_V, s.restingBatteryVolts(), 0);
    }
}
