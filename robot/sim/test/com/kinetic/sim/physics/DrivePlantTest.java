// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

/** DrivePlant: the axis model, the coast law, kinematics, sensors, the localizer, faults, and the seeded robot. */
public class DrivePlantTest {
    static DrivePlant plant() {
        return new DrivePlant(new DrivePlant.Truth(), null, new SimFaults(), 1);
    }

    static void powers(DrivePlant p, double f, double l, double w) {
        p.setPower(DrivePlant.FL, f - l - w);
        p.setPower(DrivePlant.FR, f + l + w);
        p.setPower(DrivePlant.BL, f + l - w);
        p.setPower(DrivePlant.BR, f - l + w);
    }

    static void zero(DrivePlant p) {
        powers(p, 0, 0, 0);
    }

    /** Runs until the robot stops (or maxS); returns the seconds it took. */
    static double untilStopped(DrivePlant p, double maxS) {
        double t0 = p.time();
        while (p.time() - t0 < maxS) {
            p.advance(0.01);
            if (p.velocity(DrivePlant.X) == 0 && p.velocity(DrivePlant.Y) == 0 && p.velocity(DrivePlant.W) == 0) break;
        }
        return p.time() - t0;
    }

    @Test
    public void fullPowerReachesTheTopSpeedAtTheSaggedBattery() {
        DrivePlant p = plant();
        powers(p, 1, 0, 0);
        p.advance(2);
        double v = p.velocity(DrivePlant.X);
        assertEquals(p.truth().topSpeed(p.batteryVoltsExact(), false), v, v * 0.005);
        assertTrue(p.batteryVoltsExact() < p.truth().openCircuitVolts);
        DrivePlant q = plant();
        powers(q, 0, 1, 0);
        q.advance(2);
        double vl = q.velocity(DrivePlant.Y);
        assertEquals(q.truth().topSpeed(q.batteryVoltsExact(), true), vl, vl * 0.005);
    }

    @Test
    public void staticFrictionHoldsTheRobotBelowKs() {
        DrivePlant p = plant();
        double below = p.truth().kS / p.truth().openCircuitVolts * 0.9;
        powers(p, below, 0, 0);
        p.advance(1);
        assertEquals(0, p.velocity(DrivePlant.X), 0);
        assertEquals(0, p.x(), 0);
    }

    @Test
    public void coastingRollsTheKnownBrakingDistance() {
        for (boolean brake : new boolean[]{false, true}) {
            for (int axis = 0; axis < 3; axis++) {
                DrivePlant p = plant();
                p.setBrake(brake);
                powers(p, axis == 0 ? 0.6 : 0, axis == 1 ? 0.6 : 0, axis == 2 ? 0.4 : 0);
                p.advance(1.5);
                double v = p.velocity(axis);
                double x0 = p.x(), y0 = p.y(), h0 = p.heading();
                zero(p);
                untilStopped(p, 10);
                double d = axis == 0 ? p.x() - x0 : axis == 1 ? p.y() - y0 : p.heading() - h0;
                double expected = p.truth().coastDistance(axis, v, brake);
                assertEquals("axis " + axis + " brake " + brake, expected, d, expected * 0.01);
            }
        }
    }

    @Test
    public void wheelsReadTheMotionWithTheStrafeSlip() {
        DrivePlant.Truth t = new DrivePlant.Truth();
        DrivePlant p = plant();
        powers(p, 0.5, 0, 0);
        p.advance(1);
        zero(p);
        untilStopped(p, 10);
        for (int i = 0; i < 4; i++) assertEquals(p.x() / t.wheelInPerTick, p.wheelTicks(i), 2);
        DrivePlant q = plant();
        powers(q, 0, 0.5, 0);
        q.advance(1);
        zero(q);
        untilStopped(q, 10);
        double ticks = q.y() / t.lateralMultiplier / t.wheelInPerTick;
        assertEquals(-ticks, q.wheelTicks(DrivePlant.FL), 2);
        assertEquals(ticks, q.wheelTicks(DrivePlant.FR), 2);
        assertEquals(ticks, q.wheelTicks(DrivePlant.BL), 2);
        assertEquals(-ticks, q.wheelTicks(DrivePlant.BR), 2);
    }

