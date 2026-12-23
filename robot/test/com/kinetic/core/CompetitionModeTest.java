package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** Competition mode in the core: the flag file, the votes, the app's command, and restarting without two broadcasters. */
public class CompetitionModeTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private File dir, flag;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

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
    }

    static final class Client implements WebSocket.Listener {
        final LinkedBlockingQueue<Map<String, Object>> q = new LinkedBlockingQueue<Map<String, Object>>();
        StringBuilder sb = new StringBuilder();
        WebSocket ws;

        Client connect(int port) throws Exception {
            ws = HttpClient.newHttpClient().newWebSocketBuilder()
                    .buildAsync(URI.create("ws://localhost:" + port + "/ws"), this).get(5, TimeUnit.SECONDS);
            return this;
        }

        @Override
        public CompletionStage<?> onText(WebSocket w, CharSequence data, boolean last) {
            sb.append(data);
            if (last) {
                q.add(Json.parseObject(sb.toString()));
                sb = new StringBuilder();
            }
            w.request(1);
            return null;
        }

        Map<String, Object> next(String type) throws InterruptedException {
            long deadline = System.currentTimeMillis() + 5000;
            while (System.currentTimeMillis() < deadline) {
                Map<String, Object> m = q.poll(100, TimeUnit.MILLISECONDS);
                if (m != null && type.equals(m.get("t"))) return m;
            }
            throw new AssertionError("no '" + type + "' message within 5 s");
        }
    }

    /** What the fake OpMode's gamepad 1 holds. It refuses the first two releases, as an OpMode that is changing does. */
    private static final class HeldStick implements GamepadSink {
        volatile double y;
        int refusals = 2;

        @Override
        public void apply(int slot, GamepadState state) {
            if (state == null && refusals-- > 0) throw new IllegalStateException("OpMode changing");
            y = state == null ? 0 : state.left_stick_y;
        }
    }

    @Test
    public void aHeldLaptopStickIsReleasedWhenTheServerStops() throws Exception {
        int[] votes = {KineticCore.VOTE_CODE, KineticCore.VOTE_FILE, KineticCore.VOTE_APP, 0};
        for (int vote : votes) {
            final HeldStick pad = new HeldStick();
            core.setGamepadSink(pad);
            core.start(0, dir);
            Client c = new Client().connect(core.port());
            c.next("hello");
            c.ws.sendText("{\"t\":\"gamepad\",\"slot\":1,\"enabled\":true,\"state\":{\"left_stick_y\":-1}}", true);
            waitFor("the stick to reach the OpMode", new Check() {
                @Override
                public boolean ok() {
                    return pad.y == -1;
                }
            });
            if (vote == 0) core.stop();
            else core.setCompetitionVote(vote, true);
            waitFor("the stick to be released (vote " + vote + ")", new Check() {
                @Override
                public boolean ok() {
                    return pad.y == 0;
                }
            });
            core.setCompetitionVote(vote, false);
            core.stop();
            settledThreads("kinetic-gamepad");
        }
    }

    @Test
    public void robotCodeCanAskWhetherTheLaptopGamepadIsOn() throws Exception {
        core.setGamepadSink(new HeldStick());
        core.start(0, dir);
        Client c = new Client().connect(core.port());
        c.next("hello");
        String on = "{\"t\":\"gamepad\",\"slot\":2,\"enabled\":true,\"state\":{}}";
        assertFalse(core.laptopGamepadActive(2));

        c.ws.sendText(on, true).get(5, TimeUnit.SECONDS);
        waitForLaptopGamepad(true);
        assertFalse("the other gamepad", core.laptopGamepadActive(1));
        assertFalse("no such gamepad", core.laptopGamepadActive(0));
        assertFalse("no such gamepad", core.laptopGamepadActive(3));
        c.ws.sendText("{\"t\":\"gamepad\",\"slot\":2,\"enabled\":false}", true).get(5, TimeUnit.SECONDS);
        waitForLaptopGamepad(false);

        c.ws.sendText(on, true).get(5, TimeUnit.SECONDS);
        waitForLaptopGamepad(true);
        waitForLaptopGamepad(false); // nothing more arrives

        c.ws.sendText(on, true).get(5, TimeUnit.SECONDS);
        waitForLaptopGamepad(true);
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertFalse("competition mode, at once", core.laptopGamepadActive(2));
    }

    private void waitForLaptopGamepad(final boolean active) throws Exception {
        waitFor("laptopGamepadActive to be " + active, new Check() {
            @Override
            public boolean ok() {
                return core.laptopGamepadActive(2) == active;
            }
        });
    }

    private Client holdStick(final double[] y) throws Exception {
        core.start(0, dir);
        Client c = new Client().connect(core.port());
        c.next("hello");
        c.ws.sendText("{\"t\":\"gamepad\",\"slot\":1,\"enabled\":true,\"state\":{\"left_stick_y\":-1}}", true);
        waitFor("the stick to reach the OpMode", new Check() {
            @Override
            public boolean ok() {
                synchronized (y) {
                    return y[0] == -1;
                }
            }
        });
        return c;
    }

    /** Waits until the stick has read 0 for 200 ms in a row (a late apply would set it again). */
    private static void waitForSteadyZero(String what, final double[] y) throws InterruptedException {
        final int[] zeros = {0};
        waitFor(what, new Check() {
            @Override
            public boolean ok() {
                synchronized (y) {
                    zeros[0] = y[0] == 0 ? zeros[0] + 1 : 0;
                }
                return zeros[0] >= 10;
            }
        });
    }

    @Test
    public void aRefusedReleaseIsTriedAgainAfterATimeout() throws Exception {
        final double[] y = {0};
        core.setGamepadSink(new GamepadSink() {
            int refusals = 1;

            @Override
            public void apply(int slot, GamepadState state) {
                if (state == null && refusals-- > 0) throw new IllegalStateException("OpMode changing");
                synchronized (y) {
                    y[0] = state == null ? 0 : state.left_stick_y;
                }
            }
        });
        holdStick(y); // one message, then silence: the robot lets go after 500 ms
        waitForSteadyZero("the stick to be released after the timeout", y);
        assertTrue(core.isRunning());
    }

    @Test
    public void aHeldStickIsReleasedWhenTheServerRestartsAtOnce() throws Exception {
        final double[] y = {0};
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState state) {
                try {
                    if (state != null) Thread.sleep(30); // a slow copy: the other server's thread runs meanwhile
                } catch (InterruptedException ignored) {
                }
                synchronized (y) {
                    y[0] = state == null ? 0 : state.left_stick_y;
                }
            }
        });
        for (int i = 0; i < 8; i++) {
            holdStick(y);
            core.stop();
            core.start(0, dir);
            waitForSteadyZero("the stick to be released after a restart (round " + i + ")", y);
            core.stop();
            settledThreads("kinetic-gamepad");
        }
    }

    @Test
    public void aReleaseThatFailsIsNotLoggedAsReleased() throws Exception {
        final double[] y = {0};
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState state) {
                if (state == null) throw new IllegalStateException("OpMode changing");
                synchronized (y) {
                    y[0] = state.left_stick_y;
                }
            }
        });
        holdStick(y);
        core.stop();
        waitFor("the warning", new Check() {
            @Override
            public boolean ok() {
                return logs.toString().contains("Virtual gamepad 1 could not be released");
            }
        });
        assertFalse(logs.toString(), logs.toString().contains("Virtual gamepad 1 released"));
    }

    private static boolean canConnect(int port) {
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress("localhost", port), 500);
            return true;
        } catch (ConnectException e) {
            return false;
        } catch (Exception e) {
            return false;
        } finally {
            try {
                s.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static void waitFor(String what, Check c) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5000;
        while (System.currentTimeMillis() < deadline) {
            if (c.ok()) return;
            Thread.sleep(20);
        }
        throw new AssertionError("timed out waiting for " + what);
    }

    interface Check {
        boolean ok();
    }

    private static int threads(String name) {
        int n = 0;
        for (Thread t : Thread.getAllStackTraces().keySet()) if (name.equals(t.getName()) && t.isAlive()) n++;
        return n;
    }

    /** The thread count once loops of servers stopped by earlier tests have exited (each exits within about 20 ms). */
    private static int settledThreads(String name) throws InterruptedException {
        int n = threads(name);
        for (int i = 0; i < 40; i++) {
            Thread.sleep(60);
            int m = threads(name);
            if (m == n) return n;
            n = m;
        }
        return n;
    }

    private void writeFlag() throws Exception {
        flag.getParentFile().mkdirs();
        new FileOutputStream(flag).close();
    }

    @Test
    public void flagFileKeepsThePortClosedUntilDeleted() throws Exception {
        writeFlag();
        core.start(0, dir);
        assertFalse(core.isRunning());
        assertTrue(core.off());
        assertEquals(Collections.singletonList("file"), core.competitionSources());
        assertEquals(dir, core.storageDir());
        assertTrue(logs.toString().contains("the server is not started"));
        // the Driver Station OpMode path: delete the flag -> the server starts
        assertTrue(core.writeCompetitionFlag(false));
        assertFalse(flag.exists());
        assertFalse(core.off());
        assertTrue(core.isRunning());
        Client c = new Client().connect(core.port());
        Map<String, Object> hello = c.next("hello");
        @SuppressWarnings("unchecked")
        Map<String, Object> features = (Map<String, Object>) hello.get("features");
        assertEquals(true, features.get("competitionMode"));
        assertEquals(true, features.get("roles"));
        assertEquals(true, features.get("liveTuning"));
        c.ws.abort();
    }

    @Test
    public void codeVoteStopsAndRestartsTheServer() throws Exception {
        core.start(0, dir);
        int port = core.port();
        final int broadcasters = settledThreads("kinetic-broadcast");
        Client c = new Client().connect(port);
        c.next("hello");
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        Map<String, Object> msg = c.next("competition");
        assertEquals(true, msg.get("enabled"));
        assertEquals(Arrays.asList("code"), msg.get("sources"));
        assertEquals((long) KineticCore.COMPETITION_CLOSING_MS, msg.get("closingInMs"));
        assertTrue(((String) msg.get("message")).contains("R704"));
        waitFor("server stop", new Check() {
            @Override
            public boolean ok() {
                return !core.isRunning();
            }
        });
        final int p = port;
        waitFor("port closed", new Check() {
            @Override
            public boolean ok() {
                return !canConnect(p);
            }
        });
        // inputs to the core are quiet: telemetry is ignored, logs reach only the sink
        core.publishTelemetry("X", new ArrayList<String[]>(), null);
        core.log("info", "robot", "during the match");
        assertTrue(logs.toString().contains("during the match"));
        // clear the vote: same port again, exactly one broadcaster
        core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        assertTrue(core.isRunning());
        assertEquals(port, core.port());
        Client c2 = new Client().connect(port);
        c2.next("hello");
        Thread.sleep(100);
        assertEquals(broadcasters, threads("kinetic-broadcast"));
        c2.ws.abort();
    }

    @Test
    public void quickOnOffKeepsOneServer() throws Exception {
        core.start(0, dir);
        int broadcasters = settledThreads("kinetic-broadcast");
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        core.setCompetitionVote(KineticCore.VOTE_CODE, false); // before the 250 ms close
        Thread.sleep(KineticCore.COMPETITION_CLOSING_MS + 200);
        assertTrue(core.isRunning());
        assertEquals(broadcasters, threads("kinetic-broadcast"));
        // stop and start at once: the old loops see the new generation and exit
        core.stop();
        core.start(0, dir);
        Thread.sleep(150);
        assertEquals(broadcasters, threads("kinetic-broadcast"));
        assertTrue(canConnect(core.port()));
    }

    @Test
    public void appCommandWritesTheFlagFile() throws Exception {
        core.start(0, dir);
        int port = core.port();
        Client c = new Client().connect(port);
        c.next("hello");
        c.ws.sendText("{\"t\":\"competition\",\"enabled\":true,\"req\":5}", true).get(5, TimeUnit.SECONDS);
        Map<String, Object> r = c.next("result");
        assertEquals(5L, r.get("re"));
        assertEquals(true, r.get("ok"));
        Map<String, Object> msg = c.next("competition");
        assertEquals(Arrays.asList("app"), msg.get("sources"));
        assertEquals(flag.getAbsolutePath(), msg.get("flagFile"));
        assertTrue(flag.exists());
        waitFor("server stop", new Check() {
            @Override
            public boolean ok() {
                return !core.isRunning();
            }
        });
        core.checkCompetitionFlagFile();
        assertEquals(Arrays.asList("file", "app"), core.competitionSources());
        // adb shell rm: the next check clears both votes and the server comes back
        assertTrue(flag.delete());
        core.checkCompetitionFlagFile();
        assertFalse(core.off());
        assertTrue(core.isRunning());
        assertEquals(port, core.port());
    }

    @Test
    public void appCannotTurnItOff() throws Exception {
        core.start(0, dir);
        Client c = new Client().connect(core.port());
        c.next("hello");
        c.ws.sendText("{\"t\":\"competition\",\"enabled\":false,\"req\":6}", true).get(5, TimeUnit.SECONDS);
        Map<String, Object> r = c.next("result");
        assertEquals(false, r.get("ok"));
        assertTrue(((String) r.get("error")).contains("only on the robot"));
        assertFalse(core.off());
        c.ws.abort();
    }

    @Test
    public void liveTuningLockOverTheWire() throws Exception {
        core.tunables().register(TunFixtureC.class);
        core.start(0, dir);
        core.topics().define("X/n", Topic.DOUBLE, "number", true, null, 1.0);
        core.setLiveTuning(false);
        Client c = new Client().connect(core.port());
        Map<String, Object> hello = c.next("hello");
        assertEquals(false, ((Map<?, ?>) hello.get("features")).get("liveTuning"));
        c.ws.sendText("{\"t\":\"set\",\"name\":\"X/n\",\"value\":2,\"req\":1}", true).get(5, TimeUnit.SECONDS);
        Map<String, Object> r = c.next("result");
        assertEquals(false, r.get("ok"));
        assertEquals("Live tuning is locked by the robot code", r.get("error"));
        c.ws.sendText("{\"t\":\"tune\",\"id\":\"TunFixtureC.GAIN\",\"value\":2,\"req\":2}", true).get(5, TimeUnit.SECONDS);
        r = c.next("result");
        assertEquals(false, r.get("ok"));
        c.ws.sendText("{\"t\":\"tuneSave\",\"req\":3}", true).get(5, TimeUnit.SECONDS);
        assertEquals(false, c.next("result").get("ok"));
        core.setLiveTuning(true);
        c.ws.sendText("{\"t\":\"set\",\"name\":\"X/n\",\"value\":2,\"req\":4}", true).get(5, TimeUnit.SECONDS);
        assertEquals(true, c.next("result").get("ok"));
        assertEquals(1L, core.topics().get("X/n").dashboardSetCount());
        c.ws.abort();
    }

    @Test
    public void savedTunablesStillApplyInCompetitionMode() throws Exception {
        TunFixtureC.GAIN = 1.0;
        FileOutputStream fo = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        fo.write("{\"TunFixtureC.GAIN\": 7.5}".getBytes("UTF-8"));
        fo.close();
        writeFlag();
        core.tunables().register(TunFixtureC.class);
        core.start(0, dir);
        try {
            assertFalse(core.isRunning());
            assertEquals(7.5, TunFixtureC.GAIN, 0);
        } finally {
            TunFixtureC.GAIN = 1.0;
        }
        assertNotNull(core.tunables().snapshotText());
    }

    @Test
    public void openCameraStreamsCloseWithTheServer() throws Exception {
        // a camera stream is one long HTTP response: it must end when competition mode stops the server
        core.route("/stream-test", new HttpHandler() {
            @Override
            public void handle(HttpUtil.Request req, java.io.OutputStream out) throws java.io.IOException {
                HttpUtil.writeHead(out, 200, "multipart/x-mixed-replace", -1, null);
                byte[] chunk = new byte[256];
                while (true) {
                    out.write(chunk);
                    out.flush();
                    try {
                        Thread.sleep(10);
                    } catch (InterruptedException e) {
                        return;
                    }
                }
            }
        });
        core.start(0, dir);
        Socket s = new Socket("localhost", core.port());
        try {
            s.setSoTimeout(3000);
            s.getOutputStream().write("GET /stream-test HTTP/1.1\r\nHost: x\r\n\r\n".getBytes("UTF-8"));
            s.getOutputStream().flush();
            java.io.InputStream in = s.getInputStream();
            byte[] buf = new byte[4096];
            assertTrue(in.read(buf) > 0);
            core.setCompetitionVote(KineticCore.VOTE_CODE, true);
            // the server stops after the closing delay (bounded wait, not a fixed sleep)
            waitFor("server stop", new Check() {
                @Override
                public boolean ok() {
                    return !core.isRunning();
                }
            });
            // then a bounded poll of up to 2 s: the stream must end (end of stream or a reset). A read that times out
            // means the connection is still open, so it is polled again, never counted as closed.
            s.setSoTimeout(100);
            long deadline = System.currentTimeMillis() + 2000;
            boolean closed = false;
            while (!closed && System.currentTimeMillis() < deadline) {
                try {
                    if (in.read(buf) < 0) closed = true;
                } catch (SocketTimeoutException e) {
                    // nothing arrived within 100 ms: poll again
                } catch (java.io.IOException e) {
                    closed = true; // reset by the robot
                }
            }
            assertTrue("the stream did not end within 2 s after competition mode stopped the server", closed);
        } finally {
            s.close();
        }
    }

    @Test
    public void limelightProxyIsOffInCompetitionMode() throws Exception {
        // a stand-in Limelight REST server that answers every request with 200 and counts them
        final java.net.ServerSocket fake = new java.net.ServerSocket(0);
        final java.util.concurrent.atomic.AtomicInteger seen = new java.util.concurrent.atomic.AtomicInteger();
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                while (!fake.isClosed()) {
                    try {
                        Socket s = fake.accept();
                        try {
                            HttpUtil.readRequest(s.getInputStream());
                            seen.incrementAndGet();
                            HttpUtil.sendText(s.getOutputStream(), 200, "{}");
                        } finally {
                            s.close();
                        }
                    } catch (java.io.IOException e) {
                        return;
                    }
                }
            }
        }, "fake-limelight");
        t.setDaemon(true);
        t.start();
        try {
            core.start(0, dir);
            LimelightLink link = new LimelightLink(core, 0, 1, 0, 1, fake.getLocalPort());
            link.update("127.0.0.1", null);
            assertEquals("200", LimelightApiTest.http(core.port(), "GET", "/limelight/api/status", null, null)[0]);
            assertEquals(1, seen.get());
            // the vote turns the proxy off at once, even before the server stops and before LimelightLink hears of it
            core.setCompetitionVote(KineticCore.VOTE_CODE, true);
            HttpUtil.Request req = new HttpUtil.Request();
            req.method = "GET";
            req.path = "/limelight/api/status";
            req.query = "";
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            link.api().handle(req, out);
            String answer = new String(out.toByteArray(), "UTF-8");
            assertTrue(answer, answer.startsWith("HTTP/1.1 503"));
            assertTrue(answer, answer.contains("Competition mode is on"));
            // what the FTC glue does in competition mode: LimelightLink.update(null, false) turns the proxy's host off
            link.update(null, false);
            assertFalse(link.isOn());
            assertEquals(null, link.api().host());
            assertEquals(1, seen.get()); // nothing reached the Limelight during competition mode
            waitFor("server stop", new Check() {
                @Override
                public boolean ok() {
                    return !core.isRunning();
                }
            });
        } finally {
            fake.close();
        }
    }
}
