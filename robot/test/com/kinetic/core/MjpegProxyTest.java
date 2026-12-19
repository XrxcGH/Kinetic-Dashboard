package com.kinetic.core;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

/** The optional per-viewer frame limit of the camera proxy ({@code /camera/<name>?fps=N}). */
public class MjpegProxyTest {
    private static final String PREAMBLE = "\r\n";

    private static String part(int i) {
        // frame data with near misses of the boundary in it
        return "--frame\r\nContent-Type: image/jpeg\r\n\r\nJPEG" + i + " --fram -- -frame ---fr\r\n";
    }

    private static String stream(int parts) {
        StringBuilder sb = new StringBuilder(PREAMBLE);
        for (int i = 0; i < parts; i++) sb.append(part(i));
        return sb.toString();
    }

    private static byte[] bytes(String s) {
        return s.getBytes(WsCodec.UTF8);
    }

    /** Hands out at most chunk bytes per read, sleeping sleepMs before each read. */
    private static InputStream chunked(final byte[] data, final int chunk, final long sleepMs) {
        return new InputStream() {
            int pos;

            @Override
            public int read() {
                return pos < data.length ? data[pos++] & 0xff : -1;
            }

            @Override
            public int read(byte[] b, int off, int len) {
                if (pos >= data.length) return -1;
                if (sleepMs > 0) {
                    try {
                        Thread.sleep(sleepMs);
                    } catch (InterruptedException ignored) {
                    }
                }
                int n = Math.min(Math.min(len, chunk), data.length - pos);
                System.arraycopy(data, pos, b, off, n);
                pos += n;
                return n;
            }
        };
    }

    @Test
    public void readsTheFpsQueryValue() {
        assertEquals(0, MjpegProxy.frameIntervalMs(null));
        assertEquals(0, MjpegProxy.frameIntervalMs(""));
        assertEquals(0, MjpegProxy.frameIntervalMs("fast"));
        assertEquals(0, MjpegProxy.frameIntervalMs("0"));
        assertEquals(0, MjpegProxy.frameIntervalMs("-5"));
        assertEquals(0, MjpegProxy.frameIntervalMs("NaN"));
        assertEquals(100, MjpegProxy.frameIntervalMs("10"));
        assertEquals(400, MjpegProxy.frameIntervalMs("2.5"));
    }

    @Test
    public void findsTheBoundary() {
        assertArrayEquals(bytes("--boundarydonotcross"),
                MjpegProxy.boundaryPattern("multipart/x-mixed-replace;boundary=boundarydonotcross"));
        assertArrayEquals(bytes("--Frame"), MjpegProxy.boundaryPattern("multipart/x-mixed-replace; boundary=\"--Frame\""));
        assertNull(MjpegProxy.boundaryPattern("image/jpeg"));
        assertNull(MjpegProxy.boundaryPattern("multipart/x-mixed-replace"));
        assertNull(MjpegProxy.boundaryPattern(null));
    }

    @Test
    public void dropsWholePartsBetweenSends() throws IOException {
        for (int chunk : new int[]{1, 3, 7, 16384}) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            MjpegProxy.copyLimited(chunked(bytes(stream(10)), chunk, 0), out, bytes("--frame"), 60000);
            assertEquals("chunk " + chunk, PREAMBLE + part(0), new String(out.toByteArray(), WsCodec.UTF8));
        }
    }

    @Test
    public void sendsEveryPartWhenTheyComeSlowerThanTheLimit() throws IOException {
        byte[] in = bytes(stream(5));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        // one part per read (part(i) has the same length for i < 10), 5 ms apart, with a 1 ms limit
        MjpegProxy.copyLimited(chunked(in, bytes(part(0)).length, 5), out, bytes("--frame"), 1);
        assertEquals(stream(5), new String(out.toByteArray(), WsCodec.UTF8));
    }
}
