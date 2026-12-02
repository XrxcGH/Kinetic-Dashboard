package com.kinetic.core;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Raw TCP port forwarder: listens on 0.0.0.0:listenPort and pipes each connection to targetHost:targetPort
 * (used to reach the Limelight web UI, which sits on the Control Hub's USB network, from the laptop).
 * It can be stopped (which closes the port and every forwarded connection) and started again.
 */
public final class PortForwarder {
    private final int listenPort;
    private volatile String targetHost;
    private final int targetPort;
    private final KineticCore core;
    private ServerSocket server;
    private volatile int boundPort = -1;
    /** Both ends of every open forwarded connection, so stop() can close them. */
    private final Set<Socket> open = Collections.newSetFromMap(new ConcurrentHashMap<Socket, Boolean>());

    /** listenPort 0 binds an ephemeral port (tests); {@link #localPort()} tells which one. */
    public PortForwarder(KineticCore core, int listenPort, String targetHost, int targetPort) {
        this.core = core;
        this.listenPort = listenPort;
        this.targetHost = targetHost;
        this.targetPort = targetPort;
    }

    public void setTargetHost(String host) {
        this.targetHost = host;
    }

    public String targetHost() {
        return targetHost;
    }

    /** Binds and starts accepting (no-op while running). Returns false (and logs) if the port cannot be bound. */
    public synchronized boolean start() {
        if (server != null) return true;
        final ServerSocket s;
        try {
            s = new ServerSocket();
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(listenPort));
        } catch (IOException e) {
            core.logInternal("warn", "Port forwarder: cannot listen on port " + listenPort + " (" + e.getMessage()
                    + "); continuing without it");
            return false;
        }
        server = s;
        boundPort = s.getLocalPort();
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop(s);
            }
        }, "kinetic-forward-" + listenPort);
        t.setDaemon(true);
        t.start();
        return true;
    }

    /** Closes the listening port and every connection forwarded so far. start() may be called again later. */
    public synchronized void stop() {
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
            }
            server = null;
        }
        boundPort = -1;
        List<Socket> l = new ArrayList<Socket>(open);
        open.clear();
        for (Socket s : l) closeQuietly(s);
    }

    public synchronized boolean isRunning() {
        return server != null && !server.isClosed();
    }

    /** The bound port while running, otherwise -1. */
    public int localPort() {
        return boundPort;
    }

    /** Number of forwarded connections that are open (both ends count). */
    int openSockets() {
        return open.size();
    }

    private void acceptLoop(ServerSocket s) {
        while (!s.isClosed()) {
            final Socket client;
            try {
                client = s.accept();
            } catch (IOException e) {
                break;
            }
            open.add(client);
            if (s.isClosed()) { // stopped while accepting
                closeQuietly(client);
                break;
            }
            Thread t = new Thread(new Runnable() {
                @Override
                public void run() {
                    connect(client);
                }
            }, "kinetic-forward-conn");
            t.setDaemon(true);
            t.start();
        }
    }

    private void connect(final Socket client) {
        final Socket up = new Socket();
        open.add(up);
        try {
            up.connect(new InetSocketAddress(targetHost, targetPort), 3000);
            up.setTcpNoDelay(true);
            client.setTcpNoDelay(true);
        } catch (IOException e) {
            closeQuietly(client);
            closeQuietly(up);
            return;
        }
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                pipe(up, client);
            }
        }, "kinetic-forward-down");
        t.setDaemon(true);
        t.start();
        pipe(client, up);
    }

    private void pipe(Socket from, Socket to) {
        byte[] buf = new byte[16384];
        try {
            InputStream in = from.getInputStream();
            OutputStream out = to.getOutputStream();
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                out.flush();
            }
        } catch (IOException ignored) {
        } finally {
            closeQuietly(from);
            closeQuietly(to);
        }
    }

    private void closeQuietly(Socket s) {
        open.remove(s);
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }
}
