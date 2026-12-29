package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The configurable port: startOnFirstFree with its fallback and reasons, competition mode keeping the saved list, the
 * hello serverPort and coexist keys, and the serverConfig command. Uses its own {@code new KineticCore()}, never the
 * process-wide instance, so no test binds 5810.
 *
 * <p>Ports are held with a plain {@code ServerSocket} bound without SO_REUSEADDR (like another program). On Windows the
 * JDK binds exclusively, so the core's bind on a held port fails there as it does on Android and Linux.
 */
public class KineticCorePortTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private File dir, flag;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());
    private final List<ServerSocket> held = new ArrayList<ServerSocket>();

    @Before
    public void setUp() throws Exception {
        dir = tmp.newFolder("storage");
        flag = new File(tmp.getRoot(), "FIRST/" + KineticCore.COMPETITION_FILE_NAME);
        core = new KineticCore();
        core.setCompetitionFlagFile(flag);
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + " " + src + ": " + msg);
            }
        });
    }

    @After
    public void tearDown() {
        core.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        core.stop();
        for (ServerSocket s : held) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
    }

    /** Holds a free port (or the given one, waiting up to 5 s until it is free) like another program would; returns it. */
    private int hold(int port) throws Exception {
        long deadline = System.currentTimeMillis() + 5000;
        while (true) {
            ServerSocket s = new ServerSocket();
            try {
                s.bind(new InetSocketAddress(port));
                held.add(s);
                return s.getLocalPort();
            } catch (BindException e) {
                s.close();
                if (System.currentTimeMillis() > deadline) throw e;
                Thread.sleep(20);
            }
        }
    }

    private void release(int port) throws IOException {
        for (ServerSocket s : new ArrayList<ServerSocket>(held)) {
            if (s.getLocalPort() == port) {
                s.close();
                held.remove(s);
            }
        }
    }

    private List<String> logsContaining(String part) {
        List<String> out = new ArrayList<String>();
        synchronized (logs) {
            for (String l : logs) if (l.contains(part)) out.add(l);
        }
        return out;
    }

    private void waitStopped() throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5000;
        while (core.isRunning() && System.currentTimeMillis() < deadline) Thread.sleep(20);
        assertFalse("the server did not stop", core.isRunning());
    }

    private void writeFlag() throws Exception {
        flag.getParentFile().mkdirs();
        new FileOutputStream(flag).close();
    }

    @Test
    public void portIsZeroAndReasonNullBeforeTheFirstStart() {
        assertEquals(0, core.port());
        assertNull(core.portReason());
        assertNull(core.startPorts());
        assertFalse(core.helloPayload().containsKey("serverPort"));
        assertFalse(core.helloPayload().containsKey("coexist"));
    }

    @Test
    public void firstFreePortReportsTheFirstReason() {
        int p = core.startOnFirstFree(new int[]{0, 0}, KineticCore.REASON_CONFIGURED, dir);
        assertTrue(p > 0);
        assertEquals(p, core.port());
        assertTrue(core.isRunning());
        assertEquals(KineticCore.REASON_CONFIGURED, core.portReason());
        assertEquals(dir, core.storageDir());
        // idempotent: a second call returns the running port
        assertEquals(p, core.startOnFirstFree(new int[]{1}, KineticCore.REASON_FALLBACK_NEXTFTC, dir));
        assertEquals(KineticCore.REASON_CONFIGURED, core.portReason());
    }

    @Test
    public void nextFtcReasonOnTheFirstPort() {
        core.startOnFirstFree(new int[]{0}, KineticCore.REASON_FALLBACK_NEXTFTC, dir);
        assertEquals(KineticCore.REASON_FALLBACK_NEXTFTC, core.portReason());
    }

    @Test
    public void heldPortFallsBackWithOneLogLine() throws Exception {
        int a = hold(0);
        int p = core.startOnFirstFree(new int[]{a, 0}, KineticCore.REASON_CONFIGURED, dir);
        assertTrue("the held port " + a + " was bound again (SO_REUSEADDR semantics)", p > 0 && p != a);
        assertEquals(KineticCore.REASON_FALLBACK_BUSY, core.portReason());
        List<String> busy = logsContaining("Port " + a + " ");
        assertEquals(busy.toString(), 1, busy.size());
        assertEquals("warn kinetic: Port " + a + " is in use; trying 0", busy.get(0));
    }

    @Test
    public void aPortThatCannotBeOpenedFallsBackToo() {
        int p = core.startOnFirstFree(new int[]{70000, 0}, KineticCore.REASON_CONFIGURED, dir);
        assertTrue(p > 0);
        assertEquals(KineticCore.REASON_FALLBACK_BUSY, core.portReason());
        List<String> bad = logsContaining("Port 70000 cannot be opened");
        assertEquals(bad.toString(), 1, bad.size());
        assertTrue(logsContaining("Cannot start the Kinetic server").isEmpty());
    }

    @Test
    public void noFreePortGivesMinusOneAndLogsEachPortOnce() throws Exception {
        int a = hold(0), b = hold(0);
        assertEquals(-1, core.startOnFirstFree(new int[]{a, b}, KineticCore.REASON_CONFIGURED, dir));
        assertFalse(core.isRunning());
        assertEquals(0, core.port());
        assertNull(core.portReason());
        List<String> errors = logsContaining("Cannot start the Kinetic server");
        assertEquals(1, errors.size());
        assertTrue(errors.get(0), errors.get(0).startsWith("error kinetic: Cannot start the Kinetic server: ports " + a
                + " and " + b + " are not free."));
        // a second attempt logs the error again, but not the two ports
        assertEquals(-1, core.startOnFirstFree(new int[]{a, b}, KineticCore.REASON_CONFIGURED, dir));
        assertEquals(1, logsContaining("Port " + a + " is in use").size());
        assertEquals(1, logsContaining("Port " + b + " is in use").size());
        assertEquals(2, logsContaining("Cannot start the Kinetic server").size());
    }

    @Test
    public void startStillThrowsOnAHeldPortAndSavesOnePort() throws Exception {
        int a = hold(0);
        try {
            core.start(a, dir);
            fail("start bound a held port");
        } catch (IOException expected) {
            // unchanged behavior: start binds exactly its port
        }
        assertFalse(core.isRunning());
        assertArrayEquals(new int[]{a}, core.startPorts());
        release(a);
        core.start(0, dir);
        assertTrue(core.isRunning());
        assertEquals(KineticCore.REASON_CONFIGURED, core.portReason());
        assertArrayEquals(new int[]{0}, core.startPorts());
    }

    @Test
    public void competitionFlagAtBootThenFallbackAndTheListIsKept() throws Exception {
        writeFlag();
        int a = hold(0);
        // competition mode at boot: nothing is bound
        assertEquals(-1, core.startOnFirstFree(new int[]{a, 0}, KineticCore.REASON_CONFIGURED, dir));
        assertFalse(core.isRunning());
        assertTrue(core.off());
        assertEquals(dir, core.storageDir());
        assertTrue(logsContaining("Port " + a).isEmpty());
        // another program holds A (NextFTC took 5810); the flag goes away: the server comes up on the next list port
        assertTrue(flag.delete());
        core.checkCompetitionFlagFile();
        assertFalse(core.off());
        assertTrue(core.isRunning());
        int p = core.port();
        assertNotEquals(a, p);
        assertEquals(KineticCore.REASON_FALLBACK_BUSY, core.portReason());
        assertArrayEquals(new int[]{a, 0}, core.startPorts());

        // a second on/off cycle: the port it had is tried first (taken now), then the saved list from A
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        waitStopped();
        hold(p);
        release(a);
        core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        assertTrue(core.isRunning());
        assertEquals(a, core.port());
        assertEquals(KineticCore.REASON_CONFIGURED, core.portReason());
        assertArrayEquals(new int[]{a, 0}, core.startPorts());
        assertEquals(1, logsContaining("Port " + p + " is in use; trying " + a).size());
    }

    @Test
    public void competitionCycleKeepsThePortAndItsReason() throws Exception {
        int a = hold(0);
        core.startOnFirstFree(new int[]{a, 0}, KineticCore.REASON_CONFIGURED, dir);
        int p = core.port();
        assertEquals(KineticCore.REASON_FALLBACK_BUSY, core.portReason());
        release(a);
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        waitStopped();
        core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        // the same address as before, even though A is free again: the app reconnects where it was
        assertTrue(core.isRunning());
        assertEquals(p, core.port());
        assertEquals(KineticCore.REASON_FALLBACK_BUSY, core.portReason());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void helloHasServerPortCoexistAndTheSameServerString() {
        core.setServerConfigInfo(new ServerConfig(5900, 5901, ServerConfig.NEXTFTC_KEEP));
        core.setCoexist(Arrays.asList(Json.obj("id", "panels"), Json.obj("id", "nextFtc", "note", "simulated")));
        int p = core.startOnFirstFree(new int[]{0}, KineticCore.REASON_CONFIGURED, dir);
        Map<String, Object> hello = core.helloPayload();
        assertEquals("kinetic-robot/" + KineticCore.VERSION, hello.get("server"));
        Map<String, Object> sp = (Map<String, Object>) hello.get("serverPort");
        assertEquals(p, sp.get("port"));
        assertEquals("configured", sp.get("reason"));
        assertEquals(Json.obj("port", 5900, "fallbackPort", 5901, "nextFtc", "keep"), sp.get("config"));
        List<Object> co = (List<Object>) hello.get("coexist");
        assertEquals(2, co.size());
        assertEquals(Json.obj("id", "nextFtc", "note", "simulated"), co.get(1));
        // the wire shape parses back
        Map<String, Object> back = Json.parseObject(Json.write(hello));
        assertEquals("configured", ((Map<String, Object>) back.get("serverPort")).get("reason"));
        // without config, and with coexist cleared
        core.setServerConfigInfo(null);
        core.setCoexist(null);
        hello = core.helloPayload();
        assertFalse(((Map<String, Object>) hello.get("serverPort")).containsKey("config"));
        assertFalse(hello.containsKey("coexist"));
        // stopped: no serverPort
        core.stop();
        assertFalse(core.helloPayload().containsKey("serverPort"));
    }

    @Test
    public void setCoexistStoresACopy() {
        List<Map<String, Object>> l = new ArrayList<Map<String, Object>>();
        Map<String, Object> e = Json.obj("id", "panels");
        l.add(e);
        core.setCoexist(l);
        l.add(Json.obj("id", "ftclib"));
        e.put("note", "changed");
        assertEquals(1, core.coexist().size());
        assertFalse(core.coexist().get(0).containsKey("note"));
        try {
            core.coexist().add(Json.obj("id", "x"));
            fail("the stored list is modifiable");
        } catch (UnsupportedOperationException expected) {
            // unmodifiable
        }
    }

    private File saveConfig(Map<String, Object> m) throws Exception {
        return core.commands.saveServerConfig(core.commands.checkServerConfig(m), dir);
    }

    @Test
    public void serverConfigCommandWritesTheFileAndValidates() throws Exception {
        core.startOnFirstFree(new int[]{0}, KineticCore.REASON_CONFIGURED, dir);
        File f = saveConfig(Json.obj("t", "serverConfig", "port", 5900L, "fallbackPort", 5901L,
                "nextFtc", "keep"));
        assertEquals(new File(dir, ServerConfig.FILE_NAME), f);
        ServerConfig back = ServerConfig.read(dir, null);
        assertEquals(5900, back.port);
        assertEquals(5901, back.fallbackPort);
        assertEquals("keep", back.nextFtc);
        assertEquals(5900, core.serverConfigInfo().port);
        assertEquals(1, logsContaining("saved the server port settings").size());
        // invalid values: the validation sentence, nothing written
        try {
            saveConfig(Json.obj("t", "serverConfig", "port", 8080L, "fallbackPort", 5812L, "nextFtc", "yield"));
            fail("accepted 8080");
        } catch (IllegalArgumentException e) {
            assertEquals("The port cannot be 8080: the Robot Controller's web server uses it. Pick another port.",
                    e.getMessage());
        }
        try {
            saveConfig(Json.obj("t", "serverConfig", "port", 5900L));
            fail("accepted a partial command");
        } catch (IllegalArgumentException e) {
            assertEquals("serverConfig needs port, fallbackPort, and nextFtc", e.getMessage());
        }
        assertEquals(5900, ServerConfig.read(dir, null).port);
        // refused while an OpMode runs
        core.setOpModeState("Drive", "INIT");
        core.setOpModeState("Drive", "RUNNING");
        try {
            saveConfig(Json.obj("t", "serverConfig", "port", 6000L, "fallbackPort", 6001L, "nextFtc", "yield"));
            fail("saved while an OpMode runs");
        } catch (IllegalStateException e) {
            assertEquals("Stop the OpMode first; the port is saved only while no OpMode runs.", e.getMessage());
        }
        assertEquals(5900, ServerConfig.read(dir, null).port);
        core.setOpModeState("Drive", "STOPPED");
        saveConfig(Json.obj("t", "serverConfig", "port", 6000L, "fallbackPort", 6001L, "nextFtc", "yield"));
        assertEquals(6000, ServerConfig.read(dir, null).port);
    }

    @Test
    public void serverConfigOverTheWireAnswersWithAResult() throws Exception {
        int p = core.startOnFirstFree(new int[]{0}, KineticCore.REASON_CONFIGURED, dir);
        CompetitionModeTest.Client c = new CompetitionModeTest.Client().connect(p);
        c.next("hello");
        c.ws.sendText("{\"t\":\"serverConfig\",\"port\":5900,\"fallbackPort\":5901,\"nextFtc\":\"yield\",\"req\":7}", true)
                .get(5, TimeUnit.SECONDS);
        Map<String, Object> r = c.next("result");
        assertEquals(7L, r.get("re"));
        assertEquals(true, r.get("ok"));
        @SuppressWarnings("unchecked")
        Map<String, Object> data = (Map<String, Object>) r.get("data");
        assertEquals(true, data.get("restartNeeded"));
        assertEquals(new File(dir, ServerConfig.FILE_NAME).getAbsolutePath(), data.get("file"));
        c.ws.sendText("{\"t\":\"serverConfig\",\"port\":5805,\"fallbackPort\":5901,\"nextFtc\":\"yield\",\"req\":8}", true)
                .get(5, TimeUnit.SECONDS);
        r = c.next("result");
        assertEquals(false, r.get("ok"));
        assertEquals("The port cannot be 5805: the Limelight (5800 to 5809) uses it. Pick another port.", r.get("error"));
        // the port in use is unchanged until the robot app restarts
        assertEquals(p, core.port());
        c.ws.abort();
    }
}
