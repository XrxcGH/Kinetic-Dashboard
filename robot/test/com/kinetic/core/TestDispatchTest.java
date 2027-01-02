package com.kinetic.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.CountDownLatch;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * KineticCore's test* and sim* dispatch: refusals with no handler,
 * in competition mode, and outside the handler's OpMode; routing by target kind; samples to the laptop that started the
 * test; hello features; and stops on OpMode end, competition mode, and a lost laptop.
 */
public class TestDispatchTest {
    /** A handler that records what it is asked. */
    static class Recorder implements TestHandler {
        final String kind;
        final String opMode;
        final List<String> calls = new ArrayList<String>();
        final List<String> stops = new ArrayList<String>();
        Sink sink;
        boolean busy;
        int detached;
        /** Runs once during the next command, like a stop that comes meanwhile. */
        Runnable during;
        /** Thrown once by the next command, after it did its work. */
        RuntimeException fails;
        final List<Object> applied = new ArrayList<Object>();

        Recorder(String kind, String opMode) {
            this.kind = kind;
            this.opMode = opMode;
        }

        @Override
        public String targetKind() {
            return kind;
        }

        @Override
        public String opModeName() {
            return opMode;
        }

        @Override
        public HubReader hubReader() {
            return null;
        }

        @Override
        public boolean running() {
            return busy;
        }

        @Override
        public void attach(Sink s) {
            if (s == null) detached++;
            sink = s;
        }

        @Override
        public Object handle(String type, Map<String, Object> msg) {
            calls.add(type);
            if ("testApply".equals(type)) applied.add(msg.get("value"));
            Runnable d = during;
            during = null;
            if (d != null) d.run();
            RuntimeException f = fails;
            fails = null;
            if (f != null) throw f;
            if ("testStart".equals(type) && busy) throw new IllegalStateException("A test is already running.");
            if ("testStart".equals(type)) busy = true;
            if ("testStop".equals(type)) busy = false;
            return Json.obj("by", kind);
        }

        @Override
        public void stopNow(String reason) {
            stops.add(reason);
            busy = false;
        }
    }

    /** A simulator hook that records its calls. */
    static final class Sim implements SimHandler {
        final List<String> calls = new ArrayList<String>();

        @Override
        public boolean faults() {
            return true;
        }

        @Override
        public boolean drag() {
            return false;
        }

        @Override
        public Object simFault(String flag, boolean on, double value) {
            calls.add(flag + "=" + on + "/" + value);
            return Json.obj("flag", flag);
        }

        @Override
        public Object simDrag(String group, double value, boolean done) {
            calls.add(group);
            return null;
        }
    }

