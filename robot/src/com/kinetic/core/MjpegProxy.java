// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * HTTP handler that streams an upstream MJPEG (or any) HTTP resource through, keeping its Content-Type. A viewer can
 * ask for fewer frames with {@code ?fps=N} (for example {@code /camera/limelight?fps=10}): frames of a multipart stream
 * are then dropped between sends, so that viewer gets at most N a second. Without it, or for a stream that is not
 * multipart, every byte is passed through.
 */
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
            long intervalMs = frameIntervalMs(req.param("fps"));
            byte[] pattern = intervalMs > 0 ? boundaryPattern(type) : null;
            if (pattern != null) {
                copyLimited(in, out, pattern, intervalMs);
            } else {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    out.flush();
                }
            }
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
            }
            c.disconnect();
        }
    }

    /** The ms between frames for an fps query value; 0 = no limit (absent, not a number, or not above 0). */
    static long frameIntervalMs(String fps) {
        if (fps == null) return 0;
        double f;
        try {
            f = Double.parseDouble(fps.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
        if (!(f > 0) || Double.isInfinite(f)) return 0;
        return Math.max(1, Math.round(1000 / Math.min(f, 1000)));
    }

    /** "--" + the multipart boundary of a Content-Type (leading dashes of the boundary dropped); null if none. */
    static byte[] boundaryPattern(String type) {
        if (type == null) return null;
        String l = type.toLowerCase(Locale.ROOT);
        int bi = l.indexOf("boundary=");
        if (!l.trim().startsWith("multipart/") || bi < 0) return null;
        String bnd = type.substring(bi + "boundary=".length()).trim();
        int semi = bnd.indexOf(';');
        if (semi >= 0) bnd = bnd.substring(0, semi).trim();
        if (bnd.length() >= 2 && bnd.charAt(0) == '"' && bnd.charAt(bnd.length() - 1) == '"') {
            bnd = bnd.substring(1, bnd.length() - 1);
        }
        while (bnd.startsWith("-")) bnd = bnd.substring(1);
        return bnd.isEmpty() ? null : ("--" + bnd).getBytes(WsCodec.UTF8);
    }

    /**
     * Copies a multipart stream, sending at most one part per intervalMs and dropping the others whole. A part runs from
     * one boundary to the next, and whether it is sent is decided when its boundary arrives, so a sent frame is not
     * delayed and the parts that are sent still join into a valid stream. What comes before the first boundary is sent.
     * Only the bytes that may start a boundary are held back, and those always equal the start of the pattern.
     */
    static void copyLimited(InputStream in, OutputStream out, byte[] pattern, long intervalMs) throws IOException {
        int[] fail = new int[pattern.length];
        for (int i = 1, k = 0; i < pattern.length; i++) {
            while (k > 0 && pattern[i] != pattern[k]) k = fail[k - 1];
            if (pattern[i] == pattern[k]) k++;
            fail[i] = k;
        }
        byte[] buf = new byte[16384];
        byte[] send = new byte[buf.length + 2 * pattern.length + 2];
        int matched = 0;
        boolean sending = true; // the preamble
        boolean paced = false; // a part was sent, so nextDue is set
        long nextDue = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            int len = 0;
            for (int i = 0; i < n; i++) {
                byte b = buf[i];
                int held = matched;
                while (matched > 0 && pattern[matched] != b) matched = fail[matched - 1];
                if (pattern[matched] == b) matched++;
                // the held bytes and b, less what may still start a boundary, belong to the current part
                int released = held + 1 - matched;
                if (sending) {
                    for (int j = 0; j < released; j++) send[len++] = j < held ? pattern[j] : b;
                }
                if (matched == pattern.length) {
                    matched = 0;
                    long now = System.nanoTime() / 1000000L;
                    sending = !paced || now - nextDue >= 0;
                    if (sending) {
                        nextDue = !paced || now - nextDue > intervalMs ? now + intervalMs : nextDue + intervalMs;
                        paced = true;
                        System.arraycopy(pattern, 0, send, len, pattern.length);
                        len += pattern.length;
                    }
                }
                if (len > buf.length) {
                    out.write(send, 0, len);
                    len = 0;
                }
            }
            if (len > 0) {
                out.write(send, 0, len);
                out.flush();
            }
        }
        if (sending && matched > 0) {
            out.write(pattern, 0, matched);
            out.flush();
        }
    }
}
