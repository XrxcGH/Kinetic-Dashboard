package com.kinetic.desktop.physics;

import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Every DcMotor run mode through FIRST's own {@code DcMotorImplEx}, the simulated hub port, the hub firmware's loops,
 * and Kinetic's plants (FTC-SIM-SPEC FS4 tests: RUN_TO_POSITION settles within tolerance for a catalog motor, and the
 * velocity PIDF tracks a step).
 */
public class MotorRunModesTest {
    @Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    @Test
    public void runToPositionSettlesWithinToleranceOnAFreeCatalogMotor() {
        final PhysicsBench b = new PhysicsBench();
        final DcMotorEx m = b.motor("spare");
        m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        m.setTargetPosition(1500);
        m.setMode(DcMotor.RunMode.RUN_TO_POSITION);
        m.setPower(0.8);
        double settled = settle(b, m, 5.0);
        assertTrue("RUN_TO_POSITION settled in " + settled + " s", settled < 2.0);
        // and it stays there, holding, with isBusy false
        b.run(1.0, null);
        assertEquals(1500, m.getCurrentPosition(), m.getTargetPositionTolerance());
        assertFalse(m.isBusy());
        // the speed limit is the power: at 0.8 of the top speed it cannot have got there faster than distance / speed
        double top = m.getMotorType().getAchieveableMaxTicksPerSecond();
        assertTrue(settled > 1500 / (0.8 * top));
    }

    @Test
    public void runToPositionHoldsALiftAgainstGravityBothWays() {
        PhysicsBench b = new PhysicsBench();
        DcMotorEx left = b.motor("liftLeft");
        DcMotorEx right = b.motor("liftRight");
        for (DcMotorEx m : new DcMotorEx[]{left, right}) {
            m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
            m.setTargetPosition(1200);
            m.setMode(DcMotor.RunMode.RUN_TO_POSITION);
            m.setPower(1.0);
        }
        double up = settle(b, left, 5.0);
        assertTrue("up settled in " + up + " s", up < 3.0);
        ElevatorPlant lift = (ElevatorPlant) b.physics.mechanism("Lift");
        double counts = 1200 / b.physics.mechanism("Lift").countsPerUnit(0);
        assertEquals(counts * lift.spoolRadiusM(), lift.heightM(), 0.005);
        for (DcMotorEx m : new DcMotorEx[]{left, right}) m.setTargetPosition(300);
        double down = settle(b, left, 5.0);
        assertTrue("down settled in " + down + " s", down < 3.0);
        b.run(1.0, null);
        assertEquals(300, left.getCurrentPosition(), left.getTargetPositionTolerance());
    }

    /** Seconds until the motor reads within its tolerance and not busy for 0.2 s straight; fails after {@code max}. */
    private static double settle(PhysicsBench b, DcMotorEx m, double max) {
        double t = 0, inside = 0;
        while (t < max) {
            b.physics.step(PhysicsBench.LOOP_S);
            t += PhysicsBench.LOOP_S;
            boolean in = !m.isBusy() && Math.abs(m.getCurrentPosition() - m.getTargetPosition()) <= m.getTargetPositionTolerance();
            inside = in ? inside + PhysicsBench.LOOP_S : 0;
            if (inside >= 0.2 - 1e-9) return t - inside;
        }
        throw new AssertionError("RUN_TO_POSITION did not settle in " + max + " s: at " + m.getCurrentPosition() + " for "
                + m.getTargetPosition());
    }

    @Test
    public void velocityPidfTracksAStep() {
        PhysicsBench b = new PhysicsBench();
        final DcMotorEx m = b.motor("spare");
        m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        checkStep(b, m, 1200);
        checkStep(b, m, 600);
        checkStep(b, m, -900);
    }

    private static void checkStep(PhysicsBench b, DcMotorEx m, double target) {
        double before = m.getVelocity();
        m.setVelocity(target);
        double peak = 0;
        for (int i = 0; i < 25; i++) { // 0.5 s to settle
            b.physics.step(PhysicsBench.LOOP_S);
            peak = Math.max(peak, (m.getVelocity() - before) / (target - before));
        }
        double sum = 0;
        int n = 0;
        for (int i = 0; i < 25; i++) { // then the mean over 0.5 s
            b.physics.step(PhysicsBench.LOOP_S);
            sum += m.getVelocity();
            n++;
        }
        double mean = sum / n;
        assertEquals("tracks " + target, target, mean, Math.abs(target) * 0.03 + 20);
        assertTrue("overshoot " + peak + " for a step to " + target, peak < 1.3);
    }

    @Test
    public void runUsingEncoderScalesPowerByTheTypesTopSpeedAndSetVelocityClosesTheLoop() {
        PhysicsBench b = new PhysicsBench();
        final DcMotorEx m = b.motor("spare");
        m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        m.setPower(0.5);
        b.run(1.0, null);
        double want = 0.5 * m.getMotorType().getAchieveableMaxTicksPerSecondRounded();
        assertEquals(want, m.getVelocity(), want * 0.04);
        // FIRST's controller switches to RUN_USING_ENCODER for a velocity command in RUN_WITHOUT_ENCODER; the hub then
        // runs the loop either way
        DcMotorEx extra = b.motor("extra");
        extra.setVelocity(700);
        b.run(1.0, null);
        assertEquals(700, extra.getVelocity(), 40);
        // a zero target lets go (the zero-power behavior applies)
        m.setPower(0);
        b.run(1.0, null);
        assertEquals(0, m.getVelocity(), 1e-9);
    }

