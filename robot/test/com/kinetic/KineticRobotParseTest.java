package com.kinetic;

import com.kinetic.core.AssetProvider;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** KineticRobot.parse: robot3d.json text read with no robot, storage folder, or APK asset (QB-G27). */
public class KineticRobotParseTest {
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final double EPS = 0;

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        KineticRobot.useCoreSources();
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static String fixtureText() throws IOException {
        return new String(Files.readAllBytes(new File(KineticRobotTest.fixtureDir(), "robot3d.json").toPath()), UTF8);
    }

    /** app/src/assets/robot3d/demo-robot3d.json, found above the fixture folder; null in a copy without the app. */
    private static File demoFile() {
        File dir = KineticRobotTest.fixtureDir().getAbsoluteFile();
        for (int up = 0; up < 6 && dir != null; up++) {
            File f = new File(dir, "app/src/assets/robot3d/demo-robot3d.json");
            if (f.isFile()) return f;
            dir = dir.getParentFile();
        }
        return null;
    }

    private static String onePoi(String poiMembers) {
        return "{\"format\": \"kinetic.robot3d/1\", \"pois\": [{\"id\": \"camera\", \"name\": \"Camera\","
                + " \"type\": \"camera\"" + poiMembers + "}]}";
    }

    private static void assertRefused(KineticRobot.Parsed p, String errorPart) {
        assertNotNull(p);
        assertFalse(p.toString(), p.ok());
        assertNotNull(p.error());
        assertTrue(p.error(), p.error().contains(errorPart));
        assertTrue(p.pois().isEmpty());
        assertNull(p.poi("Camera"));
        assertEquals(0, p.problemCount());
        assertNull(p.firstProblem());
    }

    private static void assertSamePoi(KineticRobot.Poi want, KineticRobot.Poi got) {
        assertNotNull(want.name, got);
        assertEquals(want.id, got.id);
        assertEquals(want.name, got.name);
        assertEquals(want.type, got.type);
        assertEquals(want.xIn, got.xIn, EPS);
        assertEquals(want.yIn, got.yIn, EPS);
        assertEquals(want.zIn, got.zIn, EPS);
        assertEquals(want.yawDeg, got.yawDeg, EPS);
        assertEquals(want.pitchDeg, got.pitchDeg, EPS);
        assertEquals(want.rollDeg, got.rollDeg, EPS);
        assertEquals(want.hfovDeg, got.hfovDeg, EPS);
        assertEquals(want.vfovDeg, got.vfovDeg, EPS);
    }

    /** The POIs written back with the app's keys (a camera POI keeps its field of view). */
    private static String write(List<KineticRobot.Poi> pois) {
        List<Object> out = new ArrayList<Object>();
        for (KineticRobot.Poi p : pois) {
            Map<String, Object> o = Json.obj("id", p.id, "name", p.name, "type", p.type, "xIn", p.xIn, "yIn", p.yIn,
                    "zIn", p.zIn, "yawDeg", p.yawDeg, "pitchDeg", p.pitchDeg, "rollDeg", p.rollDeg);
            if (p.hasFov()) o.put("camera", Json.obj("hfovDeg", p.hfovDeg, "vfovDeg", p.vfovDeg));
            out.add(o);
        }
        return Json.write(Json.obj("format", KineticRobot.FORMAT, "pois", out));
    }

    // ------------------------------------------------------------------------------------------------ valid

    @Test
    public void parsesAValidFile() throws IOException {
        KineticRobot.Parsed p = KineticRobot.parse(fixtureText());
        assertTrue(p.error(), p.ok());
        assertNull(p.error());
        assertEquals(0, p.problemCount());
        assertNull(p.firstProblem());
        assertEquals(4, p.pois().size());
        KineticRobot.Poi cam = p.poi("Camera");
        assertEquals("camera", cam.id);
        assertEquals(KineticRobot.Poi.CAMERA, cam.type);
        assertEquals(6.5, cam.xIn, EPS);
        assertEquals(-3.25, cam.yIn, EPS);
        assertEquals(9.75, cam.zIn, EPS);
        assertEquals(-12.5, cam.yawDeg, EPS);
        assertEquals(20, cam.pitchDeg, EPS);
        assertEquals(54.5, cam.hfovDeg, EPS);
        assertEquals(42, cam.vfovDeg, EPS);
        assertTrue(cam.hasFov());
        assertFalse(p.poi("Intake").hasFov());
        assertEquals(KineticRobot.Poi.SHOOTER_EXIT, p.poi("Shooter exit").type);
        assertEquals("file order", Arrays.asList("camera", "intake", "shooter-exit", "center-of-mass"),
                Arrays.asList(p.pois().get(0).id, p.pois().get(1).id, p.pois().get(2).id, p.pois().get(3).id));
        assertTrue(p.toString(), p.toString().contains("4 POIs"));
    }