    @Test
    public void aTurnReadsTheLeverArmOnTheWheelsAndTheRateOnTheImu() {
        DrivePlant.Truth t = new DrivePlant.Truth();
        DrivePlant p = plant();
        powers(p, 0, 0, 0.4);
        p.advance(1.5);
        double w = p.velocity(DrivePlant.W);
        assertEquals(w, p.imuRate(), 1e-9);
        double surface = (-p.wheelTicksPerSec(0) + p.wheelTicksPerSec(1) - p.wheelTicksPerSec(2) + p.wheelTicksPerSec(3))
                / 4 * t.wheelInPerTick;
        // mecanum: each wheel's surface speed is omega × (track + wheelbase) / 2, Road Runner's MecanumKinematics form
        assertEquals(w * (t.trackWidthIn + t.wheelbaseIn) / 2, surface, Math.abs(surface) * 0.01);
        assertEquals(t.turnRadiusIn(), t.rrTrackWidthIn(), 0);
        assertEquals(0, p.x(), 1e-9);
    }

    @Test
    public void onlyTheWheelOfAMotorAloneTurns() {
        DrivePlant p = plant();
        p.setPower(DrivePlant.BR, 0.25);
        p.advance(0.5);
        assertEquals(0, p.x(), 0);
        assertEquals(0, p.heading(), 0);
        assertTrue(p.wheelTicks(DrivePlant.BR) > 50);
        for (int i = 0; i < 3; i++) assertEquals(0, p.wheelTicks(i), 0);
        p.setPower(DrivePlant.BR, -0.25);
        p.advance(1);
        assertTrue(p.wheelTicksPerSec(DrivePlant.BR) < -50);
    }

    @Test
    public void handsMoveTheRobotAndTheMotorsAreIgnored() {
        DrivePlant p = plant();
        powers(p, 1, 0, 0);
        p.setHand(10, 0, 0);
        p.advance(1);
        assertEquals(10, p.x(), 0.02);
        p.releaseHand();
        assertFalse(p.handOn());
    }

    @Test
    public void thePinpointEstimateFollowsACurvedDriveWithTheTrueOffsets() {
        for (String loc : new String[]{DrivePlant.PINPOINT, DrivePlant.DEAD_WHEELS_2, DrivePlant.DEAD_WHEELS_3,
                DrivePlant.OTOS, DrivePlant.DRIVE_ENCODERS}) {
            DrivePlant.Truth t = new DrivePlant.Truth();
            t.localizer = loc;
            DrivePlant p = new DrivePlant(t, null, new SimFaults(), 1);
            powers(p, 0.5, 0.2, 0.15);
            p.advance(3);
            zero(p);
            untilStopped(p, 10);
            double[] est = new double[3];
            p.pose(est);
            double tol = DrivePlant.DRIVE_ENCODERS.equals(loc) ? 1.5 : 0.3;
            assertEquals(loc + " x", p.x(), est[0], tol);
            assertEquals(loc + " y", p.y(), est[1], tol);
            assertEquals(loc + " h", p.heading(), est[2], 0.01);
        }
    }

    @Test
    public void zeroedOffsetsShowAsAnApparentMoveOnASpin() {
        DrivePlant p = plant();
        p.config().forwardPodY = 0;
        p.config().strafePodX = 0;
        powers(p, 0, 0, 0.3);
        while (Math.abs(p.heading()) < Math.PI) p.advance(0.001);
        zero(p);
        untilStopped(p, 10);
        double[] est = new double[3];
        p.pose(est);
        double th = p.heading(), yF = p.truth().forwardPodY, xS = p.truth().strafePodX;
        assertEquals(-yF * Math.sin(th) - xS * (1 - Math.cos(th)), est[0], 0.05);
        assertEquals(-yF * (1 - Math.cos(th)) + xS * Math.sin(th), est[1], 0.05);
    }

    @Test
    public void thePlantFaults() {
        SimFaults f = new SimFaults();
        DrivePlant p = new DrivePlant(new DrivePlant.Truth(), null, f, 1);
        f.set(SimFaults.DRIVE_NO_TRIGGER, true, 15);
        powers(p, 1, 0, 0);
        p.advance(1);
        assertEquals(15, p.velocity(DrivePlant.X), 1e-9);
        f.set(SimFaults.DRIVE_NO_TRIGGER, false, Double.NaN);
        f.set(SimFaults.DRIVE_SHORT_LANE, true, Double.NaN);
        p.markLaneOrigin();
        double x0 = p.x();
        p.advance(3);
        assertEquals(x0 + 30, p.x(), 1e-9);
        assertEquals(0, p.velocity(DrivePlant.X), 0);
        f.set(SimFaults.DRIVE_SHORT_LANE, false, Double.NaN);
        f.set(SimFaults.DRIVE_DEGENERATE_FIT, true, Double.NaN);
        double before = p.wheelTicks(0);
        p.advance(1);
        assertEquals(before, p.wheelTicks(0), 0);
        assertEquals(0, p.velocity(DrivePlant.X), 0);
        f.set(SimFaults.DRIVE_DEGENERATE_FIT, false, Double.NaN);
        f.set(SimFaults.DRIVE_POD_REVERSED, true, Double.NaN);
        double pod = p.podTicks(0);
        p.advance(1);
        assertTrue(p.podTicks(0) < pod - 100);
        f.set(SimFaults.DRIVE_POD_REVERSED, false, Double.NaN);
        f.set(SimFaults.DRIVE_VELOCITY_NOISY, true, Double.NaN);
        double[] a = new double[3], b = new double[3];
        p.estimatedVelocity(a);
        p.estimatedVelocity(b);
        assertNotEquals(a[0], b[0], 0.01);
    }

