package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.TesterSnapshot;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.SimMotor;

import org.junit.Before;
import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The simulator's Device Tester settings snapshot (MECHANISM-TOOLS-SPEC T25, item 11 S47), mirroring
 * {@code KineticDeviceTester}'s {@code snapshot}: a request publishes {@code Tester/Snapshot/<name>} once, on the next
 * sim step, as the library's {@link TesterSnapshot} JSON; settings the simulator does not model (PIDF, the position
 * tolerance) are left out; an unknown device is refused with the robot's text; competition mode drops a queued
 * request (R704); and a snapshot moves nothing, in INIT and while running. The demo robot with the tester's own steps,
 * then the whole simulator with {@code --profile mechanisms}. Synthetic names only; no server.
 */
public class TesterSnapshotSimTest {
    private KineticSim s;

    @Before
    public void setUp() {
        s = new KineticSim();
        s.simHubs = new KineticSim.SimHubs(s, 2);
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.active = KineticCore.DEVICE_TESTER_OPMODE;
        s.state = "RUNNING";
        s.testerReset();
        step(1);
    }

    /** {@code n} sim steps of the tester: queued commands, then the tester (as step() orders them). */
    private void step(int n) {
        for (int i = 0; i < n; i++) {
            s.simTime += KineticSim.DT;
            Runnable r;
            while ((r = s.commands.poll()) != null) r.run();
            s.applyTesterCommands(s.t());
            s.simHubs.tick(s.simTime, 12.6);
        }
    }

