// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

/** The sockets: accepting them, telling HTTP from WebSocket, closing a client, and the connection log lines. */
final class ClientConnections {
    /** A connection is logged once it has lasted this long; shorter ones are only counted (CONNECT_SUMMARY_MS). */
    static final long CONNECT_LOG_MIN_MS = 2000;
    /** At most one line per this long sums up the short connections (a browser or capture tool reconnecting). */
    static final long CONNECT_SUMMARY_MS = 60000;
    /** The wait after a failed accept. */
    static final long ACCEPT_RETRY_MS = 100;

    private final KineticCore core;
    final CopyOnWriteArrayList<WsClient> clients = new CopyOnWriteArrayList<WsClient>();
    /** Open HTTP connections (camera streams are long responses): stop() closes them with the server. */
    final Map<Socket, Boolean> httpSockets = new ConcurrentHashMap<Socket, Boolean>();
    private final AtomicInteger clientIds = new AtomicInteger();
    // connection log state (guarded by connLogLock): each WsClient.connLog, and the short connections not yet summed up
    private final Object connLogLock = new Object();
    private int shortConnections;
    private long shortSinceMs;

    ClientConnections(KineticCore core) {
        this.core = core;
    }

    void acceptLoop(ServerSocket ss, int gen) {
        boolean failing = false;
        while (core.running && gen == core.generation) {
            if (ss.isClosed()) return;
            final Socket s;
            try {
                s = ss.accept();
                failing = false;
            } catch (IOException e) {
                if (core.running && gen == core.generation && !ss.isClosed()) {
                    // an error that lasts, such as too many open files: one log line, and no busy loop
                    if (!failing) core.logInternal("warn", "Accept failed: " + e.getMessage());
                    failing = true;
                    try {
                        Thread.sleep(ACCEPT_RETRY_MS);
                    } catch (InterruptedException stop) {
                        return;
                    }
                }
                continue;
            }
            Io.daemon("kinetic-conn", new Runnable() {
                @Override
                public void run() {
                    handleConnection(s);
                }
            });
        }
    }

    private void handleConnection(Socket s) {
        boolean ws = false;
        httpSockets.put(s, Boolean.TRUE);
        if (!core.running) {
            // stop() ran between accept and here: it could not see this socket
            httpSockets.remove(s);
            try {
                s.close();
            } catch (IOException ignored) {
            }
            return;
        }
        try {
            s.setTcpNoDelay(true);
            s.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            HttpUtil.Request req = HttpUtil.readRequest(in);
            if (req == null) return;
            String upgrade = req.header("upgrade");
            if (upgrade != null && upgrade.toLowerCase(Locale.ROOT).contains("websocket")) {
                ws = true;
                handleWebSocket(s, req, in, out);
                return;
            }
            if ("PUT".equals(req.method) || "POST".equals(req.method)) {
                long n = HttpUtil.contentLength(req);
                if (n > AutoFiles.MAX_BYTES) {
                    HttpUtil.sendText(out, 413, "The request body is larger than " + AutoFiles.MAX_BYTES + " bytes");
                    return;
                }
                if (n >= 0) req.body = HttpUtil.readBody(in, (int) n);
            }
            core.http.handleHttp(req, out);
        } catch (Throwable t) {
            // client went away or bad request
        } finally {
            httpSockets.remove(s);
            if (!ws) {
                try {
                    s.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private void handleWebSocket(Socket s, HttpUtil.Request req, InputStream in, OutputStream out) throws IOException {
        String key = req.header("sec-websocket-key");
        if (key == null) {
            HttpUtil.sendText(out, 400, "Missing Sec-WebSocket-Key");
            s.close();
            return;
        }
        // a web page open on a laptop can reach the robot too; tools that are not browsers send no Origin
        String origin = req.header("origin");
        if (origin != null && !HttpUtil.isAppOrigin(origin)) {
            HttpUtil.sendText(out, 403, "Only the Kinetic app can connect: this page's address is not the app's");
            s.close();
            return;
        }
        String resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + WsCodec.acceptKey(key) + "\r\n\r\n";
        out.write(resp.getBytes(WsCodec.UTF8));
        out.flush();
        s.setSoTimeout(0);
        WsClient c = new WsClient(clientIds.incrementAndGet(), s, core);
        clients.add(c);
        core.broadcaster.outbox.add(new Broadcaster.Out(c, null, false, 1));
        c.startWriter();
        // "Dashboard connected" is logged once the connection lasts CONNECT_LOG_MIN_MS (connectionLogTick)
        c.readLoop(in); // blocks until the connection closes
    }

    void onClientClosed(WsClient c) {
        clients.remove(c);
        if (c != null && c == core.tests.testClient) {
            core.tests.testClient = null;
            core.tests.stopAllTests("Connection lost: the laptop that started the test disconnected, so the"
                    + " motors were stopped.");
        }
        synchronized (core.monitorLock) {
            core.padMonitor.monitorLeases.remove(c);
            if (core.hwMonitor.hwRequests.remove(c) != null) core.hwMonitor.mergeHwRequests();
        }
        // logged under the lock, so a connect line written by connectionLogTick always comes before this one
        synchronized (connLogLock) {
            boolean logged = c.connLog == 1;
            boolean lasted = logged || KineticCore.monoMs() - c.connectedMs >= CONNECT_LOG_MIN_MS;
            c.connLog = 2;
            if (!lasted) {
                if (shortConnections == 0) shortSinceMs = KineticCore.monoMs();
                shortConnections++;
                return;
            }
            if (!logged) core.logInternal("info", "Dashboard connected from " + c.remote);
            core.logInternal("info", "Dashboard disconnected (" + c.remote + ")");
        }
    }

    /**
     * Logs each connection once it has lasted CONNECT_LOG_MIN_MS, and at most once per CONNECT_SUMMARY_MS the number of
     * shorter ones, so a browser or capture tool that reconnects often does not fill the log (broadcaster thread).
     */
    void connectionLogTick(long nowMs) {
        synchronized (connLogLock) {
            for (WsClient c : clients) {
                if (c.connLog == 0 && !c.isClosed() && nowMs - c.connectedMs >= CONNECT_LOG_MIN_MS) {
                    c.connLog = 1;
                    core.logInternal("info", "Dashboard connected from " + c.remote);
                }
            }
            if (shortConnections > 0 && nowMs - shortSinceMs >= CONNECT_SUMMARY_MS) {
                int n = shortConnections;
                shortConnections = 0;
                core.logInternal("info", "Dashboard: " + n + (n == 1 ? " short connection" : " short connections")
                        + " (under " + CONNECT_LOG_MIN_MS / 1000 + " s) in the last minute");
            }
        }
    }
}
