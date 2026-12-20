package com.kinetic.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * The Device Tester's settings snapshot (MECHANISM-TOOLS-SPEC T25, item 11 S47): the JSON that {@link TesterSnapshot}
 * builds for {@code Tester/Snapshot/<device>} (protocol.ts TesterSnapshot: key order, settings left out when not
 * reported, escaping), and that the core passes {@code snapshot} to the tester like the other props and refuses it in
 * competition mode (R704). The robot's KineticDeviceTester needs the FTC SDK, so its reads are covered by the simulator
 * mirror (TesterSnapshotSimTest). Synthetic names only; no server.
 */
public class TesterSnapshotTest {
    @Test
    public void theTopicIsTheProtocolPrefixAndTheName() {
        assertEquals("Tester/Snapshot/", TesterSnapshot.PREFIX);
        assertEquals("Tester/Snapshot/lift", TesterSnapshot.topic("lift"));
        assertEquals("snapshot", TesterSnapshot.PROP);
    }

    @Test
    public void aMotorWithEverySetting() {
        String json = new TesterSnapshot("lift", "DcMotor", 12345)
                .mode("RUN_USING_ENCODER")
                .direction("REVERSE")
                .zeroPower("BRAKE")
                .pidf("RUN_USING_ENCODER", 10, 3, 0, 0)
                .pidf("RUN_TO_POSITION", 5, 0, 0, 0)
                .positionTolerance(5)
                .json();
        assertEquals("{\"device\":\"lift\",\"type\":\"DcMotor\",\"mode\":\"RUN_USING_ENCODER\",\"direction\":\"REVERSE\","
                + "\"zeroPower\":\"BRAKE\",\"pidf\":{\"RUN_USING_ENCODER\":{\"p\":10,\"i\":3,\"d\":0,\"f\":0},"
                + "\"RUN_TO_POSITION\":{\"p\":5,\"i\":0,\"d\":0,\"f\":0}},\"positionTolerance\":5,\"t\":12345}", json);
    }

    @Test
    public void fractionalCoefficientsKeepTheirDigits() {
        String json = new TesterSnapshot("arm", "DcMotor", 0).pidf("RUN_USING_ENCODER", 1.25, 0.05, 0.5, 12.5).json();
        assertTrue(json, json.contains("\"RUN_USING_ENCODER\":{\"p\":1.25,\"i\":0.05,\"d\":0.5,\"f\":12.5}"));
        Map<String, Object> m = Json.parseObject(json);
        assertEquals("arm", m.get("device"));
    }

    @Test
    public void aServoWithItsPwmRange() {
        String json = new TesterSnapshot("claw", "Servo", 7).direction("FORWARD").pwm(500, 2500).json();
        assertEquals("{\"device\":\"claw\",\"type\":\"Servo\",\"direction\":\"FORWARD\",\"pwm\":{\"low\":500,"
                + "\"high\":2500},\"t\":7}", json);
    }

    @Test
    public void settingsThatAreNotReportedAreLeftOut() {
        assertEquals("{\"device\":\"spinner\",\"type\":\"CRServo\",\"t\":0}", new TesterSnapshot("spinner", "CRServo", 0)
                .mode(null)
                .mode("")
                .direction(null)
                .direction("SIDEWAYS")
                .zeroPower("COAST")
                .pidf("RUN_USING_ENCODER", Double.NaN, 0, 0, 0)
                .pidf("RUN_TO_POSITION", 1, 0, 0, Double.POSITIVE_INFINITY)
                .pidf(null, 1, 0, 0, 0)
                .positionTolerance(-1)
                .pwm(2400, 600)
                .pwm(Double.NaN, 2400)
                .json());
    }

    @Test
    public void theSdksUnknownZeroPowerBehaviorIsReported() {
        String json = new TesterSnapshot("lift", "DcMotor", 0).zeroPower("UNKNOWN").json();
        assertTrue(json, json.contains("\"zeroPower\":\"UNKNOWN\""));
    }

    @Test
    public void aNameWithQuotesOrABackslashIsEscaped() {
        String json = new TesterSnapshot("odd \"name\" \\ here", "DcMotor", 1).json();
        assertEquals("{\"device\":\"odd \\\"name\\\" \\\\ here\",\"type\":\"DcMotor\",\"t\":1}", json);
        assertEquals("odd \"name\" \\ here", Json.parseObject(json).get("device"));
    }

    @Test
    public void theRepliesNameTheDevice() {
        assertEquals("Reading the settings of lift", TesterSnapshot.accepted("lift"));
        assertEquals("lift: settings read", TesterSnapshot.published("lift"));
    }

    // ------------------------------------------------------------------------------------------------ the core

    /** Records every command, as HwSetPassThroughTest's fake tester does. */
    static final class FakeTester implements HwSetHandler {
        final List<String> calls = new ArrayList<String>();

        @Override
        public String handle(String name, String prop, double value) {
            calls.add(name + "|" + prop + "|" + value);
            return TesterSnapshot.accepted(name);
        }
    }

    private KineticCore core;
    private FakeTester tester;

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String s, String msg) {
            }
        });
        tester = new FakeTester();
        core.setOpModeState(KineticCore.DEVICE_TESTER_OPMODE, "INIT");
        core.setHwSetHandler(tester);
    }

    @After
    public void tearDown() {
        core.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        core.stop();
    }

    private String refusal(Object... kv) {
        try {
            CoreTestAccess.hwSet(core, Json.obj(kv));
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
        fail("accepted " + Json.obj(kv));
        return null;
    }

    @Test
    public void theCorePassesASnapshotRequestInInitAndWhileRunning() {
        assertEquals("Reading the settings of lift",
                CoreTestAccess.hwSet(core, Json.obj("t", "hwSet", "name", "lift", "prop", "snapshot", "value", 1)));
        core.setOpModeState(KineticCore.DEVICE_TESTER_OPMODE, "RUNNING");
        CoreTestAccess.hwSet(core, Json.obj("t", "hwSet", "name", "claw", "prop", "snapshot", "value", 1));
        assertEquals("lift|snapshot|1.0", tester.calls.get(0));
        assertEquals("claw|snapshot|1.0", tester.calls.get(1));
        assertEquals("hwSet needs a device name", refusal("t", "hwSet", "prop", "snapshot", "value", 1));
        assertEquals(2, tester.calls.size());
    }

    @Test
    public void competitionModeRefusesASnapshot() {
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertEquals("Competition mode is on: device commands never run during competition (R704)",
                refusal("t", "hwSet", "name", "lift", "prop", "snapshot", "value", 1));
        assertTrue("the tester never sees it", tester.calls.isEmpty());
    }

    @Test
    public void noSnapshotWhileTheTesterIsStopped() {
        core.setOpModeState(KineticCore.DEVICE_TESTER_OPMODE, "STOPPED");
        assertFalse(refusal("t", "hwSet", "name", "lift", "prop", "snapshot", "value", 1).isEmpty());
        assertTrue(tester.calls.isEmpty());
    }
}
