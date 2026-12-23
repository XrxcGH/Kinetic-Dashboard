// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** The HTTP routes: which handler answers a request, the status page, and the stored layout. */
final class HttpRoutes {
    private final KineticCore core;
    final ConcurrentHashMap<String, HttpHandler> routes = new ConcurrentHashMap<String, HttpHandler>();

    HttpRoutes(KineticCore core) {
        this.core = core;
    }

    void handleHttp(HttpUtil.Request req, OutputStream out) throws IOException {
        if ("OPTIONS".equals(req.method)) {
            HttpUtil.sendPreflight(out, req.header("origin"));
            return;
        }
        String p = req.path;
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        if (p.equals(LimelightApi.ROUTE) || p.startsWith(LimelightApi.ROUTE + "/")) {
            // the Limelight REST proxy (GET and POST; LimelightApi applies its own allow-list and limits)
            HttpHandler ll = routes.get(LimelightApi.ROUTE);
            if (ll != null) ll.handle(req, out);
            else HttpUtil.sendText(out, 404, "This robot has no Limelight proxy");
            return;
        }
        boolean read = "GET".equals(req.method) || "HEAD".equals(req.method);
        boolean autoWrite = p.equals("/api/autos/file") && ("PUT".equals(req.method) || "DELETE".equals(req.method));
        if (!read && !autoWrite) {
            HttpUtil.sendText(out, 405, "Only GET is supported");
            return;
        }
        String origin = req.header("origin");
        if (autoWrite && origin != null && !HttpUtil.isAppOrigin(origin)) {
            // the preflight already refuses other pages; this holds when a page gets around it
            HttpUtil.sendText(out, 403, "Only the Kinetic app can change the robot's autos");
            return;
        }
        if (AutoFiles.handles(p)) {
            core.autoFiles.handle(req, out);
            return;
        }
        HttpHandler custom = routes.get(p);
        if (custom != null) {
            custom.handle(req, out);
            return;
        }
        if (p.equals("/") || p.equals("/index.html")) {
            HttpUtil.send(out, 200, "text/html; charset=utf-8", rootPage().getBytes(WsCodec.UTF8));
        } else if (p.equals("/api/info")) {
            HttpUtil.sendJson(out, core.hello.helloPayload());
        } else if (p.equals("/api/build")) {
            Map<String, Object> b = core.hello.buildInfo();
            if (b == null) HttpUtil.sendText(out, 404, "This robot app was built without the Kinetic build snapshot");
            else HttpUtil.sendJson(out, b);
        } else if (p.equals("/api/source.zip")) {
            AssetProvider a = core.assets;
            byte[] zip = a == null ? null : a.read("kinetic/source.zip");
            if (zip == null) {
                HttpUtil.sendText(out, 404, "This robot app was built without the Kinetic source snapshot");
            } else {
                HttpUtil.writeHead(out, 200, "application/zip", zip.length,
                        "Content-Disposition: attachment; filename=\"source.zip\"\r\n");
                out.write(zip);
                out.flush();
            }
        } else if (p.equals("/api/tunables")) {
            HttpUtil.sendJson(out, core.tunables.manifestJson());
        } else if (p.equals("/api/topics")) {
            HttpUtil.sendJson(out, Json.obj("topics", core.store.all(), "values", core.store.allValues()));
        } else if (p.equals("/api/logs/robot")) {
            core.logRoutes.sendRobotLog(out);
        } else if (p.equals("/api/logs/robot/full")) {
            core.logRoutes.sendRobotLogFull(out, "HEAD".equals(req.method));
        } else if (p.equals("/api/logs/list")) {
            core.logRoutes.sendLogList(out);
        } else if (req.path.startsWith(LogFileRoutes.LOG_FILE_PREFIX)) {
            core.logRoutes.sendLogFile(out, req.path.substring(LogFileRoutes.LOG_FILE_PREFIX.length()),
                    "HEAD".equals(req.method));
        } else if (p.equals("/api/layout")) {
            sendLayout(out);
        } else if (p.equals("/ws")) {
            HttpUtil.sendText(out, 426, "Connect with a WebSocket client");
        } else {
            HttpUtil.sendText(out, 404, "Not found: " + req.path);
        }
    }

    private String rootPage() {
        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset=\"utf-8\"><title>Kinetic</title>");
        sb.append("<style>body{font-family:sans-serif;margin:2em;max-width:40em}code{background:#eee;padding:2px 4px}"
                + "</style></head><body>");
        sb.append("<h1>Kinetic is running</h1>");
        sb.append("<p>Robot: <b>").append(HttpUtil.htmlEscape(core.hello.robotName)).append("</b>. Server kinetic-robot/")
                .append(KineticCore.VERSION).append(", protocol ").append(KineticCore.PROTOCOL_VERSION).append(".</p>");
        sb.append("<p>Open the Kinetic desktop app and connect to this robot (port ").append(core.port)
                .append("). WebSocket endpoint: <code>/ws</code>.</p><ul>");
        String[] links = {"/api/info", "/api/build", "/api/topics", "/api/tunables", "/api/logs/robot",
                "/api/logs/robot/full", "/api/logs/list", "/api/layout", "/api/autos", "/api/source.zip"};
        for (String l : links) sb.append("<li><a href=\"").append(l).append("\">").append(l).append("</a></li>");
        for (Map<String, Object> c : core.cameraRoutes.cameras) {
            String u = String.valueOf(c.get("url"));
            sb.append("<li><a href=\"").append(HttpUtil.htmlEscape(u)).append("\">Camera: ")
                    .append(HttpUtil.htmlEscape(String.valueOf(c.get("name")))).append("</a></li>");
        }
        sb.append("</ul></body></html>");
        return sb.toString();
    }

    private void sendLayout(OutputStream out) throws IOException {
        File dir = core.storageDir;
        if (dir != null) {
            File f = new File(dir, KineticCore.LAYOUT_FILE);
            String text = Io.readSaved(f, core);
            if (text != null) {
                HttpUtil.send(out, 200, "application/json; charset=utf-8", text.getBytes(WsCodec.UTF8));
                return;
            }
        }
        AssetProvider a = core.assets;
        byte[] b = null;
        try {
            b = a == null ? null : a.read("kinetic/layout.json");
        } catch (Throwable ignored) {
        }
        if (b != null) {
            HttpUtil.send(out, 200, "application/json; charset=utf-8", b);
        } else {
            HttpUtil.sendText(out, 404, "No dashboard layout is stored on this robot");
        }
    }
}
