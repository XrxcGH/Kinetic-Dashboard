// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Locale;

/**
 * An OutputStream that passes everything through and counts bytes and frames. It reads the response head (up to
 * 2 KB) for the Content-Type: a multipart boundary counts one frame per "--boundary" in the body (a boundary written
 * with its own leading dashes works too), and an image/* response counts one frame.
 */
final class CountingStream extends OutputStream {
    private static final int HEAD_MAX = 2048;
    private final OutputStream out;
    private byte[] head = new byte[256];
    private int headLen;
    private boolean inHead = true;
    private boolean isImage;
    private byte[] pattern; // "--" + boundary; null = do not count frames
    private int[] fail;
    private int matched;
    // counting window (guarded by this)
    private long windowStart;
    private long curBytes, curFrames;
    double fps, kbps;
    long totalBytes, totalFrames;

    CountingStream(OutputStream out, long now) {
        this.out = out;
        this.windowStart = now;
    }

    @Override
    public void write(int b) throws IOException {
        out.write(b);
        count(b, null, 0, 1, CountedCamera.nowMs());
    }

    @Override
    public void write(byte[] b, int off, int len) throws IOException {
        out.write(b, off, len);
        count(0, b, off, len, CountedCamera.nowMs());
    }

    @Override
    public void flush() throws IOException {
        out.flush();
    }

    @Override
    public void close() throws IOException {
        out.close();
    }

    /** Counts len bytes (from b, or the single byte one when b is null) written at now. */
    synchronized void count(int one, byte[] b, int off, int len, long now) {
        int frames = 0;
        for (int i = 0; i < len; i++) {
            int c = (b == null ? one : b[off + i]) & 0xff;
            if (inHead) {
                headByte(c);
                if (!inHead && isImage) frames++;
            } else if (pattern != null) {
                while (matched > 0 && pattern[matched] != (byte) c) matched = fail[matched - 1];
                if (pattern[matched] == (byte) c) matched++;
                if (matched == pattern.length) {
                    frames++;
                    matched = 0;
                }
            }
        }
        roll(now);
        curBytes += len;
        curFrames += frames;
        totalBytes += len;
        totalFrames += frames;
    }

    private void headByte(int c) {
        if (headLen == head.length) {
            if (head.length >= HEAD_MAX) {
                inHead = false; // not an HTTP head we understand: count bytes only
                return;
            }
            head = Arrays.copyOf(head, Math.min(HEAD_MAX, head.length * 2));
        }
        head[headLen++] = (byte) c;
        if (headLen >= 4 && head[headLen - 4] == '\r' && head[headLen - 3] == '\n' && head[headLen - 2] == '\r'
                && head[headLen - 1] == '\n') {
            inHead = false;
            parseHead(new String(head, 0, headLen, WsCodec.UTF8));
            head = null;
        }
    }

    private void parseHead(String h) {
        for (String line : h.split("\r\n")) {
            String l = line.toLowerCase(Locale.ROOT);
            if (!l.startsWith("content-type:")) continue;
            String type = l.substring("content-type:".length()).trim();
            if (type.startsWith("image/")) {
                isImage = true;
                return;
            }
            int bi = l.indexOf("boundary=");
            if (!type.startsWith("multipart/") || bi < 0) return;
            // the boundary keeps its case: take it from the original line
            String bnd = line.substring(bi + "boundary=".length()).trim();
            int semi = bnd.indexOf(';');
            if (semi >= 0) bnd = bnd.substring(0, semi).trim();
            if (bnd.length() >= 2 && bnd.charAt(0) == '"' && bnd.charAt(bnd.length() - 1) == '"') {
                bnd = bnd.substring(1, bnd.length() - 1);
            }
            while (bnd.startsWith("-")) bnd = bnd.substring(1);
            if (bnd.isEmpty()) return;
            setPattern(("--" + bnd).getBytes(WsCodec.UTF8));
            return;
        }
    }

    private void setPattern(byte[] p) {
        int[] f = new int[p.length];
        int k = 0;
        for (int i = 1; i < p.length; i++) {
            while (k > 0 && p[i] != p[k]) k = f[k - 1];
            if (p[i] == p[k]) k++;
            f[i] = k;
        }
        fail = f;
        pattern = p;
    }

    /** Closes the window when it is at least WINDOW_MS old: its rates become the reported ones. */
    void roll(long now) {
        long dt = now - windowStart;
        if (dt < CountedCamera.WINDOW_MS) return;
        fps = curFrames * 1000.0 / dt;
        kbps = curBytes * 8.0 / dt; // bytes * 8 / (dt / 1000 s) / 1000
        curFrames = 0;
        curBytes = 0;
        windowStart = now;
    }
}
