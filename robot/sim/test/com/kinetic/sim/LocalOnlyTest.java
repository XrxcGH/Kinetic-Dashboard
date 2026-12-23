// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;

import org.junit.After;
import org.junit.Test;

import java.io.File;
import java.lang.reflect.Field;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.file.Files;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** --local-only: the server listens on 127.0.0.1 only, takes the next port when one is in use, and answers. */
public class LocalOnlyTest {
    private final KineticCore core = new KineticCore();

    @After
    public void tearDown() {
        core.stop();
    }

    private static File folder() throws Exception {
        return Files.createTempDirectory("kinetic-local-only").toFile();
    }

    @Test
    public void listensOnThisLaptopOnly() throws Exception {
        int port = LocalOnly.start(core, new int[]{0}, folder());
        assertTrue(port > 0);
        assertEquals(port, core.port());
        assertEquals(KineticCore.REASON_CONFIGURED, core.portReason());
        Field f = KineticCore.class.getDeclaredField("serverSocket");
        f.setAccessible(true);
        assertTrue(((ServerSocket) f.get(core)).getInetAddress().isLoopbackAddress());
        assertEquals("200", FakeLimelightApiTest.http(port, "GET", "/api/info", null)[0]);
    }

    @Test
    public void theStorageFolderComesFromTheOptionElseFromTheEnvironment() {
        assertEquals(new File("kinetic-sim-data"), SimOptions.defaultStorage(null));
        assertEquals(new File("kinetic-sim-data"), SimOptions.defaultStorage(" "));
        assertEquals(new File("\u674e\u660e"), SimOptions.defaultStorage("\u674e\u660e"));
        assertEquals(new File("mine"), SimOptions.parse(new String[]{"--storage", "mine"}).storage);
    }

    @Test
    public void takesTheNextPortAndGivesUpWhenNoneIsFree() throws Exception {
        ServerSocket held = new ServerSocket();
        try {
            held.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
            int busy = held.getLocalPort();
            assertEquals(-1, LocalOnly.start(core, new int[]{busy, busy}, folder()));
            assertTrue(LocalOnly.start(core, new int[]{busy, 0}, folder()) > 0);
            assertEquals(KineticCore.REASON_FALLBACK_BUSY, core.portReason());
        } finally {
            held.close();
        }
    }
}