    private String refusal(String name) {
        try {
            s.testerCommand(name, "snapshot", 1);
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
        fail("accepted a snapshot of " + name);
        return null;
    }

    private static Topic topic(String device) {
        return KineticCore.get().topics().get(TesterSnapshot.topic(device));
    }

    private static long writes(String device) {
        Topic t = topic(device);
        return t == null ? 0 : t.writeCount();
    }

    private static Map<String, Object> snapshot(String device) {
        Topic t = topic(device);
        assertNotNull("published " + device, t);
        assertTrue(String.valueOf(t.value()), t.value() instanceof String);
        return Json.parseObject((String) t.value());
    }

    @Test
    public void aRequestPublishesTheMotorsSettingsOnceOnTheNextStep() {
        long before = writes(Hardware.INTAKE_MOTOR);
        assertEquals("Reading the settings of " + Hardware.INTAKE_MOTOR,
                s.testerCommand(Hardware.INTAKE_MOTOR, "snapshot", 1));
        assertEquals("not before the sim thread reads it", before, writes(Hardware.INTAKE_MOTOR));
        step(1);
        assertEquals(before + 1, writes(Hardware.INTAKE_MOTOR));
        step(50);
        assertEquals("once per request", before + 1, writes(Hardware.INTAKE_MOTOR));
        Map<String, Object> m = snapshot(Hardware.INTAKE_MOTOR);
        assertEquals(Hardware.INTAKE_MOTOR, m.get("device"));
        assertEquals("DcMotor", m.get("type"));
        assertEquals("RUN_WITHOUT_ENCODER", m.get("mode"));
        assertEquals("FORWARD", m.get("direction"));
        assertEquals("BRAKE", m.get("zeroPower"));
        assertFalse("the simulator has no PIDF", m.containsKey("pidf"));
        assertFalse(m.containsKey("positionTolerance"));
        assertFalse("a motor has no PWM range", m.containsKey("pwm"));
        assertTrue(m.get("t") instanceof Number);
        assertEquals(Hardware.INTAKE_MOTOR + ": settings read", s.testerLast);
    }

    @Test
    public void aVelocityHoldReadsAsRunUsingEncoderAndTheSnapshotMovesNothing() {
        s.testerCommand(Hardware.FLYWHEEL, "velocity", 500);
        step(1);
        double held = s.motors.get(Hardware.FLYWHEEL)[2];
        s.testerCommand(Hardware.FLYWHEEL, "snapshot", 1);
        step(1);
        assertEquals("RUN_USING_ENCODER", snapshot(Hardware.FLYWHEEL).get("mode"));
        assertTrue("the hold goes on", s.testerCmds.containsKey(Hardware.FLYWHEEL));
        assertEquals(held, s.motors.get(Hardware.FLYWHEEL)[2], 1e-9);
        for (String m : new String[]{Hardware.INTAKE_MOTOR, Hardware.FRONT_LEFT_MOTOR}) {
            assertEquals(0, s.motors.get(m)[0], 0);
        }
    }

    @Test
    public void aContinuousServoReportsItsPwmRange() {
        s.testerCommand(Hardware.FEEDER, "pwmLow", 700);
        step(1);
        s.testerCommand(Hardware.FEEDER, "snapshot", 1);
        step(1);
        Map<String, Object> m = snapshot(Hardware.FEEDER);
        assertEquals("CRServo", m.get("type"));
        assertEquals("FORWARD", m.get("direction"));
        assertNull("a servo has no run mode", m.get("mode"));
        assertNull(m.get("zeroPower"));
        @SuppressWarnings("unchecked")
        Map<String, Object> pwm = (Map<String, Object>) m.get("pwm");
        assertEquals(700, ((Number) pwm.get("low")).doubleValue(), 0);
        assertEquals(2400, ((Number) pwm.get("high")).doubleValue(), 0);
        assertEquals(0, s.crServos.get(Hardware.FEEDER)[0], 0);
    }

    @Test
    public void anUnknownDeviceIsRefusedWithTheRobotsText() {
        assertEquals("No motor, servo, or continuous servo named 'noSuchDevice' in the active configuration",
                refusal("noSuchDevice"));
        assertEquals("No motor, servo, or continuous servo named 'imu' in the active configuration", refusal("imu"));
        assertTrue("nothing queued", s.commands.isEmpty());
    }

    @Test
    public void competitionModeDropsAQueuedRequest() {
        long before = writes(Hardware.BACK_LEFT_MOTOR);
        s.testerCommand(Hardware.BACK_LEFT_MOTOR, "snapshot", 1);
        Kinetic.competitionMode(true);
        try {
            step(3);
            assertEquals("never published in competition mode (R704)", before, writes(Hardware.BACK_LEFT_MOTOR));
        } finally {
            Kinetic.competitionMode(false);
        }
        step(3);
        assertEquals("nothing comes back by itself", before, writes(Hardware.BACK_LEFT_MOTOR));
    }

    @Test
    public void aLatchedTripDoesNotRefuseASnapshot() {
        s.simHubs.overCurrent = true;
        s.testerCommand(Hardware.INTAKE_MOTOR, "power", 0.5);
        step(12);
        assertNotNull("latched", s.testerGuard.tripped());
        s.simHubs.overCurrent = false;
        long before = writes(Hardware.INTAKE_MOTOR);
        assertEquals("Reading the settings of " + Hardware.INTAKE_MOTOR,
                s.testerCommand(Hardware.INTAKE_MOTOR, "snapshot", 1));
        step(1);
        assertEquals(before + 1, writes(Hardware.INTAKE_MOTOR));
        assertNotNull("the latch stays", s.testerGuard.tripped());
        assertEquals(0, s.motors.get(Hardware.INTAKE_MOTOR)[0], 0);
    }

    // ------------------------------------------------------------------------------------------------ mechanisms

    @Test
    public void aMechanismPortReportsItsSimulatedMotor() {
        KineticSim m = new KineticSim();
        m.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_MECHANISMS));
        m.mechRig = new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
        m.simHubs = new KineticSim.SimHubs(m, KineticSim.defaultHubs(KineticSim.PROFILE_MECHANISMS));
        for (String d : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            m.motors.put(d, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            m.crServos.put(c, new double[3]);
        }
        m.mechRig.addDevices(m.motors, m.servos);
        m.setUpRoleTopics();
        m.mechRig.setUpTopics();
        m.simHubs.readToggles();
        KineticSim.SimOpModeControl ops = m.new SimOpModeControl();
        ops.init(KineticCore.DEVICE_TESTER_OPMODE);
        int tick = 0;
        m.step(tick++);
        String right = KineticSim.MechanismRig.LIFT_RIGHT, wrist = KineticSim.MechanismRig.WRIST;
        SimMotor port = m.mechRig.snapshotPort(right);
        assertNotNull(port);
        port.setDirection(SimMotor.Direction.REVERSE);
        port.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        // in INIT
        assertEquals("Reading the settings of " + right, m.testerCommand(right, "snapshot", 1));
        assertEquals("Reading the settings of " + wrist, m.testerCommand(wrist, "snapshot", 1));
        m.step(tick++);
        Map<String, Object> lift = snapshot(right);
        assertEquals("REVERSE", lift.get("direction"));
        assertEquals("FLOAT", lift.get("zeroPower"));
        assertEquals(port.mode().name(), lift.get("mode"));
        Map<String, Object> servo = snapshot(wrist);
        assertEquals("Servo", servo.get("type"));
        assertNotNull("the wrist's port has PWM control", servo.get("pwm"));
        ops.start();
        m.step(tick++);
        assertEquals("while running too", "Reading the settings of " + right, m.testerCommand(right, "snapshot", 1));
    }
}
