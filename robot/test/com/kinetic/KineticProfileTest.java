package com.kinetic;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** KineticProfile: trapezoid and triangle shapes, stepping from its own setpoint, dt clamp, and goal changes. */
public class KineticProfileTest {
    private static final double EPS = 1e-9;

    /** Steps until finished (at most maxSteps); checks the velocity and acceleration limits on every step. */
    private static int run(KineticProfile p, double dt, double vMax, double aMax, int maxSteps) {
        double lastV = p.velocity();
        for (int i = 1; i <= maxSteps; i++) {
            p.step(dt);
            assertTrue("speed within the limit at step " + i + ": " + p.velocity(), Math.abs(p.velocity()) <= vMax + 1e-6);
            assertTrue("acceleration within the limit at step " + i,
                    Math.abs(p.velocity() - lastV) <= aMax * Math.min(dt, 0.1) + 1e-6);
            lastV = p.velocity();
            if (p.finished()) return i;
        }
        return -1;
    }

    @Test
    public void trapezoidShapeAndTime() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 0).goal(10);
        assertFalse(p.finished());
        // 0.5 s up to 10 (2.5), 0.5 s cruise (5), 0.5 s down (2.5)
        assertEquals(1.5, p.timeLeft(), 1e-9);
        p.step(0.1);
        p.step(0.1);
        p.step(0.05);
        assertEquals(0.5 * 20 * 0.25 * 0.25, p.position(), EPS);
        assertEquals(5, p.velocity(), EPS);
        assertEquals(20, p.acceleration(), EPS);
        assertEquals(1.25, p.timeLeft(), 1e-9);
        int steps = run(p, 0.01, 10, 20, 1000);
        assertEquals("finishes on time", 125, steps, 1);
        assertEquals(10, p.position(), 0);
        assertEquals(0, p.velocity(), 0);
        assertEquals(0, p.timeLeft(), 0);
    }

    @Test
    public void triangleOnShortMoves() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 0).goal(1);
        assertEquals(2 * Math.sqrt(1.0 / 20), p.timeLeft(), 1e-9);
        double peak = 0;
        for (int i = 0; i < 100 && !p.finished(); i++) {
            p.step(0.005);
            peak = Math.max(peak, p.velocity());
        }
        assertTrue(p.finished());
        assertEquals(Math.sqrt(20), peak, 0.11); // never reaches the 10 cruise speed
        assertEquals(1, p.position(), 0);
    }

    @Test
    public void stepsFromItsOwnSetpoint() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 0).goal(10);
        p.step(0.1);
        p.step(0.1);
        p.step(0.1);
        // the analytic trajectory, whatever the mechanism did meanwhile (nothing measured enters step)
        assertEquals(0.5 * 20 * 0.09, p.position(), 1e-9);
        assertEquals(6, p.velocity(), 1e-9);
        // reset re-seeds from a measured state
        p.reset(0.5, 0);
        assertEquals(0.5, p.position(), 0);
        assertEquals(0, p.velocity(), 0);
    }

    @Test
    public void dtIsClampedToZeroToPointOne() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 0).goal(10);
        p.step(1.0);
        assertEquals(0.5 * 20 * 0.01, p.position(), EPS);
        double x = p.position();
        p.step(-1);
        p.step(Double.NaN);
        p.step(0);
        assertEquals(x, p.position(), 0);
    }

    @Test
    public void negativeMoves() {
        KineticProfile p = new KineticProfile(5, 10).reset(3, 0).goal(-2);
        assertTrue(run(p, 0.02, 5, 10, 1000) > 0);
        assertEquals(-2, p.position(), 0);
    }

    @Test
    public void newGoalMidMoveKeepsVelocityContinuous() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 0).goal(10);
        for (int i = 0; i < 40; i++) p.step(0.01); // 0.4 s: moving forward at 8
        assertEquals(8, p.velocity(), 1e-9);
        p.goal(0); // behind it: slows down, then comes back
        assertTrue(run(p, 0.01, 10, 20, 1000) > 0);
        assertEquals(0, p.position(), 0);
    }

    @Test
    public void passesAGoalItCannotStopFor() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 10).goal(0.5); // stopping takes 2.5
        double furthest = 0;
        int steps = 0;
        while (!p.finished() && steps++ < 1000) {
            double lastV = p.velocity();
            p.step(0.01);
            assertTrue(Math.abs(p.velocity() - lastV) <= 20 * 0.01 + 1e-6);
            furthest = Math.max(furthest, p.position());
        }
        assertTrue(p.finished());
        assertEquals(2.5, furthest, 0.05);
        assertEquals(0.5, p.position(), 0);
    }

    @Test
    public void lowerLimitsMidMoveSlowDownGradually() {
        KineticProfile p = new KineticProfile(10, 20).reset(0, 0).goal(100);
        for (int i = 0; i < 100; i++) p.step(0.01); // cruising at 10
        assertEquals(10, p.velocity(), 1e-9);
        p.constraints(4, 20);
        p.step(0.1);
        assertEquals(8, p.velocity(), 1e-9);
        assertTrue(run(p, 0.01, 10, 20, 10000) > 0);
        assertEquals(100, p.position(), 0);
    }

    @Test
    public void invalidLimits() {
        KineticProfile jump = new KineticProfile(10, 0).reset(0, 0).goal(5);
        jump.step(0.02);
        assertTrue(jump.finished());
        assertEquals(5, jump.position(), 0);
        KineticProfile noSpeedLimit = new KineticProfile(Double.NaN, 10).reset(0, 0).goal(10);
        assertEquals(2 * Math.sqrt(10.0 / 10), noSpeedLimit.timeLeft(), 1e-9); // a triangle
        new KineticProfile(10, 10).goal(Double.NaN).step(0.02); // ignored, no throw
    }

    @Test
    public void resetBeforeAnyGoalHoldsThere() {
        KineticProfile p = new KineticProfile(10, 20).reset(7, 0);
        assertTrue("no goal yet: holds where it was seeded", p.finished());
        p.step(0.02);
        assertEquals(7, p.position(), 0);
        p.goal(9).reset(3, 0); // a goal given before a reset is kept
        assertFalse(p.finished());
        assertTrue(run(p, 0.01, 10, 20, 1000) > 0);
        assertEquals(9, p.position(), 0);
    }

    @Test
    public void goalAtTheCurrentPositionIsFinished() {
        KineticProfile p = new KineticProfile(10, 20).reset(4, 0).goal(4);
        assertTrue(p.finished());
        assertEquals(0, p.timeLeft(), 0);
        p.step(0.02);
        assertEquals(4, p.position(), 0);
    }
}
