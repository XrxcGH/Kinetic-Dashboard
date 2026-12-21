package com.kinetic.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * KineticCore's hwSet pass-through (DIAGNOSTICS-SPEC §3.4, plan item 6b T12): what the core checks before the Device
 * Tester's {@link HwSetHandler} sees a command (competition mode, the tester OpMode, prop, name, and value), the new
 * {@code currentLimit} and {@code clearFault} props, and that the handler's own validation errors reach the app as they
 * are. Runs through {@link CoreTestAccess#hwSet} with a fake handler; no server.
 */
public class HwSetPassThroughTest {
    /** Records every command; validates like the Device Tester for the new props. */
    static final class FakeTester implements HwSetHandler {
        final List<String> calls = new ArrayList<String>();

        @Override
        public String handle(String name, String prop, double value) {
            calls.add(name + "|" + prop + "|" + value);
            if ("currentLimit".equals(prop)) {
                PowerGuard.checkCurrentLimit(value);
                return "Current limit " + value + " A";
            }
            if ("clearFault".equals(prop)) return "Fault cleared";
            if ("stop".equals(prop)) return "Stopping all";
            if ("power".equals(prop) || "position".equals(prop) || "velocity".equals(prop)) return name + " " + prop;
            throw new IllegalArgumentException("Unknown property '" + prop + "'");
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

    private String hwSet(Object... kv) {
        return CoreTestAccess.hwSet(core, Json.obj(kv));
    }

    /** The message of the exception {@code hwSet(kv)} throws (fails when it does not throw). */
    private String refusal(Object... kv) {
        try {
            hwSet(kv);
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
        fail("accepted " + Json.obj(kv));
        return null;
    }

    @Test
    public void clearFaultNeedsNoNameOrValue() {
        assertEquals("Fault cleared", hwSet("t", "hwSet", "prop", "clearFault"));
        assertEquals("null|clearFault|0.0", tester.calls.get(0));
    }

    @Test
    public void currentLimitNeedsAValueButNoName() {
        assertEquals("Current limit 2.5 A", hwSet("t", "hwSet", "prop", "currentLimit", "value", 2.5));
        assertEquals("null|currentLimit|2.5", tester.calls.get(0));
        assertEquals("0 turns the checks off", "Current limit 0.0 A", hwSet("t", "hwSet", "prop", "currentLimit",
                "value", 0));
        assertEquals("hwSet currentLimit needs a value", refusal("t", "hwSet", "prop", "currentLimit"));
        assertEquals("the core never calls the handler without the value", 2, tester.calls.size());
    }

    @Test
    public void theTestersRangeErrorReachesTheApp() {
        assertEquals("The current limit must be 0.1 to 15 A, or 0 to turn the current checks off (got 20 A)",
                refusal("t", "hwSet", "prop", "currentLimit", "value", 20));
        assertEquals("The current limit must be 0.1 to 15 A, or 0 to turn the current checks off (got 0.05 A)",
                refusal("t", "hwSet", "prop", "currentLimit", "value", 0.05));
    }

    @Test
    public void stopStillNeedsNothing() {
        assertEquals("Stopping all", hwSet("t", "hwSet", "prop", "stop"));
        assertEquals("null|stop|0.0", tester.calls.get(0));
    }

    @Test
    public void deviceCommandsStillNeedANameAndAValue() {
        assertEquals("hwSet needs a device name", refusal("t", "hwSet", "prop", "power", "value", 0.5));
        assertEquals("hwSet needs a device name", refusal("t", "hwSet", "name", "", "prop", "velocity", "value", 100));
        assertEquals("hwSet power needs a value", refusal("t", "hwSet", "name", "lift", "prop", "power"));
        assertEquals("hwSet position needs a value", refusal("t", "hwSet", "name", "claw", "prop", "position"));
        assertTrue(tester.calls.isEmpty());
        assertEquals("lift power", hwSet("t", "hwSet", "name", "lift", "prop", "power", "value", 0.5));
        assertEquals("lift|power|0.5", tester.calls.get(0));
    }

    @Test
    public void aMissingPropListsEveryProp() {
        String all = "hwSet needs prop: power, position, velocity, stop, currentLimit, clearFault, signCheck,"
                + " pairNudge, servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch, or snapshot";
        assertEquals(all, refusal("t", "hwSet", "name", "lift", "value", 1));
        assertEquals(all, refusal("t", "hwSet", "prop", ""));
        assertTrue(tester.calls.isEmpty());
    }

    @Test
    public void theCheckAndServoPropsPassThroughWithANameAndAValue() {
        // MECHANISM-TOOLS-SPEC §4.8 (T28): the core checks only the name and the value; the tester validates the rest
        String[] props = {"signCheck", "servoMin", "servoMax", "pwmLow", "pwmHigh", "pwmEnable"};
        for (String p : props) {
            assertEquals("hwSet needs a device name", refusal("t", "hwSet", "prop", p, "value", 1));
            assertEquals("hwSet " + p + " needs a value", refusal("t", "hwSet", "name", "wrist", "prop", p));
        }
        assertTrue(tester.calls.isEmpty());
        // a pair nudge names both motors joined by a line break, which a configuration name cannot contain
        assertEquals("Unknown property 'pairNudge'", refusal("t", "hwSet", "name", "liftLeft\nliftRight", "prop",
                "pairNudge", "value", 0.2));
        assertEquals("liftLeft\nliftRight|pairNudge|0.2", tester.calls.get(0));
        assertEquals("Unknown property 'pwmLow'", refusal("t", "hwSet", "name", "wrist", "prop", "pwmLow", "value",
                900));
        assertEquals("wrist|pwmLow|900.0", tester.calls.get(1));
    }

    @Test
    public void competitionModeRefusesTheChecksToo() {
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        String msg = "Competition mode is on: device commands never run during competition (R704)";
        assertEquals(msg, refusal("t", "hwSet", "name", "lift", "prop", "signCheck", "value", 0.2));
        assertEquals(msg, refusal("t", "hwSet", "name", "a\nb", "prop", "pairNudge", "value", 0.2));
        assertEquals(msg, refusal("t", "hwSet", "name", "wrist", "prop", "pwmEnable", "value", 0));
        assertTrue(tester.calls.isEmpty());
    }

    @Test
    public void unknownPropsAreTheTestersToRefuse() {
        // The core passes any prop through; the tester refuses one it does not know
        assertEquals("Unknown property 'brightness'", refusal("t", "hwSet", "name", "imu", "prop", "brightness", "value", 1));
    }

    @Test
    public void competitionModeRefusesEveryCommand() {
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        String msg = "Competition mode is on: device commands never run during competition (R704)";
        assertEquals(msg, refusal("t", "hwSet", "prop", "stop"));
        assertEquals(msg, refusal("t", "hwSet", "prop", "clearFault"));
        assertEquals(msg, refusal("t", "hwSet", "prop", "currentLimit", "value", 2));
        assertEquals(msg, refusal("t", "hwSet", "name", "lift", "prop", "power", "value", 0.5));
        assertTrue("the tester never sees a command", tester.calls.isEmpty());
        core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        assertEquals("Fault cleared", hwSet("t", "hwSet", "prop", "clearFault"));
    }

    @Test
    public void onlyWhileTheTesterRuns() {
        core.setOpModeState(KineticCore.DEVICE_TESTER_OPMODE, "RUNNING");
        assertEquals("Fault cleared", hwSet("t", "hwSet", "prop", "clearFault"));
        core.setOpModeState(KineticCore.DEVICE_TESTER_OPMODE, "STOPPED");
        assertNull("a stop drops the handler", core.hwSetHandler());
        String msg = refusal("t", "hwSet", "prop", "clearFault");
        assertTrue(msg, msg.startsWith("Device commands are accepted only while the \"Kinetic Device Tester\" OpMode"));
        assertEquals(msg, refusal("t", "hwSet", "prop", "currentLimit", "value", 4));

        core.setOpModeState("Driver TeleOp", "INIT");
        core.setHwSetHandler(tester);
        assertEquals("another OpMode", msg, refusal("t", "hwSet", "prop", "clearFault"));
        assertEquals(1, tester.calls.size());
    }
}
