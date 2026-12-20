package com.kinetic.desktop.host;

import com.qualcomm.robotcore.util.WebHandlerManager;
import com.qualcomm.robotcore.util.WebServer;

import org.firstinspires.ftc.robotcore.internal.webserver.RobotControllerWebInfo;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;
import org.firstinspires.ftc.robotcore.internal.webserver.WebObserver;
import org.firstinspires.ftc.robotcore.internal.webserver.websockets.FtcWebSocket;
import org.firstinspires.ftc.robotcore.internal.webserver.websockets.FtcWebSocketMessage;
import org.firstinspires.ftc.robotcore.internal.webserver.websockets.WebSocketManager;
import org.firstinspires.ftc.robotcore.internal.webserver.websockets.WebSocketNamespaceHandler;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import fi.iki.elonen.NanoHTTPD;

/**
 * The Robot Controller's web server on the laptop (port 8080, as on a robot): FIRST's {@code WebServer} interface over
 * the NanoHTTPD that ships in FIRST's RobotCore, so the libraries' {@code @WebHandlerRegistrar} hooks register their
 * pages as on a robot. FTC Dashboard's page is then at {@code http://localhost:8080/dash} (Wave 1 answer 15); its
 * data socket is Dashboard's own server, which its {@code @OnCreate} hook starts.
 *
 * <p>Only the registered handlers are served (the Robot Controller's own pages are not part of the simulator). The
 * server listens on the loopback address only.
 */
final class DesktopWebServer implements WebServer {
    static final int DEFAULT_PORT = 8080;

    private final Manager manager = new Manager();
    private final Http http;
    private volatile boolean started;

    DesktopWebServer(int port) {
        this.http = new Http(port);
    }

    int port() {
        return http.getListeningPort() > 0 ? http.getListeningPort() : http.port;
    }

    @Override
    public WebHandlerManager getWebHandlerManager() {
        return manager;
    }

    @Override
    public boolean wasStarted() {
        return started;
    }

    @Override
    public void start() {
        try {
            http.start(NanoHTTPD.SOCKET_READ_TIMEOUT, true);
            started = true;
        } catch (IOException e) {
            throw new IllegalStateException("The Robot Controller web server could not open port " + http.port
                    + " (" + e.getMessage() + "). Another program may be using it.", e);
        }
    }

    @Override
    public void stop() {
        http.stop();
        started = false;
    }

    @Override
    public RobotControllerWebInfo getConnectionInformation() {
        return null; // the Robot Controller's own pages are not simulated
    }

    /** The Robot Controller's own web sockets are not simulated: namespaces register and nothing is sent. */
    @Override
    public WebSocketManager getWebSocketManager() {
        return SOCKETS;
    }

    private static final WebSocketManager SOCKETS = new WebSocketManager() {
        @Override
        public void registerNamespaceHandler(WebSocketNamespaceHandler handler) { }

        @Override
        public void registerNamespaceAsBroadcastOnly(String namespace) { }

        @Override
        public int broadcastToNamespace(String namespace, FtcWebSocketMessage message) {
            return 0;
        }

        @Override
        public boolean webSocketIsSubscribedToNamespace(String namespace, FtcWebSocket socket) {
            return false;
        }
    };

    private final class Manager implements WebHandlerManager {
        final Map<String, WebHandler> handlers = new ConcurrentHashMap<String, WebHandler>();
        final Map<String, List<WebObserver>> observers = new ConcurrentHashMap<String, List<WebObserver>>();

        @Override
        public WebServer getWebServer() {
            return DesktopWebServer.this;
        }

        @Override
        public void register(String path, WebHandler handler) {
            if (path == null || handler == null) return;
            handlers.put(path, handler);
        }

        @Override
        public WebHandler getRegistered(String path) {
            return path == null ? null : handlers.get(path);
        }

        @Override
        public void registerObserver(String path, WebObserver observer) {
            if (path == null || observer == null) return;
            List<WebObserver> l = observers.get(path);
            if (l == null) {
                l = new CopyOnWriteArrayList<WebObserver>();
                List<WebObserver> had = ((ConcurrentHashMap<String, List<WebObserver>>) observers).putIfAbsent(path, l);
                if (had != null) l = had;
            }
            l.add(observer);
        }
    }

    private final class Http extends NanoHTTPD {
        final int port;

        Http(int port) {
            super("127.0.0.1", port);
            this.port = port;
        }

        @Override
        public Response serve(IHTTPSession session) {
            String uri = session.getUri();
            List<WebObserver> obs = manager.observers.get(uri);
            if (obs != null) {
                for (WebObserver o : obs) {
                    try {
                        o.observe(session);
                    } catch (RuntimeException ignored) {
                        // an observer's failure does not fail the page
                    }
                }
            }
            WebHandler h = manager.handlers.get(uri);
            if (h == null) {
                return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Not found: " + uri);
            }
            try {
                return h.getResponse(session);
            } catch (IOException | ResponseException | RuntimeException e) {
                return newFixedLengthResponse(Response.Status.INTERNAL_ERROR, MIME_PLAINTEXT, String.valueOf(e));
            }
        }
    }
}
