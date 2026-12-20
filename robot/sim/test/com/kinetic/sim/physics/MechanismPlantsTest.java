// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The mechanism plants and SimMotor (MECHANISM-TOOLS-SPEC §5.1): validation messages, gravity hold volts equal to the
 * truth kG, cosine gravity, hard stops, battery coupling, the catalog motor fallback, and SimMotor's run-mode refusal.
 */
public class MechanismPlantsTest {
    /** A battery with no sag: power times 12 V reaches the motor. */
    private static BatteryModel ideal() {
        return new BatteryModel(12, 0);
    }

    private static MotorModel m312() {
        return MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    private static SimMotor motor(String name) {
        return new SimMotor(name, m312());
    }

    /** A two-motor lift wired correctly: the right motor is mirrored (mount -1) and set to REVERSE in code. */
    private static ElevatorPlant lift() {
        SimMotor left = motor("liftLeft");
        SimMotor right = motor("liftRight");
        right.setDirection(SimMotor.Direction.REVERSE);
        ElevatorPlant p = new ElevatorPlant(3, 0.019, 0, 0.8, left, right);
        p.mount(1, -1);
        p.friction(5, 0);
        return p;
    }

    private static void power(SimpleMotorPlant p, double power) {
        for (int i = 0; i < p.motorCount(); i++) p.motor(i).setPower(power);
    }

    /** Displacement (native units) after holding {@code power} for 0.2 s from rest at {@code start}. */
    private static double displacement(SimpleMotorPlant p, double start, double power) {
        p.place(start);
        power(p, power);
        p.advance(0.2, ideal());
        double d = p.position() - start;
        power(p, 0);
        return d;
    }

    /** Smallest power that moves the mechanism up from rest at {@code start} (bisection). */
    private static double upThreshold(SimpleMotorPlant p, double start) {
        double lo = -1, hi = 1;
        for (int i = 0; i < 50; i++) {
            double mid = (lo + hi) / 2;
            if (displacement(p, start, mid) > 0) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    /** Largest power that lets the mechanism move down from rest at {@code start} (bisection). */
    private static double downThreshold(SimpleMotorPlant p, double start) {
        double lo = -1, hi = 1;
        for (int i = 0; i < 50; i++) {
            double mid = (lo + hi) / 2;
            if (displacement(p, start, mid) < 0) lo = mid;
            else hi = mid;
        }
        return lo;
    }

    private static void assertThrows(String expectedPart, Runnable r) {
        try {
            r.run();
            fail("expected a refusal containing: " + expectedPart);
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains(expectedPart));
            assertTrue(e.getMessage(), e.getMessage().endsWith("."));
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage(), e.getMessage().contains(expectedPart));
            assertTrue(e.getMessage(), e.getMessage().endsWith("."));
        }
    }

    // ---------------------------------------------------------------------------------------------- validation

    @Test
    public void refusesBadParametersInPlainLanguage() {
        assertThrows("inertia must be more than zero", new Runnable() {
            public void run() {
                new SimpleMotorPlant(0, motor("a"));
            }
        });
        assertThrows("needs at least one motor", new Runnable() {
            public void run() {
                new SimpleMotorPlant(1);
            }
        });
        assertThrows("listed twice", new Runnable() {
            public void run() {
                SimMotor a = motor("a");
                new SimpleMotorPlant(1, a, a);
            }
        });
        assertThrows("already drives another simulated mechanism", new Runnable() {
            public void run() {
                SimMotor a = motor("a");
                new SimpleMotorPlant(1, a);
                new SimpleMotorPlant(1, a);
            }
        });
        assertThrows("moving mass must be more than zero kilograms", new Runnable() {
            public void run() {
                new ElevatorPlant(0, 0.02, 0, 1, motor("a"));
            }
        });
        assertThrows("spool radius must be more than zero meters", new Runnable() {
            public void run() {
                new ElevatorPlant(2, -0.02, 0, 1, motor("a"));
            }
        });
        assertThrows("bottom stop (1.0 m) must be below its top stop (0.5 m)", new Runnable() {
            public void run() {
                new ElevatorPlant(2, 0.02, 1, 0.5, motor("a"));
            }
        });
        assertThrows("needs both hard stops", new Runnable() {
            public void run() {
                new ElevatorPlant(2, 0.02, Double.NaN, 0.5, motor("a"));
            }
        });
        assertThrows("arm's mass must be more than zero", new Runnable() {
            public void run() {
                new ArmPlant(-1, 0.2, -1, 1, 0, motor("a"));
            }
        });
        assertThrows("pivot to its center of mass must be more than zero", new Runnable() {
            public void run() {
                new ArmPlant(1, 0, -1, 1, 0, motor("a"));
            }
        });
        assertThrows("starting angle (2.0 rad) is above its upper hard stop (1.0 rad)", new Runnable() {
            public void run() {
                new ArmPlant(1, 0.2, -1, 1, 2, motor("a"));
            }
        });
        assertThrows("starting height (-0.1 m) is below its bottom stop (0.0 m)", new Runnable() {
            public void run() {
                lift().placeAt(-0.1);
            }
        });
        assertThrows("kA must be more than zero", new Runnable() {
            public void run() {
                new KvKaPlant(KvKaPlant.Gravity.NONE, 0.1, 0.01, 0, 0, 100, motor("a"));
            }
        });
        assertThrows("kS must be zero or more volts", new Runnable() {
            public void run() {
                new KvKaPlant(KvKaPlant.Gravity.NONE, -0.1, 0.01, 0.001, 0, 100, motor("a"));
            }
        });
        assertThrows("kG must be 0 when the gravity type is NONE", new Runnable() {
            public void run() {
                new KvKaPlant(KvKaPlant.Gravity.NONE, 0.1, 0.01, 0.001, 1, 100, motor("a"));
            }
        });
        assertThrows("counts per unit must be more than zero", new Runnable() {
            public void run() {
                new KvKaPlant(KvKaPlant.Gravity.STATIC, 0.1, 0.01, 0.001, 1, 0, motor("a"));
            }
        });
        assertThrows("mount is +1 or -1", new Runnable() {
            public void run() {
                new SimpleMotorPlant(1, motor("a")).mount(0, 2);
            }
        });
        assertThrows("lower hard stop", new Runnable() {
            public void run() {
                new SimpleMotorPlant(1, motor("a")).limits(1, 1);
            }
        });
        assertThrows("dry friction must be zero or more", new Runnable() {
            public void run() {
                lift().friction(-1, 0);
            }
        });
        assertThrows("need a battery model", new Runnable() {
            public void run() {
                lift().advance(1, null);
            }
        });
        assertThrows("zero or more seconds", new Runnable() {
            public void run() {
                lift().advance(-1, ideal());
            }
        });
        assertThrows("needs a name", new Runnable() {
            public void run() {
                new SimMotor(" ", m312());
            }
        });
        assertThrows("needs a motor model", new Runnable() {
            public void run() {
                new SimMotor("a", null);
            }
        });
        assertThrows("velocity step of a must be zero or more", new Runnable() {
            public void run() {
                new SimMotor("a", m312(), 537.7, 0.05, -1);
            }
        });
        // a refused mechanism leaves its motors free for the next try
        SimMotor reused = motor("reused");
        try {
            new KvKaPlant(KvKaPlant.Gravity.NONE, 0.1, 0.01, 0.001, 0, -5, reused);
            fail();
        } catch (IllegalArgumentException expected) {
            // refused before the motor was claimed
        }
        try {
            new ElevatorPlant(2, 0.02, 1, 0.5, reused);
            fail();
        } catch (IllegalArgumentException expected) {
            // refused before the motor was claimed
        }
        new ArmPlant(1, 0.2, -1, 1, 0, reused);
        // a mechanism refused because one of its motors is taken leaves its other motors free too
        final SimMotor free = motor("free");
        final SimMotor taken = motor("taken");
        new SimpleMotorPlant(1, taken);
        assertThrows("taken already drives another simulated mechanism", new Runnable() {
            public void run() {
                new SimpleMotorPlant(1, free, taken);
            }
        });
        new SimpleMotorPlant(1, free);
    }

    // ---------------------------------------------------------------------------------------------- gravity

    @Test
    public void liftHoldProbeFindsTheTruthKgAndKs() {
        ElevatorPlant p = lift();
        double mid = 0.4 / 0.019;
        double up = upThreshold(p, mid) * 12;
        double down = downThreshold(p, mid) * 12;
        double kG = p.gravityHoldVolts(0.4);
        double kS = p.staticFrictionVolts();
        assertEquals(kG, (up + down) / 2, kG * 0.01);
        assertEquals(kS, (up - down) / 2, kS * 0.01);
        // the expected numbers, from the 312 RPM motor: two motors, 3 kg on a 19 mm spool
        double perVolt = 2 * m312().ktNmPerAmp / m312().resistanceOhm;
        assertEquals(3 * SimpleMotorPlant.GRAVITY * 0.019 / perVolt, kG, 1e-9);
    }

    @Test
    public void springMakesKgChangeWithHeight() {
        ElevatorPlant p = lift();
        p.spring(15, 1.2); // tubing helping the lift up, slack above the top
        double low = p.gravityHoldVolts(0.2);
        double high = p.gravityHoldVolts(0.6);
        assertTrue("tubing helps less higher up", high > low);
        double up = upThreshold(p, 0.6 / 0.019) * 12;
        double down = downThreshold(p, 0.6 / 0.019) * 12;
        assertEquals(high, (up + down) / 2, high * 0.01);
    }

    @Test
    public void kvKaPlantHoldsAtKgAndRunsAtTheGainsSpeed() {
        KvKaPlant p = new KvKaPlant(KvKaPlant.Gravity.STATIC, 0.3, 0.02, 0.002, 1.1, 50, motor("lift"));
        // inside kG +- kS: still; outside: moves
        assertEquals(0, displacement(p, 0, 1.1 / 12), 0);
        assertEquals(0, displacement(p, 0, (1.1 + 0.25) / 12), 0);
        assertEquals(0, displacement(p, 0, (1.1 - 0.25) / 12), 0);
        assertTrue(displacement(p, 0, (1.1 + 0.35) / 12) > 0);
        assertTrue(displacement(p, 0, (1.1 - 0.35) / 12) < 0);
        // steady speed (V - kS - kG) / kV
        p.place(0);
        power(p, 6.0 / 12);
        p.advance(2, ideal());
        assertEquals((6 - 0.3 - 1.1) / 0.02, p.velocity(), 0.01);
        // the encoder reads countsPerUnit counts per unit
        assertEquals(p.position() * 50, p.motor(0).getCurrentPosition(), 1.01);
        assertEquals(50, p.countsPerUnit(0), 1e-9);
        assertEquals(0.3, p.staticFrictionVolts(), 1e-12);
    }

    @Test
    public void armGravityFollowsTheCosineFromHorizontalForward() {
        ArmPlant a = new ArmPlant(0.5, 0.2, Math.toRadians(-60), Math.toRadians(120), 0, motor("arm"));
        double mgl = 0.5 * SimpleMotorPlant.GRAVITY * 0.2;
        assertEquals(-mgl, a.gravityTorqueNm(0), 1e-9);
        assertEquals(-mgl / 2, a.gravityTorqueNm(Math.toRadians(60)), 1e-9);
        assertEquals(0, a.gravityTorqueNm(Math.toRadians(90)), 1e-9);
        assertEquals(mgl / 2, a.gravityTorqueNm(Math.toRadians(120)), 1e-9);
        // hold probes: level needs kG, 60 degrees up needs half of it
        double level = (upThreshold(a, 0) + downThreshold(a, 0)) / 2 * 12;
        double sixty = (upThreshold(a, Math.toRadians(60)) + downThreshold(a, Math.toRadians(60))) / 2 * 12;
        assertEquals(a.gravityHoldVolts(), level, a.gravityHoldVolts() * 0.01);
        assertEquals(0.5, sixty / level, 0.01);
        assertEquals(a.gravityHoldVolts() / 2, a.gravityHoldVolts(Math.toRadians(60)), 1e-9);
    }

    @Test
    public void kvKaCosineGravityUsesTheHorizontalPosition() {
        KvKaPlant p = new KvKaPlant(KvKaPlant.Gravity.COSINE, 0.1, 0.01, 0.001, 0.8, 10, motor("arm"));
        p.cosine(30, 100); // reads 30 units at horizontal; 100 units per radian
        assertEquals(1, p.gravityFactor(30), 1e-12);
        assertEquals(Math.cos(0.5), p.gravityFactor(80), 1e-12);
        assertEquals(0, p.gravityFactor(30 + 100 * Math.PI / 2), 1e-12);
        double mid = (upThreshold(p, 30) + downThreshold(p, 30)) / 2 * 12;
        assertEquals(0.8, mid, 0.8 * 0.01);
    }

    // ---------------------------------------------------------------------------------------------- hard stops

    @Test
    public void hardStopsClampTheStateAndTheMotorsStall() {
        ElevatorPlant p = lift();
        BatteryModel b = ideal();
        power(p, 1);
        p.advance(3, b);
        assertEquals(0.8, p.heightM(), 1e-12);
        assertTrue(p.atUpperStop());
        assertEquals(0, p.velocity(), 0);
        int counts = p.motor(0).getCurrentPosition();
        p.advance(0.5, b);
        assertEquals(counts, p.motor(0).getCurrentPosition());
        assertEquals(0, p.motor(0).getVelocity(), 0);
        assertEquals(m312().stallCurrentA, p.motor(0).getCurrent(), 1e-6); // stalled at 12 V
        assertEquals(m312().stallCurrentA, p.motor(1).getCurrent(), 1e-6);
        // both encoders count the travel the same way
        double travelCounts = 0.8 / 0.019 * m312().countsPerShaftRev() / (2 * Math.PI);
        assertEquals(travelCounts, p.motor(0).getCurrentPosition(), 1.01);
        assertEquals(travelCounts, p.motor(1).getCurrentPosition(), 1.01);

        power(p, -1);
        p.advance(3, b);
        assertEquals(0, p.heightM(), 1e-12);
        assertTrue(p.atLowerStop());
        assertFalse(p.atUpperStop());

        ArmPlant a = new ArmPlant(1, 0.2, Math.toRadians(-30), Math.toRadians(100), Math.toRadians(-30), motor("arm"));
        a.motor(0).setPower(-0.5);
        a.advance(1, b);
        assertEquals(-30, a.angleDeg(), 1e-9);
        assertEquals(0, a.motor(0).getCurrentPosition());
    }

    // ---------------------------------------------------------------------------------------------- battery

    @Test
    public void freeSpeedMatchesTheMotorModelAtTheSolvedBatteryVolts() {
        SimpleMotorPlant fly = new SimpleMotorPlant(0.002, motor("flywheel"));
        BatteryModel b = new BatteryModel(13, 0.05);
        fly.motor(0).setPower(1);
        fly.advance(3, b);
        assertTrue("free running draws a little current", b.volts() < 13 && b.volts() > 12.9);
        assertEquals(m312().freeSpeedRadPerSec(b.volts()), fly.velocity(), 0.002 * fly.velocity());
        // the hub velocity agrees with the shaft speed within one velocity step
        double cps = fly.velocity() * m312().countsPerShaftRev() / (2 * Math.PI);
        assertEquals(cps, fly.motor(0).getVelocity(), 31);
    }

    @Test
    public void stalledMotorsSagTheBatteryAndSagCutsTorque() {
        ElevatorPlant p = lift();
        BatteryModel b = new BatteryModel(13, 0.03);
        power(p, 1);
        p.advance(3, b);
        assertTrue(p.atUpperStop());
        assertTrue("two stalled motors draw over 15 A", b.loadA() > 15);
        assertEquals(13 - 0.03 * b.loadA(), b.volts(), 1e-6);
        // each motor's current is its stall current at the sagged volts
        assertEquals(b.volts() / m312().resistanceOhm, p.motor(0).getCurrent(), 1e-6);

        // a weak battery makes the same flywheel slower
        SimpleMotorPlant strong = new SimpleMotorPlant(0.002, motor("a"));
        SimpleMotorPlant weak = new SimpleMotorPlant(0.002, motor("b"));
        BatteryModel good = new BatteryModel(13, 0.03);
        BatteryModel tired = new BatteryModel(11.5, 0.03);
        strong.motor(0).setPower(1);
        weak.motor(0).setPower(1);
        strong.advance(0.1, good);
        weak.advance(0.1, tired);
        assertTrue(weak.velocity() < strong.velocity());
    }

    @Test
    public void mechanismsOnOneBatterySagEachOther() {
        SimpleMotorPlant a = new SimpleMotorPlant(0.01, motor("a"));
        SimpleMotorPlant b = new SimpleMotorPlant(0.01, motor("b"));
        a.limits(-0.001, 0.001);
        b.limits(-0.001, 0.001); // both stalled against stops
        a.motor(0).setPower(1);
        b.motor(0).setPower(1);
        BatteryModel alone = new BatteryModel(13, 0.05);
        BatteryModel shared = new BatteryModel(13, 0.05);
        SimpleMotorPlant c = new SimpleMotorPlant(0.01, motor("c"));
        c.limits(-0.001, 0.001);
        c.motor(0).setPower(1);
        c.advance(0.5, alone);
        SimpleMotorPlant.advanceAll(0.5, shared, 0, a, b);
        assertTrue(shared.volts() < alone.volts());
        assertEquals(0.5, a.timeS(), 1e-9); // each plant keeps its own clock
        assertEquals(0.5, c.timeS(), 1e-9);
        assertEquals(500_000_000L, a.nanoTime());
    }

    // ---------------------------------------------------------------------------------------------- catalog

    @Test
    public void unknownCatalogMotorFallsBackToTheBuiltInEstimate() {
        MotorModel.Catalog catalog = MotorModel.Catalog.builtInOnly();
        SimMotor m = SimMotor.fromCatalog("intake", catalog, "no-such-motor");
        assertEquals("no-such-motor", m.motor().id);
        assertTrue(m.isEstimate());
        assertEquals(312, m.motor().freeRpm, 0);
        SimMotor n = SimMotor.fromCatalog("roller", null, MotorModel.FALLBACK_ID);
        assertEquals(MotorModel.FALLBACK_ID, n.motor().id);
        // and the mechanism still runs on it
        SimpleMotorPlant roller = new SimpleMotorPlant(0.001, m);
        m.setPower(0.5);
        roller.advance(1, ideal());
        assertTrue(roller.velocity() > 0);
        assertTrue(m.getCurrentPosition() > 0);
    }

    // ---------------------------------------------------------------------------------------------- SimMotor

    @Test
    public void simMotorRefusesTheHubControllersInPlainLanguage() {
        SimMotor m = motor("liftLeft");
        SimpleMotorPlant p = new SimpleMotorPlant(0.01, m);
        assertNull(m.refusal());
        m.setMode(SimMotor.RunMode.RUN_USING_ENCODER);
        try {
            m.setPower(0.5);
            fail();
        } catch (IllegalStateException e) {
            assertEquals("The simulator cannot drive liftLeft in RUN_USING_ENCODER: the hub's built-in velocity control"
                    + " is not simulated, because its units and loop rate have not been measured on a real hub."
                    + " Set RUN_WITHOUT_ENCODER and control the motor with Kinetic's volts gains instead.", e.getMessage());
        }
        m.setPower(0); // stopping is always accepted
        assertEquals(m.refusal(), SimMotor.refusal("liftLeft", SimMotor.RunMode.RUN_USING_ENCODER));
        m.setMode(SimMotor.RunMode.RUN_TO_POSITION);
        try {
            m.setPower(-1);
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("RUN_TO_POSITION: the hub's built-in position control is not simulated"));
        }
        p.advance(0.5, ideal());
        assertEquals(0, p.position(), 0);

        m.setMode(SimMotor.RunMode.RUN_WITHOUT_ENCODER);
        m.setPower(Double.NaN);
        assertEquals(0, m.power(), 0);
        m.setPower(7);
        assertEquals(1, m.power(), 0);
        p.advance(0.5, ideal());
        assertTrue(m.getCurrentPosition() > 0);

        // STOP_AND_RESET_ENCODER zeroes the count and keeps the motor stopped
        m.setMode(SimMotor.RunMode.STOP_AND_RESET_ENCODER);
        assertEquals(0, m.getCurrentPosition());
        m.setPower(1);
        assertEquals(0, m.drivePower(), 0);
        assertNull(m.refusal());
    }

