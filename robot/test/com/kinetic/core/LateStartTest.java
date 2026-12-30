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
                core.setOpModeState(name, "INIT");
            }

            @Override
            public String nextOpMode() {
                return null;
            }

            @Override
            public String start(String name) {
                calls.add("start");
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
}
