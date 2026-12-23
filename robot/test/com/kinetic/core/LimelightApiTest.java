package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The Limelight REST proxy: the allow-list, forwarding through Kinetic's port (a local ServerSocket stands in for the
 * Limelight), the 1 MB cap, the read timeout, one request in flight per path, no retries, and LimelightLink's wiring.
 */
public class LimelightApiTest {
    /** What the fake Limelight does with a request. */
    interface Responder {
        void respond(HttpUtil.Request req, OutputStream out) throws IOException;
    }

    /** A fake Limelight REST server on an ephemeral port that records each request it reads. */
    static final class FakeLimelight {
        final ServerSocket server;
        final List<String> requests = Collections.synchronizedList(new ArrayList<String>());
        final List<Socket> conns = Collections.synchronizedList(new ArrayList<Socket>());
        volatile Responder responder;

        FakeLimelight(Responder r) throws IOException {
            responder = r;
            server = new ServerSocket(0);
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    acceptLoop();
                }
            }, "fake-limelight");
            t.setDaemon(true);
            t.start();
        }

        int port() {
            return server.getLocalPort();
        }

        private void acceptLoop() {
            while (!server.isClosed()) {
                final Socket s;
                try {
                    s = server.accept();
                } catch (IOException e) {
                    return;
                }
                conns.add(s);
                Thread t = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            InputStream in = s.getInputStream();
                            HttpUtil.Request req = HttpUtil.readRequest(in);
                            if (req == null) return;
                            long n = HttpUtil.contentLength(req);
                            if (n > 0) req.body = HttpUtil.readBody(in, (int) n);
                            String body = req.body == null ? "" : new String(req.body, "UTF-8");
                            String snap = req.header("snapname");
                            requests.add(req.method + " " + req.target + (body.isEmpty() ? "" : " " + body)
                                    + (snap == null ? "" : " snapname=" + snap));
                            responder.respond(req, s.getOutputStream());
                        } catch (IOException ignored) {
                        } finally {
                            try {
                                s.close();
                            } catch (IOException ignored) {
                            }
                        }
                    }
                }, "fake-limelight-conn");
                t.setDaemon(true);
                t.start();
            }
        }

        void close() throws IOException {
            server.close();
            for (Socket s : new ArrayList<Socket>(conns)) s.close();
        }
    }

    static final Responder JSON = new Responder() {
        @Override
        public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
            HttpUtil.send(out, 200, "application/json", ("{\"path\":\"" + req.path + "\"}").getBytes("UTF-8"));
        }
    };

    static final String CRLF = "\r\n";

    private KineticCore core;
    private FakeLimelight fake;

    @Before
    public void setUp() throws IOException {
        core = new KineticCore();
        core.start(0, null);
        fake = new FakeLimelight(JSON);
    }

    @After
    public void tearDown() throws IOException {
        core.stop();
        fake.close();
    }

    /** A proxy at the fake's port, registered on the core, pointed at localhost. */
    private LimelightApi proxy() {
        LimelightApi api = new LimelightApi(core, fake.port());
        api.setHost("127.0.0.1");
        api.register();
        return api;
    }

    /** One HTTP request to Kinetic's port; returns {status, content type, body}. */
    static String[] http(int port, String method, String target, String body, String extraHeaders)
            throws IOException {
        Socket s = new Socket("127.0.0.1", port);
        try {
            s.setSoTimeout(10000);
            byte[] b = body == null ? new byte[0] : body.getBytes("UTF-8");
            String head = method + " " + target + " HTTP/1.1\r\nHost: x\r\n"
                    + (body == null ? "" : "Content-Length: " + b.length + "\r\n")
                    + (extraHeaders == null ? "" : extraHeaders) + "\r\n";
            OutputStream o = s.getOutputStream();
            o.write(head.getBytes("UTF-8"));
            o.write(b);
            o.flush();
            InputStream in = s.getInputStream();
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) all.write(buf, 0, n);
            String text = new String(all.toByteArray(), "UTF-8");
            int split = text.indexOf("\r\n\r\n");
            String headers = split < 0 ? text : text.substring(0, split);
            String[] statusLine = headers.split("\r\n")[0].split(" ");
            String type = null;
            for (String line : headers.split("\r\n")) {
                if (line.toLowerCase().startsWith("content-type:")) type = line.substring(13).trim();
            }
            return new String[]{statusLine[1], type, split < 0 ? "" : text.substring(split + 4)};
        } finally {
            s.close();
        }
    }

    private String[] get(String target) throws IOException {
        return http(core.port(), "GET", target, null, null);
    }

    @Test
    public void allowListIsExact() {
        assertTrue(LimelightApi.allowed("GET", "status"));
        assertTrue(LimelightApi.allowed("GET", "results"));
        assertTrue(LimelightApi.allowed("GET", "hwreport"));
        assertTrue(LimelightApi.allowed("GET", "pipeline-atindex"));
        assertTrue(LimelightApi.allowed("POST", "pipeline-switch"));
        assertTrue(LimelightApi.allowed("POST", "capture-snapshot"));
        // the wrong method, calibration reads and writes, uploads, other methods, and path tricks
        assertFalse(LimelightApi.allowed("POST", "status"));
        assertFalse(LimelightApi.allowed("GET", "pipeline-switch"));
        assertFalse(LimelightApi.allowed("GET", "cal-default"));
        assertFalse(LimelightApi.allowed("GET", "cal-latest"));
        assertFalse(LimelightApi.allowed("GET", "cal-pointcloud"));
        assertFalse(LimelightApi.allowed("POST", "cal-eeprom"));
        assertFalse(LimelightApi.allowed("POST", "upload-pipeline"));
        assertFalse(LimelightApi.allowed("PUT", "status"));
        assertFalse(LimelightApi.allowed("DELETE", "status"));
        assertFalse(LimelightApi.allowed("HEAD", "status"));
        assertFalse(LimelightApi.allowed("GET", "status/../cal-file"));
        assertFalse(LimelightApi.allowed("GET", "Status"));
        assertFalse(LimelightApi.allowed("GET", ""));
        assertFalse(LimelightApi.allowed(null, "status"));
        assertFalse(LimelightApi.allowed("GET", null));
        assertEquals("status", LimelightApi.limelightPath("/limelight/api/status/"));
        assertNull(LimelightApi.limelightPath("/limelight/apistatus"));
        assertEquals(5807, new LimelightApi(null).port());
    }

    @Test
    public void getAndPostAreForwardedWithQueryBodyAndType() throws IOException {
        proxy();
        String[] r = get("/limelight/api/status");
        assertEquals("200", r[0]);
        assertEquals("application/json", r[1]);
        assertEquals("{\"path\":\"/status\"}", r[2]);
        r = get("/limelight/api/pipeline-atindex?index=2");
        assertEquals("200", r[0]);
        r = http(core.port(), "POST", "/limelight/api/pipeline-switch?index=1", "{}",
                "Content-Type: application/json\r\n");
        assertEquals("200", r[0]);
        r = http(core.port(), "POST", "/limelight/api/capture-snapshot", null, "snapname: practice1\r\n");
        assertEquals("200", r[0]);
        assertEquals(4, fake.requests.size());
        assertEquals("GET /status", fake.requests.get(0));
        assertEquals("GET /pipeline-atindex?index=2", fake.requests.get(1));
        assertEquals("POST /pipeline-switch?index=1 {}", fake.requests.get(2));
        assertEquals("POST /capture-snapshot snapname=practice1", fake.requests.get(3));
    }

    @Test
    public void everythingElseIs403AndNeverReachesTheLimelight() throws IOException {
        proxy();
        assertEquals("403", get("/limelight/api/cal-default")[0]);
        assertEquals("403", get("/limelight/api/cal-pointcloud")[0]);
        assertEquals("403", get("/limelight/api/pipeline-switch?index=1")[0]);
        assertEquals("403", get("/limelight/api")[0]);
        assertEquals("403", get("/limelight/api/")[0]);
        assertEquals("403", http(core.port(), "POST", "/limelight/api/status", "", null)[0]);
        assertEquals("403", http(core.port(), "POST", "/limelight/api/cal-file", "x", null)[0]);
        assertEquals("403", http(core.port(), "PUT", "/limelight/api/status", "x", null)[0]);
        assertEquals("403", http(core.port(), "DELETE", "/limelight/api/status", null, null)[0]);
        String[] r = get("/limelight/api/status/../cal-file");
        assertEquals("403", r[0]);
        assertTrue(r[2], r[2].contains("Allowed: GET status, results, hwreport, and pipeline-atindex"));
        // a POST from a web page that is not the Kinetic app (a simple POST skips the CORS preflight)
        r = http(core.port(), "POST", "/limelight/api/pipeline-switch?index=1", "",
                "Origin: http://example.com" + CRLF);
        assertEquals("403", r[0]);
        assertTrue(r[2], r[2].contains("Only the Kinetic app"));
        assertEquals("a sandboxed frame", "403", http(core.port(), "POST", "/limelight/api/pipeline-switch?index=1", "",
                "Origin: null" + CRLF)[0]);
        assertEquals(0, fake.requests.size());
        // the app's own origins pass
        assertEquals("200", http(core.port(), "POST", "/limelight/api/pipeline-switch?index=1", "",
                "Origin: file://" + CRLF)[0]);
        assertEquals("200", http(core.port(), "POST", "/limelight/api/capture-snapshot", "",
                "Origin: http://localhost:5191" + CRLF)[0]);
        assertEquals("200", http(core.port(), "GET", "/limelight/api/status", null,
                "Origin: http://example.com" + CRLF)[0]);
        assertEquals(3, fake.requests.size());
    }

    @Test
    public void offWithoutAHostAndNoRouteWithoutAProxy() throws IOException {
        // no proxy registered on this core: 404, and POST is not turned into a 405
        assertEquals("404", get("/limelight/api/status")[0]);
        assertEquals("404", http(core.port(), "POST", "/limelight/api/pipeline-switch", "", null)[0]);
        LimelightApi api = proxy();
        api.setHost(null);
        assertNull(api.host());
        String[] r = get("/limelight/api/status");
        assertEquals("503", r[0]);
        assertTrue(r[2], r[2].contains("proxy is off"));
        api.setHost("  ");
        assertNull(api.host());
        assertEquals(0, fake.requests.size());
    }

    @Test
    public void upstreamErrorsPassThroughWithoutRetries() throws IOException {
        proxy();
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                HttpUtil.sendText(out, 500, "pipeline busy");
            }
        };
        String[] r = get("/limelight/api/results");
        assertEquals("500", r[0]);
        assertEquals("pipeline busy", r[2]);
        assertEquals(1, fake.requests.size());
        // an answer that closes without a response: one attempt, a plain 503
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) {
            }
        };
        r = get("/limelight/api/results");
        assertEquals("503", r[0]);
        assertTrue(r[2], r[2].contains("unavailable"));
        assertEquals(2, fake.requests.size());
    }

    @Test
    public void chunkedAnswersAreJoined() throws IOException {
        proxy();
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                String crlf = "\r\n";
                out.write(("HTTP/1.1 200 OK" + crlf + "Content-Type: application/json" + crlf
                        + "Transfer-Encoding: chunked" + crlf + crlf + "5" + crlf + "{\"a\":" + crlf + "2;ext=1" + crlf
                        + "1}" + crlf + "0" + crlf + crlf).getBytes("UTF-8"));
                out.flush();
            }
        };
        String[] r = get("/limelight/api/results");
        assertEquals("200", r[0]);
        assertEquals("application/json", r[1]);
        assertEquals("{\"a\":1}", r[2]);
    }

    @Test
    public void interimAnswersAreSkippedAndBadContentTypesDropped() throws IOException {
        proxy();
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                out.write(("HTTP/1.1 100 Continue" + CRLF + CRLF + "HTTP/1.1 200 OK" + CRLF
                        + "Content-Type: text/plain\rX-Injected: 1" + CRLF + "Content-Length: 2" + CRLF + CRLF + "ok")
                        .getBytes("UTF-8"));
                out.flush();
            }
        };
        String[] r = get("/limelight/api/status");
        assertEquals("200", r[0]);
        assertEquals("application/octet-stream", r[1]);
        assertEquals("ok", r[2]);
        assertEquals(1, fake.requests.size());
    }

    @Test
    public void unreachableLimelightIs503() throws IOException {
        ServerSocket closed = new ServerSocket(0);
        int port = closed.getLocalPort();
        closed.close();
        LimelightApi api = new LimelightApi(core, port);
        api.setHost("127.0.0.1");
        api.register();
        String[] r = get("/limelight/api/status");
        assertEquals("503", r[0]);
        assertTrue(r[2], r[2].contains("The Limelight at 127.0.0.1 is unavailable"));
    }

    @Test
    public void answersOver1MbAreRefused() throws IOException {
        proxy();
        final byte[] big = new byte[LimelightApi.MAX_RESPONSE_BYTES + 1];
        // declared length over the cap
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                HttpUtil.send(out, 200, "application/octet-stream", big);
            }
        };
        String[] r = get("/limelight/api/hwreport");
        assertEquals("502", r[0]);
        assertTrue(r[2], r[2].contains("larger than 1 MB"));
        // no declared length: cut while reading
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                HttpUtil.writeHead(out, 200, "application/json", -1, null);
                out.write(big);
                out.flush();
            }
        };
        assertEquals("502", get("/limelight/api/hwreport")[0]);
        // exactly the cap passes
        final byte[] max = new byte[LimelightApi.MAX_RESPONSE_BYTES];
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                HttpUtil.writeHead(out, 200, "application/octet-stream", -1, null);
                out.write(max);
                out.flush();
            }
        };
        String[] ok = get("/limelight/api/hwreport");
        assertEquals("200", ok[0]);
    }

    @Test
    public void slowAnswerTimesOutAndOnlyOneRequestPerPathRuns() throws Exception {
        proxy();
        final CountDownLatch release = new CountDownLatch(1);
        fake.responder = new Responder() {
            @Override
            public void respond(HttpUtil.Request req, OutputStream out) throws IOException {
                if (req.path.equals("/status")) {
                    try {
                        release.await(10, TimeUnit.SECONDS); // longer than the 3 s read timeout
                    } catch (InterruptedException ignored) {
                    }
                }
                JSON.respond(req, out);
            }
        };
        final String[][] slow = new String[1][];
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    slow[0] = get("/limelight/api/status");
                } catch (IOException e) {
                    slow[0] = new String[]{"io", null, e.toString()};
                }
            }
        });
        long t0 = System.nanoTime();
        t.start();
        long deadline = System.currentTimeMillis() + 2000;
        while (fake.requests.isEmpty() && System.currentTimeMillis() < deadline) Thread.sleep(10);
        assertEquals(1, fake.requests.size());
        // the same path while the first is still running: refused at once; another path still works
        String[] busy = get("/limelight/api/status");
        assertEquals("409", busy[0]);
        assertEquals("200", get("/limelight/api/results")[0]);
        t.join(8000);
        long ms = (System.nanoTime() - t0) / 1000000L;
        release.countDown();
        assertEquals("503", slow[0][0]);
        assertTrue(slow[0][2], slow[0][2].contains("did not answer status in time"));
        assertTrue("timed out after " + ms + " ms", ms >= LimelightApi.READ_TIMEOUT_MS - 200 && ms < 6000);
        assertEquals(2, fake.requests.size()); // no retry of the slow one, and the 409 never reached the Limelight
        // the path is free again
        assertEquals("200", get("/limelight/api/status")[0]);
    }

    @Test
    public void limelightLinkOwnsTheProxyHost() throws IOException {
        LimelightLink link = new LimelightLink(core, 0, 1, 0, 1, fake.port());
        assertNull(link.api().host());
        assertEquals("503", get("/limelight/api/status")[0]); // registered, but off
        link.update("127.0.0.1", null); // a non-default host set by team code
        assertTrue(link.isOn());
        assertEquals("127.0.0.1", link.api().host());
        assertEquals("200", get("/limelight/api/status")[0]);
        link.update(null, false); // Kinetic.limelightHost = null (and competition mode)
        assertNull(link.api().host());
        assertEquals("503", get("/limelight/api/status")[0]);
        assertEquals(1, fake.requests.size());
        link.off();
        assertEquals(LimelightApi.DEFAULT_PORT, new LimelightLink(core).api().port());
    }
}
