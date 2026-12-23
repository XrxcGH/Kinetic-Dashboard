package com.kinetic.core;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The read-only log routes: {@code /api/logs/robot/full}, {@code /api/logs/list},
 * {@code /api/logs/file/<name>}, the 32 MB cap and its {@code X-Kinetic-Truncated} header, the name whitelist, and the
 * unchanged {@code /api/logs/robot} tail. Uses its own {@code new KineticCore()} on a free port.
 */
public class LogEndpointsTest {
    private File root;
    private File rcDir;
    private File matchDir;
    private File rcLog;
    private KineticCore core;
    private int port;

    @Before
    public void setUp() throws Exception {
        root = Files.createTempDirectory("kinetic-logs").toFile();
        rcDir = new File(root, "sdcard");
        matchDir = new File(rcDir, "FIRST" + File.separator + "matchlogs");
        assertTrue(matchDir.mkdirs());
        rcLog = write(new File(rcDir, "robotControllerLog.txt"), "line one\nline two\nline three\n");
        write(new File(rcDir, "robotControllerLog-old.txt"), "old\n");
        write(new File(rcDir, "robotControllerLog.txt.1"), "rotated\n");
        write(new File(rcDir, "other.txt"), "not a log\n");
        write(new File(rcDir, "robotControllerLog.log"), "wrong extension\n");
        write(new File(rcDir, "robotControllerLog.txt.1a"), "not a rotation\n");
        assertTrue(new File(rcDir, "robotControllerLog-dir.txt").mkdirs());
        File m1 = write(new File(matchDir, "Match-1.txt"), "match one\n");
        File m2 = write(new File(matchDir, "Match 2.txt"), "match two\n");
        assertTrue(m1.setLastModified(1000000000000L));
        assertTrue(m2.setLastModified(1000000005000L));
        assertTrue(new File(matchDir, "nested").mkdirs());
        write(new File(matchDir, "nested" + File.separator + "deep.txt"), "deep\n");
        write(new File(root, "secret.txt"), "secret\n");

        core = new KineticCore();
        core.setRobotLogFile(rcLog);
        core.setMatchLogDir(matchDir);
        File storage = new File(root, "storage");
        assertTrue(storage.mkdirs());
        core.start(0, storage);
        port = core.port();
    }

    @After
    public void tearDown() {
        if (core != null) core.stop();
        delete(root);
    }

    // ------------------------------------------------------------------------------------------------ list

    @Test
    public void listHasOnlyTheRcLogsAndTheMatchLogs() throws Exception {
        Response r = get("/api/logs/list");
        assertEquals(200, r.status);
        assertTrue(r.header("content-type").startsWith("application/json"));
        List<String> names = names(r.body);
        List<String> want = new ArrayList<String>();
        want.add("robotControllerLog.txt"); // the RC log first
        want.add("robotControllerLog-old.txt"); // then its siblings by name
        want.add("robotControllerLog.txt.1");
        want.add("Match 2.txt"); // then the match logs, newest first
        want.add("Match-1.txt");
        assertEquals(want, names);

        Map<String, Object> first = entries(r.body).get(0);
        assertEquals(rcLog.length(), ((Number) first.get("size")).longValue());
        assertEquals(rcLog.lastModified(), ((Number) first.get("modified")).longValue());
        Map<String, Object> match1 = entries(r.body).get(4);
        assertEquals(1000000000000L, ((Number) match1.get("modified")).longValue());
    }

    @Test
    public void unsetOrMissingMatchFolderListsTheRcLogsOnly() throws Exception {
        core.setMatchLogDir(null);
        List<String> unset = names(get("/api/logs/list").body);
        assertEquals(3, unset.size());
        for (String n : unset) assertTrue(n, n.startsWith("robotControllerLog"));

        core.setMatchLogDir(new File(root, "no-such-folder"));
        assertEquals(unset, names(get("/api/logs/list").body));

        // a file where the folder should be lists nothing extra either
        core.setMatchLogDir(new File(rcDir, "other.txt"));
        assertEquals(unset, names(get("/api/logs/list").body));
    }

    @Test
    public void noRcLogListsMatchLogsOnly() throws Exception {
        core.setRobotLogFile(null);
        List<String> names = names(get("/api/logs/list").body);
        assertEquals(2, names.size());
        assertEquals("Match 2.txt", names.get(0));
        assertEquals(404, get("/api/logs/robot/full").status);
        assertEquals(404, get("/api/logs/file/robotControllerLog.txt").status);
    }

    // ------------------------------------------------------------------------------------------------ one file

