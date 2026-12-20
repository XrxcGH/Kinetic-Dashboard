// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadState;

import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's gamepad source (SimGamepads). Not picked up by robot/test/run-tests.ps1 (it does not compile the sim);
 * compile it with the library, robot/sim/src, and JUnit 4, then run org.junit.runner.JUnitCore com.kinetic.sim.SimGamepadsTest.
 */
public class SimGamepadsTest {
    private static final class FakePads implements SimGamepads.Pads {
        GamepadState p1, p2;

        @Override
        public GamepadState pad(int slot) {
            return slot == 1 ? p1 : p2;
        }
    }

    private static double[] buf() {
        return GamepadSnapshot.create();
    }

    @Test
    public void neutralPadIsAssignedXbox() {
        SimGamepads g = new SimGamepads(new FakePads());
        for (int slot = 1; slot <= 2; slot++) {
            double[] out = buf();
            assertEquals(SimGamepads.TYPE, g.sampleAt(slot, out, 1000));
            double[] want = buf();
            want[GamepadSnapshot.FLAGS_INDEX] = GamepadSnapshot.FLAG_ASSIGNED;
            assertArrayEquals(want, out, 0);
        }
        assertNull(g.sampleAt(3, buf(), 0));
    }

    @Test
    public void injectedStateWinsOverDemo() {
        FakePads pads = new FakePads();
        GamepadState s = new GamepadState();
        s.left_stick_y = -0.5f;
        s.right_trigger = 0.25f;
        s.a = true;
        s.left_bumper = true;
        s.right_stick_button = true;
        pads.p1 = s;
        SimGamepads g = new SimGamepads(pads);
        g.setDemo(true, 0);
        double[] out = buf();
        assertEquals("XBOX_360", g.sampleAt(1, out, 5000));
        assertEquals(-0.5, out[GamepadSnapshot.LEFT_STICK_Y], 0);
        assertEquals(0.25, out[GamepadSnapshot.RIGHT_TRIGGER], 0);
        assertEquals(GamepadSnapshot.BIT_A | GamepadSnapshot.BIT_LEFT_BUMPER | GamepadSnapshot.BIT_RIGHT_STICK_BUTTON,
                GamepadSnapshot.buttons(out));
        // the core adds the injected flag itself
        assertEquals(GamepadSnapshot.FLAG_ASSIGNED, GamepadSnapshot.flags(out));
    }

    @Test
    public void demoSlot1WalksEveryDigitalControl() {
        SimGamepads g = new SimGamepads(new FakePads());
        g.setDemo(true, 10_000);
        Set<Integer> seen = new HashSet<Integer>();
        for (int i = 0; i < SimGamepads.DIGITAL_BITS.length; i++) {
            double[] out = buf();
            g.sampleAt(1, out, 10_000 + i * SimGamepads.DEMO_STEP_MS + 10);
            int b = GamepadSnapshot.buttons(out);
            assertEquals("one button at a time", 1, Integer.bitCount(b));
            seen.add(b);
            assertTrue(GamepadSnapshot.isValid(out));
        }
        assertEquals(15, seen.size());
        // the walk starts again from the first button
        double[] again = buf();
        g.sampleAt(1, again, 10_000 + 15 * SimGamepads.DEMO_STEP_MS + 10);
        assertEquals(GamepadSnapshot.BIT_A, GamepadSnapshot.buttons(again));
    }

    @Test
    public void demoSticksStayOnTheEdgeAndTriggersRamp() {
        SimGamepads g = new SimGamepads(new FakePads());
        g.setDemo(true, 0);
        double minT = 1, maxT = 0;
        for (long t = 0; t < SimGamepads.TRIGGER_RAMP_MS; t += 40) {
            double[] out = buf();
            g.sampleAt(1, out, t);
            double l = Math.hypot(out[GamepadSnapshot.LEFT_STICK_X], out[GamepadSnapshot.LEFT_STICK_Y]);
            double r = Math.hypot(out[GamepadSnapshot.RIGHT_STICK_X], out[GamepadSnapshot.RIGHT_STICK_Y]);
            assertEquals(1, l, 0.002);
            assertEquals(1, r, 0.002);
            for (int k : new int[]{GamepadSnapshot.LEFT_TRIGGER, GamepadSnapshot.RIGHT_TRIGGER}) {
                assertTrue(out[k] >= 0 && out[k] <= 1);
                minT = Math.min(minT, out[k]);
                maxT = Math.max(maxT, out[k]);
            }
        }
        assertTrue(minT < 0.05);
        assertTrue(maxT > 0.95);
    }

    @Test
    public void demoSlot2PressesFaceButtonsInTurn() {
        SimGamepads g = new SimGamepads(new FakePads());
        g.setDemo(true, 0);
        int[] want = {GamepadSnapshot.BIT_A, GamepadSnapshot.BIT_B, GamepadSnapshot.BIT_X, GamepadSnapshot.BIT_Y,
                GamepadSnapshot.BIT_A};
        for (int i = 0; i < want.length; i++) {
            double[] out = buf();
            g.sampleAt(2, out, i * SimGamepads.DEMO_STEP_MS + 1);
            assertEquals(want[i], GamepadSnapshot.buttons(out));
            assertEquals(0, out[GamepadSnapshot.LEFT_STICK_X], 0);
            assertEquals(0, out[GamepadSnapshot.RIGHT_TRIGGER], 0);
        }
    }

    @Test
    public void demoOffGoesBackToNeutralAndRestartsOnNextOn() {
        SimGamepads g = new SimGamepads(new FakePads());
        g.setDemo(true, 0);
        double[] on = buf();
        g.sampleAt(1, on, 2 * SimGamepads.DEMO_STEP_MS + 1);
        assertEquals(GamepadSnapshot.BIT_X, GamepadSnapshot.buttons(on));
        g.setDemo(false, 1000);
        assertFalse(g.demo());
        double[] off = buf();
        g.sampleAt(1, off, 1001);
        double[] neutral = buf();
        neutral[GamepadSnapshot.FLAGS_INDEX] = GamepadSnapshot.FLAG_ASSIGNED;
        assertTrue(Arrays.equals(neutral, off));
        g.setDemo(true, 50_000);
        double[] restarted = buf();
        g.sampleAt(1, restarted, 50_001);
        assertEquals(GamepadSnapshot.BIT_A, GamepadSnapshot.buttons(restarted));
        // a repeated "on" (the toggle read every step) does not restart the walk
        g.setDemo(true, 50_000 + 2 * SimGamepads.DEMO_STEP_MS - 1);
        double[] still = buf();
        g.sampleAt(1, still, 50_000 + 2 * SimGamepads.DEMO_STEP_MS + 1);
        assertEquals(GamepadSnapshot.BIT_X, GamepadSnapshot.buttons(still));
    }

    @Test
    public void triangleRamps() {
        assertEquals(0, SimGamepads.triangle(0), 1e-9);
        assertEquals(0.5, SimGamepads.triangle(0.25), 1e-9);
        assertEquals(1, SimGamepads.triangle(0.5), 1e-9);
        assertEquals(0.5, SimGamepads.triangle(1.75), 1e-9);
    }
}
