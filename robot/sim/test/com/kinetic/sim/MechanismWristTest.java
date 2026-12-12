package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * A wrist on an arm (MECHANISM-TOOLS-SPEC §1.6, item 11 S46): {@link ArmPlant}'s parent-angle input (off by default, so
 * every arm on the robot behaves as before; on, gravity pulls at the wrist's angle plus the arm's, which a
 * {@code KineticGains.gravityAngleOffset} feedforward holds), and the mechanisms profile's wrist demo (the "Sim/Wrist on
 * arm" toggle, off by default). Synthetic values only. Runs after {@link LegacyTopicsTest}, which pins the profile's
 * topics with the toggle off.
 */
public class MechanismWristTest {
    static final double DT = 0.005;
    static final double MASS_KG = 0.3, COM_M = 0.08;

    private static BatteryModel ideal() {
        return new BatteryModel(12, 0);
    }

    private static ArmPlant wrist(String name) {
        MotorModel m = MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
        return new ArmPlant(MASS_KG, COM_M, Math.toRadians(-90), Math.toRadians(90), 0, new SimMotor(name, m));
    }

    @Test
    public void theParentAngleInputIsOffByDefaultAndChangesNothing() {
        ArmPlant plain = wrist("plain");
        ArmPlant cleared = wrist("cleared");
        assertFalse(plain.hasParent());
        assertEquals(0, plain.parentAngleRad(), 0);
        double mgl = MASS_KG * SimpleMotorPlant.GRAVITY * COM_M;
        assertEquals(-mgl * Math.cos(0.3), plain.gravityTorqueNm(0.3), 0);
        // turned on, then off again: bit for bit the same motion as an arm that never had a parent
        cleared.parentAngleRad(Math.toRadians(40)).clearParent();
        assertFalse(cleared.hasParent());
        BatteryModel a = ideal(), b = ideal();
        plain.motor(0).setPower(0.15);
        cleared.motor(0).setPower(0.15);
        for (int i = 0; i < 200; i++) {
            plain.advance(DT, a);
            cleared.advance(DT, b);
        }
        assertEquals(plain.angleRad(), cleared.angleRad(), 0);
        assertEquals(plain.velocity(), cleared.velocity(), 0);
        assertEquals(plain.absoluteAngleRad(), plain.angleRad(), 0);
        // NaN or infinite turns the input off instead of breaking the plant
        cleared.parentAngleRad(Double.NaN);
        assertFalse(cleared.hasParent());
        cleared.parentAngleRad(Double.POSITIVE_INFINITY);
        assertFalse(cleared.hasParent());
    }

    @Test
    public void withAParentGravityPullsAtTheSumOfTheTwoAngles() {
        ArmPlant onArm = wrist("onArm");
        ArmPlant alone = wrist("alone");
        double parent = Math.toRadians(30);
        onArm.parentAngleRad(parent);
        assertTrue(onArm.hasParent());
        assertEquals(parent, onArm.parentAngleRad(), 0);
        for (double deg = -80; deg <= 80; deg += 20) {
            double rad = Math.toRadians(deg);
            assertEquals(alone.gravityTorqueNm(rad + parent), onArm.gravityTorqueNm(rad), 1e-12);
        }
        // in line with an arm pointing straight up, gravity does not turn the wrist
        onArm.parentAngleRad(Math.toRadians(90));
        assertEquals(0, onArm.gravityHoldVolts(0), 1e-9);
        assertEquals(Math.toRadians(90), onArm.absoluteAngleRad(), 1e-12);
        // kG itself (level, no parent) is a property of the wrist, not of the arm it rides on
        assertEquals(alone.gravityHoldVolts(), onArm.gravityHoldVolts(), 0);
    }

    /** Degrees the wrist moves in one second, held by a cosine feedforward with this gravity offset (radians). */
    private static double driftDeg(double parentRad, double offsetRad) {
        ArmPlant w = wrist("wrist");
        w.parentAngleRad(parentRad);
        KineticGains g = new KineticGains().gravity(KineticGains.Gravity.COSINE).cosineZero(0, 1)
                .feedforward(0, 0, 0, w.gravityHoldVolts());
        g.gravityAngleOffset(offsetRad);
        BatteryModel b = ideal();
        double start = w.angleDeg();
        for (int i = 0; i < 200; i++) {
            w.motor(0).setPower(g.feedforwardVolts(w.angleRad(), 0, 0, 0) / 12);
            w.advance(DT, b);
        }
        return w.angleDeg() - start;
    }

    @Test
    public void aGravityOffsetFeedforwardHoldsTheWristWhileTheArmIsTilted() {
        double parent = Math.toRadians(50);
        double held = driftDeg(parent, parent);
        double unheld = driftDeg(parent, 0);
        assertTrue("with the arm's angle as the offset the wrist holds: " + held, Math.abs(held) < 1);
        assertTrue("without it the wrist is pushed up: " + unheld, unheld > 5);
    }

    @Test
    public void theProfilesWristDemoIsOffByDefaultAndFollowsTheArmWhenOn() {
        KineticSim.MechanismRig rig = new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
        rig.setUpTopics();
        assertFalse("the toggle is registered off", Kinetic.toggle(KineticSim.MechanismRig.WRIST_ON_ARM, true));
        Map<String, double[]> motors = new HashMap<String, double[]>();
        Map<String, double[]> servos = new HashMap<String, double[]>();
        rig.addDevices(motors, servos);
        rig.teamInit();
        for (int i = 0; i < 50; i++) {
            rig.step(0.02, null, true, false, 0, 0, 0.5);
            rig.writeBack(motors, servos, false);
        }
        // off: no wrist topic, and the servo holds 0.5 as before
        assertNull(topic(KineticSim.MechanismRig.WRIST_ANGLE));
        assertNull(topic(KineticSim.MechanismRig.WRIST_PARENT));
        assertEquals(0.5, servos.get(KineticSim.MechanismRig.WRIST)[0], 0);
        // on (as the dashboard sets it): each writeBack publishes the wrist's absolute angle, the arm's plus the servo's
        // (0.5 is in line with the arm)
        Topic toggle = topic(KineticSim.MechanismRig.WRIST_ON_ARM);
        assertNotNull(toggle);
        KineticCore.get().topics().setValue(toggle, Boolean.TRUE, 0);
        try {
            rig.writeBack(motors, servos, false);
        } finally {
            KineticCore.get().topics().setValue(toggle, Boolean.FALSE, 0); // later tests see the profile as before
        }
        assertEquals(0.5, servos.get(KineticSim.MechanismRig.WRIST)[0], 0);
        double arm = rig.armPlant.angleDeg();
        assertEquals(KineticSim.MechanismRig.ARM_REST_DEG, arm, 1.0);
        assertEquals(arm, value(KineticSim.MechanismRig.WRIST_PARENT), 1e-9);
        assertEquals(arm, value(KineticSim.MechanismRig.WRIST_ANGLE), 1e-9);
        rig.wristPosition = 1.0;
        rig.publishWrist();
        assertEquals(arm + 90, value(KineticSim.MechanismRig.WRIST_ANGLE), 1e-9);
        assertEquals(10 - 45, KineticSim.MechanismRig.wristAbsoluteDeg(10, 0.25), 1e-12);
    }

    private static Topic topic(String name) {
        return KineticCore.get().topics().get(name);
    }

    private static double value(String name) {
        Topic t = topic(name);
        assertNotNull(name, t);
        return ((Number) t.value()).doubleValue();
    }
}
