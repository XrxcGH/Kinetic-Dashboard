package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import static com.kinetic.KineticTestSupport.core;
import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** KineticGains: feedforward math, gravity, achievable limits, and live topics (Kinetic.gains, poll). */
public class KineticGainsTest {
    private static final double EPS = 1e-12;

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        KineticTestSupport.reset();
    }

    @Test
    public void defaultsAndSetters() {
        KineticGains g = new KineticGains();
        assertEquals(0, g.kP(), 0);
        assertEquals(KineticGains.Gravity.NONE, g.gravity());
        assertEquals(KineticGains.StaticSign.VELOCITY, g.staticSign());
        g.set(1, 2, 3, 4, 5, 6, 7);
        assertEquals(1, g.kP(), 0);
        assertEquals(2, g.kI(), 0);
        assertEquals(3, g.kD(), 0);
        assertEquals(4, g.kS(), 0);
        assertEquals(5, g.kV(), 0);
        assertEquals(6, g.kA(), 0);
        assertEquals(7, g.kG(), 0);
        g.pid(0.1, Double.NaN, 0.3).feedforward(0.4, Double.POSITIVE_INFINITY, 0.6, 0.7);
        assertEquals(0.1, g.kP(), 0);
        assertEquals("NaN keeps the last value", 2, g.kI(), 0);
        assertEquals(5, g.kV(), 0);
        assertEquals(0.7, g.kG(), 0);
        assertEquals(KineticGains.Gravity.NONE, g.gravity(null).gravity());
    }

    @Test
    public void feedforwardMath() {
        KineticGains g = new KineticGains().feedforward(0.2, 0.01, 0.002, 0);
        assertEquals(0.2 + 0.01 * 50 + 0.002 * 100, g.feedforwardVolts(0, 50, 100, 0), EPS);
        assertEquals(-0.2 - 0.01 * 50, g.feedforwardVolts(0, -50, 0, 5), EPS); // kS follows the velocity sign
        assertEquals("no kS at rest", 0, g.feedforwardVolts(0, 0, 0, 5), EPS);
        g.staticDeadband(1);
        assertEquals(0.01 * 0.5, g.feedforwardVolts(0, 0.5, 0, 0), EPS);
        g.staticSign(KineticGains.StaticSign.ERROR).staticDeadband(0.1);
        assertEquals("kS follows the error sign", -0.2, g.feedforwardVolts(0, 0, 0, -3), EPS);
        assertEquals("inside the error deadband", 0, g.feedforwardVolts(0, 0, 0, 0.05), EPS);
        // static gravity is constant
        g.feedforward(0, 0, 0, 0.9).gravity(KineticGains.Gravity.STATIC);
        assertEquals(0.9, g.feedforwardVolts(-100, 0, 0, 0), EPS);
        assertEquals(0.9, g.feedforwardVolts(100, 0, 0, 0), EPS);
    }

    @Test
    public void cosineGravityUsesTheMeasuredAngle() {
        KineticGains g = new KineticGains().feedforward(0, 0, 0, 1).gravity(KineticGains.Gravity.COSINE);
        assertEquals("before cosineZero: kG at every angle", 1, g.feedforwardVolts(37, 0, 0, 0), EPS);
        g.cosineZero(90, 180 / Math.PI); // degrees, horizontal at 90
        assertEquals(1, g.feedforwardVolts(90, 0, 0, 0), EPS);
        assertEquals(0, g.feedforwardVolts(0, 0, 0, 0), 1e-12);
        assertEquals(0.5, g.feedforwardVolts(150, 0, 0, 0), 1e-12);
        assertEquals(-1, g.feedforwardVolts(270, 0, 0, 0), 1e-12);
        // the reference velocity and error do not move the gravity term
        assertEquals(0.5, g.feedforwardVolts(150, 0, 0, 40), 1e-12);
        // revolutions
        g.cosineZero(0, 1 / (2 * Math.PI));
        assertEquals(0, g.feedforwardVolts(0.25, 0, 0, 0), 1e-12);
    }

    @Test
    public void worstGravity() {
        KineticGains g = new KineticGains().feedforward(0, 0, 0, -0.8);
        assertEquals(0, g.worstGravityVolts(0, 10), 0);
        g.gravity(KineticGains.Gravity.STATIC);
        assertEquals(0.8, g.worstGravityVolts(0, 10), 0);
        g.gravity(KineticGains.Gravity.COSINE);
        assertEquals("no horizontal mark: |kG|", 0.8, g.worstGravityVolts(0, 10), 0);
        g.cosineZero(90, 180 / Math.PI);
        assertEquals("horizontal inside the range", 0.8, g.worstGravityVolts(5, 175), EPS);
        assertEquals(0.8 * Math.cos(Math.toRadians(10)), g.worstGravityVolts(100, 170), 1e-12);
        assertEquals(0.8 * Math.cos(Math.toRadians(10)), g.worstGravityVolts(170, 100), 1e-12);
        assertEquals(0.8, g.worstGravityVolts(Double.NaN, 100), 0);
    }

    @Test
    public void achievableLimitsWithGravity() {
        KineticGains g = new KineticGains().feedforward(0.2, 0.1, 0.01, 1.0);
        assertEquals((12 - 0.2 - 1.0 - 0.01 * 50) / 0.1, g.maxAchievableVelocity(12, 50, 1.0), EPS);
        assertEquals("a lift moving down passes -kG", (12 - 0.2 + 1.0) / 0.1, g.maxAchievableVelocity(12, 0, -1.0), EPS);
        assertEquals((10 - 0.2 - 1.0 - 0.1 * 20) / 0.01, g.maxAchievableAcceleration(10, 20, 1.0), 1e-9);
        KineticGains none = new KineticGains();
        assertEquals(Double.POSITIVE_INFINITY, none.maxAchievableVelocity(12, 0, 0), 0);
        assertEquals(Double.POSITIVE_INFINITY, none.maxAchievableAcceleration(12, 0, 0), 0);
    }

    @Test
    public void unboundPollIsFalse() {
        KineticGains g = new KineticGains().pid(1, 0, 0);
        assertFalse(g.poll());
        assertFalse(g.bound());
        assertNull(store().get("Nope/kP"));
    }

    @Test
    public void liveGainsTopicsAndPoll() {
        KineticGains defaults = new KineticGains().pid(0.04, 0, 0.001).feedforward(0.18, 0.021, 0.0009, 0.95);
        KineticGains g = Kinetic.gains("Arm", defaults);
        assertSame("the same object, bound", defaults, g);
        assertSame("cached per name", g, Kinetic.gains("Arm", new KineticGains()));
        String[] names = {"kP", "kI", "kD", "kS", "kV", "kA", "kG"};
        double[] values = {0.04, 0, 0.001, 0.18, 0.021, 0.0009, 0.95};
        for (int i = 0; i < names.length; i++) {
            Topic t = topic("Arm/" + names[i]);
            assertEquals("number", t.kind());
            assertTrue(t.writable());
            assertEquals("gain", t.meta().get("role"));
            assertEquals("Arm", t.meta().get("group"));
            assertEquals(names[i], t.meta().get("gain"));
            assertEquals(0.0, t.meta().get("min"));
            assertEquals(values[i], ((Double) t.value()).doubleValue(), 0);
        }
        assertEquals("V", meta("Arm/kS", "units"));
        assertEquals("V", meta("Arm/kG", "units"));
        assertFalse("nothing edited yet", g.poll());

        CoreTestAccess.set(core(), "Arm/kP", 0.06);
        assertTrue(g.poll());
        assertFalse("true once per edit", g.poll());
        assertEquals(0.06, g.kP(), 0);

        // code changes stay until the app edits that gain
        g.pid(0.06, 0.5, 0.001);
        CoreTestAccess.set(core(), "Arm/kG", 1.1);
        assertTrue(g.poll());
        assertEquals(0.5, g.kI(), 0);
        assertEquals(1.1, g.kG(), 0);
    }

    @Test
    public void alreadyBoundDefaultsAreCopied() {
        KineticGains a = Kinetic.gains("A", new KineticGains().pid(2, 0, 0));
        KineticGains b = Kinetic.gains("B", a);
        assertNotSame(a, b);
        assertEquals(2, b.kP(), 0);
        assertEquals("B", b.boundName());
        assertTrue(Kinetic.gains(null, null) != null);
    }

    @Test
    public void negativeDefaultsHaveNoRange() {
        Kinetic.gains("Neg", new KineticGains().feedforward(0, 0, 0, -0.3));
        assertNull(meta("Neg/kG", "min"));
    }

    @Test
    public void competitionModeIgnoresEditsAndPublishesNothing() {
        Kinetic.competitionMode(true);
        try {
            KineticGains g = Kinetic.gains("Comp", new KineticGains().pid(1, 0, 0).feedforward(0, 0, 0, 0.5)
                    .gravity(KineticGains.Gravity.STATIC));
            assertNull(store().get("Comp/kP"));
            assertFalse(g.poll());
            // the math still works
            assertEquals(0.5, g.feedforwardVolts(0, 0, 0, 0), 0);
        } finally {
            Kinetic.competitionMode(false);
        }
    }
}
