// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * {@link FlywheelLoad} (plan item 10 S20, MECHANISM-TOOLS-SPEC §5.1): the per-ball energy and momentum exchange (the ball
 * gains the efficiency times the energy the wheel gives up, leaves at the contact speed, and never speeds the wheel up),
 * the efficiency capped at 0.5, the feed-in speed, plain-language refusals, and the load in a plant: balls queue, each
 * takes its momentum out of the wheel over the contact time, and {@code feedJam} keeps all but the first in the feeder.
 */
public class FlywheelLoadTest {
    static final double J = 2.5e-4;

    /** A synthetic 6000 RPM bare motor (28 counts per turn). */
    static MotorModel bare6000() {
        return new MotorModel("sim-bare-6000", "Synthetic", "bare motor, 6000 RPM", 6000, 1.47 * MotorModel.NM_PER_KG_CM,
                9.2, 0.25, 12, 28, "", MotorModel.ESTIMATE, 1, 1);
    }

    @Test
    public void theBallGetsTheEfficiencyTimesTheWheelsEnergyAndLeavesAtTheContactSpeed() {
        FlywheelLoad load = new FlywheelLoad();
        for (double w0 : new double[]{50, 200, 400}) {
            FlywheelLoad.Shot s = load.exchange(J, w0);
            assertEquals(w0, s.entryRadS, 0);
            assertTrue(s.exitRadS < w0 && s.exitRadS > 0);
            assertEquals(FlywheelLoad.DEFAULT_EFFICIENCY, s.ballEnergyJ / s.wheelEnergyJ, 1e-9);
            assertEquals(FlywheelLoad.HOODED_RATIO * FlywheelLoad.DEFAULT_WHEEL_RADIUS_M * s.exitRadS, s.exitSpeedMps,
                    1e-12);
            assertEquals(J * (w0 - s.exitRadS), s.impulseNms, 1e-12);
            // fed from rest, the drop is the same fraction at any speed
            double eta = FlywheelLoad.DEFAULT_EFFICIENCY, k = FlywheelLoad.HOODED_RATIO * FlywheelLoad.DEFAULT_WHEEL_RADIUS_M;
            double want = 1 - Math.sqrt(eta * J / (eta * J + FlywheelLoad.BALL_MASS_KG * k * k));
            assertEquals(want, s.dropFraction(), 1e-12);
        }
        // a wheel spinning the other way keeps its sign; a stopped wheel gives nothing
        FlywheelLoad.Shot back = load.exchange(J, -300);
        assertTrue(back.exitRadS < 0 && back.exitRadS > -300);
        FlywheelLoad.Shot still = load.exchange(J, 0);
        assertEquals(0, still.exitRadS, 0);
        assertEquals(0, still.exitSpeedMps, 0);
        assertEquals(0, still.dropFraction(), 0);
    }

    @Test
    public void aHeavierWheelOrALighterBallDipsLess() {
        FlywheelLoad load = new FlywheelLoad();
        assertTrue(load.exchange(4 * J, 300).dropFraction() < load.exchange(J, 300).dropFraction());
        FlywheelLoad light = new FlywheelLoad(0.02, FlywheelLoad.DEFAULT_WHEEL_RADIUS_M, FlywheelLoad.HOODED_RATIO,
                FlywheelLoad.DEFAULT_EFFICIENCY, 0, FlywheelLoad.DEFAULT_CONTACT_S);
        assertTrue(light.exchange(J, 300).dropFraction() < load.exchange(J, 300).dropFraction());
        // a double flywheel (ratio 1) gives a faster ball and takes more energy than a hooded wheel
        FlywheelLoad twin = new FlywheelLoad(FlywheelLoad.BALL_MASS_KG, FlywheelLoad.DEFAULT_WHEEL_RADIUS_M, 1,
                FlywheelLoad.DEFAULT_EFFICIENCY, 0, FlywheelLoad.DEFAULT_CONTACT_S);
        assertTrue(twin.exchange(J, 300).exitSpeedMps > load.exchange(J, 300).exitSpeedMps);
        assertTrue(twin.exchange(J, 300).wheelEnergyJ > load.exchange(J, 300).wheelEnergyJ);
    }

