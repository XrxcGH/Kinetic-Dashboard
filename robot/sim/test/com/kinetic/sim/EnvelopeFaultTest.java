// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.auto.KineticProject;
import com.kinetic.auto.KineticRobotConfig;

import org.junit.After;
import org.junit.Test;

import java.io.File;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The expansion envelope demo (plan item 10 S56, PRACTICE-MATCH-SPEC §4.14): the mechanisms profile's lift keeps its
 * normal upper hard stop below the 29 in expansion height, {@code --fault envelope} moves it past 29 in, only then can
 * the lift travel past 29 in, an unknown fault name is ignored, and the simulator's example project parses with its
 * envelope block (a typed lift and arm that stay inside the box). Run after {@link LegacyTopicsTest} (it publishes the
 * Lift and Arm topics).
 */
public class EnvelopeFaultTest {
    static final double DT = 0.02;
    /** The expansion height (R105 in the shipped pack), in inches. */
    static final double HEIGHT_LIMIT_IN = 29;
    static final String PROJECT = "robot/sim/assets/kinetic/kinetic.project.json";

    @After
    public void clearFault() {
        KineticSim.HandLift.envelopeFault = false;
    }

    static KineticSim.MechanismRig rig() {
        return new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
    }

    /** Drives both lift motors at full power up (the Device Tester's path) for {@code seconds}; returns the height. */
    static double driveUpIn(KineticSim.MechanismRig rig, double seconds) {
        rig.setUpTopics();
        rig.teamInit();
        Map<String, double[]> powers = new java.util.HashMap<String, double[]>();
        powers.put(KineticSim.MechanismRig.LIFT_LEFT, new double[]{1});
        powers.put(KineticSim.MechanismRig.LIFT_RIGHT, new double[]{1});
        double top = 0;
        for (double t = 0; t < seconds; t += DT) {
            rig.step(DT, powers, false, false, Double.NaN, Double.NaN, 0.5);
            top = Math.max(top, rig.lift.heightM() / KineticSim.MechanismRig.IN);
        }
        return top;
    }

    @Test
    public void theNormalUpperHardStopIsBelowTheExpansionHeight() {
        KineticSim.MechanismRig rig = rig();
        double normal = KineticSim.MechanismRig.LIFT_TRAVEL_M / KineticSim.MechanismRig.IN;
        assertEquals(normal, rig.lift.upperStopIn(), 1e-9);
        assertTrue("normal stop " + normal, normal < HEIGHT_LIMIT_IN);
        assertFalse("no fault: nothing moves", KineticSim.HandLift.applyFault(rig));
        assertEquals(normal, rig.lift.upperStopIn(), 1e-9);
    }

    @Test
    public void theFaultRaisesTheUpperHardStopPastTheExpansionHeight() {
        KineticSim.MechanismRig rig = rig();
        double lower = rig.lift.lowerStop();
        assertTrue(KineticSim.HandLift.readFault(KineticSim.HandLift.FAULT_ENVELOPE));
        assertTrue(KineticSim.HandLift.envelopeFault);
        assertTrue(KineticSim.HandLift.applyFault(rig));
        assertEquals(KineticSim.HandLift.ENVELOPE_FAULT_TOP_IN, rig.lift.upperStopIn(), 1e-9);
        assertTrue(rig.lift.upperStopIn() > HEIGHT_LIMIT_IN);
        assertEquals("the bottom stop stays", lower, rig.lift.lowerStop(), 0);
        // without the mechanisms profile there is no lift: one line, nothing else
        assertFalse(KineticSim.HandLift.applyFault(null));
    }

    @Test
    public void theLiftTravelsPastTheExpansionHeightOnlyWithTheFault() {
        double normal = driveUpIn(rig(), 4);
        assertTrue("normal run " + normal, normal < HEIGHT_LIMIT_IN);
        assertEquals("the lift reaches its normal stop", KineticSim.MechanismRig.LIFT_TRAVEL_M
                / KineticSim.MechanismRig.IN, normal, 0.5);

        KineticSim.HandLift.readFault("envelope");
        KineticSim.MechanismRig faulted = rig();
        assertTrue(KineticSim.HandLift.applyFault(faulted));
        double top = driveUpIn(faulted, 4);
        assertTrue("fault run " + top, top > HEIGHT_LIMIT_IN);
        assertTrue("and no higher than the raised stop: " + top,
                top <= KineticSim.HandLift.ENVELOPE_FAULT_TOP_IN + 1e-6);
    }

