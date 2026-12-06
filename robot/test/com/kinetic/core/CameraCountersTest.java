package com.kinetic.core;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Live camera counters (VISION-TOOLS-SPEC C11): every camera KineticCore serves (handler cameras and URL proxies) lists
 * {@code live} = {fps, kbps, viewers} in hello and /api/info, counted by multipart boundary over a 1 s window; caps
 * ({@code stream}) appear only for cameras registered with the caps overload.
 */
public class CameraCountersTest {
    private static final byte[] CRLF = {'\r', '\n'};
    private KineticCore core;

    @Before
    public void setUp() throws IOException {
        core = new KineticCore();
        core.start(0, null);
    }

    @After
    public void tearDown() {
        core.stop();
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static byte[] ascii(String s) {
        try {
            return s.getBytes("US-ASCII");
        } catch (IOException e) {
            throw new AssertionError(e);
        }
    }

    private static void feed(KineticCore.CountingStream cs, byte[] b, long now) {
        cs.count(0, b, 0, b.length, now);
    }

    /** A handler that streams multipart frames (boundary "frm") every periodMs until the viewer goes away. */
    private static final class Streamer implements HttpHandler, Closeable {
        final int periodMs;
        volatile int closed;
        final CountDownLatch started = new CountDownLatch(1);

        Streamer(int periodMs) {
            this.periodMs = periodMs;
        }

        @Override
        public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
            HttpUtil.writeHead(out, 200, "multipart/x-mixed-replace; boundary=frm", -1, null);
            out.flush();
            started.countDown();
            byte[] jpg = new byte[1000];
            jpg[0] = (byte) 0xFF;
            jpg[1] = (byte) 0xD8;
            byte[] head = ascii("--frm\r\nContent-Type: image/jpeg\r\nContent-Length: 1000\r\n\r\n");
            while (true) {
                out.write(head);
                out.write(jpg);
                out.write(CRLF);
                out.flush();
                try {
                    Thread.sleep(periodMs);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }

        @Override
        public void close() {
            closed++;
        }
    }

    private static final class Plain implements HttpHandler, Closeable {
        volatile int closed;

        @Override
        public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
            HttpUtil.sendText(out, 200, "ok");
        }

        @Override
        public void close() {
            closed++;
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> entry(String name) {
        for (Object o : (List<Object>) core.helloPayload().get("cameras")) {
            Map<String, Object> m = (Map<String, Object>) o;
            if (name.equals(m.get("name"))) return m;
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> live(String name) {
        return (Map<String, Object>) entry(name).get("live");
    }

    private static double num(Map<String, Object> m, String key) {
        return ((Number) m.get(key)).doubleValue();
    }

    private Socket openStream(String path) throws IOException {
        Socket s = new Socket();
        s.connect(new InetSocketAddress("127.0.0.1", core.port()), 2000);
        s.setSoTimeout(5000);
        s.getOutputStream().write(ascii("GET " + path + " HTTP/1.1\r\nHost: x\r\n\r\n"));
        s.getOutputStream().flush();
        return s;
    }

    /** Reads (and drops) what the stream sends for ms milliseconds. */
    private static void drain(Socket s, long ms) throws IOException {
        InputStream in = s.getInputStream();
        byte[] b = new byte[8192];
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) {
            if (in.read(b) < 0) return;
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

    private void waitForViewers(String name, int n) throws InterruptedException {
        long end = System.currentTimeMillis() + 3000;
        while (System.currentTimeMillis() < end && num(live(name), "viewers") != n) Thread.sleep(10);
        assertEquals(n, num(live(name), "viewers"), 0);
    }

    // ------------------------------------------------------------------------------------------------ counting

    @Test
    public void countsFramesByBoundaryAcrossSplitWrites() {
        KineticCore.CountingStream cs = new KineticCore.CountingStream(new ByteArrayOutputStream(), 0);
        feed(cs, ascii("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=kineticframe\r\n"), 0);
        feed(cs, ascii("\r\n"), 0);
        assertEquals(0, cs.totalFrames);
        // three frames, the third boundary split across two writes
        feed(cs, ascii("--kineticframe\r\nContent-Type: image/jpeg\r\n\r\nAAAA\r\n"), 10);
        feed(cs, ascii("--kineticframe\r\n\r\nB-kinetic-C\r\n--kinetic"), 20);
        feed(cs, ascii("frame\r\n\r\nD\r\n"), 30);
        assertEquals(3, cs.totalFrames);
    }

    @Test
    public void boundaryDeclaredWithDashesOrQuotesStillCounts() {
        KineticCore.CountingStream a = new KineticCore.CountingStream(new ByteArrayOutputStream(), 0);
        feed(a, ascii("HTTP/1.0 200 OK\r\ncontent-type: multipart/x-mixed-replace;boundary=--BoundaryDoNotCross\r\n\r\n"),
                0);
        feed(a, ascii("--BoundaryDoNotCross\r\n\r\nx\r\n--BoundaryDoNotCross\r\n\r\ny"), 0);
        assertEquals(2, a.totalFrames);
        KineticCore.CountingStream b = new KineticCore.CountingStream(new ByteArrayOutputStream(), 0);
        feed(b, ascii("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=\"q\"; x=1\r\n\r\n"), 0);
        feed(b, ascii("--q\r\n\r\nx\r\n----q\r\n\r\ny"), 0);
        assertEquals(2, b.totalFrames);
    }

    @Test
    public void singleImageCountsOneFrameAndTextCountsNone() {
        KineticCore.CountingStream img = new KineticCore.CountingStream(new ByteArrayOutputStream(), 0);
        feed(img, ascii("HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: 3\r\n\r\nabc"), 0);
        assertEquals(1, img.totalFrames);
        KineticCore.CountingStream txt = new KineticCore.CountingStream(new ByteArrayOutputStream(), 0);
        feed(txt, ascii("HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain\r\n\r\n--x--x"), 0);
        assertEquals(0, txt.totalFrames);
        assertEquals(68, txt.totalBytes);
    }

    @Test
    public void ratesComeFromTheLastFullWindow() {
        KineticCore.CountingStream cs = new KineticCore.CountingStream(new ByteArrayOutputStream(), 0);
        feed(cs, ascii("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=f\r\n\r\n"), 0);
        byte[] frame = new byte[125];
        byte[] mark = ascii("--f\r\n");
        System.arraycopy(mark, 0, frame, 0, mark.length);
        // 10 frames of 125 bytes in the first second: 10 fps, 10 kbps (plus the head)
        for (int i = 0; i < 10; i++) feed(cs, frame, i * 100);
        assertEquals("no full window yet", 0, cs.fps, 0);
        synchronized (cs) {
            cs.roll(1000);
        }
        assertEquals(10, cs.fps, 0);
        assertTrue(cs.kbps > 10 && cs.kbps < 11);
        // an idle second reads as 0
        synchronized (cs) {
            cs.roll(2000);
        }
        assertEquals(0, cs.fps, 0);
        assertEquals(0, cs.kbps, 0);
    }

    @Test
    public void countingAllocatesNothingPerFrame() {
        java.lang.management.ThreadMXBean b = java.lang.management.ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        KineticCore.CountingStream cs = new KineticCore.CountingStream(new OutputStream() {
            @Override
            public void write(int b) {
            }

            @Override
            public void write(byte[] b, int off, int len) {
            }
        }, 0);
        feed(cs, ascii("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=f\r\n\r\n"), 0);
        byte[] frame = new byte[512];
        System.arraycopy(ascii("--f\r\n"), 0, frame, 0, 5);
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) cs.count(0, frame, 0, frame.length, i);
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 20000; i++) {
                cs.count(0, frame, 0, frame.length, 20000 + i);
                cs.count('x', null, 0, 1, 20000 + i);
            }
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("20 000 frames allocated " + used + " bytes", used < 1024);
        assertTrue(cs.totalFrames >= 40000);
    }

    // ------------------------------------------------------------------------------------------------ hello entries

    @Test
    public void handlerCameraReportsLiveCountersWhileViewed() throws Exception {
        Streamer st = new Streamer(40); // about 25 fps
        core.camera("Arm Cam", st);
        Map<String, Object> idle = live("Arm Cam");
        assertNotNull("every camera lists live counters", idle);
        assertEquals(0, num(idle, "fps"), 0);
        assertEquals(0, num(idle, "kbps"), 0);
        assertEquals(0, num(idle, "viewers"), 0);
        assertNull("no caps without the caps overload", entry("Arm Cam").get("stream"));

        Socket s = openStream("/camera/arm-cam");
        try {
            assertTrue(st.started.await(3, TimeUnit.SECONDS));
            waitForViewers("Arm Cam", 1);
            drain(s, 1600);
            Map<String, Object> l = live("Arm Cam");
            assertEquals(1, num(l, "viewers"), 0);
            assertTrue("fps " + l.get("fps"), num(l, "fps") > 5 && num(l, "fps") < 40);
            // about 1060 bytes per frame
            assertTrue("kbps " + l.get("kbps"), num(l, "kbps") > 40);
            // /api/info shows the current values too
            String info = httpText("/api/info");
            assertTrue(info, info.contains("\"live\":{\"fps\":"));
            assertTrue(info, info.contains("\"viewers\":1"));
        } finally {
            s.close();
        }
        waitForViewers("Arm Cam", 0);
        assertEquals(0, num(live("Arm Cam"), "fps"), 0);
    }

    @Test
    public void twoViewersReportOneFrameRateAndTheSumOfDataRates() throws Exception {
        core.camera("Cam", new Streamer(50));
        Socket a = openStream("/camera/cam");
        Socket b = openStream("/camera/cam");
        try {
            waitForViewers("Cam", 2);
            final Socket bb = b;
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        drain(bb, 1600);
                    } catch (IOException ignored) {
                    }
                }
            });
            t.start();
            drain(a, 1600);
            t.join();
            Map<String, Object> l = live("Cam");
            assertEquals(2, num(l, "viewers"), 0);
            assertTrue("fps " + l.get("fps"), num(l, "fps") > 5 && num(l, "fps") < 30);
            assertTrue("kbps is summed: " + l, num(l, "kbps") > num(l, "fps") * 8 * 1.06 * 1.3);
        } finally {
            a.close();
            b.close();
        }
    }

