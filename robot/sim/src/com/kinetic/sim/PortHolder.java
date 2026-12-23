// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;

/** {@code --port-busy}: a stand-in server that holds a port, the way another tool's server does. */
final class PortHolder {
    private PortHolder() {
    }

    /**
     * Binds {@code port} (without SO_REUSEADDR, like another program) and answers every request on a daemon
     * thread with "404 Not Found", then closes, the way another tool's server answers /ws: the app sees a failed
     * WebSocket, not a hang. Returns the socket (kept open while the simulator runs).
     */
    static ServerSocket hold(int port) throws IOException {
        final ServerSocket ss = new ServerSocket();
        ss.bind(new InetSocketAddress(port));
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                while (!ss.isClosed()) {
                    Socket s = null;
                    try {
                        s = ss.accept();
                        s.setSoTimeout(2000);
                        readRequestHead(s.getInputStream());
                        byte[] body = "Not found (the simulator's --port-busy stand-in)\n".getBytes("UTF-8");
                        String head = "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\n"
                                + "Content-Length: " + body.length + "\r\nConnection: close\r\n\r\n";
                        s.getOutputStream().write(head.getBytes("UTF-8"));
                        s.getOutputStream().write(body);
                        s.getOutputStream().flush();
                    } catch (IOException ignored) {
                        // a client that went away
                    } finally {
                        if (s != null) {
                            try {
                                s.close();
                            } catch (IOException ignored) {
                            }
                        }
                    }
                }
            }
        }, "sim-port-busy");
        t.setDaemon(true);
        t.start();
        return ss;
    }

    /**
     * Reads up to the blank line that ends an HTTP request head (at most 16 KiB), so closing never resets the client.
     */
    private static void readRequestHead(InputStream in) throws IOException {
        int matched = 0, n = 0, b;
        byte[] end = {'\r', '\n', '\r', '\n'};
        while (matched < 4 && n++ < 16384 && (b = in.read()) >= 0) {
            if (b == end[matched]) matched++;
            else matched = b == '\r' ? 1 : 0;
        }
    }
}
