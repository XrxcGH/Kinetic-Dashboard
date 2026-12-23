package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Auto Builder file storage and the robot endpoints GET /api/autos, GET | PUT | DELETE /api/autos/file. */
public class AutoFilesTest {
    /** In-memory APK assets that can list folders. */
    static final class FakeApk implements AssetProvider, AssetLister {
        final Map<String, byte[]> files = new HashMap<String, byte[]>();

        @Override
        public byte[] read(String path) {
            return files.get(path);
        }

        @Override
        public String[] list(String dir) {
            java.util.List<String> out = new java.util.ArrayList<String>();
            for (String k : files.keySet()) {
                if (k.startsWith(dir + "/") && k.indexOf('/', dir.length() + 1) < 0) out.add(k.substring(dir.length() + 1));
            }
            return out.toArray(new String[0]);
        }
    }

    File root;
    FakeApk apk;
    AutoFiles files;

    static byte[] utf8(String s) throws Exception {
        return s.getBytes("UTF-8");
    }

    static String kpath(String name) {
        return "{\"version\": 1, \"name\": \"" + name + "\", \"waypoints\": []}";
    }

    @Before
    public void setUp() throws Exception {
        root = new File(Files.createTempDirectory("kinetic-autofiles").toFile(), "autos");
        apk = new FakeApk();
        apk.files.put("kinetic/kinetic.project.json", utf8("{\"version\": 1}"));
        apk.files.put("kinetic/paths/Built In.kpath", utf8(kpath("Built In")));
        apk.files.put("kinetic/paths/Shared.kpath", utf8(kpath("Shared")));
        apk.files.put("kinetic/paths/bad name..kpath", utf8(kpath("x")));
        apk.files.put("kinetic/autos/Main.kauto", utf8("{\"version\": 1, \"name\": \"Main\"}"));
        files = new AutoFiles(root, apk);
    }

    @After
    public void tearDown() {
        deleteAll(root.getParentFile());
    }

    static void deleteAll(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteAll(k);
        f.delete();
    }

    @Test
    public void pathRuleMatchesTheApp() {
        String[] ok = {"paths/Left 1.kpath", "autos/a.kauto", "kinetic.project.json", "paths/a_b-c.d.kpath",
                "autos/A.kauto"};
        String[] bad = {"../x.kpath", "paths/../x.kpath", "paths/a/b.kpath", "paths/x.kauto", "paths/.kpath",
                "paths/con.kpath", "paths/CON.kpath", "paths/lpt1.x.kpath", "paths/a .kpath", "/paths/a.kpath",
                "paths\\a.kpath", "paths/a..b.kpath", "paths/a.kpath\n", "", null, "layout.json", "autos/a.kpath",
                "paths/" + repeat('a', 65) + ".kpath"};
        for (String s : ok) assertTrue(s, AutoFiles.validPath(s));
        for (String s : bad) assertFalse(String.valueOf(s), AutoFiles.validPath(s));
        assertTrue(AutoFiles.validPath("paths/" + repeat('a', 64) + ".kpath"));
    }

