// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.sim.physics.DrivePlant;

import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * Drive Tuning end to end on the simulator (DRIVE-TUNING-SPEC §6, §8 Simulator row): each test runs through the real
 * runner on the simulated drive, and simple fits of its samples and result recover the plant's true values within the
 * §8 tolerances: inches per tick 1%, kV 3%, kS 10%, track width 2%, pod offsets 0.25 in, braking a and b 10%, and max
 * velocity 3%. The fits here are plain least squares (the app's estimators are tested against the same fixtures).
 */
public class DriveRecoveryTest {
    static DriveHarness harness() {
        return new DriveHarness(new DrivePlant.Truth(), 1);
    }

    static void within(String what, double expected, double actual, double fraction) {
        assertEquals(what + ": expected " + expected + ", got " + actual, expected, actual, Math.abs(expected) * fraction);
    }

    static double[] doubles(Object o) {
        if (o instanceof double[]) return (double[]) o;
        List<?> l = (List<?>) o;
        double[] d = new double[l.size()];
        for (int i = 0; i < d.length; i++) d[i] = ((Number) l.get(i)).doubleValue();
        return d;
    }

    @Test
    public void pushForwardGivesTheInchesPerTick() throws Exception {
        DriveHarness h = harness();
        DrivePlant p = h.plant();
        double x0 = p.x(), y0 = p.y();
        DriveHarness.Run r = h.run("PUSH_FORWARD", Json.obj(), 30);
        assertTrue(r.toString(), r.ok());
        double moved = Math.hypot(p.x() - x0, p.y() - y0); // the tape measure
        assertEquals(24, moved, 0.5);
        double[] wheels = doubles(r.values().get("wheels"));
        double mean = 0;
        for (double w : wheels) mean += Math.abs(w) / wheels.length;
        within("wheel inches per tick", p.truth().wheelInPerTick, moved / mean, 0.01);
        double[] pods = doubles(r.values().get("pods"));
        assertEquals(2, pods.length);
        within("pod inches per tick", p.truth().podInPerTick, moved / Math.abs(pods[0]), 0.01);
        assertEquals(0, pods[1], 2); // the strafe pod hardly moved
    }

    @Test
    public void pushLateralShowsTheStrafeWheelSlip() throws Exception {
        DriveHarness h = harness();
        DrivePlant p = h.plant();
        double y0 = p.y();
        DriveHarness.Run r = h.run("PUSH_LATERAL", Json.obj(), 30);
        assertTrue(r.toString(), r.ok());
        double moved = Math.abs(p.y() - y0);
        double[] wheels = doubles(r.values().get("wheels"));
        double mean = 0;
        for (double w : wheels) mean += Math.abs(w) / wheels.length;
        // mecanum wheels turn 1 / lateralMultiplier more than the robot moves sideways
        within("lateral multiplier", p.truth().lateralMultiplier, moved / (mean * p.truth().wheelInPerTick), 0.01);
        double[] pods = doubles(r.values().get("pods"));
        within("strafe pod inches per tick", p.truth().podInPerTick, moved / Math.abs(pods[1]), 0.01);
    }

    @Test
    public void rampForwardGivesKvAndKs() throws Exception {
        DriveHarness h = harness();
        DrivePlant.Truth t = h.plant().truth();
        DriveHarness.Run r = h.run("RAMP_FORWARD", Json.obj("rampRate", 0.05, "distanceIn", 120.0), 40);
        assertTrue(r.toString(), r.ok());
        double[] p0 = r.column("p0"), vb = r.column("vbatt");
        double[][] vel = {r.column("vel0"), r.column("vel1"), r.column("vel2"), r.column("vel3")};
        int n = p0.length;
        double[] volts = new double[n], speed = new double[n];
        for (int i = 0; i < n; i++) {
            double v = (vel[0][i] + vel[1][i] + vel[2][i] + vel[3][i]) / 4 * t.wheelInPerTick;
            speed[i] = v > 2 ? v : Double.NaN; // moving rows only
            volts[i] = p0[i] * vb[i];
        }
        double[] fit = DriveHarness.line(speed, volts);
        within("kS", t.kS, fit[0], 0.10);
        within("kV", t.kV, fit[1], 0.03);
    }

    @Test
    public void rampAngularGivesTheTrackWidth() throws Exception {
        DriveHarness h = harness();
        DrivePlant.Truth t = h.plant().truth();
        DriveHarness.Run r = h.run("RAMP_ANGULAR", Json.obj("rampRate", 0.05, "turns", 4.0), 40);
        assertTrue(r.toString(), r.ok());
        double[] gz = r.column("gz");
        double[][] vel = {r.column("vel0"), r.column("vel1"), r.column("vel2"), r.column("vel3")};
        double[] surface = new double[gz.length], omega = new double[gz.length];
        for (int i = 0; i < gz.length; i++) {
            surface[i] = (-vel[0][i] + vel[1][i] - vel[2][i] + vel[3][i]) / 4 * t.wheelInPerTick;
            omega[i] = Math.abs(gz[i]) > 0.3 ? gz[i] : Double.NaN;
        }
        double[] fit = DriveHarness.line(omega, surface);
        // mecanum: surface = omega × (track + wheelbase) / 2, which is Road Runner's track width for this robot
        within("track width", t.rrTrackWidthIn(), fit[1], 0.02);
    }

    @Test
    public void spinOffsetsGiveThePodOffsets() throws Exception {
        DriveHarness h = harness();
        DrivePlant.Truth t = h.plant().truth();
        DriveHarness.Run r = h.run("SPIN_OFFSETS", Json.obj(), 20);
        assertTrue(r.toString(), r.ok());
        Map<String, Object> v = r.values();
        assertEquals(Boolean.TRUE, v.get("accepted"));
        double dx = DriveHarness.num(v, "dx"), dy = DriveHarness.num(v, "dy"), th = DriveHarness.num(v, "dh");
        // With zero configured offsets, a turn of th about the center moves the estimate by
        // dx = -yF sin(th) - xS (1 - cos(th)),  dy = -yF (1 - cos(th)) + xS sin(th).
        double a = -Math.sin(th), b = -(1 - Math.cos(th)), c = -(1 - Math.cos(th)), d = Math.sin(th);
        double det = a * d - b * c;
        double forwardPodY = (dx * d - b * dy) / det, strafePodX = (a * dy - c * dx) / det;
        assertEquals("forward pod y", t.forwardPodY, forwardPodY, 0.25);
        assertEquals("strafe pod x", t.strafePodX, strafePodX, 0.25);
        // and the configured offsets came back after the measurement
        assertEquals(t.forwardPodY, h.plant().config().forwardPodY, 0);
        assertEquals(t.strafePodX, h.plant().config().strafePodX, 0);
    }

    @Test
    public void brakeTrialsGiveTheForwardAndLateralCoastCoefficients() throws Exception {
        for (String dir : new String[]{"forward", "left"}) {
            DriveHarness h = harness();
            DrivePlant.Truth t = h.plant().truth();
            DriveHarness.Run r = h.run("BRAKE", Json.obj("direction", dir), 120);
            assertTrue(r.toString(), r.ok());
            List<Map<String, Object>> trials = DriveHarness.trials(r);
            assertEquals(5, trials.size());
            double[] v = new double[trials.size()], d = new double[trials.size()];
            for (int i = 0; i < v.length; i++) {
                v[i] = DriveHarness.num(trials.get(i), "speed");
                d[i] = DriveHarness.num(trials.get(i), "brakeIn");
            }
            double[] fit = DriveHarness.brakeFit(v, d);
            boolean fwd = "forward".equals(dir);
            within(dir + " brake a", fwd ? t.coastA : t.coastALateral, fit[0], 0.10);
            within(dir + " brake b", fwd ? t.coastB : t.coastBLateral, fit[1], 0.10);
        }
    }

    @Test
    public void headingBrakeTrialsGiveTheHeadingCoastCoefficients() throws Exception {
        DriveHarness h = harness();
        DrivePlant.Truth t = h.plant().truth();
        DriveHarness.Run r = h.run("HEADING_BRAKE", Json.obj(), 120);
        assertTrue(r.toString(), r.ok());
        List<Map<String, Object>> trials = DriveHarness.trials(r);
        assertEquals(12, trials.size());
        double[] w = new double[trials.size()], ang = new double[trials.size()];
        for (int i = 0; i < w.length; i++) {
            w[i] = DriveHarness.num(trials.get(i), "omega");
            ang[i] = DriveHarness.num(trials.get(i), "angle");
        }
        double[] fit = DriveHarness.brakeFit(w, ang);
        within("heading brake a", t.coastAHeading, fit[0], 0.10);
        within("heading brake b", t.coastBHeading, fit[1], 0.10);
    }

    @Test
    @SuppressWarnings("unchecked")
    public void vmaxGivesTheTopSpeedAtTheSaggedBattery() throws Exception {
        DriveHarness h = harness();
        DrivePlant.Truth t = h.plant().truth();
        DriveHarness.Run r = h.run("VMAX", Json.obj("distanceIn", 72.0), 30);
        assertTrue(r.toString(), r.ok());
        for (String dir : new String[]{"forward", "left"}) {
            Map<String, Object> m = (Map<String, Object>) r.values().get(dir);
            double volts = DriveHarness.num(m, "batteryV");
            assertTrue("the battery sags at full power: " + volts, volts < t.openCircuitVolts - 0.05);
            within(dir + " max velocity", t.topSpeed(volts, "left".equals(dir)), DriveHarness.num(m, "maxVelocity"), 0.03);
        }
    }

    @Test
    public void jitteredLoopsAtEveryPeriodStillRecoverKv() throws Exception {
        for (double dt : new double[]{0.005, 0.02, 0.05}) {
            DriveHarness h = harness();
            h.dt = dt;
            h.jitter = 0.2;
            DrivePlant.Truth t = h.plant().truth();
            DriveHarness.Run r = h.run("RAMP_FORWARD", Json.obj("rampRate", 0.05, "distanceIn", 120.0), 40);
            assertTrue(dt + ": " + r, r.ok());
            double[] p0 = r.column("p0"), vb = r.column("vbatt"), v0 = r.column("vel0"), v3 = r.column("vel3");
            double[] volts = new double[p0.length], speed = new double[p0.length];
            for (int i = 0; i < p0.length; i++) {
                double v = (v0[i] + v3[i]) / 2 * t.wheelInPerTick;
                speed[i] = v > 2 ? v : Double.NaN;
                volts[i] = p0[i] * vb[i];
            }
            double[] fit = DriveHarness.line(speed, volts);
            within(dt + " s loop kV", t.kV, fit[1], 0.03);
            within(dt + " s loop kS", t.kS, fit[0], 0.10);
        }
    }

    @Test
    public void everyTestRestoresTheDriveOnce() throws Exception {
        DriveHarness h = harness();
        h.run("DIRECTIONS", Json.obj(), 30);
        h.run("IMU", Json.obj(), 30);
        h.run("TRANSLATIONAL_ID", Json.obj(), 30);
        assertEquals(h.rig.io.prepareCount(), h.rig.io.restoreCount());
        assertEquals(3, h.rig.io.restoreCount());
        for (int i = 0; i < DrivePlant.MOTORS; i++) assertEquals(0, h.plant().power(i), 0);
    }
}
