// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.security.MessageDigest;
import java.util.Random;

/** RFC 6455 WebSocket framing + handshake helpers, plus a tiny base64 encoder (java.util.Base64 needs API 26). */
public final class WsCodec {
    private WsCodec() {
    }

    public static final Charset UTF8 = Charset.forName("UTF-8");
    public static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

    public static final int OP_CONT = 0x0;
    public static final int OP_TEXT = 0x1;
    public static final int OP_BINARY = 0x2;
    public static final int OP_CLOSE = 0x8;
    public static final int OP_PING = 0x9;
    public static final int OP_PONG = 0xA;

    public static final class Frame {
        public final boolean fin;
        public final int opcode;
        public final boolean masked;
        public final byte[] payload;

        public Frame(boolean fin, int opcode, boolean masked, byte[] payload) {
            this.fin = fin;
            this.opcode = opcode;
            this.masked = masked;
            this.payload = payload;
        }
    }

    public static class FrameTooLargeException extends IOException {
        public FrameTooLargeException(String m) {
            super(m);
        }
    }

    /** Value for the Sec-WebSocket-Accept header. */
    public static String acceptKey(String clientKey) {
        try {
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            byte[] d = sha1.digest((clientKey.trim() + GUID).getBytes(UTF8));
            return base64(d);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    public static String base64(byte[] data) {
        StringBuilder sb = new StringBuilder((data.length + 2) / 3 * 4);
        int i = 0;
        for (; i + 2 < data.length; i += 3) {
            int n = ((data[i] & 0xff) << 16) | ((data[i + 1] & 0xff) << 8) | (data[i + 2] & 0xff);
            sb.append(B64[(n >> 18) & 63]).append(B64[(n >> 12) & 63]).append(B64[(n >> 6) & 63]).append(B64[n & 63]);
        }
        int rem = data.length - i;
        if (rem == 1) {
            int n = (data[i] & 0xff) << 16;
            sb.append(B64[(n >> 18) & 63]).append(B64[(n >> 12) & 63]).append("==");
        } else if (rem == 2) {
            int n = ((data[i] & 0xff) << 16) | ((data[i + 1] & 0xff) << 8);
            sb.append(B64[(n >> 18) & 63]).append(B64[(n >> 12) & 63]).append(B64[(n >> 6) & 63]).append('=');
        }
        return sb.toString();
    }

    /** Encodes one frame. Server frames are unmasked; pass a non-null mask (4 bytes) for client frames (tests). */
    public static byte[] encode(int opcode, byte[] payload, boolean fin, byte[] mask) {
        int len = payload.length;
        int headerLen = 2 + (len < 126 ? 0 : len < 65536 ? 2 : 8) + (mask != null ? 4 : 0);
        byte[] out = new byte[headerLen + len];
        out[0] = (byte) ((fin ? 0x80 : 0) | (opcode & 0x0f));
        int p = 1;
        int maskBit = mask != null ? 0x80 : 0;
        if (len < 126) {
            out[p++] = (byte) (maskBit | len);
        } else if (len < 65536) {
            out[p++] = (byte) (maskBit | 126);
            out[p++] = (byte) (len >>> 8);
            out[p++] = (byte) len;
        } else {
            out[p++] = (byte) (maskBit | 127);
            long l = len;
            for (int i = 7; i >= 0; i--) out[p++] = (byte) (l >>> (8 * i));
        }
        if (mask != null) {
            System.arraycopy(mask, 0, out, p, 4);
            p += 4;
            for (int i = 0; i < len; i++) out[p + i] = (byte) (payload[i] ^ mask[i & 3]);
        } else {
            System.arraycopy(payload, 0, out, p, len);
        }
        return out;
    }

    public static byte[] text(String s) {
        return encode(OP_TEXT, s.getBytes(UTF8), true, null);
    }

    public static byte[] randomMask(Random r) {
        byte[] m = new byte[4];
        r.nextBytes(m);
        return m;
    }

    /** Reads exactly one frame (blocking). Throws EOFException at end of stream. */
    public static Frame read(InputStream in, int maxPayload) throws IOException {
        int b0 = in.read();
        if (b0 < 0) throw new EOFException();
        int b1 = readByte(in);
        boolean fin = (b0 & 0x80) != 0;
        int opcode = b0 & 0x0f;
        boolean masked = (b1 & 0x80) != 0;
        long len = b1 & 0x7f;
        if (len == 126) {
            len = (readByte(in) << 8) | readByte(in);
        } else if (len == 127) {
            len = 0;
            for (int i = 0; i < 8; i++) len = (len << 8) | readByte(in);
        }
        if (len < 0 || len > maxPayload) throw new FrameTooLargeException("frame too large: " + len);
        byte[] mask = null;
        if (masked) {
            mask = new byte[4];
            readFully(in, mask);
        }
        byte[] payload = new byte[(int) len];
        readFully(in, payload);
        if (mask != null) {
            for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        }
        return new Frame(fin, opcode, masked, payload);
    }

    private static int readByte(InputStream in) throws IOException {
        int b = in.read();
        if (b < 0) throw new EOFException();
        return b;
    }

    public static void readFully(InputStream in, byte[] buf) throws IOException {
        int off = 0;
        while (off < buf.length) {
            int n = in.read(buf, off, buf.length - off);
            if (n < 0) throw new EOFException();
            off += n;
        }
    }
}
