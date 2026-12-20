// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneIO;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * SimTuneIO (plan item 7a S2): run mode, direction, and zero-power recorded, set, and restored (also "motor left in
 * RUN_USING_ENCODER"), FLOAT during a test, the hub-style readings, the limit switch, a reversed follower, and the
 * devices a test's params name; then one CHECKS run end to end on the mechanisms profile's lift through the real
 * mechanism runner.
 */
public class SimTuneIOTest {
    static final double DT = KineticSim.DT;

    SimFaults faults;
    BatteryModel battery;
    long[] clock;
    SimTuneIO.Clock simClock;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
        faults = new SimFaults();
        battery = new BatteryModel();
        clock = new long[]{0};
        simClock = new SimTuneIO.Clock() {
            @Override
            public long nanoTime() {
                return clock[0];
            }
        };
    }

    static SimMotor motor(String name) {
        return new SimMotor(name, MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID));
    }

    SimTuneIO io(SimMotor[] motors, boolean[] reversed, SimTuneIO.Switch sw) {
        return new SimTuneIO(null, motors, reversed, sw, sw == null ? null : "switch", battery, faults, simClock);
    }

    // ------------------------------------------------------------------------------------------------ modes

    @Test
    public void prepareRecordsSetsAndRestoreReturnsModeDirectionAndZeroPower() {
        SimMotor a = motor("a"), b = motor("b");
        a.setMode(SimMotor.RunMode.RUN_USING_ENCODER); // the team's code left it here
        a.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
        b.setDirection(SimMotor.Direction.REVERSE);
        SimTuneIO io = io(new SimMotor[]{a, b}, new boolean[]{true, false}, null);
        assertNull("not prepared yet", io.previousRunMode(0));

        io.prepareForTest(0);
        io.prepareForTest(1);
        assertEquals("RUN_USING_ENCODER", io.previousRunMode(0));
        assertEquals("RUN_WITHOUT_ENCODER", io.previousRunMode(1));
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, a.mode());
        assertEquals(SimMotor.ZeroPowerBehavior.BRAKE, a.zeroPowerBehavior());
        assertEquals("the params' direction", SimMotor.Direction.REVERSE, a.direction());
        assertEquals(SimMotor.Direction.FORWARD, b.direction());
        assertTrue(io.prepared(0));

        // a second prepare keeps the first recording
        io.prepareForTest(0);
        assertEquals("RUN_USING_ENCODER", io.previousRunMode(0));

        // FLOAT and back during the test; the power is driven in RUN_WITHOUT_ENCODER
        io.setFloat(0, true);
        assertEquals(SimMotor.ZeroPowerBehavior.FLOAT, a.zeroPowerBehavior());
        io.setFloat(0, false);
        assertEquals(SimMotor.ZeroPowerBehavior.BRAKE, a.zeroPowerBehavior());
        io.setPower(0, 0.4);
        assertEquals(0.4, a.power(), 0);

        io.restore();
        assertEquals(0, a.power(), 0);
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, a.mode());
        assertEquals(SimMotor.ZeroPowerBehavior.FLOAT, a.zeroPowerBehavior());
        assertEquals(SimMotor.Direction.FORWARD, a.direction());
        assertEquals(SimMotor.Direction.REVERSE, b.direction());
        assertFalse(io.prepared(0));
        assertNull(io.previousRunMode(0));
        // a restore after the restore changes nothing, and FLOAT is ignored on a motor that is not prepared
        io.restore();
        io.setFloat(0, false);
        assertEquals(SimMotor.ZeroPowerBehavior.FLOAT, a.zeroPowerBehavior());
        assertEquals(SimMotor.RunMode.RUN_USING_ENCODER, a.mode());
    }

    @Test
    public void aMotorLeftInRunUsingEncoderIsReportedAndPutBack() {
        SimMotor a = motor("a");
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, a.mode());
        faults.set(SimFaults.LEFT_IN_RUN_USING_ENCODER, true, Double.NaN);
        SimTuneIO io = io(new SimMotor[]{a}, null, null);
        io.prepareForTest(0);
        assertEquals("RUN_USING_ENCODER", io.previousRunMode(0));
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, a.mode());
        io.restore();
        assertEquals("the mode the team's code left comes back", SimMotor.RunMode.RUN_USING_ENCODER, a.mode());
        // the simulator does not drive that mode: a power there is refused without an exception, the motor stays still
        io.setPower(0, 0.5);
        assertEquals(0, a.power(), 0);
    }

    @Test
    public void aRecordedStopAndResetIsNotPutBack() {
        SimMotor a = motor("a");
        a.setMode(SimMotor.RunMode.STOP_AND_RESET_ENCODER);
        SimTuneIO io = io(new SimMotor[]{a}, null, null);
        io.prepareForTest(0);
        assertEquals("STOP_AND_RESET_ENCODER", io.previousRunMode(0));
        io.restore();
        assertEquals("as FtcTuneIO leaves it", SimMotor.RunMode.RUN_WITHOUT_ENCODER, a.mode());
    }

    @Test
    public void powersAreClampedNonFiniteIsZeroAndBadChannelsAreIgnored() {
        SimMotor a = motor("a");
        SimTuneIO io = io(new SimMotor[]{a}, null, null);
        io.prepareForTest(0);
        io.setPower(0, 3);
        assertEquals(1, a.power(), 0);
        io.setPower(0, Double.NaN);
        assertEquals(0, a.power(), 0);
        io.setPower(0, Double.POSITIVE_INFINITY);
        assertEquals(0, a.power(), 0);
        io.setPower(5, 1);
        io.setPower(-1, 1);
        io.prepareForTest(3);
        io.setFloat(3, true);
        assertTrue(Double.isNaN(io.position(2)));
        assertTrue(Double.isNaN(io.velocity(-1)));
        assertNull(io.previousRunMode(9));
        assertFalse("no switch", io.digital(0));
        assertEquals(13, io.batteryVolts(), 1e-9);
        clock[0] = 123;
        assertEquals(123, io.nanoTime());
    }

    @Test
    public void readingsAreTheHubsAndFollowTheDirection() {
        SimMotor a = motor("a");
        SimpleMotorPlant p = new SimpleMotorPlant(2e-4, a).viscous(1e-4);
        SimTuneIO io = io(new SimMotor[]{a}, new boolean[]{false}, null);
        io.prepareForTest(0);
        io.setPower(0, 0.5);
        p.advance(0.5, battery);
        double pos = io.position(0), vel = io.velocity(0);
        assertTrue(pos > 100);
        assertTrue(vel > 100);
        assertEquals(a.getCurrentPosition(), pos, 0);
        assertEquals(a.getVelocity(), vel, 0);
        io.restore();
        // the same motor tested REVERSE reads the other way
        SimTuneIO rev = io(new SimMotor[]{a}, new boolean[]{true}, null);
        rev.prepareForTest(0);
        assertEquals(-pos, rev.position(0), 1);
        rev.restore();
    }

    @Test
    public void constructionNeedsItsParts() {
        SimMotor a = motor("a");
        try {
            io(new SimMotor[]{a, a}, null, null);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("listed twice"));
        }
        try {
            new SimTuneIO(null, new SimMotor[]{a}, null, null, null, null, faults, simClock);
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("battery"));
        }
    }

    // ------------------------------------------------------------------------------------------------ the rig's devices

    static Map<String, Object> liftParams(KineticSim.MechanismRig rig, boolean rightReversed) {
        List<Object> motors = new ArrayList<Object>();
        motors.add(Json.obj("name", KineticSim.MechanismRig.LIFT_LEFT, "direction", "FORWARD", "encoder", true));
        motors.add(Json.obj("name", KineticSim.MechanismRig.LIFT_RIGHT, "direction", rightReversed ? "REVERSE" : "FORWARD",
                "follower", true));
        double tpi = rig.liftTicksPerIn();
        double top = KineticSim.MechanismRig.LIFT_TRAVEL_M / KineticSim.MechanismRig.IN * tpi;
        return Json.obj("type", "lift", "name", "Lift", "motors", motors, "limitSwitch",
                KineticSim.MechanismRig.LIFT_DOWN, "units", "in", "ticksPerUnit", tpi,
                "calibration", Json.obj("zeroTicks", 0.0, "topTicks", Math.floor(top), "encoderSign", 1.0),
                "limits", Json.obj("min", 1.0, "max", 25.0));
    }

    static KineticSim.MechanismRig rig() {
        return new KineticSim.MechanismRig(null, KineticSim.configuredDevices());
    }

    static void advance(KineticSim.MechanismRig rig, double seconds) {
        for (double t = 0; t < seconds - 1e-9; t += DT) rig.step(DT, null, false, true, Double.NaN, Double.NaN, 0.5);
    }

    @Test
    public void theLimitSwitchReadsPressedAtTheBottomOnly() throws Exception {
        KineticSim.MechanismRig rig = rig();
        TuneIO io = rig.devices.bind(MechanismTests.channels(liftParams(rig, true)));
        assertTrue("the lift starts at the bottom", io.digital(0));
        assertTrue(rig.liftDown());
        assertFalse("only channel 0", io.digital(1));
        rig.drag("Lift", 6, false); // a hand lifts it 6 in
        advance(rig, 2.0); // the braked motors slow the hand to about 6 in/s
        assertEquals(6, rig.lift.heightM() / KineticSim.MechanismRig.IN, 0.1);
        assertFalse(io.digital(0));
        rig.drag("Lift", 0, true);
        // let go: it holds in BRAKE (the friction beats gravity); driven down, the switch closes again
        io.prepareForTest(0);
        io.prepareForTest(1);
        advance(rig, 1.0);
        assertEquals(6, rig.lift.heightM() / KineticSim.MechanismRig.IN, 0.2);
        assertFalse(io.digital(0));
        io.setPower(0, -0.4);
        io.setPower(1, -0.4); // liftRight runs REVERSE: the same power pushes the same way
        advance(rig, 3.0);
        assertTrue(io.digital(0));
        assertEquals(0, rig.lift.heightM(), 1e-9);
        io.restore();
    }

    @Test
    public void aReversedFollowerPushesTheLiftDownAndItsEncoderDisagrees() throws Exception {
        for (boolean fault : new boolean[]{false, true}) {
            KineticSim.MechanismRig rig = rig();
            if (fault) rig.faults.set(SimFaults.FOLLOWER_REVERSED, true, Double.NaN);
            TuneIO io = rig.devices.bind(MechanismTests.channels(liftParams(rig, true)));
            rig.drag("Lift", 12, false);
            advance(rig, 1.0);
            rig.drag("Lift", 0, true);
            io.prepareForTest(0);
            io.prepareForTest(1);
            double h0 = rig.lift.heightM(), l0 = io.position(0), f0 = io.position(1);
            io.setPower(1, 0.6); // the follower alone
            advance(rig, 0.3);
            double dh = rig.lift.heightM() - h0, dl = io.position(0) - l0, df = io.position(1) - f0;
            io.restore();
            if (!fault) {
                assertTrue("up: " + dh, dh > 0.01);
                assertTrue(dl > 0);
                assertTrue("the encoders agree", df > 0 && Math.abs(df - dl) < 0.1 * dl);
            } else {
                assertTrue("down: " + dh, dh < -0.01);
                assertTrue(dl < 0);
                assertTrue("the follower's encoder counts the wrong way", df > 0);
            }
        }
    }

    @Test
    public void theDevicesAParamsNamesAreFoundOrRefusedPlainly() throws Exception {
        KineticSim.MechanismRig rig = rig();
        Map<String, Object> roller = Json.obj("type", "roller", "name", "Intake", "motors",
                Arrays.asList(Json.obj("name", DemoConstants.Hardware.INTAKE_MOTOR, "direction", "FORWARD", "encoder", true)));
        SimTuneIO io = (SimTuneIO) rig.devices.bind(MechanismTests.channels(roller));
        assertEquals("a demo motor gets a default plant", DemoConstants.Hardware.INTAKE_MOTOR, io.motor(0).name());
        assertTrue(io.motor(0) == ((SimTuneIO) rig.devices.bind(MechanismTests.channels(roller))).motor(0));
        String[][] bad = {
                {"noSuchMotor", null, "No motor named noSuchMotor in the configuration."},
                {"liftDown", null, "liftDown is a digital channel (a limit switch), not a motor."},
                {"wrist", null, "wrist is a servo, not a motor."},
                {"feedServo", null, "feedServo is a CRServo, not a motor."},
                {"liftLeft", "arm", "arm is a motor, not a digital channel or touch sensor."},
                {"liftLeft", "nothing", "No digital channel or touch sensor named nothing in the configuration."}};
        for (String[] b : bad) {
            Map<String, Object> p = Json.obj("type", "roller", "name", "X", "motors",
                    Arrays.asList(Json.obj("name", b[0])));
            if (b[1] != null) p.put("limitSwitch", b[1]);
            try {
                rig.devices.bind(MechanismTests.channels(p));
                fail(b[2]);
            } catch (IllegalArgumentException e) {
                assertEquals(b[2], e.getMessage());
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ end to end

    /** One CHECKS run on the lift through the runner (the app's commands), stepping the rig like the simulator. */
    static Map<String, Object> runChecks(KineticSim.MechanismRig rig, Map<String, Object> params) throws Exception {
        final List<String> sent = new ArrayList<String>();
        rig.attach(new TestHandler.Sink() {
            @Override
            public void send(String json, boolean droppable) {
                sent.add(json);
            }
        });
        Map<String, Object> target = Json.obj("kind", TestHandler.KIND_MECHANISM, "group", "Lift");
        rig.handle("testHeartbeat", Json.obj("t", "testHeartbeat", "held", true));
        rig.handle("testStart", Json.obj("t", "testStart", "test", "CHECKS", "target", target, "params", params));
        for (int i = 0; i < 3000 && rig.running(); i++) {
            rig.handle("testHeartbeat", Json.obj("t", "testHeartbeat", "held", true));
            rig.step(DT, null, false, true, Double.NaN, Double.NaN, 0.5);
        }
        assertFalse("CHECKS finished", rig.running());
        for (int i = sent.size() - 1; i >= 0; i--) {
            Map<String, Object> m = Json.parseObject(sent.get(i));
            if ("testResult".equals(m.get("t"))) return m;
        }
        fail("no testResult: " + sent);
        return null;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> check(Map<String, Object> result, String id) {
        Object values = result.get("values");
        Map<String, Object> v = values instanceof Map ? (Map<String, Object>) values : result;
        for (Object o : (List<Object>) v.get("checks")) {
            Map<String, Object> c = (Map<String, Object>) o;
            if (id.equals(c.get("id"))) return c;
        }
        return null;
    }

    @Test
    public void checksRunEndToEndOnTheSimulatedLift() throws Exception {
        KineticSim.MechanismRig rig = rig();
        rig.teamInit(); // the team's code ran first: liftRight REVERSE
        Map<String, Object> params = liftParams(rig, true);
        params.put("checks", Arrays.asList("runMode", "encoderAlive", "direction", "followerDirection"));
        Map<String, Object> r = runChecks(rig, params);
        for (String id : new String[]{"runMode", "encoderAlive", "direction", "followerDirection"}) {
            Map<String, Object> c = check(r, id);
            assertNotNull(id + " in " + r, c);
            assertEquals(id + ": " + c.get("message"), "pass", c.get("result"));
        }
        // restored: the team's settings are back
        assertEquals(SimMotor.Direction.REVERSE, rig.liftRight.direction());
        assertEquals(SimMotor.RunMode.RUN_WITHOUT_ENCODER, rig.liftLeft.mode());

        // the follower set FORWARD in the params pushes the wrong way: Follower direction fails
        KineticSim.MechanismRig wrong = rig();
        wrong.teamInit();
        Map<String, Object> p2 = liftParams(wrong, false);
        p2.put("checks", Arrays.asList("followerDirection"));
        Map<String, Object> r2 = runChecks(wrong, p2);
        assertEquals("fail", check(r2, "followerDirection").get("result"));
    }
}
