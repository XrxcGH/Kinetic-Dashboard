package com.kinetic.core;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** HTTP handler that streams an upstream MJPEG (or any) HTTP resource through, keeping its Content-Type. */
public final class MjpegProxy implements HttpHandler {
    private final String name;
    private volatile String upstream;

    public MjpegProxy(String name, String upstream) {
        this.name = name;
        this.upstream = upstream;
    }

    public void setUpstream(String upstream) {
        this.upstream = upstream;
    }

    public String upstream() {
        return upstream;
    }

    @Override
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        HttpURLConnection c = null;
        InputStream in;
        String type;
        try {
            c = (HttpURLConnection) new URL(upstream).openConnection();
            c.setConnectTimeout(2000);
            c.setReadTimeout(10000);
            c.setUseCaches(false);
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            type = c.getContentType();
            in = c.getInputStream();
        } catch (Exception e) {
            if (c != null) c.disconnect();
            HttpUtil.sendText(out, 503, name + " camera stream is unavailable (" + upstream + "): " + e.getMessage());
            return;
        }
        try {
            HttpUtil.writeHead(out, 200, type != null ? type : "multipart/x-mixed-replace", -1, null);
            out.flush();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                out.flush();
            }
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
            }
            c.disconnect();
        }
    }
}