    @Test
    public void listedFilesAreServed() throws Exception {
        Response r = get("/api/logs/file/Match-1.txt");
        assertEquals(200, r.status);
        assertEquals("match one\n", r.body);
        assertTrue(r.header("content-type").startsWith("text/plain"));
        assertNull(r.header("x-kinetic-truncated"));

        assertEquals("match two\n", get("/api/logs/file/Match%202.txt").body); // URL-decoded before the match
        assertEquals("rotated\n", get("/api/logs/file/robotControllerLog.txt.1").body);
        assertTrue(get("/api/logs/file/robotControllerLog.txt.1").header("content-type").startsWith("text/plain"));
        assertEquals("line one\nline two\nline three\n", get("/api/logs/file/robotControllerLog.txt").body);
        assertEquals(404, get("/api/logs/file/Match-1.txt/").status); // a trailing slash is a slash in the name
    }

    @Test
    public void traversalSlashesAndUnlistedNamesAreRefused() throws Exception {
        String[] refused = {
            "/api/logs/file/other.txt", // in the RC folder but not a log
            "/api/logs/file/secret.txt",
            "/api/logs/file/robotControllerLog.log",
            "/api/logs/file/robotControllerLog-dir.txt", // a folder
            "/api/logs/file/deep.txt", // only directly in the match folder
            "/api/logs/file/nested/deep.txt",
            "/api/logs/file/nested%2Fdeep.txt",
            "/api/logs/file/nested%5Cdeep.txt",
            "/api/logs/file/..%2Fsecret.txt",
            "/api/logs/file/../secret.txt",
            "/api/logs/file/..",
            "/api/logs/file/%2E%2E%2F%2E%2E%2Fsecret.txt",
            "/api/logs/file/..%5Csecret.txt",
            "/api/logs/file/%2Fetc%2Fpasswd",
            "/api/logs/file//etc/passwd",
            "/api/logs/file/C:%5CWindows%5Cwin.ini",
            "/api/logs/file/" + enc(new File(root, "secret.txt").getAbsolutePath()),
            "/api/logs/file/" + enc(rcLog.getAbsolutePath()),
            "/api/logs/file/match-1.txt", // exact match only
            "/api/logs/file/Match-1.txt%00",
            "/api/logs/file/",
            "/api/logs/file",
        };
        for (String path : refused) {
            Response r = get(path);
            assertEquals(path, 404, r.status);
            assertFalse(path, r.body.contains("secret") || r.body.contains("line one"));
        }
        assertTrue(LogFileRoutes.safeLogName("Match 2.txt"));
        assertFalse(LogFileRoutes.safeLogName(""));
        assertFalse(LogFileRoutes.safeLogName(null));
        assertFalse(LogFileRoutes.safeLogName("a/b"));
        assertFalse(LogFileRoutes.safeLogName("a\\b"));
        assertFalse(LogFileRoutes.safeLogName("a..b"));
        assertFalse(LogFileRoutes.safeLogName("a\nb"));
        assertFalse(LogFileRoutes.safeLogName("a\u007Fb"));
    }

    @Test
    public void linksOutOfTheMatchFolderAreNotListedOrServed() throws Exception {
        File link = new File(matchDir, "escape.txt");
        try {
            Files.createSymbolicLink(link.toPath(), new File(root, "secret.txt").toPath());
        } catch (Exception e) {
            Assume.assumeNoException("this system cannot create symbolic links", e);
        }
        // The library finds a link's real folder with File.getCanonicalFile (java.nio.file is missing on the Control Hub's
        // Android). That resolves links on Android and Linux, but not on a Windows JVM, so there this test cannot apply.
        Assume.assumeTrue("File.getCanonicalFile does not resolve symbolic links on this JVM",
                link.getCanonicalFile().equals(new File(root, "secret.txt").getCanonicalFile()));
        assertFalse(names(get("/api/logs/list").body).contains("escape.txt"));
        Response r = get("/api/logs/file/escape.txt");
        assertEquals(404, r.status);
        assertFalse(r.body.contains("secret"));
    }

    @Test
    public void headSendsTheHeadersWithoutTheFile() throws Exception {
        core.logRoutes.logMaxBytes = 10;
        for (String path : new String[] {"/api/logs/robot/full", "/api/logs/file/robotControllerLog.txt"}) {
            Response r = request("HEAD " + path + " HTTP/1.1\r\nHost: localhost\r\n\r\n");
            assertEquals(path, 200, r.status);
            assertEquals(path, "1", r.header("x-kinetic-truncated"));
            assertEquals(path, "", r.body);
        }
    }

