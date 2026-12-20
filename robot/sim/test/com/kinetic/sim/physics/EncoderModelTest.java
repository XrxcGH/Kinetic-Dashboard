// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** EncoderModel: whole counts, the 50 ms hub velocity window, the 20 counts/s step, and the 16-bit wrap. */
public class EncoderModelTest {
    private static final double TWO_PI = 2 * Math.PI;

    /** Spins at {@code cps} counts/s for {@code seconds}, sampled every {@code step} s; returns the encoder. */
    private static EncoderModel spin(EncoderModel e, double cps, double seconds, double step) {
        double radPerS = cps / e.countsPerRev() * TWO_PI;
        int n = (int) Math.round(seconds / step);
        for (int i = 0; i <= n; i++) {
            double t = i * step;
            e.update(t, radPerS * t);
        }
        return e;
    }

    @Test
    public void countsAreWholeAndFloor() {
        EncoderModel e = new EncoderModel(28);
        assertEquals(0, e.countsAt(0));
        assertEquals(0, e.countsAt(TWO_PI / 28 * 0.999));
        assertEquals(1, e.countsAt(TWO_PI / 28 * 1.001));
        assertEquals(-1, e.countsAt(-TWO_PI / 28 * 0.5));
        assertEquals(28, e.countsAt(TWO_PI + 1e-9));
    }

    @Test
    public void velocityIsTheCountChangeOverTheWindowInStepsOf20() {
        EncoderModel e = spin(new EncoderModel(537.7), 1000, 1.0, 0.001);
        // 1000 counts/s over 50 ms = 50 counts: exactly 1000 counts/s, a multiple of 20
        assertEquals(1000, e.hubVelocity(), 20);
        assertEquals(0, e.hubVelocity() % 20, 0);
        EncoderModel slow = spin(new EncoderModel(537.7), 30, 1.0, 0.001);
        // 30 counts/s is 1.5 counts per window: the hub reads 20 or 40, never 30
        double v = slow.hubVelocity();
        assertTrue("got " + v, v == 20 || v == 40);
    }

    @Test
    public void aStepIsSeenOnlyAfterTheWholeWindow() {
        EncoderModel e = new EncoderModel(100);
        for (int i = 0; i <= 100; i++) e.update(i * 0.001, 0); // still for 100 ms
        double rad = TWO_PI / 100 * 10.5; // jumps 10 counts at t = 0.101
        for (int i = 101; i <= 125; i++) e.update(i * 0.001, rad);
        assertEquals(200, e.hubVelocity(), 0); // 10 counts / 0.05 s
        for (int i = 126; i <= 200; i++) e.update(i * 0.001, rad);
        assertEquals(0, e.hubVelocity(), 0); // the jump left the window
    }

    @Test
    public void velocityWrapsAsASigned16BitValue() {
        assertEquals(-32768, EncoderModel.wrap(32768, 16), 0);
        assertEquals(32767, EncoderModel.wrap(32767, 16), 0);
        assertEquals(-25536, EncoderModel.wrap(40000, 16), 0);
        assertEquals(25536, EncoderModel.wrap(-40000, 16), 0);
        assertEquals(40000, EncoderModel.wrap(40000, 0), 0);
        EncoderModel fast = spin(new EncoderModel(28), 40000, 0.2, 0.001);
        assertEquals(40000 - 65536, fast.hubVelocity(), 20);
        assertEquals(40000, fast.windowVelocity(), 20);
    }

    @Test
    public void parametersCanBeSwept() {
        EncoderModel e = spin(new EncoderModel(100, 0.1, 0, 0), 37, 1.0, 0.001);
        // 100 ms window, no quantum: 3.7 counts per window -> 30 or 40 counts/s, unrounded
        double v = e.hubVelocity();
        assertTrue("got " + v, v == 30 || v == 40);
        assertEquals(40, EncoderModel.quantize(47, 20), 0);
        assertEquals(60, EncoderModel.quantize(51, 20), 0);
        assertEquals(47, EncoderModel.quantize(47, 0), 0);
    }

    @Test
    public void sparseLoopSamplesUseTheNearestOlderSample() {
        // sampled only every 20 ms: the reference is the sample at or before now - 50 ms (t - 60 ms)
        EncoderModel e = new EncoderModel(100);
        double cps = 500;
        for (int i = 0; i <= 20; i++) {
            double t = i * 0.02;
            e.update(t, cps / 100 * TWO_PI * t);
        }
        // 60 ms of motion (30 counts) divided by the 50 ms window: the hub's over-read with a slow loop
        assertEquals(600, e.hubVelocity(), 20);
    }

    @Test
    public void positionResetsAndTimeCannotGoBack() {
        EncoderModel e = new EncoderModel(100);
        e.update(0, TWO_PI * 2.005);
        assertEquals(200, e.position());
        e.reset();
        assertEquals(0, e.position());
        e.update(0.01, TWO_PI * 3.005);
        assertEquals(100, e.position());
        try {
            e.update(0.005, 0);
            fail("expected a refusal");
        } catch (IllegalArgumentException ex) {
            assertTrue(ex.getMessage().contains("back in time"));
        }
    }

    @Test
    public void manySamplesInOneWindowGrowTheBuffer() {
        EncoderModel e = spin(new EncoderModel(1000), 2000, 0.2, 0.0001); // 500 samples per window
        assertEquals(2000, e.hubVelocity(), 20);
    }

    @Test
    public void validationGivesPlainReasons() {
        try {
            new EncoderModel(0);
            fail();
        } catch (IllegalArgumentException ex) {
            assertTrue(ex.getMessage().contains("counts per revolution"));
        }
        try {
            new EncoderModel(28, 0, 20, 16);
            fail();
        } catch (IllegalArgumentException ex) {
            assertTrue(ex.getMessage().contains("window"));
        }
    }

    @Test
    public void accumulatedSubstepTimesDoNotLengthenTheWindow() {
        // t += h drifts by rounding (FixtureGen and the plants step this way): the velocity must not read one substep
        // long. 20000 counts/s keeps the whole-count error at 0.1% so a 2% over-read would show.
        double cps = 20000, cpr = 2000;
        EncoderModel e = new EncoderModel(cpr, EncoderModel.DEFAULT_WINDOW_S, 0, 0);
        double radPerS = cps / cpr * TWO_PI;
        double t = 0, h = 0.001;
        e.update(0, 0);
        double worst = 0;
        for (int i = 0; i < 3000; i++) {
            t += h;
            e.update(t, radPerS * t);
            if (t > 0.1) worst = Math.max(worst, Math.abs(e.windowVelocity() / cps - 1));
        }
        assertTrue("window velocity off by " + worst * 100 + "%", worst < 0.002);
        // the same with 0.1 ms and 5 ms substeps (loop-rate sampling)
        for (double step : new double[]{0.0001, 0.005}) {
            EncoderModel f = new EncoderModel(cpr, EncoderModel.DEFAULT_WINDOW_S, 0, 0);
            double tt = 0;
            f.update(0, 0);
            for (int i = 0; i < Math.round(1.0 / step); i++) {
                tt += step;
                f.update(tt, radPerS * tt);
            }
            assertEquals(cps, f.windowVelocity(), cps * 0.002);
        }
    }
}