    static String repeat(char c, int n) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append(c);
        return sb.toString();
    }

    @Test
    public void hashVectors() throws Exception {
        assertEquals("811c9dc5", AutoFiles.hash(new byte[0]));
        assertEquals("e40c292c", AutoFiles.hash(utf8("a")));
        assertEquals("6fefd814", AutoFiles.hash(utf8("kinetic")));
    }

    @Test
    public void listMergesTheSdCardAndTheApkNewerWins() throws Exception {
        files.setApkTime(System.currentTimeMillis() - 60000);
        files.write("paths/Shared.kpath", utf8(kpath("Shared") + " "));
        files.write("paths/Mine.kpath", utf8(kpath("Mine")));
        List<Map<String, Object>> list = files.list();
        assertEquals(5, list.size());
        Map<String, Map<String, Object>> by = new HashMap<String, Map<String, Object>>();
        for (Map<String, Object> e : list) by.put((String) e.get("path"), e);
        assertEquals("apk", by.get("paths/Built In.kpath").get("source"));
        assertEquals(Boolean.FALSE, by.get("paths/Built In.kpath").get("sdcard"));
        assertEquals("sdcard", by.get("paths/Shared.kpath").get("source"));
        assertEquals(Boolean.TRUE, by.get("paths/Shared.kpath").get("apk"));
        assertEquals("sdcard", by.get("paths/Mine.kpath").get("source"));
        assertEquals(AutoFiles.hash(utf8(kpath("Mine"))), by.get("paths/Mine.kpath").get("hash"));
        assertNotNull(by.get("autos/Main.kauto"));
        assertNotNull(by.get("kinetic.project.json"));
        assertArrayEq(new String[]{"Built In", "Mine", "Shared"}, files.names(AutoFiles.PATHS_DIR));

        // an APK installed after the SD card copy was written wins
        files.setApkTime(System.currentTimeMillis() + 60000);
        assertEquals("apk", files.sourceOf("paths/Shared.kpath"));
        assertEquals(kpath("Shared"), new String(files.read("paths/Shared.kpath"), "UTF-8"));
        // unknown APK time: the SD card always wins
        files.setApkTime(0);
        assertEquals("sdcard", files.sourceOf("paths/Shared.kpath"));
        assertNull(files.read("paths/Nothing.kpath"));
        assertNull(files.read("../secret.kpath"));
    }

    static void assertArrayEq(String[] a, String[] b) {
        assertEquals(java.util.Arrays.toString(a), java.util.Arrays.toString(b));
    }

    @Test
    public void writeValidatesAndStoresTheBytesExactly() throws Exception {
        byte[] body = utf8("{\n  \"version\": 1,\n  \"name\": \"Left 1\"\n}\n");
        Map<String, Object> r = files.write("paths/Left 1.kpath", body);
        assertEquals(Boolean.TRUE, r.get("ok"));
        assertEquals(AutoFiles.hash(body), r.get("hash"));
        assertEquals(body.length, ((Number) r.get("size")).intValue());
        File f = new File(root, "paths" + File.separator + "Left 1.kpath");
        assertTrue(java.util.Arrays.equals(body, Files.readAllBytes(f.toPath())));
        assertFalse(new File(root, "paths" + File.separator + "Left 1.kpath.tmp").exists());
        long v = files.version();
        files.write("paths/Left 1.kpath", body);
        assertEquals(v + 1, files.version());

        expect(400, "paths/x.kpath", "not json");
        expect(400, "paths/x.kpath", "[1, 2]");
        expect(400, "paths/x.kpath", "{\"version\": 2, \"name\": \"x\"}");
        expect(400, "paths/x.kpath", "{\"version\": 1, \"name\": \"y\"}");
        expect(400, "../x.kpath", "{\"version\": 1}");
        expect(413, "paths/x.kpath", "{\"version\": 1, \"name\": \"x\", \"pad\": \"" + repeat(' ', AutoFiles.MAX_BYTES) + "\"}");
        AutoFiles noStorage = new AutoFiles(null, apk);
        try {
            noStorage.write("paths/x.kpath", utf8(kpath("x")));
            throw new AssertionError("expected 503");
        } catch (AutoFiles.HttpError e) {
            assertEquals(503, e.status);
        }
    }

    void expect(int status, String rel, String body) throws Exception {
        try {
            files.write(rel, utf8(body));
            throw new AssertionError("expected " + status + " for " + rel);
        } catch (AutoFiles.HttpError e) {
            assertEquals(e.getMessage(), status, e.status);
        }
    }

    @Test
    public void deleteRemovesOnlyTheSdCardCopy() throws Exception {
        files.write("paths/Shared.kpath", utf8(kpath("Shared")));
        Map<String, Object> r = files.delete("paths/Shared.kpath");
        assertEquals(Boolean.TRUE, r.get("deleted"));
        assertEquals(Boolean.TRUE, r.get("apkCopy"));
        assertEquals("apk", files.sourceOf("paths/Shared.kpath"));
        r = files.delete("paths/Shared.kpath");
        assertEquals(Boolean.FALSE, r.get("deleted"));
    }

    // ------------------------------------------------------------------------------------------------ handler

    static final class Response {
        int status;
        final Map<String, String> headers = new HashMap<String, String>();
        String body;
    }

    static Response parse(byte[] raw) throws Exception {
        String s = new String(raw, "UTF-8");
        int split = s.indexOf("\r\n\r\n");
        Response r = new Response();
        String[] head = s.substring(0, split).split("\r\n");
        r.status = Integer.parseInt(head[0].split(" ")[1]);
        for (int i = 1; i < head.length; i++) {
            int c = head[i].indexOf(':');
            r.headers.put(head[i].substring(0, c).trim().toLowerCase(), head[i].substring(c + 1).trim());
        }
        r.body = s.substring(split + 4);
        return r;
    }

    Response call(String method, String target, String contentType, String body) throws Exception {
        HttpUtil.Request req = new HttpUtil.Request();
        req.method = method;
        req.target = target;
        int q = target.indexOf('?');
        req.path = q < 0 ? target : target.substring(0, q);
        req.query = q < 0 ? "" : target.substring(q + 1);
        if (contentType != null) req.headers.put("content-type", contentType);
        req.body = body == null ? null : utf8(body);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        files.handle(req, out);
        return parse(out.toByteArray());
    }

    static String q(String rel) throws Exception {
        return "/api/autos/file?path=" + URLEncoder.encode(rel, "UTF-8");
    }

    @Test
    @SuppressWarnings("unchecked")
    public void endpointsListGetPutDelete() throws Exception {
        Response put = call("PUT", q("autos/Left Side.kauto"), "application/json",
                "{\"version\": 1, \"name\": \"Left Side\"}");
        assertEquals(put.body, 200, put.status);
        Map<String, Object> pr = (Map<String, Object>) Json.parse(put.body);
        assertEquals(Boolean.TRUE, pr.get("ok"));
        assertEquals("autos/Left Side.kauto", pr.get("path"));

        Response list = call("GET", "/api/autos", null, null);
        assertEquals(200, list.status);
        Map<String, Object> lr = (Map<String, Object>) Json.parse(list.body);
        assertEquals(root.getAbsolutePath(), lr.get("root"));
        assertEquals(5, ((List<Object>) lr.get("files")).size());
        assertEquals(files.version(), ((Number) lr.get("version")).longValue());

        Response get = call("GET", q("autos/Left Side.kauto"), null, null);
        assertEquals(200, get.status);
        assertEquals("{\"version\": 1, \"name\": \"Left Side\"}", get.body);
        assertEquals("sdcard", get.headers.get("x-kinetic-source"));
        assertEquals(pr.get("hash"), get.headers.get("x-kinetic-hash"));
        assertTrue(get.headers.get("content-type").startsWith("application/json"));

        Response apkGet = call("GET", q("paths/Built In.kpath"), null, null);
        assertEquals(200, apkGet.status);
        assertEquals("apk", apkGet.headers.get("x-kinetic-source"));

        assertEquals(404, call("GET", q("paths/None.kpath"), null, null).status);
        assertEquals(400, call("GET", "/api/autos/file?path=../../etc/passwd", null, null).status);
        assertEquals(400, call("GET", "/api/autos/file?path=paths%2F..%2F..%2Fx.kpath", null, null).status);
        assertEquals(400, call("PUT", "/api/autos/file?path=paths/..%5Cx.kpath", "application/json",
                kpath("x")).status);
        assertEquals(400, call("GET", "/api/autos/file", null, null).status);
        assertEquals(415, call("PUT", q("paths/x.kpath"), "text/plain", kpath("x")).status);
        assertEquals(200, call("PUT", q("paths/x.kpath"), null, kpath("x")).status);
        assertEquals(411, call("PUT", q("paths/y.kpath"), "application/json", null).status);
        assertEquals(400, call("PUT", q("paths/y.kpath"), "application/json", "{oops").status);
        assertEquals(405, call("POST", q("paths/y.kpath"), "application/json", kpath("y")).status);

        Response del = call("DELETE", q("autos/Left Side.kauto"), null, null);
        assertEquals(200, del.status);
        assertEquals(Boolean.TRUE, ((Map<String, Object>) Json.parse(del.body)).get("deleted"));
        assertEquals(404, call("DELETE", q("autos/Left Side.kauto"), null, null).status);
        Response apkOnly = call("DELETE", q("paths/Built In.kpath"), null, null);
        assertEquals(404, apkOnly.status);
        assertTrue(apkOnly.body, apkOnly.body.contains("robot app"));
        assertFalse(new File(root, "autos" + File.separator + "Left Side.kauto").exists());
    }

    @Test
    public void listWithoutStorageOrAssetsIs503() throws Exception {
        files = new AutoFiles(null, null);
        assertEquals(503, call("GET", "/api/autos", null, null).status);
        files = new AutoFiles(null, apk);
        Response r = call("GET", "/api/autos", null, null);
        assertEquals(200, r.status);
        assertTrue(r.body, r.body.contains("\"root\":null"));
    }

    // ------------------------------------------------------------------------------------------------ real server

    @Test
    public void realServerReadsBodiesAndEnforcesLimits() throws Exception {
        File storage = root.getParentFile();
        KineticCore core = new KineticCore();
        core.start(0, storage);
        try {
            int port = core.port();
            HttpClient http = HttpClient.newHttpClient();
            String base = "http://localhost:" + port;
            String rel = URLEncoder.encode("paths/Net Path.kpath", "UTF-8").replace("+", "%20");
            HttpResponse<String> put = http.send(HttpRequest.newBuilder(URI.create(base + "/api/autos/file?path=" + rel))
                    .header("Content-Type", "application/json")
                    .PUT(HttpRequest.BodyPublishers.ofString(kpath("Net Path"))).build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(put.body(), 200, put.statusCode());
            assertTrue(new File(storage, "autos" + File.separator + "paths" + File.separator + "Net Path.kpath").isFile());

            HttpResponse<String> get = http.send(HttpRequest.newBuilder(URI.create(base + "/api/autos/file?path=" + rel))
                    .GET().build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(200, get.statusCode());
            assertEquals(kpath("Net Path"), get.body());
            assertEquals("sdcard", get.headers().firstValue("X-Kinetic-Source").orElse(null));

            HttpResponse<String> list = http.send(HttpRequest.newBuilder(URI.create(base + "/api/autos")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, list.statusCode());
            assertTrue(list.body().contains("paths/Net Path.kpath"));

            HttpResponse<String> other = http.send(HttpRequest.newBuilder(URI.create(base + "/api/layout"))
                    .PUT(HttpRequest.BodyPublishers.ofString("{}")).build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(405, other.statusCode());

            HttpResponse<String> del = http.send(HttpRequest.newBuilder(URI.create(base + "/api/autos/file?path=" + rel))
                    .DELETE().build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(200, del.statusCode());

            // preflight: the app's origins may write and delete; any other origin (or none) may only read
            String[] app = {"file://", "http://localhost:5180", "http://127.0.0.1:5173", "http://localhost",
                    "https://LOCALHOST:8443", "http://[::1]:5180"};
            for (String origin : app) {
                String m = preflight(http, base + "/api/autos/file?path=" + rel, origin);
                assertTrue(origin + ": " + m, m.contains("PUT") && m.contains("DELETE") && m.contains("GET"));
            }
            String[] foreign = {null, "null", "http://example.com", "http://192.168.43.1:8080", "http://localhost.evil.com",
                    "http://evil.com:5180", "http://localhost:51a0", "http://127.0.0.1.nip.io", "chrome-extension://abc",
                    ""};
            for (String origin : foreign) {
                String m = preflight(http, base + "/api/autos/file?path=" + rel, origin);
                assertTrue(origin + ": " + m, m.contains("GET"));
                assertFalse(origin + ": " + m, m.contains("PUT") || m.contains("DELETE") || m.contains("POST"));
            }
            // the write itself is refused too, and the file stays; the app's page and tools without an Origin pass
            String keep = "/api/autos/file?path=paths/Keep.kpath";
            String body = kpath("Keep");
            String putHead = " HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: "
                    + body.getBytes("UTF-8").length + "\r\n";
            assertEquals(200, raw(port, "PUT " + keep + putHead + "\r\n" + body));
            for (String origin : new String[]{"null", "http://example.com"}) {
                assertEquals(403, raw(port, "PUT " + keep + putHead + "Origin: " + origin + "\r\n\r\n" + body));
                assertEquals(403, raw(port, "DELETE " + keep + " HTTP/1.1\r\nHost: x\r\nOrigin: " + origin + "\r\n\r\n"));
            }
            assertEquals(200, raw(port, "GET " + keep + " HTTP/1.1\r\nHost: x\r\nOrigin: null\r\n\r\n"));
            assertEquals(200, raw(port, "DELETE " + keep + " HTTP/1.1\r\nHost: x\r\nOrigin: file://\r\n\r\n"));

            assertEquals(413, raw(port, "PUT /api/autos/file?path=paths/big.kpath HTTP/1.1\r\nHost: x\r\n"
                    + "Content-Type: application/json\r\nContent-Length: " + (AutoFiles.MAX_BYTES + 1) + "\r\n\r\n"));
            assertEquals(411, raw(port, "PUT /api/autos/file?path=paths/big.kpath HTTP/1.1\r\nHost: x\r\n"
                    + "Content-Type: application/json\r\n\r\n"));
            assertEquals(400, raw(port, "PUT /api/autos/file?path=..%2F..%2Fevil.kpath HTTP/1.1\r\nHost: x\r\n"
                    + "Content-Length: 2\r\n\r\n{}"));
        } finally {
            core.stop();
        }
    }

    /** Sends an OPTIONS request (with an Origin header unless null) and returns Access-Control-Allow-Methods. */
    static String preflight(HttpClient http, String url, String origin) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url))
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                .header("Access-Control-Request-Method", "PUT");
        if (origin != null && !origin.isEmpty()) b.header("Origin", origin);
        HttpResponse<String> r = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(204, r.statusCode());
        assertEquals("Origin", r.headers().firstValue("Vary").orElse(null));
        return r.headers().firstValue("Access-Control-Allow-Methods").orElse("");
    }

    @Test
    public void appOriginRule() {
        assertFalse(HttpUtil.isAppOrigin("null"));
        assertTrue(HttpUtil.isAppOrigin(" file:// "));
        assertTrue(HttpUtil.isAppOrigin("http://localhost:5180"));
        assertTrue(HttpUtil.isAppOrigin("http://127.0.0.1"));
        assertTrue(HttpUtil.isAppOrigin("http://[::1]:65535"));
        assertFalse(HttpUtil.isAppOrigin(null));
        assertFalse(HttpUtil.isAppOrigin(""));
        assertFalse(HttpUtil.isAppOrigin("http://localhost:"));
        assertFalse(HttpUtil.isAppOrigin("http://localhost:1234567"));
        assertFalse(HttpUtil.isAppOrigin("http://localhost/path"));
        assertFalse(HttpUtil.isAppOrigin("http://[::1]evil.com"));
        assertFalse(HttpUtil.isAppOrigin("ftp://localhost"));
        assertFalse(HttpUtil.isAppOrigin("http://192.168.43.1:8080"));
    }

    /** Sends a raw request and returns the status code. */
    static int raw(int port, String request) throws Exception {
        Socket s = new Socket("localhost", port);
        try {
            s.setSoTimeout(5000);
            OutputStream out = s.getOutputStream();
            out.write(request.getBytes("UTF-8"));
            out.flush();
            InputStream in = s.getInputStream();
            StringBuilder sb = new StringBuilder();
            int b;
            while ((b = in.read()) >= 0 && b != '\n') sb.append((char) b);
            return Integer.parseInt(sb.toString().split(" ")[1]);
        } finally {
            s.close();
        }
    }
}
