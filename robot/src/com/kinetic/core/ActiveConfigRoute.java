package com.kinetic.core;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * {@code GET /api/config/active}: the robot's active hardware configuration, the XML file the Robot Controller's
 * Configure Robot screen saved, as {@code {"name", "file", "modified", "xml"}} ({@code modified} in milliseconds since
 * 1970). The app's simulator setup reads it over Wi-Fi. Read only (GET and HEAD); the file must be a plain file of at
 * most {@link #MAX_BYTES}. It answers 404 when the robot has no active configuration or the active one has no saved
 * file (a configuration built into the app), and 503 while competition mode is on (R704: Kinetic is a practice and pit
 * tool; the server is off then anyway, but a request already in flight is refused).
 *
 * <p>The FTC glue registers it with {@link KineticCore#route} and reads the active configuration through FIRST's
 * {@code RobotConfigFileManager}; tests and the simulator pass their own {@link Source}.
 */
public final class ActiveConfigRoute implements HttpHandler {
    /** The route on Kinetic's port. */
    public static final String PATH = "/api/config/active";
    /** The largest configuration file served (a full robot's file is a few KB). */
    public static final long MAX_BYTES = 1024 * 1024;

    /** Where the active configuration is. Called on the server's thread for each request. */
    public interface Source {
        /** The active configuration's name, or null when the robot has none. */
        String name();

        /** Its saved XML file, or null when it has none (a configuration built into the app). */
        File file();
    }

    private final KineticCore core;
    private final Source source;

    /** {@code core} may be null (no competition check, for tests). */
    public ActiveConfigRoute(KineticCore core, Source source) {
        this.core = core;
        this.source = source;
    }

    @Override
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        if (core != null && core.off()) {
            HttpUtil.sendText(out, 503, "Competition mode is on, so Kinetic does not read robot files (R704)");
            return;
        }
        String name;
        File file;
        try {
            name = source.name();
            file = name == null ? null : source.file();
        } catch (RuntimeException e) {
            HttpUtil.sendText(out, 500, "Kinetic could not read the active configuration: " + e);
            return;
        }
        if (name == null) {
            HttpUtil.sendText(out, 404, "The robot has no active configuration");
            return;
        }
        if (file == null || !file.isFile()) {
            HttpUtil.sendText(out, 404, "The active configuration \"" + name + "\" has no saved file on the robot");
            return;
        }
        long length = file.length();
        if (length > MAX_BYTES) {
            HttpUtil.sendText(out, 413, "The active configuration file is " + length + " bytes; Kinetic reads at most "
                    + MAX_BYTES);
            return;
        }
        byte[] xml;
        try {
            xml = read(file, (int) length);
        } catch (IOException e) {
            HttpUtil.sendText(out, 500, "Kinetic could not read " + file.getName());
            return;
        }
        byte[] body = Json.write(Json.obj("name", name, "file", file.getName(), "modified", file.lastModified(),
                "xml", new String(xml, WsCodec.UTF8))).getBytes(WsCodec.UTF8);
        if ("HEAD".equals(req.method)) {
            HttpUtil.writeHead(out, 200, "application/json; charset=utf-8", body.length, null);
            out.flush();
            return;
        }
        HttpUtil.send(out, 200, "application/json; charset=utf-8", body);
    }

    /** The file's first {@code max} bytes (its length when checked; a file that grew meanwhile sends that snapshot). */
    private static byte[] read(File f, int max) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            byte[] buf = new byte[max];
            int n = 0;
            while (n < buf.length) {
                int r = in.read(buf, n, buf.length - n);
                if (r < 0) break;
                n += r;
            }
            if (n < buf.length) {
                byte[] shorter = new byte[n];
                System.arraycopy(buf, 0, shorter, 0, n);
                return shorter;
            }
            return buf;
        } finally {
            in.close();
        }
    }
}
