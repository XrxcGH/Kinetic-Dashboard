// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.URLDecoder;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** Minimal HTTP/1.1 request parsing and response writing. */
public final class HttpUtil {
    private HttpUtil() {
    }

    public static final class Request {
        public String method;
        public String target; // raw request target
        public String path; // decoded path without query
        public String query; // raw query or ""
        public final Map<String, String> headers = new LinkedHashMap<String, String>(); // lower-case keys
        /** Request body of a PUT or POST sent with Content-Length (at most AutoFiles.MAX_BYTES); null when none. */
        public byte[] body;

        public String header(String name) {
            return headers.get(name.toLowerCase(Locale.ROOT));
        }

        public String param(String name) {
            if (query == null || query.isEmpty()) return null;
            for (String part : query.split("&")) {
                int eq = part.indexOf('=');
                String k = eq < 0 ? part : part.substring(0, eq);
                if (k.equals(name)) {
                    try {
                        return eq < 0 ? "" : URLDecoder.decode(part.substring(eq + 1), "UTF-8");
                    } catch (Exception e) {
                        return null;
                    }
                }
            }
            return null;
        }
    }

    /** Reads the request line and headers (max 32 KB). Returns null on a clean end of stream before any byte. */
    public static Request readRequest(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(512);
        int prev1 = -1, prev2 = -1;
        while (true) {
            int b = in.read();
            if (b < 0) {
                if (buf.size() == 0) return null;
                throw new IOException("connection closed during the request head");
            }
            buf.write(b);
            if (buf.size() > 32768) throw new IOException("request head too large");
            if (b == '\n' && (prev1 == '\n' || (prev1 == '\r' && prev2 == '\n'))) break;
            prev2 = prev1;
            prev1 = b;
        }
        String head = new String(buf.toByteArray(), WsCodec.UTF8);
        String[] lines = head.split("\r?\n");
        if (lines.length == 0) throw new IOException("empty request");
        String[] rl = lines[0].split(" ");
        if (rl.length < 2) throw new IOException("bad request line");
        Request r = new Request();
        r.method = rl[0].toUpperCase(Locale.ROOT);
        r.target = rl[1];
        int q = r.target.indexOf('?');
        String rawPath = q < 0 ? r.target : r.target.substring(0, q);
        r.query = q < 0 ? "" : r.target.substring(q + 1);
        try {
            r.path = URLDecoder.decode(rawPath.replace("+", "%2B"), "UTF-8");
        } catch (Exception e) {
            r.path = rawPath;
        }
        for (int i = 1; i < lines.length; i++) {
            String l = lines[i];
            int c = l.indexOf(':');
            if (c > 0) r.headers.put(l.substring(0, c).trim().toLowerCase(Locale.ROOT), l.substring(c + 1).trim());
        }
        return r;
    }

    /**
     * The Content-Length of a request: -1 when absent, -2 when it is not a number (or the body is chunked, which this
     * server does not read).
     */
    public static long contentLength(Request r) {
        String te = r.header("transfer-encoding");
        if (te != null && !"identity".equalsIgnoreCase(te.trim())) return -2;
        String cl = r.header("content-length");
        if (cl == null) return -1;
        try {
            long n = Long.parseLong(cl.trim());
            return n < 0 ? -2 : n;
        } catch (NumberFormatException e) {
            return -2;
        }
    }

    /** Reads exactly n body bytes (the caller checked the size). */
    public static byte[] readBody(InputStream in, int n) throws IOException {
        byte[] b = new byte[n];
        int off = 0;
        while (off < n) {
            int k = in.read(b, off, n - off);
            if (k < 0) throw new IOException("connection closed during the request body");
            off += k;
        }
        return b;
    }

    public static String reason(int code) {
        switch (code) {
            case 200:
                return "OK";
            case 204:
                return "No Content";
            case 400:
                return "Bad Request";
            case 404:
                return "Not Found";
            case 405:
                return "Method Not Allowed";
            case 409:
                return "Conflict";
            case 411:
                return "Length Required";
            case 413:
                return "Payload Too Large";
            case 415:
                return "Unsupported Media Type";
            case 426:
                return "Upgrade Required";
            case 500:
                return "Internal Server Error";
            case 502:
                return "Bad Gateway";
            case 503:
                return "Service Unavailable";
            default:
                return "Status";
        }
    }

