package com.kinetic.core;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.util.Random;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class WsCodecTest {
    @Test
    public void acceptKeyFromRfc6455() {
        assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", WsCodec.acceptKey("dGhlIHNhbXBsZSBub25jZQ=="));
    }

    @Test
    public void base64MatchesJdk() {
        Random r = new Random(1);
        for (int n = 0; n < 40; n++) {
            byte[] b = new byte[n];
            r.nextBytes(b);
            assertEquals(java.util.Base64.getEncoder().encodeToString(b), WsCodec.base64(b));
        }
    }

    @Test
    public void roundTripAllLengthEncodings() throws Exception {
        Random r = new Random(2);
        int[] sizes = {0, 1, 125, 126, 127, 65535, 65536, 70000, 3 * 1024 * 1024};
        for (int size : sizes) {
            byte[] payload = new byte[size];
            r.nextBytes(payload);
            for (boolean masked : new boolean[]{false, true}) {
                byte[] frame = WsCodec.encode(WsCodec.OP_BINARY, payload, true, masked ? WsCodec.randomMask(r) : null);
                WsCodec.Frame f = WsCodec.read(new ByteArrayInputStream(frame), 8 * 1024 * 1024);
                assertEquals(WsCodec.OP_BINARY, f.opcode);
                assertTrue(f.fin);
                assertEquals(masked, f.masked);
                assertArrayEquals(payload, f.payload);
            }
        }
    }

    @Test
    public void headerBytes() {
        byte[] f = WsCodec.text("Hi");
        assertEquals((byte) 0x81, f[0]);
        assertEquals(2, f[1]);
        byte[] big = WsCodec.encode(WsCodec.OP_TEXT, new byte[300], true, null);
        assertEquals(126, big[1]);
        assertEquals(1, big[2]);
        assertEquals(44, big[3]);
        byte[] cont = WsCodec.encode(WsCodec.OP_CONT, new byte[1], false, null);
        assertEquals(0x00, cont[0]);
    }

    @Test
    public void fragmentsAndControlFramesInSequence() throws Exception {
        Random r = new Random(3);
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        bo.write(WsCodec.encode(WsCodec.OP_TEXT, "Hel".getBytes("UTF-8"), false, WsCodec.randomMask(r)));
        bo.write(WsCodec.encode(WsCodec.OP_PING, "p".getBytes("UTF-8"), true, WsCodec.randomMask(r)));
        bo.write(WsCodec.encode(WsCodec.OP_CONT, "lo".getBytes("UTF-8"), true, WsCodec.randomMask(r)));
        ByteArrayInputStream in = new ByteArrayInputStream(bo.toByteArray());
        WsCodec.Frame a = WsCodec.read(in, 1000);
        WsCodec.Frame p = WsCodec.read(in, 1000);
        WsCodec.Frame b = WsCodec.read(in, 1000);
        assertFalse(a.fin);
        assertEquals(WsCodec.OP_PING, p.opcode);
        assertEquals("p", new String(p.payload, "UTF-8"));
        assertEquals(WsCodec.OP_CONT, b.opcode);
        assertEquals("Hello", new String(a.payload, "UTF-8") + new String(b.payload, "UTF-8"));
        try {
            WsCodec.read(in, 1000);
            fail("expected end of stream");
        } catch (EOFException expected) {
            // ok
        }
    }

    @Test(expected = WsCodec.FrameTooLargeException.class)
    public void rejectsOversizedFrames() throws Exception {
        byte[] frame = WsCodec.encode(WsCodec.OP_TEXT, new byte[2000], true, null);
        WsCodec.read(new ByteArrayInputStream(frame), 1000);
    }
}
