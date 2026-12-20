package com.kinetic.desktop.physics;

import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ServoImplEx;

import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** Servo models from the sim file: range, speed, PWM range, output off, and continuous rotation. */
public class ServoModelTest {
    @Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    @Test
    public void positionServoMovesAtItsRatedSpeedOverItsRange() {
        PhysicsBench b = new PhysicsBench();
        Servo claw = b.hardware.hardwareMap().servo.get("claw");
        ServoModel model = b.physics.servo("claw");
        assertEquals(135, model.angleDeg(), 1e-9); // the middle of 270 degrees until commanded
        claw.setPosition(1.0);
        b.physics.step(0.25); // 0.25 s per 60 degrees
        assertEquals(195, model.angleDeg(), 1e-6);
        b.physics.step(1.0);
        assertEquals(270, model.angleDeg(), 1e-6);
        assertEquals(1.0, model.position(), 1e-9);
        claw.setPosition(0.25);
        b.physics.step(2.0);
        assertEquals(67.5, model.angleDeg(), 1e-6);
    }

    @Test
    public void widerPwmRangeMovesFurtherAndOutputOffStopsIt() {
        PhysicsBench b = new PhysicsBench();
        ServoImplEx claw = (ServoImplEx) b.hardware.hardwareMap().servo.get("claw");
        ServoModel model = b.physics.servo("claw");
        claw.setPwmRange(new PwmControl.PwmRange(500, 2500));
        claw.setPosition(0);
        b.physics.step(2.0);
        assertEquals(-15, model.angleDeg(), 1e-6); // 100 µs below the default range at 0.15 degrees per µs
        claw.setPosition(1);
        b.physics.step(0.5);
        double moving = model.angleDeg();
        claw.setPwmDisable();
        b.physics.step(1.0);
        assertEquals(moving, model.angleDeg(), 1e-9);
    }

    @Test
    public void continuousRotationServoTurnsAtItsPowerTimesItsFreeSpeed() {
        PhysicsBench b = new PhysicsBench();
        CRServo intake = b.hardware.hardwareMap().crservo.get("intake");
        ServoModel model = b.physics.servo("intake");
        assertTrue(model.isContinuous());
        intake.setPower(1);
        b.physics.step(1.0);
        assertEquals(300, model.angleDeg(), 1e-6); // 50 rpm = 300 degrees per second
        intake.setPower(-0.5);
        b.physics.step(1.0);
        assertEquals(150, model.angleDeg(), 1e-6);
        assertEquals(-150, model.speedDegPerSec(), 1e-6);
    }
}