    @Test
    public void rcLogNames() {
        assertTrue(LogFileRoutes.isRcLogName("robotControllerLog.txt"));
        assertTrue(LogFileRoutes.isRcLogName("robotControllerLog-2026.txt"));
        assertTrue(LogFileRoutes.isRcLogName("robotControllerLog.txt.12"));
        assertFalse(LogFileRoutes.isRcLogName("robotControllerLog.txt."));
        assertFalse(LogFileRoutes.isRcLogName("robotControllerLog.txt.1a"));
        assertFalse(LogFileRoutes.isRcLogName("robotControllerLog.log"));
        assertFalse(LogFileRoutes.isRcLogName("RobotControllerLog.txt"));
        assertFalse(LogFileRoutes.isRcLogName("driverStationLog.txt"));
    }

    @Test
    public void logRoutesAreReadOnly() throws Exception {
        assertEquals(405, request("DELETE /api/logs/file/Match-1.txt HTTP/1.1\r\nHost: x\r\nOrigin: null\r\n\r\n").status);
        assertEquals(405, request("PUT /api/logs/list HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n[]").status);
        assertEquals(405, request("POST /api/logs/robot/full HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n").status);
        assertTrue(new File(matchDir, "Match-1.txt").isFile());
        // a web page on another origin gets the read-only preflight (the CORS rule)
        Response pre = request("OPTIONS /api/logs/list HTTP/1.1\r\nHost: x\r\nOrigin: http://example.com\r\n"
                + "Access-Control-Request-Method: DELETE\r\n\r\n");
        assertEquals(204, pre.status);
        assertEquals("GET, HEAD, OPTIONS", pre.header("access-control-allow-methods"));
    }

    // ------------------------------------------------------------------------------------------------ cap

    @Test
    public void fullLogIsCappedAtALineWithTheHeader() throws Exception {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 100; i++) sb.append(String.format(Locale.ROOT, "line %03d of the robot log\n", i));
        String text = sb.toString();
        write(rcLog, text);

        Response whole = get("/api/logs/robot/full");
        assertEquals(200, whole.status);
        assertEquals(text, whole.body);
        assertNull(whole.header("x-kinetic-truncated"));

        core.logRoutes.logMaxBytes = 100;
        Response cut = get("/api/logs/robot/full");
        assertEquals(200, cut.status);
        assertEquals("1", cut.header("x-kinetic-truncated"));
        assertEquals("X-Kinetic-Truncated", cut.header("access-control-expose-headers"));
        assertEquals("*", cut.header("access-control-allow-origin"));
        assertTrue(cut.body.length() <= 100);
        assertTrue(cut.body, cut.body.startsWith("line "));
        assertTrue(text.endsWith(cut.body));
        assertEquals(String.valueOf(cut.body.length()), cut.header("content-length"));

