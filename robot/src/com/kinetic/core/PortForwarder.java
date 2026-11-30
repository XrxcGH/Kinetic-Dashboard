package com.kinetic.core;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;

/**
 * Raw TCP port forwarder: listens on 0.0.0.0:listenPort and pipes each connection to targetHost:targetPort
 * (used to reach the Limelight web UI, which sits on the Control Hub's USB network, from the laptop).
 */
public final class PortForwarder {
    private final int listenPort;
    private volatile String targetHost;
    private final int targetPort;
    private final KineticCore core;
    private ServerSocket server;

    public PortForwarder(KineticCore core, int listenPort, String targetHost, int targetPort) {
        this.core = core;
        this.listenPort = listenPort;
        this.targetHost = targetHost;
        this.targetPort = targetPort;
    }

    public void setTargetHost(String host) {
        this.targetHost = host;
    }

    /** Binds and starts accepting. Returns false (and logs) if the port cannot be bound. */
    public synchronized boolean start() {
        if (server != null) return true;
        try {
            ServerSocket s = new ServerSocket();
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(listenPort));
            server = s;
        } catch (IOException e) {
            core.logInternal("warn", "Port forwarder: cannot listen on port " + listenPort + " (" + e.getMessage()
                    + "); continuing without it");
            return false;
        }
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        }, "kinetic-forward-" + listenPort);
        t.setDaemon(true);
        t.start();
        return true;
    }

    public synchronized void stop() {
        if (server != null) {
            try {
                server.close();
            } catch (IOException ignored) {
            }
            server = null;
        }
    }

    private void acceptLoop() {
        ServerSocket s = server;
        while (s != null && !s.isClosed()) {
            final Socket client;
            try {
                client = s.accept();
            } catch (IOException e) {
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

    private static void pipe(Socket from, Socket to) {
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

    static void closeQuietly(Socket s) {
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }
}
