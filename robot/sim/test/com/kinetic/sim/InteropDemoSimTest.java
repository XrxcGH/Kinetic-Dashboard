// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.interop.InteropDemo;

import org.junit.After;
import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * {@code --interop-demo} in {@link KineticSim} (plan item 10 S2): off by default; off, the OpMode list has no
 * {@code autoTransition} and a step never runs the demo parts (so {@link LegacyTopicsTest}'s topics stay as they are);
 * on, one demo Autonomous names its TeleOp and each step runs the parts on the simulator clock.
 */
public class InteropDemoSimTest {
    private static KineticSim newDemo(boolean interopDemo) {
        KineticSim s = new KineticSim();
        s.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.interopDemo = interopDemo;
        s.setUpRoleTopics();
        s.simHubs.readToggles();
        return s;
    }

    private static Topic topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull("topic " + name, t);
        return t;
    }

    @After
    public void tearDown() {
        InteropDemo.stop(); // the parts are static: leave none running for the test classes after this one
    }

    @Test
    public void theFlagIsOffByDefault() {
        assertFalse(new KineticSim().interopDemo);
    }

    @Test
    public void withoutTheFlagNoOpModeHasAnAutoTransition() {
        List<OpModeInfo> l = new KineticSim().opModeList();
        assertEquals(KineticSim.OPMODES.length, l.size());
        for (int i = 0; i < l.size(); i++) {
            assertTrue("the same entries as before", l.get(i) == KineticSim.OPMODES[i]);
            assertNull(l.get(i).name, l.get(i).autoTransition);
        }
    }

    @Test
    public void withTheFlagOneDemoAutonomousNamesItsTeleOp() {
        KineticSim s = new KineticSim();
        s.interopDemo = true;
        List<OpModeInfo> l = s.opModeList();
        assertEquals(KineticSim.OPMODES.length, l.size());
        int withTransition = 0;
        for (OpModeInfo o : l) {
            if (o.autoTransition == null) continue;
            withTransition++;
            assertEquals(InteropDemo.AUTO, o.name);
            assertEquals("AUTONOMOUS", o.flavor);
            assertEquals(InteropDemo.THEN_TELEOP, o.autoTransition);
        }
        assertEquals(1, withTransition);
        // the TeleOp it names is in the list
        boolean found = false;
        for (OpModeInfo o : l) found |= InteropDemo.THEN_TELEOP.equals(o.name) && "TELEOP".equals(o.flavor);
        assertTrue(found);
    }

    @Test
    public void onlyAFlaggedSimulatorStepsTheDemoParts() {
        InteropDemo.start();
        assertTrue(InteropDemo.running().contains("DemoPacket"));
        InteropDemo.loop(1.0);
        Object x0 = topic("Dash/x").value();

        KineticSim off = newDemo(false);
        for (int tick = 0; tick < 25; tick++) off.step(tick);
        assertEquals("a step without the flag runs no part", x0, topic("Dash/x").value());

        KineticSim on = newDemo(true);
        for (int tick = 0; tick < 25; tick++) on.step(tick);
        assertNotEquals("a flagged step runs the parts on the simulator clock", x0, topic("Dash/x").value());
        assertEquals(1.0, (Double) topic("Dash/lap").value(), 0);
        Topic overlay = topic("Field/Dash/Overlay");
        assertEquals("field", overlay.kind());
    }
}
