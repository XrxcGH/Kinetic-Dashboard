// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;

import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The mechanisms profile's turret (plan item 10 S33, MECHANISM-TOOLS-SPEC §5.3): a slip-ring turret that the team's
 * TeleOp holds with {@code KineticMechanismControl.continuous(360)}, taking the shortest way around and counting past
 * one turn; it publishes its readouts and {@code meta.mech} (type turret, units deg, no travel bounds), sits on a hub
 * port, answers simDrag, and the Device Tester drives it. A rig built with the shorter constructors has no turret, so
 * the topics and devices {@link LegacyTopicsTest} and {@link MechanismRigTest} pin stay as they are. Run after
 * {@link LegacyTopicsTest} (it publishes the Turret topics).
 */
public class MechanismTurretTest {
    static final double DT = KineticSim.DT;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
    }

    static KineticSim.MechanismRig turretRig(MotorModel.Catalog catalog) {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(catalog, KineticSim.configuredDevices(), false, true);
        rig.setUpTopics();
        rig.teamInit();
        return rig;
    }

    /** Steps the team TeleOp for {@code seconds} with the lift and arm at 0 and the turret at {@code turretDeg}. */
    static void teleOp(KineticSim.MechanismRig rig, double turretDeg, double seconds, double[] range) {
        for (double t = 0; t < seconds; t += DT) {
            rig.step(DT, null, true, false, 0, 0, turretDeg, 0.5);
            if (range != null) {
                double a = rig.turretPlant.angleDeg();
                range[0] = Math.min(range[0], a);
                range[1] = Math.max(range[1], a);
            }
        }
    }

    static void checkTeleOpTakesTheShortestWay(KineticSim.MechanismRig rig, String where) {
        assertEquals(where, SimMotor.Direction.FORWARD, rig.turret.direction());
        assertEquals(where, SimMotor.ZeroPowerBehavior.BRAKE, rig.turret.zeroPowerBehavior());
        teleOp(rig, 90, 2, null);
        assertEquals(where + ": to 90", 90, rig.turretPlant.angleDeg(), 2.5);
        // 90 to 350: 100 back to -10, not 260 forward
        double[] range = {Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY};
        teleOp(rig, 350, 2, range);
        assertEquals(where + ": to 350 the short way", -10, rig.turretPlant.angleDeg(), 2.5);
        assertTrue(where + ": never turned forward, max " + range[1], range[1] < 92.5);
        assertTrue(where + ": no big overshoot, min " + range[0], range[0] > -20);
        // -10 to 10: 20 forward through zero
        teleOp(rig, 10, 1.5, null);
        assertEquals(where + ": to 10 through zero", 10, rig.turretPlant.angleDeg(), 2.5);
        // past one turn: 10 to 180 to 300 to 60 keeps turning forward (60 + 360)
        teleOp(rig, 180, 2, null);
        teleOp(rig, 300, 2, null);
        teleOp(rig, 60, 2, null);
        assertEquals(where + ": counted past one turn", 420, rig.turretPlant.angleDeg(), 2.5);
        assertTrue(where + ": at target", rig.turretCtl.atTarget());
        assertEquals(where + ": settled", 0, rig.turretPlant.velocity(), 0.05);
    }

    @Test
    public void theTeamTeleOpTurnsTheTurretTheShortestWayAround() {
        checkTeleOpTakesTheShortestWay(turretRig(null), "built-in catalog");
    }

    @Test
    public void theTeamTeleOpTurnsTheTurretWithTheAppCatalogMotor() {
        File f = MechanismProfileArmChecksTest.appCatalog();
        if (f == null) return; // the run-sim scripts pass the app's catalog; without it the built-in test covers this
        checkTeleOpTakesTheShortestWay(turretRig(MotorModel.Catalog.load(f)), "app catalog");
    }

    @Test
    public void theLiftAndArmStillHoldTheirTargetsBesideTheTurret() {
        KineticSim.MechanismRig rig = turretRig(null);
        for (double t = 0; t < 4; t += DT) rig.step(DT, null, true, false, 10, 30, 45, 0.5);
        assertEquals(10, rig.lift.heightM() / KineticSim.MechanismRig.IN, 0.6);
        assertEquals(KineticSim.MechanismRig.ARM_REST_DEG + 30, rig.armPlant.angleDeg(), 2.5);
        assertEquals(45, rig.turretPlant.angleDeg(), 2.5);
    }

    @Test
    public void theTurretPublishesItsReadoutsAndMetaMech() {
        KineticSim.MechanismRig rig = turretRig(null);
        teleOp(rig, 30, 0.5, null);
        for (String leaf : new String[]{"Setpoint", "Goal", "Measured", "Output", "AtTarget", "Error", "Velocity",
                "AppliedVolts", "kP", "kI", "kD", "kS", "kV", "kA"}) {
            assertNotNull("Turret/" + leaf, topic("Turret/" + leaf));
        }
        assertNotNull(topic(KineticSim.MechanismRig.TURRET_TARGET));
        Object mech = topic("Turret/Setpoint").meta().get("mech");
        assertTrue("meta.mech " + mech, mech instanceof Map);
        Map<?, ?> m = (Map<?, ?>) mech;
        assertEquals("turret", m.get("type"));
        assertEquals("deg", m.get("units"));
        assertFalse("a slip ring has no travel bounds", m.containsKey("min") || m.containsKey("max"));
        // the live gains start from the plant's truth: no gravity term, and feedforward a turret can use
        assertEquals(0, rig.turretCtl.gains().kG(), 0);
        assertTrue(rig.turretCtl.gains().kV() > 0);
        assertTrue(rig.turretCtl.gains().kS() > 0);
    }

    @Test
    public void theTurretIsOnAHubPortAndInTheProfileDevices() {
        KineticSim sim = new KineticSim();
        sim.mechRig = new KineticSim.MechanismRig(null, KineticSim.configuredDevices(), false, true);
        sim.simHubs = new KineticSim.SimHubs(sim, KineticSim.defaultHubs(KineticSim.PROFILE_MECHANISMS));
        assertEquals("Expansion Hub 3", sim.hubOfDevice(KineticSim.MechanismRig.TURRET));
        int n = 0;
        for (DeviceInfo d : sim.profileDevices()) if (d.name.equals(KineticSim.MechanismRig.TURRET)) n++;
        assertEquals(1, n);
        // no other device shares its hub port
        String connection = null;
        for (DeviceInfo d : sim.profileDevices()) {
            if (d.name.equals(KineticSim.MechanismRig.TURRET)) connection = d.connection;
        }
        for (DeviceInfo d : sim.profileDevices()) {
            if (!d.name.equals(KineticSim.MechanismRig.TURRET)) assertFalse(d.name, connection.equals(d.connection));
        }
        // a test resolves it as a motor
        assertTrue(sim.mechRig.motor(KineticSim.MechanismRig.TURRET) == sim.mechRig.turret);
    }

    @Test
    public void theSimulatorsTeleOpDrivesTheTurretFromItsTargetNumber() {
        KineticSim mech = new KineticSim();
        mech.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_MECHANISMS));
        mech.mechRig = new KineticSim.MechanismRig(null, KineticSim.configuredDevices(), false, true);
        mech.simHubs = new KineticSim.SimHubs(mech, KineticSim.defaultHubs(KineticSim.PROFILE_MECHANISMS));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            mech.motors.put(m, new double[3]);
        }
        for (String s : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            mech.crServos.put(s, new double[3]);
        }
        mech.mechRig.addDevices(mech.motors, mech.servos);
        assertEquals("the turret reports {power, position, velocity, amps}", 4,
                mech.motors.get(KineticSim.MechanismRig.TURRET).length);
        mech.setUpRoleTopics();
        mech.mechRig.setUpTopics();
        mech.simHubs.readToggles();
        KineticSim.SimOpModeControl ops = mech.new SimOpModeControl();
        ops.init(KineticSim.TELEOP);
        mech.step(0);
        ops.start();
        for (int tick = 1; tick < 100; tick++) mech.step(tick);
        // the target number defaults to 0: the turret holds forward, and its readings reach the device map
        assertEquals(0, mech.mechRig.turretPlant.angleDeg(), 2.5);
        assertNotNull(topic("Turret/Measured"));
        assertEquals(mech.mechRig.turret.getCurrentPosition(), mech.motors.get(KineticSim.MechanismRig.TURRET)[1], 0);
        ops.stop();
        mech.step(100);
    }

    @Test
    public void aDragHoldsTheTurretTheShortestWayAndLetsGo() {
        KineticSim.MechanismRig rig = turretRig(null);
        Map<String, Object> held = rig.drag("Turret", 90, false);
        assertEquals(Boolean.TRUE, held.get("held"));
        for (double t = 0; t < 1; t += DT) rig.step(DT, null, false, false, Double.NaN, Double.NaN, 0.5);
        assertEquals(90, rig.turretPlant.angleDeg(), 2);
        // 350 from 90: the nearest copy is -10
        rig.drag("Turret", 350, false);
        for (double t = 0; t < 1; t += DT) rig.step(DT, null, false, false, Double.NaN, Double.NaN, 0.5);
        assertEquals(-10, rig.turretPlant.angleDeg(), 2);
        assertEquals(Boolean.FALSE, rig.drag("Turret", 0, true).get("held"));
        // let go and braked: it stays near where the hand left it
        for (double t = 0; t < 0.5; t += DT) rig.step(DT, null, false, false, Double.NaN, Double.NaN, 0.5);
        assertEquals(-10, rig.turretPlant.angleDeg(), 3);
        // a name the rig does not have names the turret among what it has
        try {
            rig.drag("Claw", 3, false);
            fail("expected a refusal");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().endsWith("and a turret (" + KineticSim.MechanismRig.TURRET
                    + ")."));
        }
        // STOP releases a held turret
        rig.drag("Turret", 45, false);
        rig.stopNow("test");
        assertFalse(rig.turretPlant.hand.holding());
    }

    @Test
    public void theDeviceTesterDrivesTheTurret() {
        KineticSim.MechanismRig rig = turretRig(null);
        Map<String, double[]> tester = new HashMap<String, double[]>();
        tester.put(KineticSim.MechanismRig.TURRET, new double[]{0.3, 0, 0, 0});
        for (double t = 0; t < 0.5; t += DT) rig.step(DT, tester, false, false, Double.NaN, Double.NaN, 0.5);
        assertTrue("turned forward: " + rig.turretPlant.angleDeg(), rig.turretPlant.angleDeg() > 20);
        assertEquals(0.3, rig.turret.power(), 1e-9);
        // its readings reach the Device Tester's motor map, with the encoder in the controller's ticks per degree
        Map<String, double[]> motors = new HashMap<String, double[]>();
        rig.addDevices(motors, new HashMap<String, double[]>());
        rig.writeBack(motors, new HashMap<String, double[]>(), false);
        double[] m = motors.get(KineticSim.MechanismRig.TURRET);
        assertEquals(0.3, m[0], 1e-9);
        assertEquals(rig.turretPlant.angleDeg(), m[1] / rig.turretTicksPerDeg(), 0.5);
        assertTrue("velocity " + m[2], m[2] > 0);
        assertTrue("amps " + m[KineticSim.MechanismRig.AMPS], m[KineticSim.MechanismRig.AMPS] > 0);
    }

    @Test
    public void theShorterConstructorsBuildTheRigWithoutATurret() {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
        assertFalse(rig.hasTurret());
        assertNull(rig.turret);
        assertTrue(rig.turretDevices().isEmpty());
        assertFalse(rig.isMechanismMotor(KineticSim.MechanismRig.TURRET));
        try {
            rig.drag("Turret", 3, false);
            fail("expected a refusal");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().endsWith("and an arm (" + KineticSim.MechanismRig.ARM + ")."));
        }
        assertFalse(new KineticSim.MechanismRig(null, KineticSim.configuredDevices(), true).hasTurret());
    }

    private static Topic topic(String name) {
        return KineticCore.get().topics().get(name);
    }
}
