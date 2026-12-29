package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** START with an OpMode name starts only that OpMode; START without a name, and STOP with any name, work as before. */
public class OpModeStartNameTest {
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
                calls.add("init " + name);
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
        core.setOpModeState("Sample Auto", "INIT");
    }

    private void send(String json) {
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), json);
    }

    @Test
    public void startWithAnotherNameIsRefused() {
        send("{\"t\":\"opmode\",\"action\":\"start\",\"name\":\"Sample TeleOp\"}");
        assertEquals(Collections.emptyList(), calls);
        assertTrue(logs.toString(), logs.toString().contains(
                "Sample Auto is in INIT, not Sample TeleOp. Press INIT again."));
    }

    @Test
    public void startWithTheSameNameOrNoNameStarts() {
        send("{\"t\":\"opmode\",\"action\":\"start\",\"name\":\"Sample Auto\"}");
        send("{\"t\":\"opmode\",\"action\":\"start\"}");
        send("{\"t\":\"opmode\",\"action\":\"start\",\"name\":\"\"}");
        assertEquals(Arrays.asList("start", "start", "start"), calls);
    }

    @Test
    public void stopNeverChecksTheName() {
        core.setOpModeState("Sample Auto", "RUNNING");
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"name\":\"Sample TeleOp\"}");
        assertEquals(Arrays.asList("stop"), calls);
    }
}