    @Test
    public void batterySagSlowsTheTopSpeed() {
        SimFaults f = new SimFaults();
        DrivePlant sag = new DrivePlant(new DrivePlant.Truth(), null, f, 1);
        f.set(SimFaults.BATTERY_SAG, true, Double.NaN); // the flag's default, 0.15 ohm
        DrivePlant ok = plant();
        powers(sag, 1, 0, 0);
        powers(ok, 1, 0, 0);
        sag.advance(0.03); // accelerating: the motors draw the most current
        ok.advance(0.03);
        assertTrue(sag.batteryVoltsExact() + " " + ok.batteryVoltsExact(), sag.batteryVoltsExact() < ok.batteryVoltsExact() - 0.2);
        sag.advance(2);
        ok.advance(2);
        assertTrue(sag.velocity(DrivePlant.X) < ok.velocity(DrivePlant.X));
    }

    @Test
    public void theRealisticRobotIsSeededAndNearTheDefaults() {
        DrivePlant.Truth a = DrivePlant.Truth.realistic(5), b = DrivePlant.Truth.realistic(5), c = DrivePlant.Truth.realistic(6);
        DrivePlant.Truth d = new DrivePlant.Truth();
        assertEquals(a.kV, b.kV, 0);
        assertNotEquals(a.kV, c.kV, 1e-12);
        assertTrue(a.realistic);
        assertTrue(a.velocityNoise > 0);
        assertEquals(d.kV, a.kV, d.kV * 0.15 + 1e-12);
        assertEquals(d.trackWidthIn, a.trackWidthIn, d.trackWidthIn * 0.15 + 1e-12);
        assertEquals(d.wheelbaseIn, a.wheelbaseIn, d.wheelbaseIn * 0.15 + 1e-12);
        assertNotEquals(d.wheelbaseIn, a.wheelbaseIn, 1e-9);
        Map<String, Object> j = a.toJson();
        assertEquals(Boolean.TRUE, j.get("realistic"));
        assertEquals("mecanum", j.get("drive"));
        assertTrue(j.containsKey("coast") && j.containsKey("brake") && j.containsKey("trackWidthIn"));
        assertEquals(a.wheelbaseIn, (Double) j.get("wheelbaseIn"), 0);
        assertEquals((a.trackWidthIn + a.wheelbaseIn) / 2, (Double) j.get("rrTrackWidthIn"), 1e-12);
        // the same seed gives the same noisy readings
        DrivePlant p = new DrivePlant(a, null, new SimFaults(), 9), q = new DrivePlant(b, null, new SimFaults(), 9);
        powers(p, 0.5, 0, 0);
        powers(q, 0.5, 0, 0);
        p.advance(1);
        q.advance(1);
        double[] vp = new double[3], vq = new double[3];
        p.estimatedVelocity(vp);
        q.estimatedVelocity(vq);
        assertEquals(vp[0], vq[0], 0);
        assertEquals(p.batteryVolts(), q.batteryVolts(), 0);
    }