    @Test
    public void urlProxyListsCountersButNoCaps() {
        core.camera("Limelight", "http://127.0.0.1:1/");
        Map<String, Object> e = entry("Limelight");
        assertEquals("/camera/limelight", e.get("url"));
        assertNull(e.get("stream"));
        assertEquals(0, num(live("Limelight"), "viewers"), 0);
        // registering the URL again keeps one entry
        core.camera("Limelight", "http://127.0.0.1:2/");
        assertEquals(1, core.cameraNames().size());
        assertNotNull(live("Limelight"));
    }

    @Test
    public void registeringAgainUnchangedAllocatesNothing() {
        java.lang.management.ThreadMXBean b = java.lang.management.ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        Plain p = new Plain();
        core.camera("Front", p);
        core.camera("Front", p);
        long id = Thread.currentThread().getId();
        long used = Long.MAX_VALUE, path = 0;
        for (int run = 0; run < 3 && used >= path + 1024; run++) {
            // the route path itself (cameraPath) is built on every call, as before the counters
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 1000; i++) KineticCore.cameraPath("Front");
            path = bean.getThreadAllocatedBytes(id) - before;
            before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 1000; i++) core.camera("Front", p);
            used = bean.getThreadAllocatedBytes(id) - before;
        }
        assertTrue("1000 repeated registrations allocated " + used + " bytes beyond the path's " + path,
                used < path + 1024);
        assertEquals(0, p.closed);
        assertEquals(1, core.cameraNames().size());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void capsOverloadListsStreamCaps() throws IOException {
        core.camera("Front", new Plain());
        core.camera("Bridge", new Plain(), 10, 640, 50);
        Map<String, Object> caps = (Map<String, Object>) entry("Bridge").get("stream");
        assertEquals(10, ((Number) caps.get("maxFps")).intValue());
        assertEquals(640, ((Number) caps.get("maxWidthPx")).intValue());
        assertEquals(50, ((Number) caps.get("quality")).intValue());
        assertNotNull(live("Bridge"));
        String info = httpText("/api/info");
        assertTrue(info, info.contains("\"stream\":{\"maxFps\":10,\"maxWidthPx\":640,\"quality\":50}"));
        // a cap of 0 is not listed; registering again replaces the caps and keeps the order
        core.camera("Bridge", new Plain(), 5, 0, 30);
        caps = (Map<String, Object>) entry("Bridge").get("stream");
        assertEquals(5, ((Number) caps.get("maxFps")).intValue());
        assertFalse(caps.containsKey("maxWidthPx"));
        assertEquals(30, ((Number) caps.get("quality")).intValue());
        core.camera("Bridge", new Plain());
        assertNull(entry("Bridge").get("stream"));
        assertEquals("Front", core.cameraNames().get(0));
        assertEquals("Bridge", core.cameraNames().get(1));
        // the wrapped handler still serves
        assertEquals("ok", httpText("/camera/bridge"));
    }

    @Test
    public void removingOrReplacingACameraClosesItsHandler() {
        Plain first = new Plain();
        core.camera("Cam", first);
        core.camera("Cam", first); // the same handler again: kept, not closed
        assertEquals(0, first.closed);
        Plain second = new Plain();
        core.camera("Cam", second, 10, 640, 50);
        assertEquals("a replaced handler is closed", 1, first.closed);
        assertTrue(core.removeCamera("Cam"));
        assertEquals("a removed handler is closed", 1, second.closed);
        assertNull(entry("Cam"));
    }
}