    /** Writes the status line and standard headers (CORS, no-cache, Connection: close). contentLength &lt; 0 = unknown. */
    public static void writeHead(OutputStream out, int code, String contentType, long contentLength, String extraHeaders)
            throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(' ').append(reason(code)).append("\r\n");
        if (contentType != null) sb.append("Content-Type: ").append(contentType).append("\r\n");
        if (contentLength >= 0) sb.append("Content-Length: ").append(contentLength).append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Cache-Control: no-cache, no-store\r\n");
        sb.append("Connection: close\r\n");
        if (extraHeaders != null) sb.append(extraHeaders);
        sb.append("\r\n");
        out.write(sb.toString().getBytes(WsCodec.UTF8));
    }

    public static void send(OutputStream out, int code, String contentType, byte[] body) throws IOException {
        writeHead(out, code, contentType, body.length, null);
        out.write(body);
        out.flush();
    }

    public static void sendText(OutputStream out, int code, String text) throws IOException {
        send(out, code, "text/plain; charset=utf-8", text.getBytes(WsCodec.UTF8));
    }

    public static void sendJson(OutputStream out, Object value) throws IOException {
        send(out, 200, "application/json; charset=utf-8", Json.write(value).getBytes(WsCodec.UTF8));
    }

    /** Bytes per read and write when {@link #sendFile} streams a file. */
    static final int FILE_CHUNK = 64 * 1024;

    /** Header of a response that {@link #sendFile} cut to its cap (the value is always 1). */
    public static final String TRUNCATED_HEADER = "X-Kinetic-Truncated";

    /**
     * Streams a file as a 200 response in 64 KB chunks (read only). A file no larger than {@code maxBytes} is sent whole
     * (a negative {@code maxBytes} means no cap). A larger file is cut: with {@code tail}, to its last {@code maxBytes}
     * starting at the first line start in that window (whole lines only); otherwise to its first {@code maxBytes}. A cut
     * response carries {@code X-Kinetic-Truncated: 1}, exposed to scripts with {@code Access-Control-Expose-Headers}.
     * The length is fixed when the response starts, so a log that grows meanwhile sends that snapshot. A missing or
     * unreadable file gives 404. The caller decides whether the file may be served at all.
     */
    public static void sendFile(OutputStream out, File f, long maxBytes, boolean tail) throws IOException {
        sendFile(out, f, maxBytes, tail, false);
    }

    /**
     * {@link #sendFile(OutputStream, File, long, boolean)}; with {@code headOnly} (a HEAD request) only the status line
     * and headers, so a HEAD never streams up to the cap over the robot's radio.
     */
    public static void sendFile(OutputStream out, File f, long maxBytes, boolean tail, boolean headOnly)
            throws IOException {
        if (f == null || !f.isFile()) {
            sendText(out, 404, "No such file" + (f == null ? "" : ": " + f.getName()));
            return;
        }
        RandomAccessFile raf;
        try {
            raf = new RandomAccessFile(f, "r");
        } catch (IOException e) {
            sendText(out, 404, "Cannot read " + f.getName());
            return;
        }
        try {
            long len = raf.length();
            long start = 0;
            long count = len;
            boolean cut = maxBytes >= 0 && len > maxBytes;
            if (cut) {
                if (tail) {
                    start = lineStart(raf, len - maxBytes, len);
                    count = len - start;
                } else {
                    count = maxBytes;
                }
            }
            String extra = cut ? TRUNCATED_HEADER + ": 1\r\nAccess-Control-Expose-Headers: " + TRUNCATED_HEADER + "\r\n"
                    : null;
            writeHead(out, 200, contentTypeFor(f.getName()), count, extra);
            if (headOnly) {
                out.flush();
                return;
            }
            raf.seek(start);
            byte[] buf = new byte[(int) Math.max(1, Math.min(FILE_CHUNK, count))];
            long left = count;
            while (left > 0) {
                int n = raf.read(buf, 0, (int) Math.min(buf.length, left));
                if (n < 0) break; // the file shrank meanwhile: the client sees a short body and an error
                out.write(buf, 0, n);
                left -= n;
            }
            out.flush();
        } finally {
            raf.close();
        }
    }

    /**
     * The first line start at or after {@code from}: {@code from} itself when the byte before it is a line break, else the
     * byte after the next line break. When the window up to {@code len} has no line break, {@code from} (a partial line
     * beats an empty answer).
     */
    static long lineStart(RandomAccessFile raf, long from, long len) throws IOException {
        if (from <= 0) return 0;
        raf.seek(from - 1);
        if (raf.read() == '\n') return from;
        byte[] buf = new byte[FILE_CHUNK];
        long pos = from;
        while (pos < len) {
            int n = raf.read(buf, 0, (int) Math.min(buf.length, len - pos));
            if (n < 0) break;
            for (int i = 0; i < n; i++) {
                if (buf[i] == '\n') return pos + i + 1;
            }
            pos += n;
        }
        return from;
    }

    /**
     * Content type by file name: text for {@code .txt}, {@code .log}, and {@code .csv} (also rotated copies such as
     * {@code robotControllerLog.txt.1}), JSON for {@code .json}, else binary.
     */
    static String contentTypeFor(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        int dot = n.lastIndexOf('.');
        if (dot > 0 && dot < n.length() - 1) {
            boolean digits = true;
            for (int i = dot + 1; i < n.length(); i++) {
                char c = n.charAt(i);
                if (c < '0' || c > '9') digits = false;
            }
            if (digits) n = n.substring(0, dot); // a rotation number
        }
        if (n.endsWith(".txt") || n.endsWith(".log") || n.endsWith(".csv")) return "text/plain; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        return "application/octet-stream";
    }

    /** Methods a preflight allows for the Kinetic app's own origins. */
    static final String APP_METHODS = "GET, HEAD, PUT, DELETE, POST, OPTIONS";
    /** Methods a preflight allows for any other origin (read only). */
    static final String READ_METHODS = "GET, HEAD, OPTIONS";

    /** A CORS preflight answer for an unknown origin: read-only methods. Same as {@code sendPreflight(out, null)}. */
    public static void sendPreflight(OutputStream out) throws IOException {
        sendPreflight(out, null);
    }

    /**
     * A CORS preflight answer. The Kinetic app's origins ({@link #isAppOrigin}) may also PUT and DELETE (the Auto
     * Builder's robot files); every other origin, and a request without an Origin, gets GET and HEAD only, so a web page
     * open on a laptop on the robot's network cannot write or delete the robot's files.
     */
    public static void sendPreflight(OutputStream out, String origin) throws IOException {
        String methods = isAppOrigin(origin) ? APP_METHODS : READ_METHODS;
        writeHead(out, 204, null, 0, "Access-Control-Allow-Methods: " + methods + "\r\n"
                + "Access-Control-Allow-Headers: *\r\nAccess-Control-Max-Age: 600\r\nVary: Origin\r\n");
        out.flush();
    }

    /**
     * True for the origins the Kinetic app runs from: the installed app ({@code file://} pages send {@code null} or
     * {@code file://}) and a page served from this computer ({@code http(s)://localhost}, {@code 127.0.0.1}, or
     * {@code [::1]}, any port), such as the app's development server. Case-insensitive; anything else is false.
     */
    public static boolean isAppOrigin(String origin) {
        if (origin == null) return false;
        String o = origin.trim().toLowerCase(Locale.ROOT);
        if (o.equals("null") || o.equals("file://")) return true;
        String rest;
        if (o.startsWith("http://")) rest = o.substring(7);
        else if (o.startsWith("https://")) rest = o.substring(8);
        else return false;
        String host;
        String port;
        if (rest.startsWith("[::1]")) {
            host = "[::1]";
            port = rest.substring(5);
        } else {
            int colon = rest.indexOf(':');
            host = colon < 0 ? rest : rest.substring(0, colon);
            port = colon < 0 ? "" : rest.substring(colon);
        }
        if (!host.equals("localhost") && !host.equals("127.0.0.1") && !host.equals("[::1]")) return false;
        if (port.isEmpty()) return true;
        if (port.length() < 2 || port.length() > 6 || port.charAt(0) != ':') return false;
        for (int i = 1; i < port.length(); i++) {
            char c = port.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    /**
     * True for the origins that may open the robot's WebSocket, which can start and drive the robot: those of
     * {@link #isAppOrigin} except {@code null}. The installed app sends {@code file://} there, while any website can send
     * {@code null} from a sandboxed frame.
     */
    static boolean isAppSocketOrigin(String origin) {
        return isAppOrigin(origin) && !"null".equalsIgnoreCase(origin.trim());
    }

    public static String htmlEscape(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }
}