    @Test
    public void aFeedInSpeedNeedsLessEnergyAndNeverSpeedsTheWheelUp() {
        FlywheelLoad rest = new FlywheelLoad();
        FlywheelLoad fed = new FlywheelLoad(FlywheelLoad.BALL_MASS_KG, FlywheelLoad.DEFAULT_WHEEL_RADIUS_M,
                FlywheelLoad.HOODED_RATIO, FlywheelLoad.DEFAULT_EFFICIENCY, 2.0, FlywheelLoad.DEFAULT_CONTACT_S);
        FlywheelLoad.Shot a = rest.exchange(J, 400), b = fed.exchange(J, 400);
        assertTrue(b.exitRadS > a.exitRadS);
        assertTrue(b.wheelEnergyJ < a.wheelEnergyJ);
        assertEquals(FlywheelLoad.DEFAULT_EFFICIENCY, b.ballEnergyJ / b.wheelEnergyJ, 1e-9);
        // a ball already faster than the contact speed: the wheel keeps its speed
        FlywheelLoad fast = new FlywheelLoad(FlywheelLoad.BALL_MASS_KG, FlywheelLoad.DEFAULT_WHEEL_RADIUS_M,
                FlywheelLoad.HOODED_RATIO, FlywheelLoad.DEFAULT_EFFICIENCY, 30, FlywheelLoad.DEFAULT_CONTACT_S);
        FlywheelLoad.Shot c = fast.exchange(J, 100);
        assertEquals(100, c.exitRadS, 0);
        assertEquals(0, c.impulseNms, 0);
        // it passes at its own speed and exchanges no energy either way
        assertEquals(30, c.exitSpeedMps, 0);
        assertEquals(0, c.wheelEnergyJ, 0);
        assertEquals(0, c.ballEnergyJ, 0);
    }

