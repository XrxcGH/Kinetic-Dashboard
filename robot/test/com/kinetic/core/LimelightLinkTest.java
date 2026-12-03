package com.kinetic.core;

import com.kinetic.Kinetic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Camera removal, the port forwarder's lifecycle, when the Limelight link turns on and off, and the forwarders left to
 * Panels' Limelight proxy (skipForwarders).
 */
public class LimelightLinkTest {
    private KineticCore core;
    private ServerSocket echo;
    private final List<Socket> echoConns = Collections.synchronizedList(new ArrayList<Socket>());

    @Before
    public void setUp() throws IOException {
        core = new KineticCore();
        core.start(0, null);
        echo = new ServerSocket(0);
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                echoLoop();
            }
        }, "test-echo");
        t.setDaemon(true);
        t.start();
    }

    @After
    public void tearDown() throws IOException {
        core.stop();
        echo.close();
        for (Socket s : new ArrayList<Socket>(echoConns)) s.close();
    }

    private void echoLoop() {
        while (!echo.isClosed()) {
            final Socket s;
            try {
                s = echo.accept();
            } catch (IOException e) {
                return;
            }
            echoConns.add(s);
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        InputStream in = s.getInputStream();
                        OutputStream out = s.getOutputStream();
                        byte[] b = new byte[256];
                        int n;
                        while ((n = in.read(b)) > 0) {
                            out.write(b, 0, n);
                            out.flush();
                        }
                    } catch (IOException ignored) {
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        }
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static String roundTrip(Socket s, String text) throws IOException {
        s.setSoTimeout(3000);
        s.getOutputStream().write(text.getBytes("UTF-8"));
        s.getOutputStream().flush();
        byte[] b = new byte[text.length()];
        int off = 0;
        InputStream in = s.getInputStream();
        while (off < b.length) {
            int n = in.read(b, off, b.length - off);
            if (n < 0) throw new IOException("closed");
            off += n;
        }
        return new String(b, "UTF-8");
    }

    private static Socket connect(int port) throws IOException {
        Socket s = new Socket();
        s.connect(new InetSocketAddress("127.0.0.1", port), 2000);
        return s;
    }

    private static void assertRefused(int port) throws IOException {
        try {
            Socket s = connect(port);
            s.close();
            fail("port " + port + " still accepts connections");
        } catch (ConnectException expected) {
        }
    }

    /** True once the peer closed the socket (read returns -1 or fails). */
    private static boolean closedByPeer(Socket s) throws IOException {
        s.setSoTimeout(3000);
        try {
            return s.getInputStream().read() < 0;
        } catch (IOException e) {
            return true;
        }
    }

    private int httpStatus(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + core.port() + path).openConnection();
        c.setConnectTimeout(2000);
        c.setReadTimeout(5000);
        try {
            return c.getResponseCode();
        } finally {
            c.disconnect();
        }
    }

    private String httpText(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + core.port() + path).openConnection();
        c.setConnectTimeout(2000);
        c.setReadTimeout(5000);
        try {
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            int n;
            while ((n = in.read(b)) > 0) bo.write(b, 0, n);
            return new String(bo.toByteArray(), "UTF-8");
        } finally {
            c.disconnect();
        }
    }

    @SuppressWarnings("unchecked")
    private List<String> helloCameras() {
        List<String> out = new ArrayList<String>();
        for (Object o : (List<Object>) core.helloPayload().get("cameras")) {
            out.add(String.valueOf(((Map<String, Object>) o).get("name")));
        }
        return out;
    }

    // ------------------------------------------------------------------------------------------------ tests

    @Test
    public void defaultHostMatchesKinetic() {
        assertEquals(LimelightLink.DEFAULT_HOST, Kinetic.limelightHost);
    }

    @Test
    public void targetHostDecisions() {
        String d = LimelightLink.DEFAULT_HOST;
        // default host: follows the hardware configuration
        assertEquals(d, LimelightLink.targetHost(d, true, null));
        assertNull(LimelightLink.targetHost(d, false, null));
        assertNull(LimelightLink.targetHost(d, false, d));
        // configuration not loaded yet: keep the current state
        assertNull(LimelightLink.targetHost(d, null, null));
        assertEquals(d, LimelightLink.targetHost(d, null, d));
        assertEquals(d, LimelightLink.targetHost(d, null, "10.0.0.5"));
        // another host set by team code: on regardless of the configuration
        assertEquals("10.0.0.5", LimelightLink.targetHost("10.0.0.5", false, null));
        assertEquals("10.0.0.5", LimelightLink.targetHost(" 10.0.0.5 ", null, null));
        // null or empty: off
        assertNull(LimelightLink.targetHost(null, true, d));
        assertNull(LimelightLink.targetHost("", true, d));
        assertNull(LimelightLink.targetHost("  ", null, d));
    }

    @Test
    public void removeCameraUnlistsAndUnroutes() throws IOException {
        core.camera("Limelight", "http://127.0.0.1:1/");
        core.camera("Arm Cam", "http://127.0.0.1:1/");
        assertEquals(Arrays.asList("Limelight", "Arm Cam"), helloCameras());
        assertEquals(503, httpStatus("/camera/limelight")); // routed (the upstream is unreachable)
        assertTrue(httpText("/").contains("Camera: Limelight"));

        assertTrue(core.removeCamera("Limelight"));
        assertFalse(core.removeCamera("Limelight"));
        assertFalse(core.removeCamera(null));
        assertEquals(Arrays.asList("Arm Cam"), helloCameras());
        assertEquals(Arrays.asList("Arm Cam"), core.cameraNames());
        assertEquals(404, httpStatus("/camera/limelight"));
        assertEquals(503, httpStatus("/camera/arm-cam"));
        String page = httpText("/");
        assertFalse(page.contains("Camera: Limelight"));
        assertTrue(page.contains("Camera: Arm Cam"));

        // it can be registered again
        core.camera("Limelight", "http://127.0.0.1:1/");
        assertEquals(Arrays.asList("Arm Cam", "Limelight"), helloCameras());
        assertEquals(503, httpStatus("/camera/limelight"));
    }

    @Test
    public void forwarderStopsClosesConnectionsAndRestarts() throws IOException {
        PortForwarder f = new PortForwarder(core, 0, "127.0.0.1", echo.getLocalPort());
        assertFalse(f.isRunning());
        assertEquals(-1, f.localPort());
        assertTrue(f.start());
        assertTrue(f.start()); // idempotent
        assertTrue(f.isRunning());
        int port = f.localPort();
        assertTrue(port > 0);

        Socket s = connect(port);
        assertEquals("hello", roundTrip(s, "hello"));

        f.stop();
        assertFalse(f.isRunning());
        assertEquals(-1, f.localPort());
        assertTrue("an open forwarded connection is closed by stop()", closedByPeer(s));
        s.close();
        assertRefused(port);
        assertEquals(0, f.openSockets());
        f.stop(); // stopping twice is fine

        assertTrue(f.start());
        Socket s2 = connect(f.localPort());
        assertEquals("again", roundTrip(s2, "again"));
        s2.close();
        f.stop();
    }

    @Test
    public void linkFollowsConfigurationAndHost() throws IOException {
        int target = echo.getLocalPort();
        LimelightLink l = new LimelightLink(core, 0, target, 0, target);

        // boot: the hardware map is not loaded yet -> nothing registered
        l.update(LimelightLink.DEFAULT_HOST, null);
        assertFalse(l.isOn());
        assertEquals(Collections.<String>emptyList(), helloCameras());

        // no Limelight configured -> stays off
        l.update(LimelightLink.DEFAULT_HOST, false);
        assertFalse(l.isOn());
        assertEquals(-1, l.streamPort());

        // Limelight 3A configured -> camera and both forwarders
        l.update(LimelightLink.DEFAULT_HOST, true);
        assertTrue(l.isOn());
        assertEquals(LimelightLink.DEFAULT_HOST, l.host());
        assertEquals(Arrays.asList("Limelight"), helloCameras());
        assertTrue(l.streamPort() > 0);
        assertTrue(l.uiPort() > 0);

        // configuration reloading (empty hardware map) -> unchanged
        l.update(LimelightLink.DEFAULT_HOST, null);
        assertTrue(l.isOn());

        // team code points it somewhere else (here: the local echo server) -> retargeted, ports kept
        int streamPort = l.streamPort();
        l.update("127.0.0.1", true);
        assertEquals("127.0.0.1", l.host());
        assertEquals(streamPort, l.streamPort());
        Socket s = connect(l.uiPort());
        assertEquals("ui", roundTrip(s, "ui"));

        // configuration without a Limelight while the default host is used -> off: camera gone, ports closed
        int uiPort = l.uiPort();
        l.update(LimelightLink.DEFAULT_HOST, false);
        assertFalse(l.isOn());
        assertEquals(Collections.<String>emptyList(), helloCameras());
        assertEquals(404, httpStatus("/camera/limelight"));
        assertTrue(closedByPeer(s));
        s.close();
        assertRefused(streamPort);
        assertRefused(uiPort);

        // explicit host turns it on even without a configured Limelight; null turns it off again
        l.update("127.0.0.1", false);
        assertTrue(l.isOn());
        assertEquals(Arrays.asList("Limelight"), helloCameras());
        Socket s2 = connect(l.streamPort());
        assertEquals("stream", roundTrip(s2, "stream"));
        s2.close();
        int p2 = l.streamPort();
        l.update(null, true);
        assertFalse(l.isOn());
        assertEquals(Collections.<String>emptyList(), helloCameras());
        assertRefused(p2);
    }

    /** Collects the core's log lines (level and message). */
    private List<String> captureLog() {
        final List<String> lines = Collections.synchronizedList(new ArrayList<String>());
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                lines.add(level + " " + msg);
            }
        });
        return lines;
    }

    private static int countContaining(List<String> lines, String text) {
        int n = 0;
        synchronized (lines) {
            for (String l : lines) if (l.contains(text)) n++;
        }
        return n;
    }

    @Test
    public void skipOpensNoForwarderButKeepsTheCamera() throws IOException {
        List<String> log = captureLog();
        // target port 1 on this machine refuses at once, so the camera route answers 503 without waiting
        LimelightLink l = new LimelightLink(core, 0, 1, 0, 1);
        l.update("127.0.0.1", true, true);
        assertTrue(l.isOn());
        assertTrue(l.skipsForwarders());
        assertEquals("127.0.0.1", l.host());
        assertEquals(-1, l.streamPort());
        assertEquals(-1, l.uiPort());
        assertEquals(Arrays.asList("Limelight"), helloCameras());
        assertEquals(503, httpStatus("/camera/limelight")); // routed (the camera is unreachable here)
        String owner = "Panels' Limelight proxy owns 5800 and 5801; Kinetic's forwarders are off";
        assertEquals(1, countContaining(log, owner));

        // the same request again: nothing changes, nothing is logged
        l.update("127.0.0.1", true, true);
        l.update("127.0.0.1", null, true);
        assertEquals(1, countContaining(log, "Kinetic's forwarders are off"));
        assertEquals(-1, l.streamPort());
    }

    @Test
    public void togglingSkipOpensAndClosesTheForwarders() throws IOException {
        int target = echo.getLocalPort();
        LimelightLink l = new LimelightLink(core, 0, target, 0, target);
        l.update("127.0.0.1", false, false);
        int stream = l.streamPort();
        int ui = l.uiPort();
        assertTrue(stream > 0 && ui > 0);
        Socket s = connect(ui);
        assertEquals("ui", roundTrip(s, "ui"));

        // Panels' proxy turns on: the forwarders close, the camera stays
        l.update("127.0.0.1", false, true);
        assertTrue(l.isOn());
        assertEquals(-1, l.streamPort());
        assertEquals(-1, l.uiPort());
        assertTrue(closedByPeer(s));
        s.close();
        assertRefused(stream);
        assertRefused(ui);
        assertEquals(Arrays.asList("Limelight"), helloCameras());

        // and off again: they open as before
        l.update("127.0.0.1", false, false);
        assertFalse(l.skipsForwarders());
        assertTrue(l.streamPort() > 0);
        Socket s2 = connect(l.streamPort());
        assertEquals("stream", roundTrip(s2, "stream"));
        s2.close();

        // a host change while skipping retargets the camera without opening ports
        l.update("127.0.0.2", false, true);
        assertEquals("127.0.0.2", l.host());
        assertEquals(-1, l.streamPort());
        l.update(null, true, true);
        assertFalse(l.isOn());
        assertEquals(Collections.<String>emptyList(), helloCameras());
    }

    @Test
    public void skipWhileOffIsRememberedForTheNextHost() {
        int target = echo.getLocalPort();
        LimelightLink l = new LimelightLink(core, 0, target, 0, target);
        // no Limelight yet: the skip flag is stored, nothing opens
        l.update(LimelightLink.DEFAULT_HOST, false, true);
        assertFalse(l.isOn());
        assertTrue(l.skipsForwarders());
        // the 2-argument update keeps the stored choice: the camera appears, the forwarders stay closed
        l.update(LimelightLink.DEFAULT_HOST, true);
        assertTrue(l.isOn());
        assertEquals(-1, l.streamPort());
        assertEquals(Arrays.asList("Limelight"), helloCameras());
    }

    @Test
    public void twoArgumentUpdateKeepsTodaysBehavior() {
        int target = echo.getLocalPort();
        LimelightLink l = new LimelightLink(core, 0, target, 0, target);
        assertFalse(l.skipsForwarders());
        l.update("127.0.0.1", null);
        assertFalse(l.skipsForwarders());
        assertTrue(l.streamPort() > 0);
        assertTrue(l.uiPort() > 0);
        l.update(null, null);
        assertFalse(l.isOn());
        assertEquals(-1, l.streamPort());
    }
}
