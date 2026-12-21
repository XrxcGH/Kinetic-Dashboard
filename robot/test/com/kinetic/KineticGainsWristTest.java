package com.kinetic;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** KineticGains.gravityAngleOffset: a wrist on an arm feels gravity at the sum of its own angle and the arm's. */
public class KineticGainsWristTest {
    private static final double EPS = 1e-12;
    private static final double DEG = 180 / Math.PI;

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        KineticTestSupport.reset();
    }

    /** A wrist in degrees, horizontal at a reading of 90, with only kG = 2 V. */
    private static KineticGains wrist() {
        return new KineticGains().feedforward(0, 0, 0, 2).gravity(KineticGains.Gravity.COSINE).cosineZero(90, DEG);
    }

    @Test
    public void zeroOffsetMatchesTheOutputWithoutIt() {
        KineticGains plain = new KineticGains().pid(0.04, 0, 0.001).feedforward(0.18, 0.021, 0.0009, 0.95)
                .gravity(KineticGains.Gravity.COSINE).cosineZero(90, DEG);
        KineticGains zero = plain.copy().gravityAngleOffset(1).gravityAngleOffset(0);
        for (int i = -20; i <= 20; i++) {
            double pos = 90 + i * 13.7, v = i * 3.1, a = i * 0.7, e = -i * 0.4;
            // bit-identical to the term before the offset existed: kG·cos((position − horizontal) / unitsPerRadian)
            double before = 0.95 * Math.cos((pos - 90) / DEG);
            assertEquals(before, plain.gravityVolts(pos), 0);
            assertEquals(before, zero.gravityVolts(pos), 0);
            assertEquals(plain.feedforwardVolts(pos, v, a, e), zero.feedforwardVolts(pos, v, a, e), 0);
        }
        // the default is 0 too
        assertEquals(0.95 * Math.cos(Math.toRadians(30)), plain.gravityVolts(120), EPS);
    }

    @Test
    public void offsetAddsToTheMeasuredAngle() {
        KineticGains g = wrist();
        assertSame(g, g.gravityAngleOffset(Math.PI / 2));
        // wrist horizontal, arm straight up: the wrist points straight up, so no gravity
        assertEquals(0, g.gravityVolts(90), EPS);
        // wrist 30° up on an arm 90° up: cos(120°) = -0.5
        assertEquals(-1, g.gravityVolts(120), EPS);
        g.gravityAngleOffset(-Math.PI / 2);
        assertEquals(0, g.gravityVolts(90), EPS);
        // wrist 30° up on an arm 90° down: cos(-60°) = 0.5
        assertEquals(1, g.gravityVolts(120), EPS);
        // the arm 30° up and the wrist 30° down cancel: full kG
        g.gravityAngleOffset(Math.toRadians(30));
        assertEquals(2, g.gravityVolts(60), EPS);
        // per loop: the last value wins, and 0 restores kG·cos θ
        g.gravityAngleOffset(0);
        assertEquals(2 * Math.cos(Math.toRadians(30)), g.gravityVolts(120), EPS);
        // it reaches feedforwardVolts too
        g.gravityAngleOffset(Math.PI);
        assertEquals(-2, g.feedforwardVolts(90, 0, 0, 0), EPS);
    }

    @Test
    public void offsetWorksInAnyPositionUnit() {
        // revolutions: horizontal at 0, one radian is 1 / (2π) rev; a quarter turn plus a quarter-turn offset points down
        KineticGains g = new KineticGains().feedforward(0, 0, 0, 1).gravity(KineticGains.Gravity.COSINE)
                .cosineZero(0, 1 / (2 * Math.PI)).gravityAngleOffset(Math.PI / 2);
        assertEquals(-1, g.gravityVolts(0.25), EPS);
    }

    @Test
    public void nonFiniteOffsetCountsAsZero() {
        KineticGains g = wrist().gravityAngleOffset(Math.PI / 2);
        g.gravityAngleOffset(Double.NaN);
        assertEquals(2, g.gravityVolts(90), EPS);
        g.gravityAngleOffset(Math.PI / 2).gravityAngleOffset(Double.POSITIVE_INFINITY);
        assertEquals(2, g.gravityVolts(90), EPS);
        g.gravityAngleOffset(Math.PI / 2).gravityAngleOffset(Double.NEGATIVE_INFINITY);
        assertEquals(2, g.gravityVolts(90), EPS);
    }

    @Test
    public void staticNoneAndNoCosineZeroIgnoreIt() {
        KineticGains lift = new KineticGains().feedforward(0, 0, 0, 0.8).gravity(KineticGains.Gravity.STATIC)
                .gravityAngleOffset(Math.PI / 2);
        assertEquals(0.8, lift.gravityVolts(12), EPS);
        assertEquals(0.8, lift.feedforwardVolts(12, 0, 0, 0), EPS);
        KineticGains none = new KineticGains().feedforward(0, 0, 0, 0.8).gravityAngleOffset(Math.PI / 2);
        assertEquals(0, none.gravityVolts(12), EPS);
        assertEquals(0, none.feedforwardVolts(12, 0, 0, 0), EPS);
        // STATIC set with cosineZero still ignores it
        lift.cosineZero(90, DEG);
        assertEquals(0.8, lift.gravityVolts(90), EPS);
        // COSINE without cosineZero adds kG at every angle, offset or not
        KineticGains bare = new KineticGains().feedforward(0, 0, 0, 0.8).gravity(KineticGains.Gravity.COSINE)
                .gravityAngleOffset(Math.PI);
        assertEquals(0.8, bare.gravityVolts(45), EPS);
    }

    @Test
    public void worstGravityIgnoresTheOffset() {
        KineticGains g = wrist();
        double before = g.worstGravityVolts(90, 120);
        g.gravityAngleOffset(Math.PI / 2);
        assertEquals(before, g.worstGravityVolts(90, 120), 0);
    }

    @Test
    public void copyKeepsTheOffset() {
        KineticGains c = wrist().gravityAngleOffset(Math.PI / 2).copy();
        assertEquals(0, c.gravityVolts(90), EPS);
    }

    @Test
    public void mechanismControlUsesTheOffset() {
        // an arm in degrees with only kG; holding at its goal, the output is the gravity term alone
        KineticMechanismControl arm = new KineticMechanismControl("WristArm", KineticMechanismControl.Type.ARM)
                .units("deg").ticksPerUnit(1);
        arm.gains().feedforward(0, 0, 0, 3).gravity(KineticGains.Gravity.COSINE).cosineZero(90, DEG);
        arm.goTo(90);
        arm.update(90, 0, 12, 0.02);
        assertEquals(3 / 12.0, arm.power(), 1e-9);
        arm.gains().gravityAngleOffset(Math.PI / 3); // cos(60°) = 0.5
        arm.update(90, 0, 12, 0.02);
        assertEquals(1.5 / 12.0, arm.power(), 1e-9);
        arm.gains().gravityAngleOffset(-Math.PI / 2);
        arm.update(90, 0, 12, 0.02);
        assertEquals(0, arm.power(), 1e-9);
    }

    @Test
    public void settingTheOffsetEveryLoopAllocatesNothing() {
        final com.sun.management.ThreadMXBean bean = KineticMechanismControlTest.allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final KineticGains g = wrist();
        final int[] n = {0};
        final double[] sink = {0};
        Kinetic.competitionMode(true);
        long used;
        try {
            used = KineticMechanismControlTest.allocated(bean, new Runnable() {
                @Override
                public void run() {
                    int i = n[0]++;
                    g.gravityAngleOffset((i % 360) * 0.017);
                    sink[0] += g.feedforwardVolts(60 + i % 90, 10, 0, 0.5);
                }
            }, 100000);
        } finally {
            Kinetic.competitionMode(false);
        }
        assertTrue("100,000 offset updates allocated " + used + " bytes", used < 1024);
        assertTrue(!Double.isNaN(sink[0]));
    }
}