    private KineticCore core;
    private WsClient client;

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String s, String msg) {
            }
        });
        client = GamepadTestSupport.fakeClient(core, 1);
        GamepadTestSupport.connect(core, client);
        drain();
    }

    @After
    public void tearDown() {
        core.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        core.stop();
    }

    /** Messages queued for clients since the last call: {target client or null, json}. */
    @SuppressWarnings("unchecked")
    private List<Object[]> drain() {
        List<Object[]> out = new ArrayList<Object[]>();
        try {
            Field f = Broadcaster.class.getDeclaredField("outbox");
            f.setAccessible(true);
            Queue<Object> q = (Queue<Object>) f.get(core.broadcaster);
            Object o;
            while ((o = q.poll()) != null) {
                Field tf = o.getClass().getDeclaredField("target");
                Field jf = o.getClass().getDeclaredField("json");
                tf.setAccessible(true);
                jf.setAccessible(true);
                out.add(new Object[] {tf.get(o), jf.get(o)});
            }
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
        return out;
    }

    /** Sends {@code json} as the client and returns the {@code result} reply. */
    private Map<String, Object> send(String json) {
        drain();
        core.commands.onClientMessage(client, json);
        for (Object[] o : drain()) {
            String j = (String) o[1];
            if (j != null && j.startsWith("{\"t\":\"result\"")) return Json.parseObject(j);
        }
        return null;
    }

    private static String start(String kind) {
        return "{\"t\":\"testStart\",\"test\":\"VMAX\",\"target\":{\"kind\":\"" + kind + "\",\"group\":\"g\"},"
                + "\"params\":{},\"req\":1}";
    }

    @Test
    public void aLateTestStartIsRefusedAndALateStopStops() {
        Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        String late = ",\"sentTs\":" + (KineticCore.now() - 2500);
        Map<String, Object> r = send(start("drive").replace("\"req\":1", "\"req\":1" + late));
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("Start the test again."));
        assertTrue(drive.calls.toString(), drive.calls.isEmpty());
        send("{\"t\":\"testStop\",\"req\":2" + late + "}");
        assertEquals(Arrays.asList("testStop"), drive.calls);
        r = send(start("drive").replace("\"req\":1", "\"req\":3,\"sentTs\":" + (KineticCore.now() - 1300)));
        assertEquals(Boolean.TRUE, r.get("ok"));
    }

    @Test
    public void aLateValueIsRefusedAndALateOffIsNot() {
        Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        core.tunables().register(TunFixtureC.class);
        core.topics().define("X/n", Topic.DOUBLE, "number", true, null, 1.0);
        core.topics().define("X/on", Topic.BOOLEAN, "toggle", true, null, true);
        String[] values = {"\"set\",\"name\":\"X/n\",\"value\":2", "\"tune\",\"id\":\"TunFixtureC.GAIN\",\"value\":2",
                "\"tuneRevert\"", "\"testApply\",\"target\":{\"id\":\"a\"},\"value\":2"};
        for (String v : values) {
            Map<String, Object> r = send("{\"t\":" + v + ",\"req\":1,\"sentTs\":" + (KineticCore.now() - 2500) + "}");
            assertEquals(v, Boolean.FALSE, r.get("ok"));
            assertTrue(v + r, String.valueOf(r.get("error")).contains("2.5 s late, so the robot ignored it. Try again."
                    + " To stop the robot, press STOP on the Driver Station."));
        }
        Map<String, Object> build = send("{\"t\":\"testRebuild\",\"factory\":\"a.B#c\",\"req\":2,\"sentTs\":"
                + (KineticCore.now() - 2500) + "}");
        assertEquals(Boolean.FALSE, build.get("ok"));
        assertTrue(build.toString(), String.valueOf(build.get("error")).contains("Build it again."));
        assertEquals(0L, core.topics().get("X/n").dashboardSetCount());
        assertEquals(1.0, TunFixtureC.GAIN, 0);
        assertTrue(drive.calls.toString(), drive.calls.isEmpty());
        for (String v : new String[] {values[0], "\"set\",\"name\":\"X/on\",\"value\":false"}) {
            double sent = KineticCore.now() - (v.endsWith("false") ? 60000 : 1300);
            assertEquals(v, Boolean.TRUE, send("{\"t\":" + v + ",\"req\":1,\"sentTs\":" + sent + "}").get("ok"));
        }
    }

    private Map<String, Object> set(String name, Object value, double sentTs) {
        return send("{\"t\":\"set\",\"name\":\"" + name + "\",\"value\":" + value + ",\"req\":1,\"sentTs\":" + sentTs + "}");
    }

    @Test
    public void aLateZeroStopsASpeedOrAPowerAndNothingElse() {
        // app/tests/lateStops.test.mjs reads this table: the app must decide the same
        Object[][] kinds = {
                {"Shooter/TargetTps", null, true},
                {"Intake/Power", null, true},
                {"Arm/Power", null, true},
                {"Shooter/rpm", null, true},
                {"Robot.SHOOTER_RPM", null, true},
                {"Shooter.FLYWHEEL_IDLE_TPS", null, true},
                {"A/x", Json.obj("units", "ticks/s"), true},
                {"B/x", Json.obj("units", "motor deg/s"), true},
                {"C/x", Json.obj("units", "RPM", "role", "setpoint"), true},
                {"D/x", Json.obj("role", "velocity"), true},
                {"E/x", Json.obj("units", "power"), true},
                {"F/Hold", Json.obj("role", "output"), true},
                {"F/x", Json.obj("role", "setpoint", "mech", Json.obj("type", "flywheel")), true},
                {"Lift.MAX_VELOCITY", null, false},
                {"Drive/maxVelocity", Json.obj("units", "in/s"), false},
                {"Shooter/RPMMax", Json.obj("units", "RPM"), false},
                {"Arm.HOLD_POWER", null, false},
                {"Shooter.READY_RPM", null, false},
                {"Shooter/kV", Json.obj("units", "power"), false},
                {"Lift/FeedForwardPower", null, false},
                {"Shooter/speedTolerance", Json.obj("units", "ticks/s"), false},
                {"Arm/TargetVelocity", null, false},
                {"Lift/Setpoint", Json.obj("role", "setpoint", "units", "in/s"), false},
                {"Arm/Target", null, false},
                {"G/x", Json.obj("units", "deg"), false},
                {"H/x", Json.obj("role", "setpoint", "units", "deg/s", "mech", Json.obj("type", "arm")), false},
                {"Claw/Speed", Json.obj("units", "deg"), false},
                {"I/x", Json.obj("units", "V/(deg/s)"), false},
                {"J/x", Json.obj("units", "volts per rotation/sec"), false},
                {"M/Velocity", Json.obj("role", "gain", "units", "power"), false},
                {"L/Speed", Json.obj("role", "position"), false},
                {"Arm.HOLDPOWER", null, false},
                {"Robot.HOLDPOWER", null, false},
                {"Constants.MAXVELOCITY", null, false},
                {"Tuning.maxvelocity", null, false},
                {"Auto.MAX2_VELOCITY", null, false},
                {"Shooter.READYRPM", null, false},
                {"Shooter.MINRPM", Json.obj("units", "rpm"), false},
                {"ARM2_SPEED", null, false},
                {"LeftArm1/Speed", null, false},
                {"LeftArm1/Power", null, true},
                {"Lift.STATIC_POWER", null, false},
                {"Lift.SUPPORTPOWER", null, false},
                {"Intake.KEEP_POWER", null, false},
                {"Claw.GRIP_POWER", null, false},
                {"Shooter.RPM_MARGIN", Json.obj("units", "rpm"), false},
                {"Shooter.RPM_WINDOW", Json.obj("units", "rpm"), false},
                {"Shooter/errorRpm", null, false},
                {"Shooter.FEED_ABOVE", Json.obj("units", "rpm"), false},
                {"Shooter.FEED_BELOW", Json.obj("units", "rpm"), false},
                {"Shooter.AT_SPEED", Json.obj("units", "rpm"), false},
                {"Lift.FFPOWER", null, false},
                {"Lift.kV2", Json.obj("units", "power"), false},
                {"Elbow/Speed", null, false},
                {"Shoulder.SPEED", null, false},
                {"Tilt/Velocity", null, false},
                {"Bucket.SPEED", null, false},
                {"Claw/Velocity", null, false},
                {"Extend.SPEED", null, false},
                {"Telescope/Speed", null, false},
                {"X/n", null, false}
        };
        for (Object[] k : kinds) {
            String name = (String) k[0];
            @SuppressWarnings("unchecked") Map<String, Object> meta = (Map<String, Object>) k[1];
            core.topics().define(name, Topic.DOUBLE, "value", true, meta, 5.0);
            assertEquals(name, k[2], set(name, 0, KineticCore.now() - 60000).get("ok"));
            assertEquals(name, Boolean.TRUE.equals(k[2]) ? 0.0 : 5.0, core.topics().get(name).value());
            assertEquals(name, Boolean.FALSE, set(name, 1, KineticCore.now() - 60000).get("ok"));
        }
    }

    /** The app connects again: what it sent over the old connection can still arrive ({@link #client}). */
    private WsClient reconnect() {
        WsClient old = client;
        client = GamepadTestSupport.fakeClient(core, 2);
        GamepadTestSupport.connect(core, client);
        return old;
    }

    private static final String BEFORE = " was sent before the stop, so the robot ignored it.";

    @Test
    public void anOlderSpeedAfterTheStopDoesNotTurnItOnAgain() {
        core.topics().define("Shooter/TargetTps", Topic.DOUBLE, "number", true, null, 1200.0);
        core.topics().define("Intake/On", Topic.BOOLEAN, "toggle", true, null, true);
        double now = KineticCore.now();
        WsClient old = reconnect(), fresh = client;
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 0, now - 300).get("ok"));
        assertEquals(Boolean.TRUE, set("Intake/On", false, now - 300).get("ok"));
        client = old;
        assertEquals("The value" + BEFORE, set("Shooter/TargetTps", 1500, now - 900).get("error"));
        assertEquals("at the same time, the stop wins", Boolean.FALSE, set("Shooter/TargetTps", 1500, now - 300).get("ok"));
        assertEquals(Boolean.FALSE, set("Intake/On", true, now - 900).get("ok"));
        // an older stop, also a late one, is accepted and does not move the order back
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 0, now - 60000).get("ok"));
        assertEquals(Boolean.FALSE, set("Shooter/TargetTps", 1500, now - 900).get("ok"));
        assertEquals(0.0, core.topics().get("Shooter/TargetTps").value());
        // a newer speed works; on the stop's own connection, what comes after it was sent after it
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 1500, now - 200).get("ok"));
        client = fresh;
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 1500, now - 300).get("ok"));
    }

    @Test
    public void aStopWithAWrongOrUnknownTimeDoesNotHoldUpWhatComesNext() {
        core.topics().define("Shooter/TargetTps", Topic.DOUBLE, "number", true, null, 1200.0);
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 0, KineticCore.now() + 3600000).get("ok"));
        reconnect();
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 900, KineticCore.now() + 1).get("ok"));
        double before = KineticCore.now() - 100;
        send("{\"t\":\"set\",\"name\":\"Shooter/TargetTps\",\"value\":0,\"req\":1}");
        reconnect();
        assertEquals("sent before it arrived", Boolean.FALSE, set("Shooter/TargetTps", 900, before).get("ok"));
        assertEquals(Boolean.TRUE, set("Shooter/TargetTps", 900, KineticCore.now() + 1).get("ok"));
    }

    @Test
    public void aRevertOrAnApplySentBeforeTheStopIsRefused() {
        Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        double now = KineticCore.now();
        String at = ",\"req\":1,\"sentTs\":";
        core.stopOrder.stopped(client, Json.obj("sentTs", now - 300), "tune/Shooter.IDLE_RPM");
        reconnect();
        for (String ids : new String[] {"", ",\"ids\":[\"TunFixtureC.GAIN\",\"Shooter.IDLE_RPM\"]"}) {
            assertEquals("The value" + BEFORE, send("{\"t\":\"tuneRevert\"" + ids + at + (now - 900) + "}").get("error"));
        }
        String apply = "{\"t\":\"testApply\",\"target\":{\"id\":\"Shooter.IDLE_RPM\"},\"value\":5" + at;
        assertEquals("The value" + BEFORE, send(apply + (now - 900) + "}").get("error"));
        assertTrue(drive.calls.toString(), drive.calls.isEmpty());
        assertEquals(Boolean.TRUE, send(apply + now + "}").get("ok"));
    }

    @Test
    public void aTestStopThatComesDuringTheStartStopsIt() {
        final Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        final double now = KineticCore.now();
        final WsClient other = GamepadTestSupport.fakeClient(core, 3);
        drive.during = new Runnable() {
            @Override
            public void run() {
                core.commands.onClientMessage(other, "{\"t\":\"testStop\",\"sentTs\":" + (now - 300) + "}");
            }
        };
        Map<String, Object> r = send(start("drive").replace("\"req\":1", "\"req\":1,\"sentTs\":" + (now - 900)));
        assertEquals("The test start" + BEFORE, r.get("error"));
        assertEquals(Arrays.asList("testStart", "testStop", "testStop"), drive.calls);
        assertFalse(drive.busy);
    }

    @Test
    public void aStopThatComesDuringAnApplyIsWrittenAgain() {
        Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        final double now = KineticCore.now();
        final WsClient other = GamepadTestSupport.fakeClient(core, 3);
        final String apply = "{\"t\":\"testApply\",\"target\":{\"id\":\"Intake.ON\",\"path\":\"Intake/On\"},\"req\":1,";
        drive.during = new Runnable() {
            @Override
            public void run() {
                core.commands.onClientMessage(other, apply.replace("\"req\":1,", "") + "\"value\":false,\"sentTs\":" + (now - 300) + "}");
            }
        };
        assertEquals("The value" + BEFORE,
                send(apply + "\"value\":true,\"sentTs\":" + (now - 900) + "}").get("error"));
        assertEquals(Arrays.<Object>asList(true, false, false), drive.applied);
        // the same constant and topic by their own commands
        core.topics().define("Intake/On", Topic.BOOLEAN, "toggle", true, null, false);
        assertEquals("The value" + BEFORE, set("Intake/On", true, now - 900).get("error"));
        assertEquals("The value" + BEFORE, send("{\"t\":\"tune\",\"id\":\"Intake.ON\",\"value\":true,\"req\":1,\"sentTs\":"
                + (now - 900) + "}").get("error"));
        // a target without a path does not hold up another one
        assertEquals(Boolean.TRUE, send("{\"t\":\"testApply\",\"target\":{\"id\":\"Other.ON\"},\"value\":true,\"req\":1,"
                + "\"sentTs\":" + (now - 900) + "}").get("ok"));
    }

    @Test
    public void aStopDuringAnApplyThatFailsIsWrittenAgainToo() {
        final Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        final double now = KineticCore.now();
        final WsClient other = GamepadTestSupport.fakeClient(core, 3);
        final String apply = "{\"t\":\"testApply\",\"target\":{\"id\":\"Intake.ON\"},";
        drive.during = new Runnable() {
            @Override
            public void run() {
                core.commands.onClientMessage(other, apply + "\"value\":false,\"sentTs\":" + (now - 300) + "}");
                drive.fails = new IllegalStateException("still running after 20 s");
            }
        };
        assertEquals("still running after 20 s",
                send(apply + "\"req\":1,\"value\":true,\"sentTs\":" + (now - 900) + "}").get("error"));
        assertEquals(Arrays.<Object>asList(true, false, false), drive.applied);
        // without a stop, a failed apply is not written again
        drive.fails = new IllegalStateException("no");
        assertEquals("no", send(apply + "\"req\":1,\"value\":true,\"sentTs\":" + now + "}").get("error"));
        assertEquals(4, drive.applied.size());
    }

    /** A constant of robot code. */
    public static class Wheel {
        public static double SPEED = 0;
    }

    @Test(timeout = 20000)
    public void aStopDoesNotWaitForAListenerThatHangs() throws Exception {
        core.tunables().registerField("Wheel", null, Wheel.class.getField("SPEED"), null, Tunables.SOURCE_KINETIC);
        final CountDownLatch hangs = new CountDownLatch(1), go = new CountDownLatch(1);
        final List<Object> heard = Collections.synchronizedList(new ArrayList<Object>());
        core.addTunableListener(new Tunables.Listener() {
            @Override
            public void onChanged(String id, Object value) {
                if (((Number) value).doubleValue() != 0) {
                    hangs.countDown();
                    try {
                        go.await();
                    } catch (InterruptedException e) {
                        return;
                    }
                }
                heard.add(value);
            }
        });
        final WsClient old = reconnect();
        Thread slow = new Thread() {
            @Override
            public void run() {
                core.commands.onClientMessage(old, "{\"t\":\"tune\",\"id\":\"Wheel.SPEED\",\"value\":1500}");
            }
        };
        slow.start();
        hangs.await();
        assertEquals(Boolean.TRUE, send("{\"t\":\"tune\",\"id\":\"Wheel.SPEED\",\"value\":0,\"req\":1}").get("ok"));
        assertEquals(0, Wheel.SPEED, 0);
        go.countDown();
        slow.join();
        assertEquals("the last value heard is the stop", Arrays.<Object>asList(0.0, 1500.0, 0.0), heard);
    }

    @Test
    public void aTestStartSentBeforeTheStopIsRefused() {
        Recorder drive = new Recorder(TestHandler.KIND_DRIVE, "Tuning");
        core.setTestHandler(drive);
        core.setOpModeState("Tuning", "INIT");
        double now = KineticCore.now();
        send("{\"t\":\"testStop\",\"req\":2,\"sentTs\":" + (now - 300) + "}");
        reconnect();
        Map<String, Object> r = send(start("drive").replace("\"req\":1", "\"req\":1,\"sentTs\":" + (now - 900)));
        assertEquals("The test start" + BEFORE, r.get("error"));
        assertEquals(Arrays.asList("testStop"), drive.calls);
        assertEquals(Boolean.TRUE, send(start("drive").replace("\"req\":1", "\"req\":1,\"sentTs\":" + now)).get("ok"));
    }
    @Test
    public void everyTestCommandIsRefusedWithNoHandler() {
        Map<String, Object> r = send(start("drive"));
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("\"Kinetic Drive Tuning\""));
        r = send("{\"t\":\"testApply\",\"target\":{\"id\":\"a\"},\"value\":1,\"req\":2}");
        assertEquals(Boolean.FALSE, r.get("ok"));
        r = send("{\"t\":\"testStart\",\"test\":\"NUDGE\",\"target\":{\"kind\":\"mechanism\",\"group\":\"lift\"},\"req\":3}");
        assertTrue(String.valueOf(r.get("error")).contains("\"Kinetic Mechanism Tuning\""));
        r = send("{\"t\":\"testStart\",\"test\":\"VMAX\",\"target\":{\"kind\":\"arm\"},\"req\":4}");
        assertTrue(String.valueOf(r.get("error")).contains("target.kind"));
        // STOP and the heartbeat are never refused
        assertEquals(Boolean.TRUE, send("{\"t\":\"testStop\",\"req\":5}").get("ok"));
        r = send("{\"t\":\"testRebuild\",\"factory\":\"a.B#c\",\"req\":6}");
        assertEquals(Boolean.FALSE, r.get("ok"));
    }

    @Test
    public void testsAreRefusedInCompetitionModeAndARunningTestStops() {
        Recorder d = new Recorder("drive", null);
        core.setTestHandler(d);
        assertEquals(Boolean.TRUE, send(start("drive")).get("ok"));
        assertTrue(d.busy);
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertEquals(1, d.stops.size());
        assertTrue(d.stops.get(0).contains("R704"));
        Map<String, Object> r = send(start("drive"));
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("competition"));
        assertEquals(Boolean.TRUE, send("{\"t\":\"testStop\",\"req\":2}").get("ok"));
    }

    @Test
    public void testsNeedTheHandlersOpModeInInitOrRunning() {
        Recorder d = new Recorder("drive", KineticCore.DRIVE_TUNING_OPMODE);
        core.setTestHandler(d);
        Map<String, Object> r = send(start("drive"));
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("INIT or running"));
        assertEquals(Collections.<String>emptyList(), core.tests.tuningKinds());
        core.setOpModeState(KineticCore.DRIVE_TUNING_OPMODE, "INIT");
        assertEquals(Arrays.asList("drive"), core.tests.tuningKinds());
        r = send(start("drive"));
        assertEquals(Boolean.TRUE, r.get("ok"));
        assertEquals("drive", ((Map<?, ?>) r.get("data")).get("by"));
        core.setOpModeState(KineticCore.DRIVE_TUNING_OPMODE, "RUNNING");
        assertEquals(1, d.calls.size());
        // the OpMode stops: the handler stops its test and is dropped
        core.setOpModeState(KineticCore.DRIVE_TUNING_OPMODE, "STOPPED");
        assertEquals(1, d.stops.size());
        assertEquals(1, d.detached);
        assertNull(core.testHandler("drive"));
        assertEquals(Boolean.FALSE, send(start("drive")).get("ok"));
    }

    @Test
    public void commandsRouteByTargetKind() {
        Recorder d = new Recorder("drive", null);
        Recorder m = new Recorder("mechanism", null);
        core.setTestHandler(d);
        core.setTestHandler(m);
        assertEquals(Arrays.asList("drive", "mechanism"), core.tests.tuningKinds());
        assertEquals(Boolean.TRUE, send(start("mechanism")).get("ok"));
        assertEquals(Arrays.asList("testStart"), m.calls);
        // another kind is refused while one runs
        Map<String, Object> r = send(start("drive"));
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("mechanism test is running"));
        send("{\"t\":\"testHeartbeat\",\"held\":true}");
        send("{\"t\":\"testStop\",\"req\":2}");
        assertTrue(d.calls.contains("testHeartbeat") && m.calls.contains("testHeartbeat"));
        assertTrue(d.calls.contains("testStop") && m.calls.contains("testStop"));
        // apply, ack, and resend go to the last kind started, or the named one
        send("{\"t\":\"testAck\",\"seq\":3}");
        assertTrue(m.calls.contains("testAck"));
        send("{\"t\":\"testApply\",\"targetKind\":\"drive\",\"target\":{},\"value\":1,\"req\":3}");
        assertTrue(d.calls.contains("testApply"));
        assertFalse(m.calls.contains("testApply"));
        // rebuild is drive only; clear reaches both
        send("{\"t\":\"testRebuild\",\"factory\":\"a.B#c\",\"req\":4}");
        assertTrue(d.calls.contains("testRebuild"));
        send("{\"t\":\"testClearFault\",\"req\":5}");
        assertTrue(d.calls.contains("testClearFault") && m.calls.contains("testClearFault"));
        // a new handler of the same kind replaces (and stops) the old one
        Recorder m2 = new Recorder("mechanism", null);
        core.setTestHandler(m2);
        assertEquals(1, m.detached);
        assertEquals(m2, core.testHandler("mechanism"));
        core.setTestHandler(null);
        assertNull(core.testHandler());
    }

    @Test
    public void rebuildIsRefusedForMechanismTargets() {
        core.setTestHandler(new Recorder("mechanism", null));
        Map<String, Object> r = send("{\"t\":\"testRebuild\",\"factory\":\"a.B#c\",\"req\":1}");
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("drive targets only"));
    }

    @Test
    public void samplesGoToTheLaptopThatStartedTheTest() {
        Recorder d = new Recorder("drive", null);
        core.setTestHandler(d);
        send(start("drive"));
        drain();
        d.sink.send("{\"t\":\"testSamples\",\"seq\":0,\"rows\":[]}", false);
        List<Object[]> out = drain();
        assertEquals(1, out.size());
        assertEquals(client, out.get(0)[0]);
        // the laptop goes away: the test stops
        core.connections.onClientClosed(client);
        assertEquals(1, d.stops.size());
        assertTrue(d.stops.get(0).startsWith("Connection lost"));
    }

    @Test
    public void aRefusedStartFromAnotherLaptopLeavesTheTestWithItsOwner() {
        Recorder d = new Recorder("drive", null);
        core.setTestHandler(d);
        assertEquals(Boolean.TRUE, send(start("drive")).get("ok"));
        WsClient other = GamepadTestSupport.fakeClient(core, 2);
        GamepadTestSupport.connect(core, other);
        drain();
        core.commands.onClientMessage(other, start("drive"));
        boolean refused = false;
        for (Object[] o : drain()) {
            String j = (String) o[1];
            if (j != null && j.startsWith("{\"t\":\"result\"")) refused = Boolean.FALSE.equals(Json.parseObject(j).get("ok"));
        }
        assertTrue(refused);
        // samples still go to the laptop that started the test, and only its disconnect stops it
        d.sink.send("{\"t\":\"testSamples\",\"seq\":1,\"rows\":[]}", false);
        List<Object[]> out = drain();
        assertEquals(1, out.size());
        assertEquals(client, out.get(0)[0]);
        core.connections.onClientClosed(other);
        assertTrue(d.stops.isEmpty());
        core.connections.onClientClosed(client);
        assertEquals(1, d.stops.size());
    }

    @Test
    public void stopReachesEveryHandlerEvenWhenOneThrows() {
        Recorder d = new Recorder("drive", null);
        Recorder m = new Recorder("mechanism", null) {
            @Override
            public Object handle(String type, Map<String, Object> msg) {
                super.handle(type, msg);
                if ("testStop".equals(type)) throw new IllegalStateException("broken");
                return null;
            }
        };
        core.setTestHandler(m);
        core.setTestHandler(d);
        send(start("drive"));
        assertTrue(d.busy);
        Map<String, Object> r = send("{\"t\":\"testStop\",\"req\":2}");
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(m.calls.contains("testStop"));
        assertTrue(d.calls.contains("testStop"));
        assertFalse(d.busy);
    }

    @Test
    public void helloListsTuningAndSimFeatures() {
        Map<String, Object> f = features();
        assertEquals(Collections.emptyList(), f.get("tuning"));
        assertFalse(f.containsKey("simFaults"));
        core.setTestHandler(new Recorder("drive", null));
        Sim sim = new Sim();
        core.setSimHandler(sim);
        f = features();
        assertEquals(Arrays.asList("drive"), f.get("tuning"));
        assertEquals(Boolean.TRUE, f.get("simFaults"));
        assertEquals(Boolean.FALSE, f.get("simDrag"));
        Map<String, Object> r = send("{\"t\":\"simFault\",\"flag\":\"brownout\",\"on\":true,\"req\":1}");
        assertEquals(Boolean.TRUE, r.get("ok"));
        assertEquals("brownout=true/NaN", sim.calls.get(0));
        r = send("{\"t\":\"simDrag\",\"group\":\"lift\",\"value\":3,\"req\":2}");
        assertEquals(Boolean.FALSE, r.get("ok"));
        core.setSimHandler(null);
        r = send("{\"t\":\"simFault\",\"flag\":\"brownout\",\"on\":true,\"req\":3}");
        assertTrue(String.valueOf(r.get("error")).contains("simulator"));
        assertNotNull(KineticCore.DRIVE_TUNING_OPMODE);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> features() {
        return (Map<String, Object>) core.helloPayload().get("features");
    }
}