    @Test
    public void looksUpLikeTheRobotRead() throws IOException {
        KineticRobot.Parsed p = KineticRobot.parse(fixtureText());
        assertSame(p.poi("Shooter exit"), p.poi("  shooter EXIT "));
        assertSame(p.poi("Center of mass"), p.poi("center-of-mass"));
        assertNull(p.poi("Nothing here"));
        assertNull(p.poi(null));
    }

    @Test
    public void givesTheSamePoisAsTheRobotRead() throws IOException {
        final byte[] bytes = fixtureText().getBytes(UTF8);
        KineticRobot.useSources(null, new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return KineticRobot.ASSET_PATH.equals(path) ? bytes.clone() : null;
            }
        }, 0);
        List<KineticRobot.Poi> robot = KineticRobot.pois();
        List<KineticRobot.Poi> parsed = KineticRobot.parse(fixtureText()).pois();
        assertEquals(robot.size(), parsed.size());
        for (int i = 0; i < robot.size(); i++) assertSamePoi(robot.get(i), parsed.get(i));
    }

    @Test
    public void aFileWithNoPoisIsValidAndEmpty() {
        KineticRobot.Parsed p = KineticRobot.parse("{\"format\": \"kinetic.robot3d/1\"}");
        assertTrue(p.error(), p.ok());
        assertTrue(p.pois().isEmpty());
        assertEquals(0, p.problemCount());
    }

    @Test
    public void aByteOrderMarkIsSkipped() throws IOException {
        KineticRobot.Parsed p = KineticRobot.parse("\uFEFF" + fixtureText());
        assertTrue(p.error(), p.ok());
        assertEquals(4, p.pois().size());
    }

    // ------------------------------------------------------------------------------------------------ missing fields

    @Test
    public void missingFieldsTakeTheirDefaults() {
        KineticRobot.Parsed p = KineticRobot.parse("{\"format\": \"kinetic.robot3d/1\", \"pois\": ["
                + "{\"xIn\": 1, \"yIn\": 2},"
                + " {\"id\": \"cam\", \"name\": \"Cam\", \"type\": \"camera\", \"xIn\": 0, \"yIn\": 0, \"zIn\": 0,"
                + " \"camera\": {}}]}");
        assertTrue(p.error(), p.ok());
        assertEquals(2, p.pois().size());
        KineticRobot.Poi a = p.pois().get(0);
        assertEquals("a missing id is made from the position", "poi-1", a.id);
        assertEquals("a missing name is the id", "poi-1", a.name);
        assertEquals(KineticRobot.Poi.CUSTOM, a.type);
        assertEquals(1, a.xIn, EPS);
        assertEquals(0, a.zIn, EPS);
        assertEquals(0, a.yawDeg, EPS);
        KineticRobot.Poi cam = p.poi("Cam");
        assertEquals("a camera with no field of view takes the Limelight 3A default", 54.5, cam.hfovDeg, EPS);
        assertEquals(42, cam.vfovDeg, EPS);
        // id, name, and zIn on the first; hfovDeg and vfovDeg on the second (optional angles and type are not counted)
        assertEquals(p.firstProblem(), 5, p.problemCount());
        assertEquals("pois[0].id: missing", p.firstProblem());
    }

    @Test
    public void aMissingFormatIsRefused() {
        assertRefused(KineticRobot.parse("{\"pois\": []}"), "format is not \"kinetic.robot3d/1\"");
    }

    @Test
    public void noTextIsRefused() {
        assertRefused(KineticRobot.parse(null), "no text");
        assertRefused(KineticRobot.parse(""), "not valid JSON");
        assertRefused(KineticRobot.parse("   "), "not valid JSON");
    }

    // ------------------------------------------------------------------------------------------------ wrong types

    @Test
    public void wrongValueTypesTakeTheirDefaults() {
        KineticRobot.Parsed p = KineticRobot.parse("{\"format\": \"kinetic.robot3d/1\", \"pois\": ["
                + "{\"id\": 7, \"name\": [\"A\"], \"type\": \"laser\", \"xIn\": \"far\", \"yIn\": true, \"zIn\": 3,"
                + " \"pitchDeg\": 120, \"camera\": \"yes\"},"
                + " 42,"
                + " {\"id\": \"b\", \"name\": \"B\", \"type\": \"camera\", \"xIn\": 4, \"yIn\": 5, \"zIn\": 6,"
                + " \"camera\": {\"hfovDeg\": 200, \"vfovDeg\": \"wide\"}}]}");
        assertTrue(p.error(), p.ok());
        assertEquals("the entry that is not an object is left out", 2, p.pois().size());
        KineticRobot.Poi a = p.pois().get(0);
        assertEquals("poi-1", a.id);
        assertEquals("poi-1", a.name);
        assertEquals(KineticRobot.Poi.CUSTOM, a.type);
        assertEquals(0, a.xIn, EPS);
        assertEquals(0, a.yIn, EPS);
        assertEquals(3, a.zIn, EPS);
        assertEquals("pitch outside -90 to 90", 0, a.pitchDeg, EPS);
        assertFalse(a.hasFov());
        KineticRobot.Poi b = p.poi("B");
        assertEquals(54.5, b.hfovDeg, EPS);
        assertEquals(42, b.vfovDeg, EPS);
        // id, name, type, xIn, yIn, pitchDeg, camera; the list entry 42; hfovDeg and vfovDeg
        assertEquals(p.firstProblem(), 10, p.problemCount());
        assertEquals("pois[0].id: expected text", p.firstProblem());
        assertTrue(p.toString(), p.toString().contains("10 bad values"));
    }

    @Test
    public void poisThatIsNotAListIsOneBadValue() {
        KineticRobot.Parsed p = KineticRobot.parse("{\"format\": \"kinetic.robot3d/1\", \"pois\": {\"a\": 1}}");
        assertTrue(p.error(), p.ok());
        assertTrue(p.pois().isEmpty());
        assertEquals(1, p.problemCount());
        assertEquals("pois: expected a list", p.firstProblem());
    }

    @Test
    public void textThatIsNotARobot3dFileIsRefused() {
        assertRefused(KineticRobot.parse("{ \"format\": \"kinetic.robot3d/1\", \"pois\": [ "), "not valid JSON");
        assertRefused(KineticRobot.parse("[1, 2, 3]"), "not a JSON object");
        assertRefused(KineticRobot.parse("\"kinetic.robot3d/1\""), "not a JSON object");
        assertRefused(KineticRobot.parse("{\"format\": 1, \"pois\": []}"), "format is not");
        assertRefused(KineticRobot.parse("{\"format\": \"something-else/1\", \"pois\": []}"), "format is not");
        assertRefused(KineticRobot.parse("{\"format\": \"kinetic.robot3d/x\", \"pois\": []}"), "format is not");
    }

    @Test
    public void anotherFormatVersionIsRefused() {
        KineticRobot.Parsed p = KineticRobot.parse(onePoi(", \"xIn\": 1, \"yIn\": 2, \"zIn\": 3")
                .replace("kinetic.robot3d/1", "kinetic.robot3d/2"));
        assertRefused(p, "format version 2");
        assertTrue(p.error(), p.error().contains("Update the Kinetic library."));
        KineticRobot.Parsed older = KineticRobot.parse("{\"format\": \"kinetic.robot3d/0\"}");
        assertRefused(older, "format version 0");
        assertFalse(older.error(), older.error().contains("Update"));
    }

    @Test
    public void textOverTheSizeLimitIsRefused() {
        char[] big = new char[KineticRobot.MAX_BYTES + 1];
        Arrays.fill(big, ' ');
        assertRefused(KineticRobot.parse(new String(big)), "longer than");
    }

    // ------------------------------------------------------------------------------------------------ extra fields

    @Test
    public void extraFieldsAreIgnored() {
        KineticRobot.Parsed p = KineticRobot.parse("{\"format\": \"kinetic.robot3d/1\", \"futureTop\": {\"x\": [1, 2]},"
                + " \"name\": \"R\", \"pois\": [{\"id\": \"camera\", \"name\": \"Camera\", \"type\": \"camera\","
                + " \"xIn\": 1, \"yIn\": 2, \"zIn\": 3, \"futurePoi\": \"yes\", \"component\": \"Turret\","
                + " \"color\": \"#2f80ed\", \"camera\": {\"hfovDeg\": 60, \"vfovDeg\": 45, \"resolution\": [800, 600],"
                + " \"futureCam\": true}}], \"components\": [{\"name\": \"Turret\", \"kind\": \"rotate\"}]}");
        assertTrue(p.error(), p.ok());
        assertEquals(0, p.problemCount());
        KineticRobot.Poi cam = p.poi("Camera");
        assertEquals(3, cam.zIn, EPS);
        assertEquals(60, cam.hfovDeg, EPS);
        assertEquals(45, cam.vfovDeg, EPS);
    }

    // ------------------------------------------------------------------------------------------------ demo robot

    @Test
    public void theDemoRobotRoundTrips() throws IOException {
        File demo = demoFile();
        Assume.assumeTrue("app/src/assets/robot3d/demo-robot3d.json not found", demo != null);
        KineticRobot.Parsed p = KineticRobot.parse(new String(Files.readAllBytes(demo.toPath()), UTF8));
        assertTrue(p.error(), p.ok());
        assertEquals(p.firstProblem(), 0, p.problemCount());
        assertEquals(4, p.pois().size());
        KineticRobot.Poi cam = p.poi("Camera");
        assertEquals(KineticRobot.Poi.CAMERA, cam.type);
        // The demo camera mount comes from the simulator's DemoConstants.Vision (KineticRobotTest checks that link).
        assertEquals(-4, cam.xIn, EPS);
        assertEquals(12, cam.zIn, EPS);
        assertEquals(30, cam.pitchDeg, EPS);
        assertEquals(54.5, cam.hfovDeg, EPS);
        assertEquals(42, cam.vfovDeg, EPS);
        assertEquals(KineticRobot.Poi.INTAKE, p.poi("Intake").type);
        assertEquals(25, p.poi("Shooter exit").pitchDeg, EPS);
        assertEquals(-0.75, p.poi("Center of mass").xIn, EPS);

        KineticRobot.Parsed again = KineticRobot.parse(write(p.pois()));
        assertTrue(again.error(), again.ok());
        assertEquals(0, again.problemCount());
        assertEquals(p.pois().size(), again.pois().size());
        for (int i = 0; i < p.pois().size(); i++) assertSamePoi(p.pois().get(i), again.pois().get(i));
    }

    // ------------------------------------------------------------------------------------------------ contract

    @Test
    public void parseLogsNothingAndLeavesTheRobotCopyAlone() throws IOException {
        final byte[] bytes = fixtureText().getBytes(UTF8);
        KineticRobot.useSources(null, new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return KineticRobot.ASSET_PATH.equals(path) ? bytes.clone() : null;
            }
        }, 0);
        assertEquals(6.5, KineticRobot.poi("Camera").xIn, EPS);
        logs.clear();
        KineticRobot.parse("not json");
        KineticRobot.parse("{\"format\": \"kinetic.robot3d/1\", \"pois\": [42]}");
        KineticRobot.Parsed other = KineticRobot.parse(onePoi(", \"xIn\": 99, \"yIn\": 0, \"zIn\": 0"));
        assertEquals(99, other.poi("Camera").xIn, EPS);
        assertEquals("the robot's own copy is unchanged", 6.5, KineticRobot.poi("Camera").xIn, EPS);
        assertTrue(logs.toString(), logs.isEmpty());
    }

    @Test
    public void parseWorksBeforeKineticStarts() throws IOException {
        KineticRobot.useSources(null, null, 0); // no storage folder and no asset provider: parse needs neither
        KineticRobot.Parsed p = KineticRobot.parse(fixtureText());
        assertTrue(p.error(), p.ok());
        assertNull("the robot read still has no file", KineticRobot.poi("Camera"));
    }

    @Test
    public void thePoiListIsUnmodifiable() throws IOException {
        List<KineticRobot.Poi> all = KineticRobot.parse(fixtureText()).pois();
        try {
            all.clear();
            fail("pois() can be changed");
        } catch (UnsupportedOperationException expected) {
            assertEquals(4, all.size());
        }
    }

    @Test
    public void lookupsAllocateNothing() throws IOException {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        final KineticRobot.Parsed p = KineticRobot.parse(fixtureText());
        Runnable r = new Runnable() {
            @Override
            public void run() {
                p.poi("Camera");
                p.poi(" shooter exit ");
                p.poi("center-of-mass");
                p.poi("Nothing here");
                p.pois();
                p.ok();
                p.error();
            }
        };
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) r.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 10000; i++) r.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("allocated " + used + " bytes over 10000 lookups", used < 1024);
    }
}