    @Test
    public void tankDrivesForwardAndTurnsButNeverStrafes() {
        DrivePlant.Truth t = new DrivePlant.Truth();
        t.tank = true;
        t.localizer = DrivePlant.DRIVE_ENCODERS;
        DrivePlant p = new DrivePlant(t, null, new SimFaults(), 1);
        p.setPower(0, 0.5);
        p.setPower(1, 0.5);
        p.setPower(2, 0.5);
        p.setPower(3, 0.5);
        p.advance(1);
        assertTrue(p.velocity(DrivePlant.X) > 10);
        assertEquals(0, p.velocity(DrivePlant.Y), 0);
        p.setPower(0, -0.4);
        p.setPower(1, -0.4);
        p.setPower(2, 0.4);
        p.setPower(3, 0.4);
        p.advance(1);
        assertTrue(p.velocity(DrivePlant.W) > 0.5);
        // tank ignores the wheelbase: each side's surface speed is omega × track / 2 (TankKinematics)
        p.advance(1);
        double w = p.velocity(DrivePlant.W);
        double surface = (-p.wheelTicksPerSec(0) - p.wheelTicksPerSec(1) + p.wheelTicksPerSec(2) + p.wheelTicksPerSec(3))
                / 4 * t.wheelInPerTick;
        assertEquals(w * t.trackWidthIn / 2, surface, Math.abs(surface) * 0.02);
        assertEquals(t.trackWidthIn, t.rrTrackWidthIn(), 0);
    }
    @Test
    public void aContactKeepsTheTurnAndTheSpeedAlongTheWall() {
        DrivePlant p = plant();
        powers(p, 0.5, 0.3, 0.4);
        p.advance(0.5);
        double vy = p.velocity(DrivePlant.Y), w = p.velocity(DrivePlant.W);
        double[] est = new double[3];
        p.pose(est);
        // a wall ahead stops the forward motion only
        p.contact(p.x() - 0.1, p.y(), p.heading(), 0, vy, w);
        assertEquals(0, p.velocity(DrivePlant.X), 0);
        assertEquals(vy, p.velocity(DrivePlant.Y), 0);
        assertEquals(w, p.velocity(DrivePlant.W), 0);
        double[] after = new double[3];
        p.pose(after);
        assertEquals("the localizer keeps its estimate", est[0], after[0], 0);
        double h0 = p.heading();
        p.advance(0.1);
        assertTrue("it keeps turning", p.heading() - h0 > 0.1 * w * 0.5);
    }

    @Test
    public void aSharedBatteryCarriesTheOtherLoadsAndReportsTheDriveCurrent() {
        DrivePlant.Truth t = new DrivePlant.Truth();
        BatteryModel shared = new BatteryModel(t.openCircuitVolts, t.batteryOhms);
        DrivePlant p = new DrivePlant(t, null, new SimFaults(), 1, shared);
        p.setOtherLoadA(10);
        powers(p, 1, 0, 0);
        p.advance(0.05);
        assertTrue("the drive motors draw current", p.motorCurrentA() > 1);
        assertEquals(10 + p.motorCurrentA(), shared.loadA(), 1e-9);
        assertEquals(shared.volts(), p.batteryVoltsExact(), 1e-9);
        DrivePlant own = plant();
        powers(own, 1, 0, 0);
        own.advance(0.05);
        assertTrue("ten more amps sag the shared battery further", p.batteryVoltsExact() < own.batteryVoltsExact());
    }

    @Test
    public void eachPortCanHaveItsOwnMotorModel() {
        MotorModel base = MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
        // a generic motor with twice the stall current (typed values)
        MotorModel hungry = new MotorModel("custom-hungry", "", "typed values", base.freeRpm, base.stallTorqueNm,
                2 * base.stallCurrentA, base.freeCurrentA, 12.0, base.encoderCountsPerRev, "test", MotorModel.ESTIMATE, 1, 1);
        DrivePlant.Truth t = new DrivePlant.Truth();
        DrivePlant one = new DrivePlant(t, base, new SimFaults(), 1, null);
        DrivePlant four = new DrivePlant(t, new SimFaults(), 1, null, new MotorModel[]{base, base, base, base});
        DrivePlant mixed = new DrivePlant(t, new SimFaults(), 1, null, new MotorModel[]{hungry, base, hungry, base});
        DrivePlant defaults = new DrivePlant(t, new SimFaults(), 1, null, null);
        for (DrivePlant p : new DrivePlant[]{one, four, mixed, defaults}) {
            powers(p, 0.6, 0, 0);
            p.advance(0.3);
        }
        assertEquals("one model for all four is the single-model plant", one.motorCurrentA(), four.motorCurrentA(), 1e-12);
        assertEquals("no models: the truth's motor", one.motorCurrentA(), defaults.motorCurrentA(), 1e-12);
        assertEquals(hungry, mixed.motor(DrivePlant.FL));
        assertEquals(base, mixed.motor(DrivePlant.FR));
        assertTrue("the hungrier motors draw more: " + mixed.motorCurrentA() + " vs " + one.motorCurrentA(),
                mixed.motorCurrentA() > one.motorCurrentA() + 0.5);
        try {
            new DrivePlant(t, new SimFaults(), 1, null, new MotorModel[]{base, base});
            assertTrue("two models for four ports is refused", false);
        } catch (IllegalArgumentException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("one motor model per port"));
        }
    }
}