        // the file route has the same cap and header
        Response file = get("/api/logs/file/robotControllerLog.txt");
        assertEquals(cut.body, file.body);
        assertEquals("1", file.header("x-kinetic-truncated"));
    }

    @Test
    public void tailEndpointIsUnchanged() throws Exception {
        assertEquals("line one\nline two\nline three\n", get("/api/logs/robot").body);
        StringBuilder sb = new StringBuilder();
        while (sb.length() < 600 * 1024) sb.append("a robot log line that repeats\n");
        String text = sb.toString();
        write(rcLog, text);
        core.logRoutes.logMaxBytes = 100; // the tail route keeps its own 512 KB
        Response r = get("/api/logs/robot");
        assertEquals(200, r.status);
        assertNull(r.header("x-kinetic-truncated"));
        assertTrue(r.body.length() <= 512 * 1024 && r.body.length() > 500 * 1024);
        assertTrue(r.body.startsWith("a robot log line"));
        assertTrue(text.endsWith(r.body));
    }

    @Test
    public void helloAnnouncesTheRoutesAndTheWallClock() {
        long before = System.currentTimeMillis();
        Map<String, Object> hello = core.helloPayload();
        long after = System.currentTimeMillis();
        assertEquals(Boolean.TRUE, ((Map<?, ?>) hello.get("features")).get("logsFull"));
        long wall = ((Number) ((Map<?, ?>) hello.get("robot")).get("wallMs")).longValue();
        assertTrue(wall >= before && wall <= after);
    }

    // ------------------------------------------------------------------------------------------------ sendFile

    @Test
    public void sendFileWholeCutAndMissing() throws Exception {
        File f = write(new File(root, "data.txt"), "aaaa\nbbbb\ncccc\n"); // 15 bytes, lines at 0, 5, 10

        Response whole = parse(sendFile(f, 15, true));
        assertEquals("aaaa\nbbbb\ncccc\n", whole.body);
        assertNull(whole.header("x-kinetic-truncated"));
        assertEquals("15", whole.header("content-length"));

        // window starts mid-line: skip to the next line start
        assertEquals("cccc\n", parse(sendFile(f, 8, true)).body);
        // window starts right after a line break: keep it whole
        Response exact = parse(sendFile(f, 10, true));
        assertEquals("bbbb\ncccc\n", exact.body);
        assertEquals("1", exact.header("x-kinetic-truncated"));
        // head mode keeps the first bytes
        Response head = parse(sendFile(f, 7, false));
        assertEquals("aaaa\nbb", head.body);
        assertEquals("1", head.header("x-kinetic-truncated"));
        // no cap
        assertEquals("aaaa\nbbbb\ncccc\n", parse(sendFile(f, -1, true)).body);

        // no line break in the window: the window as it is
        File one = write(new File(root, "one.txt"), "abcdefghij");
        assertEquals("ghij", parse(sendFile(one, 4, true)).body);

        // larger than one 64 KB chunk
        StringBuilder sb = new StringBuilder();
        while (sb.length() < 3 * HttpUtil.FILE_CHUNK) sb.append("0123456789abcdef\n");
        File big = write(new File(root, "big.txt"), sb.toString());
        assertEquals(sb.toString(), parse(sendFile(big, -1, true)).body);
        Response bigCut = parse(sendFile(big, 2 * HttpUtil.FILE_CHUNK + 5, true));
        assertTrue(sb.toString().endsWith(bigCut.body));
        assertTrue(bigCut.body.startsWith("0123"));

        assertEquals(404, parse(sendFile(new File(root, "missing.txt"), 10, true)).status);
        assertEquals(404, parse(sendFile(root, 10, true)).status); // a folder
        assertEquals(404, parse(sendFile(null, 10, true)).status);
    }

    @Test
    public void contentTypes() {
        assertTrue(HttpUtil.contentTypeFor("robotControllerLog.txt").startsWith("text/plain"));
        assertTrue(HttpUtil.contentTypeFor("robotControllerLog.txt.3").startsWith("text/plain"));
        assertTrue(HttpUtil.contentTypeFor("MATCH.LOG").startsWith("text/plain"));
        assertTrue(HttpUtil.contentTypeFor("a.json").startsWith("application/json"));
        assertEquals("application/octet-stream", HttpUtil.contentTypeFor("match.bin"));
        assertEquals("application/octet-stream", HttpUtil.contentTypeFor("123"));
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static byte[] sendFile(File f, long max, boolean tail) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        HttpUtil.sendFile(out, f, max, tail);
        return out.toByteArray();
    }

    private static final class Response {
        int status;
        final Map<String, String> headers = new LinkedHashMap<String, String>();
        String body;

        String header(String name) {
            return headers.get(name);
        }
    }

    private static Response parse(byte[] raw) throws IOException {
        String s = new String(raw, "UTF-8");
        int end = s.indexOf("\r\n\r\n");
        if (end < 0) throw new IOException("no response head: " + s);
        String[] lines = s.substring(0, end).split("\r\n");
        Response r = new Response();
        r.status = Integer.parseInt(lines[0].split(" ")[1]);
        for (int i = 1; i < lines.length; i++) {
            int c = lines[i].indexOf(':');
            r.headers.put(lines[i].substring(0, c).trim().toLowerCase(Locale.ROOT), lines[i].substring(c + 1).trim());
        }
        r.body = s.substring(end + 4);
        return r;
    }

    private Response get(String path) throws Exception {
        return request("GET " + path + " HTTP/1.1\r\nHost: localhost\r\n\r\n");
    }

    /** Sends a raw request and reads the whole response (the server closes the connection). */
    private Response request(String request) throws Exception {
        Socket s = new Socket("localhost", port);
        try {
            s.setSoTimeout(10000);
            OutputStream out = s.getOutputStream();
            out.write(request.getBytes("UTF-8"));
            out.flush();
            InputStream in = s.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) >= 0) buf.write(b, 0, n);
            return parse(buf.toByteArray());
        } finally {
            s.close();
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> entries(String json) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        for (Object o : (List<Object>) Json.parse(json)) out.add((Map<String, Object>) o);
        return out;
    }

    private static List<String> names(String json) {
        List<String> out = new ArrayList<String>();
        for (Map<String, Object> e : entries(json)) out.add((String) e.get("name"));
        return out;
    }

    private static String enc(String s) throws Exception {
        return java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20");
    }

    private static File write(File f, String text) throws IOException {
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
        FileOutputStream o = new FileOutputStream(f);
        try {
            o.write(text.getBytes("UTF-8"));
        } finally {
            o.close();
        }
        return f;
    }

    private static void delete(File f) {
        if (f == null) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) delete(k);
        f.delete();
    }
}
