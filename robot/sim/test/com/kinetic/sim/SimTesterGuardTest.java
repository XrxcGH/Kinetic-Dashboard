// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.HubReader;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The simulator's Device Tester guard (DIAGNOSTICS-SPEC §3.4 and §5, plan item 6b T12): {@code SimHubs} as the
 * {@link HubReader}, the {@code currentLimit} and {@code clearFault} props, brownout, unresponsive hub, over-current
 * fault, limit below the running current, no battery, and low battery, the refusal while latched, Clear, the
 * {@code Tester/*} topics, the restore at OpMode stop, the robot tester's reply texts, and competition mode (every hold
 * stops at once, as the robot's competitionStop does). Synthetic data only; no server.
 */
public class SimTesterGuardTest {
    private static final String CH = KineticSim.SimHubs.CONTROL_HUB, EH = KineticSim.SimHubs.EXPANSION_HUB;

    private KineticSim s;
    private double battery = 12.6;

    @Before
    public void setUp() {
        s = new KineticSim();
        s.simHubs = new KineticSim.SimHubs(s, 2);
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.active = KineticCore.DEVICE_TESTER_OPMODE;
        s.state = "RUNNING";
        s.testerReset();
        step(1); // a first hub snapshot
    }

    /** {@code n} sim steps of the tester: queued commands, the tester, then the hub model (as step() orders them). */
    private void step(int n) {
        for (int i = 0; i < n; i++) {
            s.simTime += KineticSim.DT;
            Runnable r;
            while ((r = s.commands.poll()) != null) r.run();
            s.applyTesterCommands(s.t());
            s.simHubs.tick(s.simTime, battery);
        }
    }

    private String cmd(String name, String prop, double value) {
        try {
            return s.testerCommand(name, prop, value);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    /** The message the tester refuses with (fails when it accepts). */
    private String refusal(String name, String prop, double value) {
        try {
            s.testerCommand(name, prop, value);
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
        fail("accepted " + name + " " + prop + " " + value);
        return null;
    }

    private static Object topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        return t == null ? null : t.value();
    }

    private PowerGuard.Trip trip() {
        return s.testerGuard.tripped();
    }

    @Test
    public void simHubsIsAHubReader() {
        HubReader r = s.simHubs;
        assertEquals(Arrays.asList(CH, EH), r.hubNames());
        assertFalse(Double.isNaN(r.inputVolts(EH)));
        assertTrue(Double.isNaN(r.inputVolts("No such hub")));
        assertFalse(r.notResponding(EH));
        assertNotNull("the sim always knows its warnings", r.warnings());
        assertEquals(0.05, r.motorAmps(Hardware.FLYWHEEL), 1e-9);
    }

    @Test
    public void currentLimitAndClearFaultNeedNoDevice() {
        assertEquals("Current limit 2.5 A", cmd(null, "currentLimit", 2.5));
        assertEquals("No fault to clear", cmd(null, "clearFault", 0));
        step(1);
        assertEquals(2.5, s.testerSettings.motorAmps, 0);
        assertTrue(s.testerSettings.currentCheck);
        assertEquals("Current checks off for this session", cmd(null, "currentLimit", 0));
        step(1);
        assertFalse(s.testerSettings.currentCheck);
        assertEquals("The current limit must be 0.1 to 15 A, or 0 to turn the current checks off (got 16 A)",
                refusal(null, "currentLimit", 16));
        assertEquals("Unknown property 'brightness' (use power, position, velocity, stop, currentLimit, clearFault,"
                + " signCheck, pairNudge, servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch, or snapshot)", refusal("imu", "brightness", 1));
        assertEquals("Value must be finite", refusal(Hardware.FLYWHEEL, "power", Double.NaN));
    }

    @Test
    public void powerVelocityAndStopRepliesAreTheRobotTesters() {
        // KineticDeviceTester's texts: "<name> <prop> = <value to 3 decimals>", and its stop reply
        assertEquals(Hardware.INTAKE_MOTOR + " power = 0.500", cmd(Hardware.INTAKE_MOTOR, "power", 0.5));
        assertEquals(Hardware.INTAKE_MOTOR + " power = -0.250", cmd(Hardware.INTAKE_MOTOR, "power", -0.25));
        // solo-c3: a power above the output cap (0.6, the Kinetic default) is sent at the cap, and the reply says so
        assertEquals("the reply names the power sent within the output cap",
                Hardware.INTAKE_MOTOR + " power = 0.600, limited by the output cap", cmd(Hardware.INTAKE_MOTOR, "power", 1.5));
        step(1);
        assertEquals(0.6, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        assertEquals("flywheel velocity = 1000.000", cmd(Hardware.FLYWHEEL, "velocity", 1000));
        assertEquals("Stopping all motors and continuous servos", cmd(null, "stop", 0));
        step(1);
        assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        assertEquals(0, s.motors.get(Hardware.FLYWHEEL)[0], 0);
        assertEquals("Stopped everything", s.testerLast);
    }

    @Test
    public void competitionModeStopsRunningHoldsAtOnce() {
        cmd(Hardware.INTAKE_MOTOR, "power", 0.5);
        cmd(Hardware.FEEDER, "power", 0.6);
        step(2);
        assertEquals(0.5, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        assertEquals(0.6, s.crServos.get(Hardware.FEEDER)[0], 0);
        Kinetic.competitionMode(true);
        try {
            step(1); // the next step, not the 1 s dead-man
            assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
            assertEquals(0, s.crServos.get(Hardware.FEEDER)[0], 0);
            assertTrue("every hold is dropped", s.testerCmds.isEmpty());
            assertEquals("Competition mode is on: the Device Tester sends no device commands (R704)", s.testerLast);
            step(30);
            assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        } finally {
            Kinetic.competitionMode(false);
        }
        // off again: nothing restarts by itself, and a new command runs
        step(1);
        assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        cmd(Hardware.INTAKE_MOTOR, "power", 0.3);
        step(1);
        assertEquals(0.3, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
    }

    @Test
    public void competitionModeDropsAQueuedClearAndKeepsTheLatch() {
        s.simHubs.overCurrent = true;
        cmd(Hardware.INTAKE_MOTOR, "power", 0.5);
        step(12);
        PowerGuard.Trip t = trip();
        assertNotNull(t);
        s.simHubs.overCurrent = false;
        assertEquals("Clearing the fault", cmd(null, "clearFault", 0));
        Kinetic.competitionMode(true);
        try {
            step(1);
            assertNotNull("the Clear was dropped: the latch stays", trip());
            assertFalse(s.testerClearPending);
        } finally {
            Kinetic.competitionMode(false);
        }
        assertEquals("refused again until the next Clear", t.message, refusal(Hardware.INTAKE_MOTOR, "power", 0.5));
    }

    @Test
    public void overCurrentFaultStopsAndDisablesTheIntakeUntilClear() {
        s.simHubs.overCurrent = true;
        cmd(Hardware.INTAKE_MOTOR, "power", 0.5);
        cmd(Hardware.FLYWHEEL, "power", 0.4);
        step(12);
        PowerGuard.Trip t = trip();
        assertNotNull(t);
        assertEquals("the alert flag on two samples is a stall", PowerGuard.Trip.STALL, t.kind);
        assertEquals(Hardware.INTAKE_MOTOR, t.what);
        assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        assertTrue(s.testerDisabled.contains(Hardware.INTAKE_MOTOR));
        assertEquals("the other motor keeps its command", 0.4, s.motors.get(Hardware.FLYWHEEL)[0], 0);
        assertEquals(t.message, topic("Tester/Fault"));
        assertTrue(t.message, t.message.startsWith("Stopped " + Hardware.INTAKE_MOTOR + ": the hub flagged its current alert (8.0 A)."));

        assertEquals("refused while latched", t.message, refusal(Hardware.INTAKE_MOTOR, "power", 0.5));
        assertEquals(t.message, refusal(Hardware.FLYWHEEL, "velocity", 1000));
        cmd(Hardware.INTAKE_MOTOR, "power", 0); // zero is always accepted

        s.simHubs.overCurrent = false;
        assertEquals("Clearing the fault", cmd(null, "clearFault", 0));
        assertEquals("accepted while the clear is queued", Hardware.INTAKE_MOTOR + " power = 0.500",
                cmd(Hardware.INTAKE_MOTOR, "power", 0.5));
        step(1);
        assertNull(trip());
        assertTrue("Clear enables the motor again", s.testerDisabled.isEmpty());
        assertEquals("", topic("Tester/Fault"));
        assertEquals(0.5, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
        step(20);
        assertNull("no fault: no trip", trip());
    }

    @Test
    public void aLimitBelowTheRunningCurrentTrips() {
        // T12b in the sim: a free-spinning motor at 0.5 power reads about 2.15 A; a 1 A limit stops and disables it
        cmd(null, "currentLimit", 1.0);
        cmd(Hardware.FLYWHEEL, "power", 0.5);
        step(12);
        PowerGuard.Trip t = trip();
        assertNotNull(t);
        assertEquals(Hardware.FLYWHEEL, t.what);
        assertTrue(s.testerDisabled.contains(Hardware.FLYWHEEL));
        assertEquals(0, s.motors.get(Hardware.FLYWHEEL)[0], 0);
    }

    @Test
    public void currentChecksOffNeverTripButKeepStatistics() {
        cmd(null, "currentLimit", 0);
        s.simHubs.overCurrent = true;
        cmd(Hardware.INTAKE_MOTOR, "power", 0.5);
        step(30);
        assertNull(trip());
        assertTrue(s.testerAlertArmed.isEmpty());
        assertEquals(12.0, ((Number) topic("Tester/" + Hardware.INTAKE_MOTOR + "/peakA")).doubleValue(), 0);
        assertEquals(12.0, ((Number) topic("Tester/" + Hardware.INTAKE_MOTOR + "/meanA")).doubleValue(), 0);
    }

    @Test
    public void statisticsTopicsDuringAHold() {
        // solo-c3: full power needs the team's output cap of 1 (the Kinetic default caps the tester at 0.6)
        com.kinetic.tuning.TuneLimits.setTeamMax(1.0);
        try {
            cmd(Hardware.FLYWHEEL, "power", 1.0);
        } finally {
            com.kinetic.tuning.TuneLimits.setTeamMax(Double.NaN);
        }
        step(10);
        assertNull(trip());
        assertEquals(4.25, ((Number) topic("Tester/flywheel/peakA")).doubleValue(), 1e-9);
        assertEquals(4.25, ((Number) topic("Tester/flywheel/meanA")).doubleValue(), 1e-9);
        double minV = ((Number) topic("Tester/MinV")).doubleValue();
        assertTrue("" + minV, minV > 12.4 && minV < 12.6);
        assertEquals("A", KineticCore.get().topics().get("Tester/flywheel/peakA").meta().get("units"));
        assertEquals("V", KineticCore.get().topics().get("Tester/MinV").meta().get("units"));
    }

    @Test
    public void brownoutStopsEverything() {
        cmd(Hardware.FLYWHEEL, "power", 0.5);
        cmd(Hardware.FRONT_LEFT_MOTOR, "power", 0.3);
        step(3);
        s.simHubs.brownout = true;
        step(15);
        PowerGuard.Trip t = trip();
        assertNotNull(t);
        assertEquals(PowerGuard.Trip.BROWNOUT, t.kind);
        assertEquals(EH, t.what);
        assertEquals(8.5, t.value, 0.05);
        assertTrue(s.testerCmds.isEmpty());
        assertTrue("nothing disabled", s.testerDisabled.isEmpty());
        for (double[] m : s.motors.values()) assertEquals(0, m[0], 0);
        assertEquals(t.message, refusal(Hardware.FRONT_LEFT_MOTOR, "power", 0.3));
    }

    @Test
    public void anUnresponsiveHubStopsEverything() {
        cmd(Hardware.INTAKE_MOTOR, "power", 0.5);
        step(3);
        s.simHubs.unresponsive = true;
        step(10);
        PowerGuard.Trip t = trip();
        assertNotNull(t);
        assertEquals(PowerGuard.Trip.HUB_UNRESPONSIVE, t.kind);
        assertEquals(EH, t.what);
        assertTrue(s.testerCmds.isEmpty());
    }

    @Test
    public void aStandingHubWarningNeverTrips() {
        s.simHubs.warning = true;
        cmd(Hardware.FLYWHEEL, "power", 0.5);
        step(120);
        assertNull(trip());
    }

    @Test
    public void noBatteryRefusesTheFirstCommand() {
        battery = 0.3;
        step(2);
        cmd(Hardware.FLYWHEEL, "power", 0.5);
        step(1);
        PowerGuard.Trip t = trip();
        assertNotNull(t);
        assertEquals(PowerGuard.Trip.NO_BATTERY, t.kind);
        assertEquals(0, s.motors.get(Hardware.FLYWHEEL)[0], 0);
        assertTrue(s.testerCmds.isEmpty());
    }

    @Test
    public void aLowBatteryIsAWarningOnly() {
        battery = 11.7;
        step(2);
        cmd(Hardware.FLYWHEEL, "power", 0.5);
        step(3);
        assertNull(trip());
        assertNotNull(s.testerBatteryNote);
        assertTrue(s.testerBatteryNote, s.testerBatteryNote.startsWith("Battery at 11.7 V, below 12 V"));
        assertEquals(0.5, s.motors.get(Hardware.FLYWHEEL)[0], 0);
    }

    @Test
    public void theOpModeStopEnablesAndRestoresEverything() {
        s.simHubs.overCurrent = true;
        cmd(Hardware.INTAKE_MOTOR, "power", 0.5);
        step(12);
        assertNotNull(trip());
        assertFalse(s.testerDisabled.isEmpty());
        assertFalse(s.testerAlertArmed.isEmpty());
        assertFalse(((String) topic("Tester/Fault")).isEmpty());
        s.stopOpMode(null);
        assertEquals("the latch ends with the run", "", topic("Tester/Fault"));
        assertTrue(s.testerDisabled.isEmpty());
        assertTrue(s.testerAlertArmed.isEmpty());
        assertNull(KineticCore.get().hwSetHandler());
        s.simHubs.overCurrent = false;
        // the next run starts with a new guard
        s.active = KineticCore.DEVICE_TESTER_OPMODE;
        s.state = "RUNNING";
        s.testerReset();
        assertNull(trip());
        assertEquals("", topic("Tester/Fault"));
    }
}
