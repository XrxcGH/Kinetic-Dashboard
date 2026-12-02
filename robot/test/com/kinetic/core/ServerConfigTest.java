package com.kinetic.core;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** server.json: reading (missing, bad, invalid, good), the validation sentences, the port order, and writing. */
public class ServerConfigTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + " " + msg);
            }
        });
    }

    private File dirWith(String text) throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream fo = new FileOutputStream(new File(dir, ServerConfig.FILE_NAME));
        fo.write(text.getBytes("UTF-8"));
        fo.close();
        return dir;
    }

    private static void assertDefaults(ServerConfig c) {
        assertEquals(KineticCore.DEFAULT_PORT, c.port);
        assertEquals(KineticCore.FALLBACK_PORT, c.fallbackPort);
        assertEquals(ServerConfig.NEXTFTC_YIELD, c.nextFtc);
    }

    @Test
    public void defaultsAre5810And5812AndYield() {
        assertEquals(5810, KineticCore.DEFAULT_PORT);
        assertEquals(5812, KineticCore.FALLBACK_PORT);
        assertDefaults(ServerConfig.defaults());
        ServerConfig.defaults().validate();
    }

    @Test
    public void missingFileOrFolderGivesDefaultsSilently() throws Exception {
        assertDefaults(ServerConfig.read(tmp.newFolder(), core));
        assertDefaults(ServerConfig.read(new File(tmp.getRoot(), "no-such-folder"), core));
        assertDefaults(ServerConfig.read(null, core));
        assertTrue(logs.toString(), logs.isEmpty());
    }

    @Test
    public void badJsonGivesDefaultsAndOneWarning() throws Exception {
        File dir = dirWith("{ \"port\": 5900, ");
        assertDefaults(ServerConfig.read(dir, core));
        assertEquals(1, logs.size());
        assertTrue(logs.get(0), logs.get(0).startsWith("warn Ignoring "));
        assertTrue(logs.get(0), logs.get(0).contains(ServerConfig.FILE_NAME));
    }

    @Test
    public void invalidValuesGiveDefaultsAndOneWarningNamingTheProblem() throws Exception {
        File dir = dirWith("{ \"port\": 8080, \"fallbackPort\": 5812, \"nextFtc\": \"yield\" }");
        assertDefaults(ServerConfig.read(dir, core));
        assertEquals(1, logs.size());
        assertTrue(logs.get(0), logs.get(0).contains("The port cannot be 8080"));
        // a null log is allowed
        assertDefaults(ServerConfig.read(dir, null));
    }

    @Test
    public void goodFileIsRead() throws Exception {
        ServerConfig c = ServerConfig.read(dirWith("{ \"port\": 5900, \"fallbackPort\": 5901, \"nextFtc\": \"keep\" }"), core);
        assertEquals(5900, c.port);
        assertEquals(5901, c.fallbackPort);
        assertEquals(ServerConfig.NEXTFTC_KEEP, c.nextFtc);
        assertTrue(logs.isEmpty());
    }

    @Test
    public void missingKeysTakeTheDefaults() throws Exception {
        ServerConfig c = ServerConfig.read(dirWith("{ \"port\": 5900 }"), core);
        assertEquals(5900, c.port);
        assertEquals(KineticCore.FALLBACK_PORT, c.fallbackPort);
        assertEquals(ServerConfig.NEXTFTC_YIELD, c.nextFtc);
    }

    /** Every rule and its sentence (the app's validateServerConfig repeats this table). */
    @Test
    public void validationSentences() {
        String[][] cases = {
                {"1023", "5812", "yield", "The port must be a whole number from 1024 to 65535."},
                {"65536", "5812", "yield", "The port must be a whole number from 1024 to 65535."},
                {"5810", "80", "yield", "The fallback port must be a whole number from 1024 to 65535."},
                {"5800", "5812", "yield", "The port cannot be 5800: the Limelight (5800 to 5809) uses it. Pick another port."},
                {"5810", "5809", "yield", "The fallback port cannot be 5809: the Limelight (5800 to 5809) uses it. Pick another port."},
                {"8000", "5812", "yield", "The port cannot be 8000: FTC Dashboard uses it. Pick another port."},
                {"8001", "5812", "yield", "The port cannot be 8001: Panels uses it. Pick another port."},
                {"5810", "8002", "yield", "The fallback port cannot be 8002: Panels uses it. Pick another port."},
                {"8080", "5812", "yield", "The port cannot be 8080: the Robot Controller's web server uses it. Pick another port."},
                {"5810", "5810", "yield", "The port and the fallback port must be different."},
                {"5810", "5812", "never", "The NextFTC setting must be \"yield\" or \"keep\"."},
        };
        for (String[] c : cases) {
            ServerConfig cfg = new ServerConfig(Integer.parseInt(c[0]), Integer.parseInt(c[1]), c[2]);
            try {
                cfg.validate();
                fail("accepted " + Arrays.toString(c));
            } catch (IllegalArgumentException e) {
                assertEquals(c[3], e.getMessage());
            }
        }
        new ServerConfig(1024, 65535, "keep").validate();
        new ServerConfig(5799, 5810, "yield").validate();
        new ServerConfig(8003, 8079, "yield").validate();
    }

    @Test
    public void parseRejectsWrongTypes() {
        assertParseError(Json.obj("port", "5810"), "The port must be a whole number from 1024 to 65535.");
        assertParseError(Json.obj("port", 5810.5), "The port must be a whole number from 1024 to 65535.");
        assertParseError(Json.obj("fallbackPort", true), "The fallback port must be a whole number from 1024 to 65535.");
        assertParseError(Json.obj("nextFtc", 1L), "The NextFTC setting must be \"yield\" or \"keep\".");
        ServerConfig c = ServerConfig.parse(Json.parseObject("{\"port\": 5900.0, \"fallbackPort\": 5901}"));
        assertEquals(5900, c.port);
        assertEquals(5901, c.fallbackPort);
    }

    private static void assertParseError(Map<String, Object> m, String msg) {
        try {
            ServerConfig.parse(m);
            fail("parsed " + m);
        } catch (IllegalArgumentException e) {
            assertEquals(msg, e.getMessage());
        }
    }

    @Test
    public void portOrderAndFirstReason() {
        ServerConfig yield = new ServerConfig(5810, 5812, ServerConfig.NEXTFTC_YIELD);
        assertArrayEquals(new int[]{5812, 5810}, yield.portOrder(true));
        assertEquals(KineticCore.REASON_FALLBACK_NEXTFTC, yield.firstReason(true));
        assertArrayEquals(new int[]{5810, 5812}, yield.portOrder(false));
        assertEquals(KineticCore.REASON_CONFIGURED, yield.firstReason(false));

        ServerConfig keep = new ServerConfig(5810, 5812, ServerConfig.NEXTFTC_KEEP);
        assertArrayEquals(new int[]{5810, 5812}, keep.portOrder(true));
        assertEquals(KineticCore.REASON_CONFIGURED, keep.firstReason(true));
        assertArrayEquals(new int[]{5810, 5812}, keep.portOrder(false));
        assertEquals(KineticCore.REASON_CONFIGURED, keep.firstReason(false));
    }

    @Test
    public void writeThenReadRoundTrip() throws Exception {
        File dir = new File(tmp.getRoot(), "kinetic"); // created by write
        ServerConfig c = new ServerConfig(6000, 6001, ServerConfig.NEXTFTC_KEEP);
        File f = c.write(dir);
        assertEquals(new File(dir, ServerConfig.FILE_NAME), f);
        assertFalse(new File(dir, ServerConfig.FILE_NAME + ".tmp").exists());
        String text = Tunables.readFile(f);
        assertTrue(text, text.contains("\n  \"port\": 6000,\n"));
        ServerConfig back = ServerConfig.read(dir, core);
        assertEquals(6000, back.port);
        assertEquals(6001, back.fallbackPort);
        assertEquals(ServerConfig.NEXTFTC_KEEP, back.nextFtc);
        // overwrite
        ServerConfig.defaults().write(dir);
        assertDefaults(ServerConfig.read(dir, core));
        assertTrue(logs.isEmpty());
        assertEquals(Json.obj("port", 6000, "fallbackPort", 6001, "nextFtc", "keep"), c.toJson());
    }
}
