package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * An INIT or START that waited in a paused connection is refused ({@code sentTs}: the robot clock when the app sent it),
 * and a good one never is, whatever the app knows about the clock. STOP has no such check.
 */
public class LateStartTest {
    private KineticCore core;
    private final List<String> calls = new ArrayList<String>();
    /** When a STOP that arrives during an INIT or a START was sent, or null for none. */
    private String duringInit, duringStart;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
        core.setOpModeControl(new OpModeControl() {
            @Override
            public List<OpModeInfo> listOpModes() {
                return Collections.emptyList();
            }

            @Override
            public void init(String name) {
                calls.add("init");
                if (duringInit != null) LateStartTest.this.send("stop", duringInit);
                core.setOpModeState(name, "INIT");
            }

            @Override
            public String nextOpMode() {
                return null;
            }

            @Override
            public String start(String name) {
                calls.add("start");
                if (duringStart != null) LateStartTest.this.send("stop", duringStart);
                return null;
            }

            @Override
            public void stop() {
                calls.add("stop");
            }
        });
    }

    /** @param sentTs JSON for the field, or null for a command without one */
    private void send(String action, String sentTs) {
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), "{\"t\":\"opmode\",\"action\":\"" + action
                + "\",\"name\":\"Sample Auto\"" + (sentTs == null ? "" : ",\"sentTs\":" + sentTs) + "}");
    }

    private static String ago(double ms) {
        return String.valueOf(KineticCore.now() - ms);
    }

    @Test
    public void aLateInitAndStartAreRefusedWithTheReason() {
        send("init", ago(3200));
        assertEquals(Collections.<String>emptyList(), calls);
        send("init", ago(0));
        send("start", ago(2100));
        assertEquals(Arrays.asList("init"), calls);
        assertTrue(logs.toString(), logs.toString().contains("INIT arrived 3.2 s late, so the robot ignored it. Press INIT again."));
        assertTrue(logs.toString(), logs.toString().contains("START arrived 2.1 s late, so the robot ignored it. Press INIT again."));
    }

    @Test
    public void aSlowLinkAndAnUnknownOrWrongClockAreAccepted() {
        // Two lost packets sent again (0.9 s) on a link with 0.4 s of delay; the clock restarted; no usable time.
        for (String t : new String[]{ago(1300), ago(-3600000), null, "null", "\"soon\""}) {
            calls.clear();
            send("init", t);
            send("start", t);
            assertEquals(String.valueOf(t), Arrays.asList("init", "start"), calls);
        }
    }

    @Test
    public void aLateStopStops() {
        send("init", null);
        send("stop", ago(60000));
        assertEquals(Arrays.asList("init", "stop"), calls);
    }

    @Test
    public void anInitOrStartSentBeforeTheStopIsRefused() {
        send("stop", ago(300)); // each send is its own connection
        send("init", ago(900));
        send("init", ago(200));
        send("stop", ago(100));
        send("start", ago(150));
        assertEquals(Arrays.asList("stop", "init", "stop"), calls);
        assertTrue(logs.toString(), logs.toString().contains("START was sent before the stop, so the robot ignored it."));
        send("start", ago(0));
        assertEquals(4, calls.size());
    }

    @Test
    public void aStopThatComesDuringAnInitStopsIt() {
        duringInit = ago(300);
        send("init", ago(900));
        assertEquals(Arrays.asList("init", "stop", "stop"), calls);
        assertTrue(logs.toString(), logs.toString().contains("INIT was sent before the stop, so the robot ignored it."));
        duringInit = null;
        send("init", ago(0));
        assertEquals("init", calls.get(3));
        assertEquals(4, calls.size());
    }

    @Test
    public void aStopThatComesDuringAStartStopsIt() {
        send("init", ago(900));
        duringStart = ago(300);
        send("start", ago(600));
        assertEquals(Arrays.asList("init", "start", "stop", "stop"), calls);
        assertTrue(logs.toString(), logs.toString().contains("START was sent before the stop, so the robot ignored it."));
    }

    @Test
    public void anOpModeStopHoldsUpOlderDeviceCommandsToo() {
        send("stop", ago(300));
        tester();
        calls.clear();
        hwSet("signCheck", 0.2, ago(900));
        hwSet("pairNudge", 0.2, ago(900));
        hwSet("power", 0.2, ago(200));
        assertEquals(Arrays.asList("power=0.2"), calls);
    }

    @Test
    public void anAutomaticStopThatWasIgnoredIsNotRemembered() {
        core.setOpModeState("New Auto", "INIT");
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), "{\"t\":\"opmode\",\"action\":\"stop\","
                + "\"run\":{\"name\":\"Sample Auto\"},\"sentTs\":" + ago(300) + "}");
        send("init", ago(900));
        assertEquals(Arrays.asList("init"), calls);
    }

    @Test
    public void aStopForOneRunHoldsUpOnlyThatOne() {
        String stop = "{\"t\":\"opmode\",\"action\":\"stop\",\"run\":{\"name\":\"%s\"},\"sentTs\":" + ago(300) + "}";
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), String.format(stop, "Other Auto"));
        send("init", ago(900));
        assertEquals(Arrays.asList("stop", "init"), calls);
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), String.format(stop, "Sample Auto"));
        send("init", ago(900));
        assertEquals(Arrays.asList("stop", "init", "stop"), calls);
    }

    @Test
    public void aDeviceCommandSentBeforeTheStopIsRefused() {
        tester();
        hwSet("power", 0, ago(300));
        hwSet("velocity", 800, ago(900));
        hwSet("power", 0.5, ago(200));
        hwSet("stop", 0, ago(100));
        hwSet("position", 1, ago(150));
        hwSet("power", 0.5, ago(50));
        assertEquals(Arrays.asList("power=0.0", "power=0.5", "stop=0.0", "power=0.5"), calls);
    }

    /** Puts the Device Tester in INIT with a handler that records each prop and value it gets. */
    private void tester() {
        core.setOpModeState(KineticCore.DEVICE_TESTER_OPMODE, "INIT");
        core.setHwSetHandler(new HwSetHandler() {
            @Override
            public String handle(String name, String prop, double value) {
                calls.add(prop + "=" + value);
                return "ok";
            }
        });
    }

    private void hwSet(String prop, double value, String sentTs) {
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), "{\"t\":\"hwSet\",\"name\":\"lift\","
                + "\"prop\":\"" + prop + "\",\"value\":" + value + (sentTs == null ? "" : ",\"sentTs\":" + sentTs)
                + ",\"req\":1}");
    }

    private static final String[] MOVING = {"power", "velocity", "position", "signCheck", "pairNudge", "pwmLow",
            "pwmHigh", "pwmEnable"};

    @Test
    public void aLateDeviceCommandThatMovesIsRefusedAlsoAfterStopAll() {
        tester();
        hwSet("stop", 0, null);
        for (String prop : MOVING) hwSet(prop, 1, ago(4100));
        assertEquals(Arrays.asList("stop=0.0"), calls);
        assertTrue(logs.toString(), logs.toString()
                .contains("The sign check arrived 4.1 s late, so the robot ignored it. Try again."));
    }

    @Test
    public void anOnTimeOrUnstampedDeviceCommandIsAccepted() {
        tester();
        for (String prop : MOVING) {
            hwSet(prop, 1, ago(1300));
            hwSet(prop, 1, null);
        }
        assertEquals(2 * MOVING.length, calls.size());
    }

    @Test
    public void aLateCommandThatMakesTheRobotSaferIsAccepted() {
        tester();
        for (String prop : new String[]{"stop", "clearFault", "power", "velocity", "pwmEnable", "currentLimit",
                "servoMin", "servoMax", "watch", "snapshot"}) {
            hwSet(prop, 0, ago(60000));
        }
        assertEquals(10, calls.size());
    }
}
