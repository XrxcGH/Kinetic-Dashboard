// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.DeviceInfo;
import com.kinetic.core.KineticCore;
import com.kinetic.core.OpModeInfo;
import com.kinetic.sim.physics.SimMotor;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The mechanisms profile's rig ({@code --profile mechanisms}, plan item 7a S2): the team TeleOp holds the lift and the
 * arm at their targets with the live gains, the tuning OpMode is listed only in this profile, every device is on a hub,
 * and a drag the rig cannot do says why. Run after {@link LegacyTopicsTest} (it publishes the Lift and Arm topics).
 */
public class MechanismRigTest {
    static final double DT = 0.02;

    static KineticSim.MechanismRig rig() {
        return new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
    }

    @Test
    public void theTeamTeleOpHoldsTheLiftAndTheArmAtTheirTargets() {
        KineticSim.MechanismRig rig = rig();
        rig.setUpTopics();
        rig.teamInit();
        assertEquals(SimMotor.Direction.REVERSE, rig.liftRight.direction());
        for (double t = 0; t < 4; t += DT) rig.step(DT, null, true, false, 10, 30, 0.5);
        assertEquals(10, rig.lift.heightM() / KineticSim.MechanismRig.IN, 0.6);
        assertFalse(rig.liftDown());
        assertEquals(KineticSim.MechanismRig.ARM_REST_DEG + 30, rig.armPlant.angleDeg(), 2.5);
        // back to zero: the lift comes down to the bottom (friction may stop it just above its switch) and the arm
        // back to its rest
        for (double t = 0; t < 5; t += DT) rig.step(DT, null, true, false, 0, 0, 0.5);
        assertEquals(0, rig.lift.heightM() / KineticSim.MechanismRig.IN, 0.6);
        assertEquals(KineticSim.MechanismRig.ARM_REST_DEG, rig.armPlant.angleDeg(), 2.5);
        double v = rig.batteryVolts();
        assertTrue("battery " + v, v > 10 && v <= 13);
    }

    @Test
    public void withNoOneDrivingTheMotorsStop() {
        KineticSim.MechanismRig rig = rig();
        rig.setUpTopics();
        rig.teamInit();
        for (double t = 0; t < 1; t += DT) rig.step(DT, null, true, false, 12, 40, 0.5);
        rig.opModeStopped();
        for (double t = 0; t < 0.2; t += DT) rig.step(DT, null, false, false, Double.NaN, Double.NaN, 0.5);
        assertEquals(0, rig.liftLeft.power(), 0);
        assertEquals(0, rig.liftRight.power(), 0);
        assertEquals(0, rig.arm.power(), 0);
    }

    @Test
    public void aMotorsCurrentIsCountedOnceInTheBatterySolve() {
        KineticSim.MechanismRig rig = rig();
        assertTrue(rig.plantDriven(KineticSim.MechanismRig.LIFT_LEFT, false));
        assertFalse("a demo motor is the demo's load", rig.plantDriven(DemoConstants.Hardware.INTAKE_MOTOR, true));
        rig.motor(DemoConstants.Hardware.INTAKE_MOTOR); // a roller test borrows it: its default plant draws its current while tuning
        assertTrue(rig.plantDriven(DemoConstants.Hardware.INTAKE_MOTOR, true));
        assertFalse("after tuning it is the demo's again", rig.plantDriven(DemoConstants.Hardware.INTAKE_MOTOR, false));
    }

    @Test
    public void theTuningOpModeIsListedOnlyInTheMechanismsProfile() {
        KineticSim demo = new KineticSim();
        assertFalse(names(demo).contains(KineticCore.MECHANISM_TUNING_OPMODE));
        KineticSim mech = new KineticSim();
        mech.mechRig = rig();
        assertTrue(names(mech).contains(KineticCore.MECHANISM_TUNING_OPMODE));
        assertFalse(names(mech).contains(KineticCore.DRIVE_TUNING_OPMODE));
    }

    private static String names(KineticSim sim) {
        StringBuilder b = new StringBuilder();
        for (OpModeInfo o : sim.opModeList()) b.append(o.name).append(';');
        return b.toString();
    }

    @Test
    public void everyMechanismDeviceIsOnAHub() {
        KineticSim sim = new KineticSim();
        sim.mechRig = rig();
        sim.simHubs = new KineticSim.SimHubs(sim, KineticSim.defaultHubs(KineticSim.PROFILE_MECHANISMS));
        assertEquals(3, sim.simHubs.hubNames().size());
        for (String d : new String[]{KineticSim.MechanismRig.LIFT_LEFT, KineticSim.MechanismRig.LIFT_RIGHT,
                KineticSim.MechanismRig.ARM, KineticSim.MechanismRig.LAUNCHER, KineticSim.MechanismRig.WRIST}) {
            assertNotNull(d, sim.hubOfDevice(d));
        }
        assertEquals("Expansion Hub 3", sim.hubOfDevice(KineticSim.MechanismRig.ARM));
        int n = 0;
        for (DeviceInfo d : sim.profileDevices()) if (d.name.equals(KineticSim.MechanismRig.LIFT_DOWN)) n++;
        assertEquals(1, n);
    }

    @Test
    public void aDragTheRigCannotDoSaysWhy() {
        KineticSim.MechanismRig rig = rig();
        expectRefusal(rig, "Turret", 3, "No simulated mechanism named Turret to drag");
        expectRefusal(rig, "Lift", Double.NaN, "simDrag needs a number");
        expectRefusal(rig, " ", 3, "simDrag needs a group");
        Map<String, Object> held = rig.drag("Arm", 20, false);
        assertEquals(Boolean.TRUE, held.get("held"));
        assertEquals(Boolean.FALSE, rig.drag("Arm", 0, true).get("held"));
    }

    private static void expectRefusal(KineticSim.MechanismRig rig, String group, double value, String start) {
        try {
            rig.drag(group, value, false);
            fail("expected a refusal for " + group);
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().startsWith(start));
        }
    }
}
