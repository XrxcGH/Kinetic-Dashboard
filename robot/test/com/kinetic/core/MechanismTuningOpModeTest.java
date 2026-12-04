package com.kinetic.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.kinetic.Kinetic;
import com.kinetic.tuning.KineticTestRunner;
import com.kinetic.tuning.fakes.FakeTuneIO;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Queue;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The mechanism tuning OpMode's name (7a L4, MECHANISM-TOOLS-SPEC §3.6, T6) and the life cycle its OpMode
 * ({@code ftc/KineticMechanismTuning}, which only the team build compiles) relies on: a mechanism runner registered
 * under {@link KineticCore#MECHANISM_TUNING_OPMODE} answers only while that OpMode is in INIT or running, a test started
 * through the core binds and prepares the devices, and the OpMode's end stops the test, zeroes the motors, and restores
 * every setting exactly once.
 */
public class MechanismTuningOpModeTest {
    private KineticCore core;
    private WsClient client;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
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

    @SuppressWarnings("unchecked")
    private List<String> drain() {
        List<String> out = new ArrayList<String>();
        try {
            Field f = KineticCore.class.getDeclaredField("outbox");
            f.setAccessible(true);
            Queue<Object> q = (Queue<Object>) f.get(core);
            Object o;
            while ((o = q.poll()) != null) {
                Field jf = o.getClass().getDeclaredField("json");
                jf.setAccessible(true);
                out.add((String) jf.get(o));
            }
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
        return out;
    }

    /** Sends {@code json} as the client and returns the {@code result} reply. */
    private Map<String, Object> send(String json) {
        drain();
        core.onClientMessage(client, json);
        for (String j : drain()) {
            if (j != null && j.startsWith("{\"t\":\"result\"")) return Json.parseObject(j);
        }
        return null;
    }

    private static String sweep() {
        return "{\"t\":\"testStart\",\"test\":\"SWEEP\",\"target\":{\"kind\":\"mechanism\",\"group\":\"Lift\"},"
                + "\"params\":{\"type\":\"lift\",\"name\":\"Lift\",\"motors\":[{\"name\":\"liftLeft\","
                + "\"direction\":\"REVERSE\",\"encoder\":true}],\"units\":\"in\",\"ticksPerUnit\":100,"
                + "\"calibration\":{\"zeroTicks\":100,\"topTicks\":3100,\"encoderSign\":1},"
                + "\"limits\":{\"min\":1,\"max\":28}},\"req\":1}";
    }

    @Test
    public void theNameIsTheOpModesAndDiffersFromTheOtherBuiltIns() {
        assertEquals("Kinetic Mechanism Tuning", KineticCore.MECHANISM_TUNING_OPMODE);
        assertNotEquals(KineticCore.DRIVE_TUNING_OPMODE, KineticCore.MECHANISM_TUNING_OPMODE);
        assertNotEquals(KineticCore.DEVICE_TESTER_OPMODE, KineticCore.MECHANISM_TUNING_OPMODE);
    }

    @Test
    public void withNoHandlerTheRefusalNamesTheOpModeToSelect() {
        Map<String, Object> r = send(sweep());
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")),
                String.valueOf(r.get("error")).contains("\"" + KineticCore.MECHANISM_TUNING_OPMODE + "\""));
    }

    @Test
    public void testsRunOnlyWhileTheOpModeIsInInitOrRunningAndItsEndRestoresEverything() {
        FakeTuneIO io = new FakeTuneIO(1);
        io.modeBefore[0] = "RUN_USING_ENCODER";
        KineticTestRunner runner = KineticTestRunner.forMechanism(io, KineticCore.MECHANISM_TUNING_OPMODE, null);
        assertEquals(KineticCore.MECHANISM_TUNING_OPMODE, runner.opModeName());
        core.setTestHandler(runner);

        // selected but not yet in INIT: refused, nothing bound
        Map<String, Object> r = send(sweep());
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertTrue(String.valueOf(r.get("error")).contains("INIT or running"));
        assertEquals(0, io.binds);
        assertEquals(Collections.<String>emptyList(), core.tuningKinds());

        core.setOpModeState(KineticCore.MECHANISM_TUNING_OPMODE, "INIT");
        assertEquals(Arrays.asList("mechanism"), core.tuningKinds());
        r = send(sweep());
        assertEquals(String.valueOf(r), Boolean.TRUE, r.get("ok"));
        assertTrue(runner.running());
        assertEquals(1, io.binds);
        assertEquals("liftLeft", io.channels.motor(0));
        assertTrue(io.channels.reversed(0));
        assertTrue(io.prepared[0]);
        assertEquals("RUN_USING_ENCODER", io.previousRunMode(0));
        for (int i = 0; i < 5; i++) {
            runner.heartbeat(true);
            runner.step();
            io.step(0.01);
        }
        assertTrue(runner.running());

        // the OpMode stops: the test stops, the motors are zero, every setting is put back once, the handler is dropped
        core.setOpModeState(KineticCore.MECHANISM_TUNING_OPMODE, "STOPPED");
        assertFalse(runner.running());
        assertEquals(1, io.restoreCalls);
        assertEquals(0, io.power[0], 0);
        assertFalse(io.prepared[0]);
        assertNull(core.testHandler("mechanism"));
        r = send(sweep());
        assertEquals(Boolean.FALSE, r.get("ok"));
        assertEquals(1, io.binds);
    }
}