    @Test
    public void runWithoutEncoderIsOpenLoopAndFollowsTheBattery() {
        PhysicsBench b = new PhysicsBench();
        DcMotorEx m = b.motor("spare");
        m.setPower(0.5);
        b.run(1.0, null);
        double v1 = m.getVelocity();
        m.setPower(1.0);
        b.run(1.0, null);
        double v2 = m.getVelocity();
        // a free motor's speed is near proportional to volts (less the friction volts)
        assertTrue(v2 > 1.8 * v1 && v2 < 2.3 * v1);
        // the catalog's free speed at the battery's volts, within the hub's velocity step
        double free = 317.0 / 60 * b.physics.motor("spare").model().encoderCountsPerRev * b.physics.battery().volts() / 12;
        assertEquals(free, v2, free * 0.05);
        assertTrue(m.getCurrent(CurrentUnit.AMPS) > 0.3 && m.getCurrent(CurrentUnit.AMPS) < 2);
    }

    @Test
    public void stopAndResetEncoderZeroesAndStops() {
        PhysicsBench b = new PhysicsBench();
        DcMotorEx m = b.motor("spare");
        m.setPower(0.6);
        b.run(0.5, null);
        assertTrue(m.getCurrentPosition() > 500);
        m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        assertEquals(0, m.getCurrentPosition());
        b.run(1.0, null);
        assertEquals(0, m.getVelocity(), 1e-9);
        m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        m.setPower(0.6);
        b.run(0.2, null);
        assertTrue(m.getCurrentPosition() > 0);
    }

    @Test
    public void brakeHoldsALiftBetterThanFloat() {
        double floatDrop = drop(DcMotor.ZeroPowerBehavior.FLOAT);
        double brakeDrop = drop(DcMotor.ZeroPowerBehavior.BRAKE);
        assertTrue("float " + floatDrop + " m, brake " + brakeDrop + " m", floatDrop > 2 * brakeDrop);
    }

    private static double drop(DcMotor.ZeroPowerBehavior z) {
        PhysicsBench b = new PhysicsBench();
        ElevatorPlant lift = (ElevatorPlant) b.physics.mechanism("Lift");
        lift.placeAt(0.5);
        for (String n : new String[]{"liftLeft", "liftRight"}) {
            b.motor(n).setZeroPowerBehavior(z);
            b.motor(n).setPower(0);
        }
        b.run(0.3, null);
        return 0.5 - lift.heightM();
    }

    @Test
    public void forwardPowerMovesAMechanismPositiveWhateverTheMotorTypesOrientation() {
        PhysicsBench b = new PhysicsBench();
        // FIRST's goBILDA type is counterclockwise: the hub gets the opposite power, and the mount sign undoes it
        DcMotorEx turret = b.motor("turret");
        assertEquals(-1, b.physics.motor("turret").typeSign());
        SimpleMotorPlant plant = b.physics.mechanism("Turret");
        turret.setPower(0.5);
        b.run(0.5, null);
        assertTrue(plant.position() > 0.05);
        assertTrue(turret.getCurrentPosition() > 0);
        assertTrue(b.physics.motor("turret").port().encoderTicks() < 0); // the hub's own frame
        double counts = plant.position() * plant.countsPerUnit(0);
        assertEquals(counts, turret.getCurrentPosition(), 2);
        // REVERSE: the same code power turns it the other way, and the code reads the counts negated
        turret.setDirection(DcMotorSimple.Direction.REVERSE);
        turret.setPower(0.5);
        double before = plant.position();
        b.run(0.5, null);
        assertTrue(plant.position() < before);
        assertEquals(-plant.position() * plant.countsPerUnit(0), turret.getCurrentPosition(), 2);
    }

    @Test
    public void pidfCoefficientsTheCodeSetsAreTheOnesTheHubRuns() {
        PhysicsBench b = new PhysicsBench();
        DcMotorEx m = b.motor("spare");
        m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        m.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, new PIDFCoefficients(0, 0, 0, 0));
        m.setVelocity(1000);
        b.run(0.5, null);
        assertEquals(0, m.getVelocity(), 1e-9);
        // feedforward alone: F = 32767 / top speed reaches about the target with no feedback
        double top = m.getMotorType().getAchieveableMaxTicksPerSecond();
        m.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, new PIDFCoefficients(0, 0, 0, 32767 / top));
        b.run(1.0, null);
        // near the target: the type's top speed (FIRST's 560 ticks at 85% of 300 rpm) is not the catalog motor's
        assertTrue("feedforward alone: " + m.getVelocity(), m.getVelocity() > 800 && m.getVelocity() < 1300);
    }

    @Test
    public void disabledMotorDrivesNothing() {
        PhysicsBench b = new PhysicsBench();
        DcMotorEx m = b.motor("spare");
        m.setPower(1);
        m.setMotorDisable();
        b.run(0.5, null);
        assertEquals(0, m.getVelocity(), 1e-9);
        m.setMotorEnable();
        b.run(0.5, null);
        assertTrue(m.getVelocity() > 1000);
    }
}
