package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;

/** Which web pages may open the robot's WebSocket: the Kinetic app's own, and tools that send no Origin. */
public class WebSocketOriginTest {
    private KineticCore core;

    @Before
    public void setUp() throws Exception {
        core = new KineticCore();
        core.start(0, null);
    }

    @After
    public void tearDown() {
        core.stop();
    }

    private int connect(String origin) throws Exception {
        return AutoFilesTest.raw(core.port(), "GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                + (origin == null ? "" : "Origin: " + origin + "\r\n") + "\r\n");
    }

    @Test
    public void theAppAndToolsConnect() throws Exception {
        assertEquals("no Origin", 101, connect(null));
        // what the packaged Windows app sends (read from Kinetic 1.9.13, Electron 33.2.1)
        for (String o : new String[]{"file://", "http://localhost:5173", "http://127.0.0.1:5180", "http://[::1]:1"}) {
            assertEquals(o, 101, connect(o));
        }
    }

    @Test
    public void otherWebPagesAreRefused() throws Exception {
        // any website can send "null" from a sandboxed frame
        for (String o : new String[]{"https://example.com", "http://localhost.example.com", "http://10.0.0.5:8080", "null",
                " NULL", ""}) {
            assertEquals(o, 403, connect(o));
        }
    }
}
