package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.util.Arrays;
import java.util.Collections;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The 1 Hz diagnostics gate (DIAGNOSTICS-SPEC section 3.2, plan P10): hub warnings and heap are published only while the
 * server runs, competition mode is off, and an app is connected; the FTC glue reads no hub otherwise. Also the loop-time
 * topics of a running core. Uses its own core on a free port and a java.net.http WebSocket client, like EndToEndTest.
 */
public class DiagPollGateTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private WebSocket ws;

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setCompetitionFlagFile(new java.io.File(tmp.getRoot(), "FIRST/" + KineticCore.COMPETITION_FILE_NAME));
    }

    @After
    public void tearDown() {
        if (ws != null) {
            try {
                ws.abort();
            } catch (Throwable ignored) {
            }
        }
        core.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        core.stop();
    }

    private void start() throws Exception {
        core.start(0, tmp.newFolder("storage"));
        assertTrue(core.isRunning());
    }

    private void connect() throws Exception {
        ws = HttpClient.newHttpClient().newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + core.port() + "/ws"), new WebSocket.Listener() {
                    @Override
                    public CompletionStage<?> onText(WebSocket w, CharSequence data, boolean last) {
                        w.request(1);
                        return null;
                    }
                }).get(5, TimeUnit.SECONDS);
        long deadline = System.currentTimeMillis() + 5000;
        while (core.clientCount() == 0 && System.currentTimeMillis() < deadline) Thread.sleep(10);
        assertEquals(1, core.clientCount());
    }

    private void publishAll() {
        core.publishHubWarnings(Arrays.asList("Battery low", "Battery low", "Hub reset"));
        core.publishHeap();
    }

    private void assertNothingPublished() {
        assertNull(core.topics().get("Robot/HubWarnings"));
        assertNull(core.topics().get("Robot/HeapUsedMB"));
        assertNull(core.topics().get("Robot/HeapMaxMB"));
    }

    @Test
    public void notRunning() {
        assertFalse(core.diagPollAllowed());
        publishAll();
        assertNothingPublished();
    }

    @Test
    public void runningWithoutAClient() throws Exception {
        start();
        assertEquals(0, core.clientCount());
        assertFalse(core.diagPollAllowed());
        publishAll();
        assertNothingPublished();
    }

    @Test
    public void inCompetitionMode() throws Exception {
        start();
        connect();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertTrue(core.off());
        assertFalse(core.diagPollAllowed());
        publishAll();
        assertNothingPublished();
    }

    @Test
    public void withAClient() throws Exception {
        start();
        connect();
        assertTrue(core.diagPollAllowed());
        publishAll();
        Topic w = core.topics().get("Robot/HubWarnings");
        assertNotNull(w);
        assertEquals(Topic.STRING_ARR, w.type());
        assertEquals("hubWarnings", w.meta().get("role"));
        assertArrayEquals("de-duplicated, in order", new Object[]{"Battery low", "Hub reset"}, (Object[]) w.value());
        Topic used = core.topics().get("Robot/HeapUsedMB");
        assertNotNull(used);
        assertEquals("MB", used.meta().get("units"));
        assertTrue(((Double) used.value()) > 0);
        Topic max = core.topics().get("Robot/HeapMaxMB");
        assertNotNull(max);
        assertEquals("MB", max.meta().get("units"));
        assertTrue(((Double) max.value()) >= (Double) used.value());
        // none now: an empty list; unknown (null): the last list stays
        core.publishHubWarnings(Collections.<String>emptyList());
        assertEquals(0, ((Object[]) w.value()).length);
        core.publishHubWarnings(Arrays.asList("Battery low"));
        core.publishHubWarnings(null);
        assertArrayEquals(new Object[]{"Battery low"}, (Object[]) w.value());
    }

    @Test
    public void afterTheLastClientLeaves() throws Exception {
        start();
        connect();
        assertTrue(core.diagPollAllowed());
        ws.abort();
        ws = null;
        long deadline = System.currentTimeMillis() + 5000;
        while (core.clientCount() > 0 && System.currentTimeMillis() < deadline) Thread.sleep(10);
        assertFalse(core.diagPollAllowed());
    }

    // ------------------------------------------------------------------------------------------------ loop time

    private static final long MS = 1000000L;

    /** Ticks every periodMs from fromMs (inclusive) to toMs (inclusive). */
    private void ticks(int source, long fromMs, long toMs, long periodMs) {
        for (long t = fromMs; t <= toMs; t += periodMs) core.loopTick(t * MS, source);
    }

    @Test
    public void loopTopicsOncePerSecondWhileAnOpModeRuns() throws Exception {
        start();
        core.setOpModeState("Drive", "RUNNING");
        ticks(LoopTimer.SOURCE_CODE, 0, 990, 10);
        assertNull("no full second yet", core.topics().get("Robot/LoopMs"));
        core.loopTick(1000 * MS, LoopTimer.SOURCE_CODE);
        Topic ms = core.topics().get("Robot/LoopMs");
        assertNotNull(ms);
        assertEquals("loopTime", ms.meta().get("role"));
        assertEquals("ms", ms.meta().get("units"));
        assertEquals(10.0, (Double) ms.value(), 1e-9);
        assertEquals(10.0, (Double) core.topics().get("Robot/LoopMsP95").value(), 1e-9);
        assertEquals(10.0, (Double) core.topics().get("Robot/LoopMsMax").value(), 1e-9);
        assertEquals(100.0, (Double) core.topics().get("Robot/LoopHz").value(), 1e-9);
        assertEquals("Hz", core.topics().get("Robot/LoopHz").meta().get("units"));
        assertEquals("ms", core.topics().get("Robot/LoopMsMax").meta().get("units"));
        // telemetry ticks while code times the loop are ignored
        ticks(LoopTimer.SOURCE_TELEMETRY, 1001, 1999, 1);
        ticks(LoopTimer.SOURCE_CODE, 1020, 2000, 20);
        assertEquals(20.0, (Double) ms.value(), 1e-9);
    }

    @Test
    public void noLoopTopicsWhenStoppedOrOff() throws Exception {
        start();
        ticks(LoopTimer.SOURCE_TELEMETRY, 0, 3000, 10);
        assertNull("no OpMode", core.topics().get("Robot/LoopMs"));
        core.setOpModeState("Drive", "INIT");
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        ticks(LoopTimer.SOURCE_TELEMETRY, 0, 3000, 10);
        assertNull("competition mode", core.topics().get("Robot/LoopMs"));
    }

    @Test
    public void stateChangeResetsTheWindow() throws Exception {
        start();
        core.setOpModeState("Drive", "INIT");
        ticks(LoopTimer.SOURCE_TELEMETRY, 0, 900, 50);
        core.setOpModeState("Drive", "RUNNING");
        // the INIT ticks are gone: a full second of 10 ms loops gives exactly 10 ms
        ticks(LoopTimer.SOURCE_TELEMETRY, 1000, 2000, 10);
        assertEquals(10.0, (Double) core.topics().get("Robot/LoopMs").value(), 1e-9);
    }
}
