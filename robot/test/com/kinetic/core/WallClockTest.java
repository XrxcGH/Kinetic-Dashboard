package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** The Driver Station sets the hub's wall clock when it connects: the apps are told, and no timer may use that clock. */
public class WallClockTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;

    @Before
    public void setUp() {
        core = new KineticCore();
    }

    @After
    public void tearDown() {
        core.stop();
    }

    @Test
    public void aClockSetForwardOrBackIsToldOnce() {
        assertNull(core.hello.clockMovedJson());
        core.hello.wallShiftMs = 900; // the clocks drift a little
        assertNull(core.hello.clockMovedJson());
        for (long shift : new long[]{31000, 0, -31000, 3600000}) {
            core.hello.wallShiftMs = shift;
            Map<String, Object> m = Json.parseObject(core.hello.clockMovedJson());
            assertEquals("clock", m.get("t"));
            assertEquals(System.currentTimeMillis() + shift, ((Number) m.get("wallMs")).doubleValue(), 500);
            assertEquals(KineticCore.now(), ((Number) m.get("ts")).doubleValue(), 500);
            assertNull("once", core.hello.clockMovedJson());
        }
    }

    @Test
    public void theConnectionStaysAndGetsTheNewTime() throws Exception {
        core.start(0, tmp.newFolder("storage"));
        CompetitionModeTest.Client app = new CompetitionModeTest.Client().connect(core.port());
        app.next("gamepadStatus");
        for (long shift : new long[]{31000, -31000}) {
            core.hello.wallShiftMs = shift;
            assertEquals(System.currentTimeMillis() + shift,
                    ((Number) app.next("clock").get("wallMs")).doubleValue(), 2500);
        }
        app.ws.sendText("{\"t\":\"ping\",\"id\":7}", true);
        assertEquals("the same connection", 7L, app.next("pong").get("id"));
        for (Map<String, Object> m : app.q) assertTrue(!"hello".equals(m.get("t")));
    }

    /** Where the wall clock is right, and how often: a time that a person reads, or that matches the robot log's times. */
    private static final Map<String, Integer> ALLOWED = new TreeMap<String, Integer>();

    static {
        ALLOWED.put("core/HelloInfo.java", 1); // hello.robot.wallMs and the clock message
    }

    private static final Pattern WALL = Pattern.compile("currentTimeMillis|new\\s+(java\\.util\\.)?Date\\s*\\(\\s*\\)"
            + "|Calendar\\s*\\.\\s*getInstance|new\\s+GregorianCalendar\\s*\\(\\s*\\)"
            + "|(Instant|LocalDateTime|LocalTime|ZonedDateTime|OffsetDateTime)\\s*\\.\\s*now|Clock\\s*\\.\\s*system"
            + "|TimeSource\\s*\\.\\s*System");

    @Test
    public void noTimerUsesTheWallClock() throws Exception {
        Map<String, Integer> found = new TreeMap<String, Integer>();
        File src = librarySource();
        int files = count(src, src, found);
        assertTrue("the library's source, with com.kinetic.ftc: " + files + " files", files > 150);
        assertEquals("The Driver Station can set the wall clock at any moment, so a timeout or a rate limit uses"
                + " KineticCore.monoMs() or System.nanoTime(). Add a file to ALLOWED only for a time that a person reads"
                + " or that matches the robot log.", ALLOWED, found);
    }

    private static int count(File root, File dir, Map<String, Integer> found) throws IOException {
        int files = 0;
        File[] list = dir.listFiles();
        Arrays.sort(list);
        for (File f : list) {
            if (f.isDirectory()) {
                files += count(root, f, found);
            } else if (f.getName().endsWith(".java")) {
                files++;
                Matcher m = WALL.matcher(Io.readFile(f));
                int n = 0;
                while (m.find()) n++;
                if (n > 0) found.put(root.toURI().relativize(f.toURI()).getPath(), n);
            }
        }
        return files;
    }

    /** robot/src/com/kinetic, from the compiled classes (robot/test/out). */
    private static File librarySource() throws Exception {
        File out = new File(WallClockTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        return new File(out.getParentFile().getParentFile(), "src/com/kinetic");
    }
}
