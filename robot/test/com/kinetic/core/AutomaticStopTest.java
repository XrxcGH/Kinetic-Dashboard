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
 * An automatic STOP names its run ({@code run.name}, and {@code run.ts} when the app knows it) and never ends another
 * one. A STOP without a run, which is every STOP a person sends and every STOP of an older app, always stops.
 */
public class AutomaticStopTest {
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
    }

    private void send(String json) {
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), json);
    }

    /** Reports a state, and returns its ts as opmodeState carries it. */
    private double state(String name, String state) throws Exception {
        Thread.sleep(2); // each state gets a ts of its own
        double before = KineticCore.now();
        core.setOpModeState(name, state);
        return KineticCore.round3((before + KineticCore.now()) / 2);
    }

    private void autoStop(String name, Double ts) {
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"run\":{\"name\":\"" + name + "\"" + (ts == null ? "" : ",\"ts\":" + ts) + "}}");
    }

    private void assertStops(int n) {
        assertEquals(Collections.nCopies(n, "stop"), calls);
    }

    @Test
    public void anotherOpModeGoesOn() throws Exception {
        state("Sample Auto", "INIT");
        double ts = state("Sample Auto", "RUNNING");
        state("Sample Auto", "STOPPED");
        state("Sample TeleOp", "INIT");
        autoStop("Sample Auto", ts);
        autoStop("Sample Auto", null);
        state("Sample TeleOp", "RUNNING");
        autoStop("Sample Auto", ts);
        assertStops(0);
        assertTrue(logs.toString(), logs.toString().contains("Sample TeleOp is active"));
    }

    @Test
    public void aNewRunOfTheSameOpModeGoesOn() throws Exception {
        state("Sample Auto", "INIT");
        double ts = state("Sample Auto", "RUNNING");
        state("Sample Auto", "STOPPED");
        state("Sample Auto", "INIT");
        autoStop("Sample Auto", ts);
        state("Sample Auto", "RUNNING");
        autoStop("Sample Auto", ts);
        assertStops(0);
        autoStop("Sample Auto", null); // only the name is known
        assertStops(1);
    }

    @Test
    public void theRunItMeansStops() throws Exception {
        double init = state("Sample Auto", "INIT");
        core.setOpModeState("Sample Auto", "RUNNING");
        autoStop("Sample Auto", init + 1); // the app may know the run by its INIT or by its START
        autoStop("Sample Auto", KineticCore.now());
        autoStop("Sample Auto", null);
        assertStops(3);
    }

    @Test
    public void inDoubtItStops() throws Exception {
        state("Sample Auto", "RUNNING");
        autoStop("Sample Auto", KineticCore.now() + 1e6); // a clock that is not this one
        autoStop("", 1.0);
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"run\":{}}");
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"run\":\"Sample TeleOp\"}");
        state("Sample Auto", "STOPPED");
        autoStop("Sample TeleOp", 1.0); // nothing runs that it could end
        assertStops(5);
    }

    @Test
    public void anAcceptedInitThatIsNotReportedYetStops() throws Exception {
        state("Sample TeleOp", "RUNNING");
        send("{\"t\":\"opmode\",\"action\":\"init\",\"name\":\"Sample Auto\"}");
        autoStop("Sample Auto", null);
        assertEquals(Arrays.asList("init Sample Auto", "stop"), calls);
        autoStop("Sample Auto", null);
        assertEquals("that INIT is over", 2, calls.size());
    }

    @Test
    public void aPersonsStopAlwaysStops() throws Exception {
        state("Sample TeleOp", "RUNNING");
        send("{\"t\":\"opmode\",\"action\":\"stop\"}");
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"name\":\"Sample Auto\"}");
        assertStops(2);
    }
}