    @Test
    public void reverseDirectionNegatesPowerAndTheEncoder() {
        SimMotor m = motor("turret");
        SimpleMotorPlant p = new SimpleMotorPlant(0.005, m);
        p.mount(0, -1); // mounted mirrored: REVERSE is the correct wiring
        m.setDirection(SimMotor.Direction.REVERSE);
        m.setPower(0.4);
        p.advance(0.5, ideal());
        assertTrue(p.position() > 0);
        assertTrue(m.getCurrentPosition() > 0);
        assertTrue(m.getVelocity() > 0);
        assertEquals(p.position() * p.countsPerUnit(0), m.getCurrentPosition(), 1.01);
    }

    @Test
    public void prepareForTestRecordsAndRestoreReturnsEverything() {
        SimMotor m = motor("arm");
        m.setMode(SimMotor.RunMode.RUN_USING_ENCODER);
        m.setDirection(SimMotor.Direction.REVERSE);
        m.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        assertNull(m.previousRunMode());
        m.prepareForTest(false, null);
        assertTrue(m.prepared());
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, m.previousRunMode());
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, m.mode());
        assertEquals(SimMotor.ZeroPowerBehavior.BRAKE, m.zeroPowerBehavior());
        m.prepareForTest(true, null); // SWEEP asks for FLOAT; the first recording is kept
        assertEquals(SimMotor.ZeroPowerBehavior.FLOAT, m.zeroPowerBehavior());
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, m.previousRunMode());
        m.setPower(0.3);
        m.setDirection(SimMotor.Direction.FORWARD);
        m.restore();
        assertFalse(m.prepared());
        assertEquals(0, m.power(), 0);
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, m.mode());
        assertEquals(SimMotor.Direction.REVERSE, m.direction());
        assertEquals(SimMotor.ZeroPowerBehavior.FLOAT, m.zeroPowerBehavior());
        m.restore(); // a second restore does nothing and never throws
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, m.mode());
    }

    @Test
    public void brakeSlowsAFallingLiftAndFloatLetsItCoast() {
        ElevatorPlant braked = lift();
        ElevatorPlant coasting = lift();
        for (int i = 0; i < 2; i++) coasting.motor(i).setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        braked.placeAt(0.7);
        coasting.placeAt(0.7);
        braked.advance(0.3, ideal());
        coasting.advance(0.3, ideal());
        assertTrue("gravity beats the friction here", coasting.heightM() < 0.7);
        assertTrue("BRAKE falls slower than FLOAT", braked.heightM() > coasting.heightM());
        assertEquals(0, coasting.motor(0).getCurrent(), 0);
        assertTrue(braked.motor(0).getCurrent() > 0);
    }
}