    @Test
    public void theEfficiencyIsAtMostOneHalfAndBadValuesAreRefusedInPlainWords() {
        new FlywheelLoad(0.05, 0.05, 0.5, FlywheelLoad.MAX_EFFICIENCY, 0, 0.02);
        refused("at most 0.5", 0.05, 0.05, 0.5, 0.51, 0, 0.02);
        refused("shot efficiency", 0.05, 0.05, 0.5, 0, 0, 0.02);
        refused("game piece's mass", 0, 0.05, 0.5, 0.4, 0, 0.02);
        refused("flywheel's radius", 0.05, -1, 0.5, 0.4, 0, 0.02);
        refused("exit speed ratio", 0.05, 0.05, 1.5, 0.4, 0, 0.02);
        refused("feed-in speed", 0.05, 0.05, 0.5, 0.4, -1, 0.02);
        refused("contact time", 0.05, 0.05, 0.5, 0.4, 0, 0);
        refused("contact time", 0.05, 0.05, 0.5, 0.4, 0, Double.NaN);
        try {
            new FlywheelLoad().exchange(0, 100);
            fail("zero inertia should be refused");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("inertia must be more than zero"));
        }
    }

    private static void refused(String words, double m, double r, double s, double eta, double v0, double contact) {
        try {
            new FlywheelLoad(m, r, s, eta, v0, contact);
            fail("should refuse: " + words);
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains(words));
        }
    }

    /** A plant on the bare motor, spun up at full power for {@code spinS}, then coasting in FLOAT. */
    static FlywheelLoad.Plant spun(FlywheelLoad load, BatteryModel battery, double spinS) {
        SimMotor m = new SimMotor("wheel", bare6000());
        FlywheelLoad.Plant p = new FlywheelLoad.Plant(J, load, m);
        m.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        m.setPower(1);
        p.advance(spinS, battery);
        m.setPower(0);
        return p;
    }

    @Test
    public void inThePlantEachBallTakesItsMomentumOutOfTheWheel() {
        FlywheelLoad.Plant withBall = spun(new FlywheelLoad(), new BatteryModel(), 1.0);
        FlywheelLoad.Plant without = spun(new FlywheelLoad(), new BatteryModel(), 1.0);
        double w0 = withBall.velocity();
        assertEquals(w0, without.velocity(), 0);
        assertTrue("spun up: " + w0, w0 > 200);
        assertTrue(withBall.load().feed());
        assertEquals(1, withBall.load().waiting());
        BatteryModel b = new BatteryModel();
        withBall.advance(0.1, b);
        without.advance(0.1, new BatteryModel());
        FlywheelLoad.Shot s = withBall.load().last();
        assertNotNull(s);
        assertEquals(1, s.index);
        assertEquals(1, withBall.load().launched());
        assertFalse(withBall.load().inContact());
        // the wheel lost the exchange's speed (the contact started on the first substep, at about w0)
        double lost = without.velocity() - withBall.velocity();
        assertEquals(s.entryRadS - s.exitRadS, lost, 0.02 * lost);
        assertEquals(w0, s.entryRadS, 0.01 * w0);
        assertTrue(s.dropFraction() > 0.1);
        assertNull(without.load().last());
        // poll hands each ball over once
        assertEquals(s, withBall.load().poll());
        assertNull(withBall.load().poll());
    }

    @Test
    public void ballsFedTogetherTouchTheWheelOneAfterAnother() {
        FlywheelLoad.Plant p = spun(new FlywheelLoad(), new BatteryModel(), 1.0);
        BatteryModel b = new BatteryModel();
        for (int i = 0; i < 3; i++) assertTrue(p.load().feed());
        p.advance(0.001, b);
        assertTrue(p.load().inContact());
        assertEquals(1, p.load().launched());
        assertEquals(2, p.load().waiting());
        p.advance(FlywheelLoad.DEFAULT_CONTACT_S, b);
        assertEquals(2, p.load().launched());
        p.advance(2 * FlywheelLoad.DEFAULT_CONTACT_S, b);
        assertEquals(3, p.load().launched());
        assertEquals(0, p.load().waiting());
        FlywheelLoad.Shot first = p.load().poll(), second = p.load().poll(), third = p.load().poll();
        assertEquals(1, first.index);
        assertEquals(2, second.index);
        assertEquals(3, third.index);
        // each ball meets a slower wheel than the one before
        assertTrue(second.entryRadS < first.entryRadS);
        assertTrue(third.entryRadS < second.entryRadS);
        assertEquals(3, p.load().fed());
    }

    @Test
    public void aFeedJamKeepsEveryBallButTheFirstInTheFeeder() {
        SimFaults faults = new SimFaults();
        FlywheelLoad.Plant p = spun(new FlywheelLoad(), new BatteryModel(), 0.5);
        p.faults(faults);
        faults.set(SimFaults.FEED_JAM, true, 0);
        assertTrue(p.load().feed());
        assertFalse(p.load().feed());
        assertFalse(p.load().feed());
        assertEquals(3, p.load().fed());
        assertEquals(2, p.load().jammed());
        p.advance(0.2, new BatteryModel());
        assertEquals(1, p.load().launched());
        // cleared: balls go in again
        faults.set(SimFaults.FEED_JAM, false, 0);
        assertTrue(p.load().feed());
        assertTrue(p.load().feed());
        assertEquals(2, p.load().jammed());
    }

    @Test
    public void aLoadBelongsToOneWheel() {
        FlywheelLoad load = new FlywheelLoad();
        new FlywheelLoad.Plant(J, load, new SimMotor("a", bare6000()));
        try {
            new FlywheelLoad.Plant(J, load, new SimMotor("b", bare6000()));
            fail("a second wheel should be refused");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("already has a wheel"));
        }
        // a plant without a load gets the defaults
        assertEquals(FlywheelLoad.BALL_MASS_KG, new FlywheelLoad.Plant(J, null, new SimMotor("c", bare6000())).load()
                .massKg(), 0);
    }

    @Test
    public void clearForgetsWaitingBallsButKeepsTheCounts() {
        FlywheelLoad.Plant p = spun(new FlywheelLoad(), new BatteryModel(), 0.5);
        p.load().feed();
        p.load().feed();
        p.advance(0.002, new BatteryModel());
        p.load().clear();
        assertEquals(0, p.load().waiting());
        assertFalse(p.load().inContact());
        assertNull(p.load().poll());
        assertEquals(2, p.load().fed());
        assertEquals(1, p.load().launched());
    }
}
