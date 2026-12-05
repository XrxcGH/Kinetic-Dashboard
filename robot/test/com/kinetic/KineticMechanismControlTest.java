package com.kinetic;

import com.kinetic.auto.KineticClock;
import com.kinetic.auto.KineticCommands;
import com.kinetic.core.CoreTestAccess;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.Map;

import static com.kinetic.KineticTestSupport.core;
import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** KineticMechanismControl: algorithm steps 1-6, limits, battery, clock, live gains, publishing, and allocation. */
public class KineticMechanismControlTest {
    private static final double EPS = 1e-9;

    /** A settable clock for the three-argument update. */
    static final class FakeClock implements KineticClock {
        double t;

        @Override
        public double nowS() {
            return t;
        }
    }

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        KineticCommands.setClock(null);
        KineticTestSupport.reset();
    }

    private static KineticMechanismControl control(String name, KineticMechanismControl.Type type) {
        return new KineticMechanismControl(name, type);
    }

    @Test
    public void cachedPerNameAndPublishesThroughTheMechanism() {
        KineticMechanismControl c = Kinetic.mechanismControl("Lift", KineticMechanismControl.Type.LIFT);
        assertSame(c, Kinetic.mechanismControl("Lift", KineticMechanismControl.Type.ARM));
        assertSame(Kinetic.mechanism("Lift"), c.mechanism());
        assertEquals("Lift", c.name());
        assertEquals(KineticMechanismControl.Type.LIFT, c.type());
    }

    @Test
    public void feedforwardAndPidVolts() {
        KineticMechanismControl c = control("Pid", KineticMechanismControl.Type.LIFT).units("in").ticksPerUnit(100);
        c.gains().set(0.5, 0, 0.01, 0.1, 0, 0, 0.8).gravity(KineticGains.Gravity.STATIC);
        c.goTo(10);
        // at 4 in (400 ticks), still, no profile: volts = kG + kP * 6 (kS: no reference velocity)
        double p = c.update(400, 0, 12, 0.02);
        assertEquals((0.8 + 0.5 * 6) / 12, p, EPS);
        assertEquals(4, c.position(), 0);
        assertEquals(10, c.setpoint(), 0);
        assertEquals(6, c.error(), 0);
        assertEquals(p * 12, c.appliedVolts(), EPS);
        assertEquals(p, c.power(), 0);
        // unprofiled D is kD * (-velocity): 200 ticks/s = 2 in/s
        c.update(404, 200, 12, 0.02);
        assertEquals((0.8 + 0.5 * 5.96 - 0.01 * 2) / 12, c.power(), EPS);
    }

    @Test
    public void limits() {
        KineticMechanismControl c = control("Lim", KineticMechanismControl.Type.LIFT).softLimits(30, 0).maxPower(0.5);
        c.goTo(50);
        assertEquals("goal clamped (swapped limits accepted)", 30, c.goal(), 0);
        c.goTo(-5);
        assertEquals(0, c.goal(), 0);
        c.gains().pid(1, 0, 0);
        c.goTo(30);
        assertEquals("clamped to maxPower", 0.5, c.update(0, 0, 12, 0.02), 0);
        c.limitForward(true);
        assertEquals("blocked forward", 0, c.update(0, 0, 12, 0.02), 0);
        c.limitForward(false).limitReverse(true).goTo(0);
        assertEquals("at the goal", 0, c.update(0, 0, 12, 0.02), 0);
        assertEquals(0, c.update(1, 0, 12, 0.02), 0);
        c.limitReverse(false);
        assertEquals(-0.5, c.update(10, 0, 12, 0.02), 0);
        // open loop stops at the soft limits
        c.power(0.3);
        assertEquals(0.3, c.update(15, 0, 12, 0.02), 0);
        assertEquals(0, c.update(30, 0, 12, 0.02), 0);
        assertEquals(-0.3, c.power(-0.3).update(30, 0, 12, 0.02), 0);
        assertEquals(0, c.update(0, 0, 12, 0.02), 0);
        assertEquals(-0.5, c.power(-2).update(10, 0, 12, 0.02), 0);
        c.stop();
        assertEquals(0, c.update(10, 0, 12, 0.02), 0);
    }

    @Test
    public void batteryFilter() {
        KineticMechanismControl c = control("Bat", KineticMechanismControl.Type.FLYWHEEL);
        c.gains().feedforward(0, 0.01, 0, 0);
        c.velocity(600); // 6 V
        assertEquals("12 V before the first reading", 0.5, c.update(0, 600, Double.NaN, 0.02), EPS);
        assertEquals("the first good reading seeds the filter", 0.6, c.update(12, 600, 10, 0.02), EPS);
        // a step to 12 V moves the filter by dt / (tau + dt)
        c.update(42, 600, 12, 0.5);
        assertEquals(6 / 11.0, c.power(), EPS);
        assertEquals("a bad reading keeps the last good value", 6 / 11.0, c.update(54, 600, 0, 0.02), EPS);
        assertEquals(6 / 11.0, c.update(66, 600, -3, 0.02), EPS);
        c.batteryFilter(0);
        assertEquals("no filter", 0.5, c.update(78, 600, 12, 0.02), EPS);
    }

    @Test
    public void velocityUnwrap() {
        KineticMechanismControl c = control("Wrap", KineticMechanismControl.Type.FLYWHEEL);
        double dt = 0.02, v = 70000;
        c.update(0, v - 65536, 12, dt);
        c.update(v * dt, v - 65536, 12, dt);
        assertEquals(v, c.velocity(), 0);
        c.update(2 * v * dt, v - 2 * 65536, 12, dt);
        assertEquals(v, c.velocity(), 0);
        // reverse
        c.update(0, -v + 65536, 12, dt);
        c.update(-v * dt, -v + 65536, 12, dt);
        assertEquals(-v, c.velocity(), 0);
        // below the wrap the hub reading is kept as it is (not replaced by the noisier estimate)
        c.update(-v * dt + 20, 1010, 12, dt);
        assertEquals(1010, c.velocity(), 0);
        // NaN velocity: the position estimate
        c.update(-v * dt + 40, Double.NaN, 12, dt);
        assertEquals(1000, c.velocity(), EPS);
    }

    @Test
    public void aZeroSetAfterStopIsNotReadAsMotion() {
        KineticMechanismControl c = control("Rezero", KineticMechanismControl.Type.LIFT);
        c.update(1200, 0, 12, 0.02);
        c.stop(); // homing found the bottom: the caller re-zeros, so the position jumps from 1200 to 0 ticks
        c.update(0, 0, 12, 0.02);
        assertEquals("no 16-bit correction from the jump", 0, c.velocity(), 0);
    }

    @Test
    public void zeroDOnAPerfectConstantVelocitySegment() {
        KineticMechanismControl c = control("D", KineticMechanismControl.Type.LIFT).profile(10, 20);
        c.gains().pid(0, 0, 0.5);
        c.goTo(100);
        KineticProfile truth = new KineticProfile(10, 20).reset(0, 0).goal(100);
        double dt = 0.01;
        c.update(0, 0, 12, dt);
        for (int i = 0; i < 300; i++) {
            truth.step(dt);
            c.update(truth.position(), truth.velocity(), 12, dt);
            if (i > 60 && i < 250) { // cruising at 10: measured equals the reference
                assertEquals(10, c.velocity(), EPS);
                assertEquals("D is zero on a perfect segment", 0, c.power(), 1e-9);
            }
        }
    }

    @Test
    public void profileUsesTheAutoClock() {
        FakeClock clock = new FakeClock();
        KineticCommands.setClock(clock);
        KineticMechanismControl c = control("Clock", KineticMechanismControl.Type.LIFT).profile(10, 20);
        c.goTo(10);
        c.update(0, 0, 12); // first update: no time has passed
        assertEquals(0, c.setpoint(), 0);
        assertTrue(c.timeLeft() > 1);
        clock.t = 0.05;
        c.update(0, 0, 12);
        assertEquals(0.5 * 20 * 0.05 * 0.05, c.setpoint(), EPS);
        clock.t = 5; // a long pause: the step is clamped to 0.1 s
        c.update(0, 0, 12);
        assertEquals(0.5 * 20 * 0.15 * 0.15, c.setpoint(), EPS);
    }

    @Test
    public void integralClampedAndReset() {
        KineticMechanismControl c = control("I", KineticMechanismControl.Type.LIFT).integralLimit(1);
        c.gains().pid(0, 1, 0);
        c.goTo(10);
        c.update(0, 0, 12, 0.05); // I = 0.5
        assertEquals(0.5 / 12, c.power(), EPS);
        for (int i = 0; i < 10; i++) c.update(0, 0, 12, 0.05);
        assertEquals("clamped to 1 V", 1 / 12.0, c.power(), EPS);
        c.goTo(8); // a new goal resets it
        c.update(0, 0, 12, 0.05);
        assertEquals(8 * 0.05 / 12, c.power(), EPS);
        c.goTo(8); // the same goal does not
        c.update(0, 0, 12, 0.05);
        assertEquals(2 * 8 * 0.05 / 12, c.power(), EPS);
        c.stop().goTo(8); // stop resets it
        c.update(0, 0, 12, 0.05);
        assertEquals(8 * 0.05 / 12, c.power(), EPS);
    }

    @Test
    public void atTargetNeedsToleranceAndAFinishedProfile() {
        KineticMechanismControl c = control("At", KineticMechanismControl.Type.ARM).tolerance(1).profile(100, 1000);
        c.goTo(10);
        c.update(10, 0, 12, 0.02);
        assertTrue(c.atTarget());
        c.goTo(50);
        assertFalse("a new goal clears it at once", c.atTarget());
        c.update(49.5, 0, 12, 0.02);
        assertFalse("the profile has not finished", c.atTarget());
        for (int i = 0; i < 100; i++) c.update(49.5, 0, 12, 0.02);
        assertTrue(c.atTarget());
        assertEquals(0, c.timeLeft(), 0);
        c.stop();
        assertFalse(c.atTarget());
        KineticMechanismControl none = control("NoTol", KineticMechanismControl.Type.LIFT);
        none.goTo(0);
        none.update(0, 0, 12, 0.02);
        assertFalse("no tolerance set", none.atTarget());
    }

    @Test
    public void flywheelVelocityMode() {
        KineticMechanismControl c = control("Fly", KineticMechanismControl.Type.FLYWHEEL).units("ticks").tolerance(40);
        c.gains().set(0.004, 0, 0, 0.12, 0.0042, 0, 0);
        c.velocity(1500);
        assertEquals(1500, c.goal(), 0);
        double p = c.update(0, 1400, 12, 0.02);
        assertEquals((0.12 + 0.0042 * 1500 + 0.004 * 100) / 12, p, EPS);
        assertFalse(c.atTarget());
        c.update(30, 1480, 12, 0.02);
        assertTrue(c.atTarget());
        assertEquals("ticks/s", meta("Fly/Setpoint", "units"));
        assertEquals(1480.0, value("Fly/Measured"));
        assertEquals(1500.0, value("Fly/Setpoint"));
        assertNull("Goal only when profiled", store().get("Fly/Goal"));
        Map<?, ?> mech = (Map<?, ?>) meta("Fly/Setpoint", "mech");
        assertEquals("flywheel", mech.get("type"));
        assertEquals("ticks", mech.get("units"));
    }

    @Test
    public void publishesTheLeavesAndMeta() {
        KineticMechanismControl c = control("Pub", KineticMechanismControl.Type.LIFT).units("in").ticksPerUnit(10)
                .softLimits(0, 30).tolerance(0.5);
        c.gains().pid(0.5, 0, 0);
        c.goTo(20);
        c.update(100, 50, 12, 0.02);
        assertEquals(20.0, value("Pub/Setpoint"));
        assertEquals(10.0, value("Pub/Measured"));
        assertEquals(10.0, value("Pub/Error"));
        assertEquals(50.0, value("Pub/Velocity"));
        assertEquals(c.power(), ((Double) value("Pub/Output")).doubleValue(), 0);
        assertEquals(c.appliedVolts(), ((Double) value("Pub/AppliedVolts")).doubleValue(), 0);
        assertEquals(Boolean.FALSE, value("Pub/AtTarget"));
        assertEquals("appliedVolts", meta("Pub/AppliedVolts", "role"));
        assertEquals("V", meta("Pub/AppliedVolts", "units"));
        assertEquals("in", meta("Pub/Setpoint", "units"));
        Map<?, ?> mech = (Map<?, ?>) meta("Pub/Setpoint", "mech");
        assertEquals("lift", mech.get("type"));
        assertEquals("in", mech.get("units"));
        assertEquals(0.0, mech.get("min"));
        assertEquals(30.0, mech.get("max"));
        assertNull("Goal only when profiled", store().get("Pub/Goal"));

        KineticMechanismControl prof = control("Prof", KineticMechanismControl.Type.ARM).units("deg").profile(90, 180);
        prof.goTo(45);
        prof.update(0, 0, 12, 0.02);
        assertEquals(45.0, value("Prof/Goal"));
        assertEquals("goal", meta("Prof/Goal", "role"));
        assertEquals("deg", meta("Prof/Goal", "units"));
        assertTrue(((Double) value("Prof/Setpoint")).doubleValue() < 1);
    }

    @Test
    public void competitionModeStillComputes() {
        KineticMechanismControl open = control("CompRef", KineticMechanismControl.Type.LIFT).profile(10, 20);
        open.gains().set(0.5, 0.1, 0.01, 0.1, 0.05, 0.001, 0.8).gravity(KineticGains.Gravity.STATIC);
        open.goTo(5);
        double[] expected = new double[20];
        for (int i = 0; i < 20; i++) expected[i] = open.update(i * 0.1, 3, 12, 0.02);
        Kinetic.competitionMode(true);
        try {
            KineticMechanismControl c = control("Comp", KineticMechanismControl.Type.LIFT).profile(10, 20);
            c.gains().set(0.5, 0.1, 0.01, 0.1, 0.05, 0.001, 0.8).gravity(KineticGains.Gravity.STATIC);
            c.goTo(5);
            for (int i = 0; i < 20; i++) assertEquals(expected[i], c.update(i * 0.1, 3, 12, 0.02), 0);
            assertTrue(c.power() != 0);
            assertNull("nothing published", store().get("Comp/Setpoint"));
            assertNull(store().get("Comp/Output"));
        } finally {
            Kinetic.competitionMode(false);
        }
    }

    @Test
    public void liveGainsThroughUseGains() {
        KineticGains live = Kinetic.gains("UG", new KineticGains().pid(0.1, 0, 0));
        KineticMechanismControl c = control("UG", KineticMechanismControl.Type.ARM).units("deg").useGains(live);
        assertSame(live, c.gains());
        c.goTo(10);
        assertEquals(1.0 / 12, c.update(0, 0, 12, 0.02), EPS);
        assertEquals("labeled with the mechanism's units", "V/deg", meta("UG/kP", "units"));
        assertEquals("V/(deg/s)", meta("UG/kV", "units"));
        CoreTestAccess.set(core(), "UG/kP", 0.3);
        assertEquals("update copies the edit in", 3.0 / 12, c.update(0, 0, 12, 0.02), EPS);
        assertEquals(0.3, live.kP(), 0);
        // own gains are not topic-bound
        c.useGains(null);
        assertFalse(c.gains().bound());
        assertEquals(0, c.update(0, 0, 12, 0.02), 0);
    }

    @Test
    public void nonFiniteInputsAreSafe() {
        KineticMechanismControl c = control("Nan", KineticMechanismControl.Type.LIFT);
        c.gains().pid(1, 0, 0);
        c.goTo(10);
        assertEquals(0, c.update(Double.NaN, 0, 12, 0.02), 0);
        c.goTo(Double.NaN).velocity(Double.NaN);
        assertEquals(10, c.goal(), 0);
        assertEquals(0.5, c.maxPower(0.5).update(0, 0, 12, Double.NaN), 0);
        KineticMechanismControl nameless = new KineticMechanismControl(null, null);
        nameless.goTo(1);
        nameless.update(0, 0, 12, 0.02);
        assertNotNull(nameless.toString());
    }

    @Test
    public void mechanismReadoutsWithTicksPerUnit() {
        KineticMechanismControl c = control("Tpu", KineticMechanismControl.Type.ARM).units("deg").ticksPerUnit(7.7);
        c.update(77, 154, 12, 0.02);
        assertEquals(10, c.position(), EPS);
        assertEquals(20, c.velocity(), EPS);
        assertTrue(Double.isNaN(c.setpoint()));
        assertEquals("Measured is the position for an arm", 10.0, ((Double) value("Tpu/Measured")).doubleValue(), EPS);
        assertEquals(KineticRoles.MEASURED, topic("Tpu/Measured").meta().get("role"));
    }

    // ------------------------------------------------------------------------------------------------ phase 2 options

    @Test
    public void continuousTakesTheShortestPathAcrossTheWrap() {
        KineticMechanismControl c = control("Wrap", KineticMechanismControl.Type.TURRET).units("deg")
                .softLimits(0, 180).tolerance(1).continuous(360);
        c.gains().pid(0.1, 0, 0);
        // from 350 to 10: 20 forward across the wrap, not 340 back; soft limits do not clamp the goal
        c.goTo(10);
        assertEquals(0.1 * 20 / 12, c.update(350, 0, 12, 0.02), EPS);
        assertEquals(20, c.error(), EPS);
        assertEquals(370, c.setpoint(), EPS);
        assertFalse(c.atTarget());
        // one turn on, the wrapped distance is 0.5: at target, and position() keeps counting
        c.update(369.5, 0, 12, 0.02);
        assertEquals(369.5, c.position(), 0);
        assertEquals(0.5, c.error(), EPS);
        assertTrue(c.atTarget());
        // back the other way: from 369.5 (9.5) to 350 is 19.5 back
        c.goTo(350);
        assertEquals(350, c.goal(), 0);
        assertEquals(-0.1 * 19.5 / 12, c.update(369.5, 0, 12, 0.02), EPS);
        assertEquals(350, c.setpoint(), EPS);

        // profiled: the profile heads forward to the nearest goal and publishes it
        KineticMechanismControl p = control("WrapProf", KineticMechanismControl.Type.TURRET).units("deg")
                .continuous(360).profile(90, 180);
        p.goTo(10);
        p.update(350, 0, 12, 0.02);
        p.update(350, 0, 12, 0.02);
        assertTrue("moving forward", p.setpoint() > 350);
        assertEquals(370, ((Double) value("WrapProf/Goal")).doubleValue(), 0);
        for (int i = 0; i < 50; i++) p.update(p.setpoint(), p.velocity(), 12, 0.02);
        assertEquals("the goal keeps its bits while the reference moves", 370,
                ((Double) value("WrapProf/Goal")).doubleValue(), 0);

        // off: the plain distance and the soft limits are back
        c.continuous(0).goTo(350);
        assertEquals(180, c.goal(), 0);
    }

    @Test
    public void velocityRampLimitsTheRate() {
        KineticMechanismControl c = control("Ramp", KineticMechanismControl.Type.FLYWHEEL).tolerance(10)
                .velocityRamp(1000);
        c.gains().set(0, 0, 0, 0, 0.004, 0.001, 0);
        c.velocity(1500);
        // starts from the measured speed (0) and moves 1000/s * 0.1 s = 100 per loop; kA sees the ramp rate
        double p = c.update(0, 0, 12, 0.1);
        assertEquals(100, c.setpoint(), EPS);
        assertEquals((0.004 * 100 + 0.001 * 1000) / 12, p, EPS);
        assertEquals(1500, c.goal(), 0);
        double pos = 0;
        for (int i = 2; i <= 14; i++) {
            pos += c.setpoint() * 0.1;
            c.update(pos, c.setpoint(), 12, 0.1);
            assertEquals(100.0 * i, c.setpoint(), EPS);
        }
        // measured at the target while the reference is still at 1400 (no time passes): not yet at target
        c.update(pos, 1500, 12, 0);
        assertEquals(1400, c.setpoint(), EPS);
        assertFalse("waits for the ramp", c.atTarget());
        pos += c.setpoint() * 0.1;
        c.update(pos, 1495, 12, 0.1);
        assertEquals("reaches the target exactly", 1500, c.setpoint(), 0);
        assertTrue(c.atTarget());
        // a lower target ramps down at the same rate
        c.velocity(1000);
        c.update(pos + 150, 1500, 12, 0.1);
        assertEquals(1400, c.setpoint(), EPS);
        // off: the reference jumps to the target
        c.velocityRamp(0);
        c.update(pos + 290, 1400, 12, 0.1);
        assertEquals(1000, c.setpoint(), 0);
    }

    @Test
    public void bangBangBelowAndAboveTarget() {
        KineticMechanismControl c = control("Bang", KineticMechanismControl.Type.FLYWHEEL).maxPower(0.8)
                .bangBang(true, 0.9);
        c.gains().set(0.01, 0.5, 0.001, 0.12, 0.004, 0, 0);
        c.velocity(1500);
        // below the target: full forward power (maxPower), no PID
        assertEquals(0.8, c.update(0, 1400, 12, 0.02), 0);
        // above the target: 0.9 x feedforward, no P, I, or D
        double ff = 0.12 + 0.004 * 1500;
        assertEquals(0.9 * ff / 12, c.update(31, 1550, 12, 0.02), EPS);
        // NaN scale uses the default 0.9; never reverse, even with a feedforward below 0
        c.bangBang(true, Double.NaN);
        assertEquals(0.9 * ff / 12, c.update(62, 1550, 12, 0.02), EPS);
        c.gains().set(0, 0, 0, 0, -0.004, 0, 0);
        assertEquals(0, c.update(93, 1550, 12, 0.02), 0);
        // a target of 0 sends 0, even when the wheel reads slightly backward
        c.velocity(0);
        assertEquals(0, c.update(93, -5, 12, 0.02), 0);
        // off: feedforward plus PID again
        c.gains().set(0.01, 0, 0, 0, 0.004, 0, 0);
        c.bangBang(false, 0.9).velocity(1000);
        assertEquals((0.004 * 1000 + 0.01 * 100) / 12, c.update(93, 900, 12, 0), EPS);

        // with a ramp, a target of 0 sends 0 at once (the wheel coasts) while the reference ramps down
        KineticMechanismControl down = control("BangDown", KineticMechanismControl.Type.FLYWHEEL).bangBang(true, 0.9)
                .velocityRamp(1000);
        down.gains().set(0, 0, 0, 0.12, 0.004, 0, 0);
        down.velocity(0);
        assertEquals(0, down.update(0, 1500, 12, 0.1), 0);
        assertEquals(1400, down.setpoint(), EPS);
        assertEquals(0, down.update(100, 1200, 12, 0.1), 0);

        // FLYWHEEL only: a roller ignores it
        KineticMechanismControl r = control("BangRoller", KineticMechanismControl.Type.ROLLER).bangBang(true, 0.9);
        r.gains().set(0.01, 0, 0, 0, 0.004, 0, 0);
        r.velocity(1000);
        assertEquals((0.004 * 1000 + 0.01 * 100) / 12, r.update(0, 900, 12, 0.02), EPS);
    }

    @Test
    public void atSpeedBandIsAsymmetricWithAFloor() {
        KineticMechanismControl c = control("Band", KineticMechanismControl.Type.FLYWHEEL).tolerance(1)
                .atSpeedBand(0.05, 0.10, 20);
        // at 1000: 50 below and 100 above (the tolerance of 1 is not used)
        c.velocity(1000);
        assertTrue(band(c, 950));
        assertFalse(band(c, 949));
        assertTrue(band(c, 1100));
        assertFalse(band(c, 1101));
        // at 100 the floor of 20 wins on both sides
        c.velocity(100);
        assertTrue(band(c, 80));
        assertFalse(band(c, 79));
        assertTrue(band(c, 120));
        assertFalse(band(c, 121));
        // a reverse target: "below" is slower (toward 0), "above" is faster
        c.velocity(-1000);
        assertTrue(band(c, -950));
        assertFalse(band(c, -949));
        assertTrue(band(c, -1100));
        assertFalse(band(c, -1101));
        // turned off: the tolerance is back
        c.atSpeedBand(-1, 0, 0).velocity(1000);
        assertFalse(band(c, 990));
        assertTrue(band(c, 1000.5));

        // FLYWHEEL only: a roller uses its tolerance (none here, so never at target)
        KineticMechanismControl r = control("BandRoller", KineticMechanismControl.Type.ROLLER)
                .atSpeedBand(0.05, 0.10, 20);
        r.velocity(1000);
        assertFalse(band(r, 1000));
    }

    /** One update at this measured speed (position held), then atTarget(). */
    private static boolean band(KineticMechanismControl c, double speed) {
        c.update(0, speed, 12, 0);
        return c.atTarget();
    }

    // ------------------------------------------------------------------------------------------------ allocation

    static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        if (!(b instanceof com.sun.management.ThreadMXBean)) return null;
        com.sun.management.ThreadMXBean sb = (com.sun.management.ThreadMXBean) b;
        if (!sb.isThreadAllocatedMemorySupported()) return null;
        if (!sb.isThreadAllocatedMemoryEnabled()) sb.setThreadAllocatedMemoryEnabled(true);
        return sb;
    }

    /** Bytes allocated by the best of three runs of n loops (a JIT recompilation can allocate a little in one run). */
    static long allocated(com.sun.management.ThreadMXBean bean, Runnable loop, int n) {
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) loop.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < n; i++) loop.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        return used;
    }

    @Test
    public void updateAllocatesNothing() {
        final com.sun.management.ThreadMXBean bean = allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final FakeClock clock = new FakeClock();
        KineticCommands.setClock(clock);
        // the control math with changing inputs (competition mode: nothing published)
        final KineticMechanismControl math = control("AllocMath", KineticMechanismControl.Type.ARM).units("deg")
                .ticksPerUnit(7.7).softLimits(0, 180).tolerance(1).profile(90, 180);
        math.gains().set(0.04, 0.01, 0.001, 0.18, 0.021, 0.0009, 0.95).gravity(KineticGains.Gravity.COSINE)
                .cosineZero(90, 180 / Math.PI);
        final int[] n = {0};
        Kinetic.competitionMode(true);
        long used;
        try {
            used = allocated(bean, new Runnable() {
                @Override
                public void run() {
                    int i = n[0]++;
                    clock.t += 0.02;
                    if (i % 200 == 0) math.goTo((i / 200) % 2 == 0 ? 120 : 30);
                    math.update((i % 1000) * 0.9, 40 + i % 7, 12.5 - (i % 5) * 0.01);
                }
            }, 100000);
        } finally {
            Kinetic.competitionMode(false);
        }
        assertTrue("100 000 control updates allocated " + used + " bytes", used < 1024);

        // publishing: a mechanism holding still publishes unchanged values, which allocate nothing
        final KineticMechanismControl hold = control("AllocHold", KineticMechanismControl.Type.LIFT).units("in")
                .ticksPerUnit(10).tolerance(0.5).profile(30, 60);
        hold.gains().set(0.5, 0, 0.01, 0.1, 0.02, 0, 0.8).gravity(KineticGains.Gravity.STATIC);
        hold.goTo(12);
        used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                hold.update(120, 0, 12, 0.02);
            }
        }, 100000);
        assertTrue(hold.atTarget());
        assertTrue("100 000 published holding updates allocated " + used + " bytes", used < 1024);
    }
}
