// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The Limelight REST proxy: {@code GET} and {@code POST /limelight/api/<path>} on Kinetic's port, forwarded to
 * {@code http://<limelight host>:5807/<path>} (query string kept). Only an allow-list passes: GET {@code status},
 * {@code results}, {@code hwreport}, and {@code pipeline-atindex}, and POST {@code pipeline-switch} and
 * {@code capture-snapshot}; everything else is refused with 403 (calibration reads wait for a later release). Each
 * request has a 2 s connect and 3 s read timeout, a 1 MB response cap, at most one request in flight per path, and no
 * retries. The proxy answers 503 while it has no host (no Limelight, see {@link LimelightLink}) and while competition
 * mode is on (R704: Kinetic is a practice and pit tool).
 *
 * <p>The upstream request is a plain HTTP/1.1 exchange on its own socket ({@code Connection: close}) rather than
 * {@code HttpURLConnection}, because that class quietly sends a GET a second time when the first answer breaks off.
 *
 * <p>{@link LimelightLink} owns the proxy on a robot and keeps its host in step with the Limelight it found. The
 * simulator points one at its own fake Limelight with {@link #setHost(String)} and {@link #register()}.
 */
public final class LimelightApi implements HttpHandler {
    /** The Limelight's REST port. */
    public static final int DEFAULT_PORT = 5807;
    /** The route on Kinetic's port; requests go to {@code ROUTE + "/" + <path>}. */
    public static final String ROUTE = "/limelight/api";
    /** Connect timeout in milliseconds. */
    public static final int CONNECT_TIMEOUT_MS = 2000;
    /** Read timeout in milliseconds. */
    public static final int READ_TIMEOUT_MS = 3000;
    /** The largest response passed through, in bytes (1 MB). */
    public static final int MAX_RESPONSE_BYTES = 1024 * 1024;

    private static final String[] GET_PATHS = {"status", "results", "hwreport", "pipeline-atindex"};
    private static final String[] POST_PATHS = {"pipeline-switch", "capture-snapshot"};
    /** Request headers passed on to the Limelight (the snapshot name, and the body's type). */
    private static final String[] FORWARDED_HEADERS = {"content-type", "snapname"};

    private final KineticCore core;
    private final int port;
    private volatile String host; // null = off
    private final Set<String> inFlight = new HashSet<String>();

    /**
     * A proxy to the Limelight's REST port {@link #DEFAULT_PORT}, off until {@link #setHost(String)} gives it a host.
     *
     * @param core the core whose competition mode turns the proxy off (may be null in tests)
     */
    public LimelightApi(KineticCore core) {
        this(core, DEFAULT_PORT);
    }

    /**
     * A proxy to another upstream port (JUnit and the simulator's fake Limelight), off until {@link #setHost(String)}.
     *
     * @param core the core whose competition mode turns the proxy off (may be null in tests)
     * @param port the upstream REST port, normally {@link #DEFAULT_PORT}
     */
    public LimelightApi(KineticCore core, int port) {
        this.core = core;
        this.port = port;
    }

    /**
     * Sets the Limelight's host, or null (or an empty string) to turn the proxy off. Requests already running finish
     * against the host they started with.
     *
     * @param host the Limelight's address, such as {@code 172.29.0.1}, or null
     */
    public void setHost(String host) {
        String h = host == null ? "" : host.trim();
        this.host = h.isEmpty() ? null : h;
    }

    /**
     * The host requests go to, or null while the proxy is off.
     *
     * @return the Limelight's address, or null
     */
    public String host() {
        return host;
    }

    /**
     * The upstream REST port.
     *
     * @return the port given to the constructor ({@link #DEFAULT_PORT} on a robot)
     */
    public int port() {
        return port;
    }

    /**
     * Serves this proxy at {@link #ROUTE} on the core given to the constructor (replacing any proxy already there).
     * Does nothing without a core.
     */
    public void register() {
        if (core != null) core.route(ROUTE, this);
    }

    /**
     * Whether a request passes the allow-list.
     *
     * @param method the HTTP method, upper case
     * @param path   the Limelight path without the leading slash or query, such as {@code status}
     * @return true for GET status, results, hwreport, and pipeline-atindex, and POST pipeline-switch and
     *         capture-snapshot; false for everything else
     */
    public static boolean allowed(String method, String path) {
        if (method == null || path == null) return false;
        String[] list = "GET".equals(method) ? GET_PATHS : "POST".equals(method) ? POST_PATHS : null;
        if (list == null) return false;
        for (String p : list) {
            if (p.equals(path)) return true;
        }
        return false;
    }

    /**
     * The Limelight path of a request to this route: the part after {@code /limelight/api/}, without a trailing slash,
     * or null when the request is not under the route.
     *
     * @param requestPath the decoded request path, such as {@code /limelight/api/status}
     * @return the Limelight path, such as {@code status}, or null
     */
    public static String limelightPath(String requestPath) {
        if (requestPath == null || !requestPath.startsWith(ROUTE + "/")) return null;
        String p = requestPath.substring(ROUTE.length() + 1);
        while (p.endsWith("/")) p = p.substring(0, p.length() - 1);
        return p;
    }

    /**
     * Forwards one allow-listed request to the Limelight and copies back its status, content type, and body. Answers
     * 403 for anything off the allow-list (and for a POST from a web page that is not the Kinetic app), 503 while the
     * proxy is off or the Limelight does not answer in time, 409 while another request to the same path is still
     * running, 400 for a query string with spaces or control characters, and 502 when the answer is larger than 1 MB.
     *
     * @param req the request (its {@code body} is forwarded on a POST)
     * @param out the client's stream
     * @throws IOException when writing to the client fails
     */
    @Override
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        if (core != null && core.off()) {
            HttpUtil.sendText(out, 503, "Competition mode is on, so the Limelight proxy is off (R704)");
            return;
        }
        String path = limelightPath(req.path);
        if (path == null || !allowed(req.method, path)) {
            HttpUtil.sendText(out, 403, "Kinetic does not forward " + req.method + " " + req.path
                    + " to the Limelight. Allowed: GET status, results, hwreport, and pipeline-atindex; POST"
                    + " pipeline-switch and capture-snapshot");
            return;
        }
        String origin = req.header("origin");
        if ("POST".equals(req.method) && origin != null && !HttpUtil.isAppOrigin(origin)) {
            // a simple POST skips the CORS preflight, so a web page elsewhere could otherwise switch pipelines
            HttpUtil.sendText(out, 403, "Only the Kinetic app can send " + path + " to the Limelight");
            return;
        }
        String h = host;
        if (h == null) {
            HttpUtil.sendText(out, 503, "The Limelight proxy is off: Kinetic has no Limelight 3A to forward to");
            return;
        }
        synchronized (inFlight) {
            if (!inFlight.add(path)) {
                HttpUtil.sendText(out, 409, "Another " + path + " request to the Limelight is still running");
                return;
            }
        }
        try {
            forward(req, path, h, out);
        } finally {
            synchronized (inFlight) {
                inFlight.remove(path);
            }
        }
    }

    private void forward(HttpUtil.Request req, String path, String h, OutputStream out) throws IOException {
        String query = req.query == null ? "" : req.query;
        if (!printable(query)) {
            HttpUtil.sendText(out, 400, "The query string has characters Kinetic does not forward");
            return;
        }
        int code;
        String type;
        byte[] body;
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress(h, port), CONNECT_TIMEOUT_MS);
            s.setSoTimeout(READ_TIMEOUT_MS);
            byte[] payload = "POST".equals(req.method) ? (req.body == null ? new byte[0] : req.body) : null;
            StringBuilder head = new StringBuilder(160);
            head.append(req.method).append(" /").append(path);
            if (!query.isEmpty()) head.append('?').append(query);
            head.append(" HTTP/1.1\r\nHost: ").append(h.indexOf(':') >= 0 && !h.startsWith("[") ? "[" + h + "]" : h).append(':').append(port)
                    .append("\r\nConnection: close\r\nAccept: */*\r\n");
            for (String name : FORWARDED_HEADERS) {
                String v = req.header(name);
                if (v == null || !printable(v.replace(' ', '!'))) continue; // spaces pass, line breaks never
                head.append(name).append(": ").append(v).append("\r\n");
            }
            if (payload != null) head.append("Content-Length: ").append(payload.length).append("\r\n");
            head.append("\r\n");
            OutputStream o = s.getOutputStream();
            o.write(head.toString().getBytes(WsCodec.UTF8));
            if (payload != null) o.write(payload);
            o.flush();
            InputStream in = new BufferedInputStream(s.getInputStream());
            Map<String, String> headers = new LinkedHashMap<String, String>();
            code = readHead(in, headers);
            for (int interim = 0; code < 200; interim++) { // an interim 1xx answer: the real one follows
                if (interim >= 4) throw new IOException("too many interim answers");
                headers.clear();
                code = readHead(in, headers);
            }
            type = headers.get("content-type");
            if (type != null && !printable(type.replace(' ', '!'))) type = null; // never pass a stray CR on
            body = readBody(in, headers);
            if (body == null) {
                HttpUtil.sendText(out, 502, "The Limelight's " + path
                        + " answer is larger than 1 MB, so Kinetic did not pass it on");
                return;
            }
        } catch (SocketTimeoutException e) {
            HttpUtil.sendText(out, 503, "The Limelight at " + h + " did not answer " + path + " in time");
            return;
        } catch (IOException e) {
            HttpUtil.sendText(out, 503, "The Limelight at " + h + " is unavailable: "
                    + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            return;
        } finally {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        HttpUtil.send(out, code, type != null ? type : "application/octet-stream", body);
    }

    /** True when every character is visible ASCII (no spaces, line breaks, or control characters). */
    private static boolean printable(String v) {
        for (int i = 0; i < v.length(); i++) {
            char c = v.charAt(i);
            if (c <= ' ' || c >= 127) return false;
        }
        return true;
    }

    /** Reads the status line and headers (lower-case names, at most 32 KB); returns the status code. */
    private static int readHead(InputStream in, Map<String, String> headers) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(512);
        int prev1 = -1, prev2 = -1;
        while (true) {
            int b = in.read();
            if (b < 0) throw new IOException("the connection closed before an answer");
            buf.write(b);
            if (buf.size() > 32768) throw new IOException("the answer's headers are too large");
            if (b == '\n' && (prev1 == '\n' || (prev1 == '\r' && prev2 == '\n'))) break;
            prev2 = prev1;
            prev1 = b;
        }
        String[] lines = new String(buf.toByteArray(), WsCodec.UTF8).split("\r?\n");
        String[] status = lines[0].split(" ");
        int code;
        try {
            code = status.length >= 2 && status[0].startsWith("HTTP/") ? Integer.parseInt(status[1]) : -1;
        } catch (NumberFormatException e) {
            code = -1;
        }
        if (code < 100 || code > 599) throw new IOException("the answer is not HTTP");
        for (int i = 1; i < lines.length; i++) {
            int c = lines[i].indexOf(':');
            if (c > 0) {
                headers.put(lines[i].substring(0, c).trim().toLowerCase(Locale.ROOT), lines[i].substring(c + 1).trim());
            }
        }
        return code;
    }

    /**
     * Reads the body (by Content-Length, chunked, or to the end of the stream); null once it passes
     * {@link #MAX_RESPONSE_BYTES}.
     */
    private static byte[] readBody(InputStream in, Map<String, String> headers) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(4096);
        String te = headers.get("transfer-encoding");
        if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
            while (true) {
                String line = readLine(in);
                int semi = line.indexOf(';');
                long n;
                try {
                    n = Long.parseLong((semi < 0 ? line : line.substring(0, semi)).trim(), 16);
                } catch (NumberFormatException e) {
                    throw new IOException("a broken chunked answer");
                }
                if (n < 0) throw new IOException("a broken chunked answer");
                if (n == 0) break; // trailers are ignored: the connection closes anyway
                if (buf.size() + n > MAX_RESPONSE_BYTES) return null;
                copy(in, buf, n);
                readLine(in);
            }
            return buf.toByteArray();
        }
        String cl = headers.get("content-length");
        if (cl != null) {
            long n;
            try {
                n = Long.parseLong(cl.trim());
            } catch (NumberFormatException e) {
                throw new IOException("a bad Content-Length");
            }
            if (n < 0) throw new IOException("a bad Content-Length");
            if (n > MAX_RESPONSE_BYTES) return null;
            copy(in, buf, n);
            return buf.toByteArray();
        }
        byte[] chunk = new byte[8192];
        int k;
        while ((k = in.read(chunk)) > 0) {
            if (buf.size() + k > MAX_RESPONSE_BYTES) return null;
            buf.write(chunk, 0, k);
        }
        return buf.toByteArray();
    }

    /** Copies exactly n bytes. */
    private static void copy(InputStream in, ByteArrayOutputStream buf, long n) throws IOException {
        byte[] chunk = new byte[(int) Math.max(1, Math.min(8192, n))];
        long left = n;
        while (left > 0) {
            int k = in.read(chunk, 0, (int) Math.min(chunk.length, left));
            if (k < 0) throw new IOException("the answer ended early");
            buf.write(chunk, 0, k);
            left -= k;
        }
    }

    /** One CRLF- or LF-terminated line (at most 1 KB, for chunk sizes). */
    private static String readLine(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder(16);
        while (true) {
            int b = in.read();
            if (b < 0) throw new IOException("the answer ended early");
            if (b == '\n') break;
            if (b != '\r') sb.append((char) b);
            if (sb.length() > 1024) throw new IOException("a broken chunked answer");
        }
        return sb.toString();
    }
}
