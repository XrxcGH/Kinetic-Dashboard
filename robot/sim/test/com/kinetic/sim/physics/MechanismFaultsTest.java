// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Each mechanism SimFaults flag (MECHANISM-TOOLS-SPEC §5.1) changes the plants and SimMotor the way it says. */
public class MechanismFaultsTest {
    private static final double MID = 0.4;

    private static BatteryModel ideal() {
        return new BatteryModel(12, 0);
    }

    private static MotorModel m312() {
        return MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    /** A correctly wired two-motor lift (right motor mirrored and REVERSE in code) at mid travel, with faults. */
    private static ElevatorPlant lift(SimFaults f) {
        SimMotor left = new SimMotor("liftLeft", m312());
        SimMotor right = new SimMotor("liftRight", m312());
        right.setDirection(SimMotor.Direction.REVERSE);
        ElevatorPlant p = new ElevatorPlant(3, 0.019, 0, 0.8, left, right);
        p.mount(1, -1);
        p.friction(5, 0);
        p.faults(f);
        p.placeAt(MID);
        return p;
    }

    private static SimFaults on(String flag) {
        SimFaults f = new SimFaults();
        f.set(flag, true, Double.NaN);
        return f;
    }

    private static void run(ElevatorPlant p, double leader, double follower, double seconds) {
        p.motor(0).setPower(leader);
        p.motor(1).setPower(follower);
        p.advance(seconds, ideal());
        p.motor(0).setPower(0);
        p.motor(1).setPower(0);
    }

    @Test
    public void healthyLiftMovesUpAndBothEncodersAgree() {
        ElevatorPlant p = lift(new SimFaults());
        run(p, 0.6, 0.6, 0.3);
        assertTrue(p.heightM() > MID);
        int l = p.motor(0).getCurrentPosition();
        int r = p.motor(1).getCurrentPosition();
        assertTrue(l > 0);
        assertEquals(l, r, 1);
        // each motor alone moves the leader's encoder up
        ElevatorPlant q = lift(new SimFaults());
        run(q, 0.8, 0, 0.2);
        assertTrue(q.motor(0).getCurrentPosition() > 0);
        ElevatorPlant s = lift(new SimFaults());
        run(s, 0, 0.8, 0.2);
        assertTrue(s.motor(0).getCurrentPosition() > 0);
    }

    @Test
    public void reversedMotorMovesTheWrongWayAndTheEncoderShowsIt() {
        ElevatorPlant p = lift(on(SimFaults.REVERSED_MOTOR));
        run(p, 0.6, 0.6, 0.3);
        assertTrue(p.heightM() < MID);
        assertTrue(p.motor(0).getCurrentPosition() < 0);
        assertTrue(p.motor(1).getCurrentPosition() < 0);
    }

    @Test
    public void reversedEncoderCountsDownWhileTheLiftGoesUp() {
        ElevatorPlant p = lift(on(SimFaults.REVERSED_ENCODER));
        run(p, 0.6, 0.6, 0.3);
        assertTrue(p.heightM() > MID);
        assertTrue(p.motor(0).getCurrentPosition() < 0);
        assertTrue(p.motor(0).getVelocity() <= 0);
        assertEquals(p.motor(0).getCurrentPosition(), p.motor(1).getCurrentPosition(), 1);
    }

    @Test
    public void swappedMotorsDriveEachOthersMotor() {
        ElevatorPlant p = lift(on(SimFaults.SWAPPED_MOTORS));
        p.motor(1).setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        run(p, 0.8, 0, 0.2); // the leader's port now turns the mirrored motor
        assertTrue(p.heightM() < MID);
        assertTrue(p.motor(0).getCurrentPosition() < 0);
        assertEquals(0, p.motor(1).getCurrent(), 0); // follower port's motor (the left one) is idle
        assertTrue(p.motor(0).getCurrent() > 0);
    }

    @Test
    public void followerReversedFightsTheLeaderAndItsEncoderDisagrees() {
        ElevatorPlant p = lift(on(SimFaults.FOLLOWER_REVERSED));
        run(p, 0.8, 0, 0.2);
        assertTrue("the leader alone still lifts", p.motor(0).getCurrentPosition() > 0);
        assertTrue("the follower's encoder reads the other way", p.motor(1).getCurrentPosition() < 0);
        ElevatorPlant q = lift(on(SimFaults.FOLLOWER_REVERSED));
        run(q, 0, 0.8, 0.2);
        assertTrue("the follower alone moves the leader's encoder down", q.motor(0).getCurrentPosition() < 0);
        // together they fight: far less travel than a healthy pair
        ElevatorPlant fight = lift(on(SimFaults.FOLLOWER_REVERSED));
        ElevatorPlant healthy = lift(new SimFaults());
        run(fight, 0.6, 0.6, 0.3);
        run(healthy, 0.6, 0.6, 0.3);
        assertTrue(Math.abs(fight.heightM() - MID) < 0.5 * Math.abs(healthy.heightM() - MID));
        assertTrue(fight.motor(0).getCurrent() > 0.5 * m312().stallCurrentA * 0.6);
    }

    @Test
    public void followerReversedWithoutEncoderReadsNothing() {
        ElevatorPlant p = lift(on(SimFaults.FOLLOWER_REVERSED_NO_ENCODER));
        run(p, 0, 0.8, 0.2);
        assertTrue(p.motor(0).getCurrentPosition() < 0);
        assertFalse(p.motor(1).encoderConnected());
        assertEquals(0, p.motor(1).getCurrentPosition());
        assertEquals(0, p.motor(1).getVelocity(), 0);
        assertTrue(p.motor(0).encoderConnected());
    }

    @Test
    public void deadEncoderKeepsItsCount() {
        SimFaults f = new SimFaults();
        ElevatorPlant p = lift(f);
        run(p, 0.6, 0.6, 0.2);
        int before = p.motor(0).getCurrentPosition();
        assertTrue(before > 0);
        f.set(SimFaults.ENCODER_DEAD, true, Double.NaN);
        double h = p.heightM();
        run(p, 0.6, 0.6, 0.2);
        assertTrue(p.heightM() > h);
        assertEquals(before, p.motor(0).getCurrentPosition());
        assertEquals(0, p.motor(0).getVelocity(), 0);
        assertTrue("only the leader's encoder died", p.motor(1).getCurrentPosition() > before);
        f.set(SimFaults.ENCODER_DEAD, false, Double.NaN);
        run(p, 0, 0, 0.001);
        assertEquals(p.motor(1).getCurrentPosition(), p.motor(0).getCurrentPosition(), 1);
    }

    @Test
    public void bindingAddsFrictionAsAFractionOfStallTorque() {
        SimMotor a = new SimMotor("a", m312());
        SimMotor b = new SimMotor("b", m312());
        SimpleMotorPlant free = new SimpleMotorPlant(0.01, a);
        SimpleMotorPlant bound = new SimpleMotorPlant(0.01, b);
        SimFaults f = new SimFaults();
        f.set(SimFaults.BINDING, true, Double.NaN); // 0.2 of stall torque
        bound.faults(f);
        a.setPower(0.15);
        b.setPower(0.15);
        free.advance(0.5, ideal());
        bound.advance(0.5, ideal());
        assertTrue(free.velocity() > 0);
        assertEquals(0, bound.velocity(), 0);
        b.setPower(0.4);
        bound.advance(0.5, ideal());
        assertTrue(bound.velocity() > 0);
    }

    @Test
    public void backlashLetsTheEncoderMoveBeforeTheMechanism() {
        SimMotor m = new SimMotor("turret", m312(), 20000, EncoderModel.DEFAULT_WINDOW_S,
                EncoderModel.DEFAULT_QUANTUM_CPS);
        SimpleMotorPlant p = new SimpleMotorPlant(0.02, m);
        p.coulomb(0.05);
        SimFaults f = new SimFaults();
        f.set(SimFaults.BACKLASH, true, 10); // 10 degrees of play, centered at the start
        p.faults(f);
        m.setPower(0.3);
        p.advance(0.005, ideal());
        assertEquals("the play is not taken up yet", 0, p.position(), 0);
        assertTrue(p.motorPosition() > 0.002);
        assertTrue(m.getCurrentPosition() > 0);
        p.advance(1, ideal());
        assertTrue(p.position() > 0.1);
        assertEquals(Math.toRadians(5), p.motorPosition() - p.position(), 1e-6);
        // reversing crosses the whole play before the mechanism turns back
        m.setPower(-0.3);
        p.advance(0.005, ideal());
        assertTrue(p.motorPosition() - p.position() < Math.toRadians(5) - 1e-6);
        assertTrue("the mechanism still coasts forward", p.velocity() > 0);
        p.advance(1, ideal());
        assertTrue(p.velocity() < 0);
        assertEquals(-Math.toRadians(5), p.motorPosition() - p.position(), 1e-6);
    }

    @Test
    public void armBacklashOptionHoldsTheArmOnOneSideOfThePlay() {
        ArmPlant a = new ArmPlant(0.5, 0.2, Math.toRadians(-90), Math.toRadians(90), 0, new SimMotor("arm", m312()));
        a.backlashDeg(4);
        a.motor(0).setPower(a.gravityHoldVolts() / 12 * 1.5);
        a.advance(0.5, ideal());
        assertTrue(a.angleRad() > 0);
        assertEquals(Math.toRadians(2), a.motorPosition() - a.angleRad(), 1e-6);
    }

    @Test
    public void beltSlipMakesTheEncoderOverCount() {
        SimMotor m = new SimMotor("intake", m312());
        SimpleMotorPlant p = new SimpleMotorPlant(0.002, m);
        p.faults(on(SimFaults.BELT_SLIP)); // 0.1 of the motion lost
        m.setPower(1);
        p.advance(1, ideal());
        double encoderTurns = m.getCurrentPosition() / p.countsPerUnit(0);
        assertEquals(1 / 0.9, encoderTurns / p.position(), 0.005);
        // slower than a healthy roller
        SimMotor n = new SimMotor("roller", m312());
        SimpleMotorPlant q = new SimpleMotorPlant(0.002, n);
        n.setPower(1);
        q.advance(1, ideal());
        assertEquals(0.9, p.velocity() / q.velocity(), 0.005);
        assertEquals(1, n.getCurrentPosition() / q.countsPerUnit(0) / q.position(), 0.005);
    }

    @Test
    public void batterySagAddsResistanceWhileOn() {
        SimFaults f = new SimFaults();
        ElevatorPlant p = lift(f);
        BatteryModel b = new BatteryModel(13, 0.03);
        b.setExtraOhms(0.01); // a fixture's own sag stays
        p.motor(0).setPower(1);
        p.motor(1).setPower(1);
        p.advance(2, b);
        double healthy = b.volts();
        f.set(SimFaults.BATTERY_SAG, true, Double.NaN);
        p.advance(0.1, b);
        assertEquals(0.01 + 0.15, b.extraOhms(), 1e-12);
        assertTrue(b.volts() < healthy - 1);
        f.set(SimFaults.BATTERY_SAG, false, Double.NaN);
        p.advance(0.1, b);
        assertEquals(0.01, b.extraOhms(), 1e-12);
        assertEquals(healthy, b.volts(), 1e-6);
    }

    @Test
    public void batterySagCountsOnceForMechanismsAdvancedOneAtATime() {
        SimFaults f = on(SimFaults.BATTERY_SAG);
        ElevatorPlant lift = lift(f);
        ArmPlant arm = new ArmPlant(0.5, 0.2, Double.NaN, Double.NaN, 0, new SimMotor("arm", m312()));
        arm.faults(f);
        BatteryModel b = new BatteryModel(13, 0.03);
        lift.advance(0.01, b);
        arm.advance(0.01, b);
        lift.advance(0.01, b);
        assertEquals(0.15, b.extraOhms(), 1e-12);
        f.set(SimFaults.BATTERY_SAG, false, Double.NaN);
        arm.advance(0.01, b); // whichever mechanism runs next takes the sag away
        assertEquals(0, b.extraOhms(), 1e-12);
        lift.advance(0.01, b);
        assertEquals(0, b.extraOhms(), 1e-12);
    }

    @Test
    public void motorLeftInRunUsingEncoderIsRecordedAndRestored() {
        SimFaults f = on(SimFaults.LEFT_IN_RUN_USING_ENCODER);
        ElevatorPlant p = lift(f);
        SimMotor m = p.motor(0);
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, m.mode());
        m.prepareForTest(false, f);
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, m.previousRunMode());
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, m.mode());
        p.motor(1).prepareForTest(false, f);
        run(p, 0.6, 0.6, 0.2); // the test runs normally
        assertTrue(p.heightM() > MID);
        m.restore();
        p.motor(1).restore();
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, m.mode());
        try {
            m.setPower(0.3);
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("RUN_USING_ENCODER"));
        }
    }

    @Test
    public void frictionlessLiftFallsInFloatOnly() {
        // 30 N of slide friction holds 3 kg in FLOAT
        ElevatorPlant held = lift(new SimFaults());
        held.friction(30, 0);
        ElevatorPlant falls = lift(on(SimFaults.FRICTIONLESS_FLOAT));
        falls.friction(30, 0);
        ElevatorPlant braked = lift(on(SimFaults.FRICTIONLESS_FLOAT));
        braked.friction(30, 0);
        for (int i = 0; i < 2; i++) {
            held.motor(i).setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
            falls.motor(i).setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        }
        held.advance(1, ideal());
        falls.advance(1, ideal());
        braked.advance(1, ideal());
        assertEquals(MID, held.heightM(), 1e-12);
        assertEquals(MID, braked.heightM(), 1e-12);
        assertTrue(falls.atLowerStop());
    }

    @Test
    public void velocityWrapsOnlyWhileTheFlagIsOn() {
        // a fast motor with a high-resolution encoder: about 104,000 counts/s, past the 16-bit range
        SimMotor m = new SimMotor("launcher", m312(), 20000, EncoderModel.DEFAULT_WINDOW_S,
                EncoderModel.DEFAULT_QUANTUM_CPS);
        SimpleMotorPlant p = new SimpleMotorPlant(0.002, m);
        SimFaults f = new SimFaults();
        p.faults(f);
        m.setPower(1);
        p.advance(1, ideal());
        double truth = m.getVelocity();
        assertTrue(truth > 32767);
        assertEquals(p.velocity() * 20000 / (2 * Math.PI), truth, 41);
        f.set(SimFaults.VELOCITY_WRAP, true, Double.NaN);
        p.advance(0.001, ideal());
        double wrapped = m.getVelocity();
        assertTrue(wrapped >= -32768 && wrapped <= 32767);
        double k = Math.round((m.trueVelocity() - wrapped) / 65536);
        assertTrue(k != 0);
        assertEquals(m.trueVelocity(), wrapped + 65536 * k, 21);
    }
}