    @Test
    public void anUnknownFaultNameIsIgnored() {
        assertFalse(KineticSim.HandLift.readFault("brownout"));
        assertFalse(KineticSim.HandLift.readFault(""));
        assertFalse(KineticSim.HandLift.readFault(null));
        assertFalse(KineticSim.HandLift.envelopeFault);
        KineticSim.MechanismRig rig = rig();
        assertFalse(KineticSim.HandLift.applyFault(rig));
        assertEquals(KineticSim.MechanismRig.LIFT_TRAVEL_M / KineticSim.MechanismRig.IN, rig.lift.upperStopIn(), 1e-9);
        // the name is read without case or spaces
        assertTrue(KineticSim.HandLift.readFault(" Envelope "));
    }

    @Test
    public void theDemoProjectParsesWithItsEnvelope() throws Exception {
        File file = project();
        assertNotNull("not found above the test classes: " + PROJECT, file);
        String text = new String(Files.readAllBytes(file.toPath()), Charset.forName("UTF-8"));
        List<String> warnings = new ArrayList<String>();
        KineticProject p = KineticProject.parse(text, warnings);
        assertEquals(Collections.<String>emptyList(), warnings);
        KineticRobotConfig r = p.robot;
        // Java keeps the envelope as a robot extra (the app's model.ts reads it), the last robot key
        assertEquals("[envelope]", r.extras.keySet().toString());
        Map<?, ?> env = (Map<?, ?>) r.extras.get("envelope");
        assertEquals("[longAxis, heightIn, extensions]", env.keySet().toString());
        assertEquals("length", env.get("longAxis"));
        double heightIn = num(env.get("heightIn"));
        assertTrue(heightIn > 0 && heightIn <= HEIGHT_LIMIT_IN);
        List<?> ext = (List<?>) env.get("extensions");
        assertEquals(2, ext.size());
        Map<?, ?> lift = (Map<?, ?>) ext.get(0);
        Map<?, ?> arm = (Map<?, ?>) ext.get(1);
        assertEquals("[name, side, mechanicalMaxIn]", lift.keySet().toString());
        assertEquals("[name, side, mechanicalMaxIn]", arm.keySet().toString());
        assertEquals("Lift", lift.get("name"));
        assertEquals("up", lift.get("side"));
        assertEquals("Arm", arm.get("name"));
        assertEquals("front", arm.get("side"));
        // typed reach, no mechanism key: the project's mechanisms are only the shooter and the intake
        List<String> names = new ArrayList<String>();
        for (KineticRobotConfig.Mechanism m : r.mechanisms) names.add(m.name);
        assertEquals("[shooter, intake]", names.toString());
        // the normal run stays inside 18 x 24 x 29 (the 24 along the length): the lift's typed reach is at or above its
        // normal stop and below the limit, and the fault's stop is past it
        double liftIn = num(lift.get("mechanicalMaxIn"));
        assertTrue(liftIn <= HEIGHT_LIMIT_IN);
        assertTrue(liftIn >= KineticSim.MechanismRig.LIFT_TRAVEL_M / KineticSim.MechanismRig.IN);
        assertTrue(KineticSim.HandLift.ENVELOPE_FAULT_TOP_IN > HEIGHT_LIMIT_IN);
        double bumpers = 2 * r.bumperIn;
        assertTrue(r.lengthIn + bumpers + num(arm.get("mechanicalMaxIn")) <= 24);
        assertTrue(r.widthIn + bumpers <= 18);
    }

    static double num(Object v) {
        return ((Number) v).doubleValue();
    }

    /** The example project, found above the compiled test classes (the repo root). */
    static File project() throws Exception {
        File classes = new File(EnvelopeFaultTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        for (File d = classes.getAbsoluteFile(); d != null; d = d.getParentFile()) {
            File f = new File(d, PROJECT);
            if (f.isFile()) return f;
        }
        return null;
    }
}
