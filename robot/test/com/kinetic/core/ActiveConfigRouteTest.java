package com.kinetic.core;

import org.junit.After;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** {@code GET /api/config/active}: the active configuration's XML, read only, refused in competition mode. */
public class ActiveConfigRouteTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private final KineticCore core = new KineticCore();

    @After
    public void tearDown() {
        core.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        core.stop();
    }

    private static ActiveConfigRoute.Source source(final String name, final File file) {
        return new ActiveConfigRoute.Source() {
            @Override
            public String name() {
                return name;
            }

            @Override
            public File file() {
                return file;
            }
        };
    }

    private File config(String text) throws IOException {
        File f = tmp.newFile("Robot A.xml");
        FileOutputStream out = new FileOutputStream(f);
        try {
            out.write(text.getBytes("UTF-8"));
        } finally {
            out.close();
        }
        return f;
    }

    /** The status line and the body of one response. */
    private static String[] call(ActiveConfigRoute route, String method) throws IOException {
        HttpUtil.Request req = new HttpUtil.Request();
        req.method = method;
        req.path = ActiveConfigRoute.PATH;
        req.target = ActiveConfigRoute.PATH;
        req.query = "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        route.handle(req, out);
        String all = new String(out.toByteArray(), "UTF-8");
        int head = all.indexOf("\r\n\r\n");
        return new String[] {all.substring(0, all.indexOf("\r\n")), all.substring(head + 4)};
    }

    @Test
    public void servesTheActiveConfigurationAsJson() throws Exception {
        String xml = "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Robot type=\"FirstInspires-FTC\">\n"
                + "<LynxUsbDevice name=\"Control Hub Portal\" serialNumber=\"(embedded)\" parentModuleAddress=\"173\">\n"
                + "</LynxUsbDevice>\n</Robot>\n";
        File f = config(xml);
        String[] r = call(new ActiveConfigRoute(core, source("Robot A", f)), "GET");
        assertEquals("HTTP/1.1 200 OK", r[0]);
        Map<String, Object> body = Json.parseObject(r[1]);
        assertEquals("Robot A", body.get("name"));
        assertEquals("Robot A.xml", body.get("file"));
        assertEquals(xml, body.get("xml"));
        assertEquals((double) f.lastModified(), ((Number) body.get("modified")).doubleValue(), 0);
    }

    @Test
    public void headSendsNoBody() throws Exception {
        String[] r = call(new ActiveConfigRoute(core, source("Robot A", config("<Robot/>"))), "HEAD");
        assertEquals("HTTP/1.1 200 OK", r[0]);
        assertEquals("", r[1]);
    }

    @Test
    public void noConfigurationOrNoSavedFileIs404() throws Exception {
        String[] none = call(new ActiveConfigRoute(core, source(null, null)), "GET");
        assertTrue(none[0], none[0].startsWith("HTTP/1.1 404"));
        assertEquals("The robot has no active configuration", none[1]);
        String[] builtIn = call(new ActiveConfigRoute(core, source("Sample", null)), "GET");
        assertTrue(builtIn[0].startsWith("HTTP/1.1 404"));
        assertTrue(builtIn[1], builtIn[1].contains("\"Sample\" has no saved file"));
        String[] gone = call(new ActiveConfigRoute(core, source("Robot A", new File(tmp.getRoot(), "gone.xml"))), "GET");
        assertTrue(gone[0].startsWith("HTTP/1.1 404"));
    }

    @Test
    public void aFileOverTheCapIsRefused() throws Exception {
        char[] big = new char[(int) ActiveConfigRoute.MAX_BYTES + 1];
        Arrays.fill(big, 'x');
        String[] r = call(new ActiveConfigRoute(core, source("Robot A", config(new String(big)))), "GET");
        assertTrue(r[0], r[0].startsWith("HTTP/1.1 413"));
    }

    @Test
    public void competitionModeRefusesIt() throws Exception {
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertTrue(core.off());
        String[] r = call(new ActiveConfigRoute(core, source("Robot A", config("<Robot/>"))), "GET");
        assertTrue(r[0], r[0].startsWith("HTTP/1.1 503"));
        assertTrue(r[1].contains("R704"));
        assertFalse(r[1].contains("<Robot"));
    }

    @Test
    public void theServerRoutesItReadOnly() throws Exception {
        core.route(ActiveConfigRoute.PATH, new ActiveConfigRoute(core, source("Robot A", config("<Robot/>"))));
        core.start(0, tmp.newFolder("storage"));
        assertEquals(200, status("GET"));
        assertEquals(405, status("PUT"));
        assertEquals(405, status("DELETE"));
        HttpURLConnection c = open();
        try {
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            int n;
            while ((n = in.read(b)) > 0) bo.write(b, 0, n);
            assertEquals("<Robot/>", Json.parseObject(new String(bo.toByteArray(), "UTF-8")).get("xml"));
        } finally {
            c.disconnect();
        }
    }

    private HttpURLConnection open() throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + core.port() + ActiveConfigRoute.PATH)
                .openConnection();
        c.setConnectTimeout(2000);
        c.setReadTimeout(5000);
        return c;
    }

    private int status(String method) throws IOException {
        HttpURLConnection c = open();
        try {
            c.setRequestMethod(method);
            if ("PUT".equals(method)) {
                c.setDoOutput(true);
                c.getOutputStream().write(new byte[] {'x'});
            }
            return c.getResponseCode();
        } finally {
            c.disconnect();
        }
    }
}
