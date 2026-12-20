package com.kinetic;

import com.kinetic.core.AssetProvider;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.reflect.Field;
import java.lang.management.ThreadMXBean;
import java.net.URISyntaxException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** KineticRobot: POIs from robot3d.json (the storage copy or the APK asset), parsed once and tolerant of bad values. */
public class KineticRobotTest {
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final double EPS = 0;

    private final List<String[]> logs = Collections.synchronizedList(new ArrayList<String[]>());
    private File tmp;

    @Before
    public void setUp() throws IOException {
        KineticTestSupport.reset();
        tmp = Files.createTempDirectory("kinetic-robot3d").toFile();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(new String[]{level, src, msg});
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        KineticRobot.useCoreSources();
        deleteTree(tmp);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    /** robot/test/fixtures/robot3d, found from the compiled classes (robot/test/out) or the working directory. */
    static File fixtureDir() {
        try {
            File out = new File(KineticRobotTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            File f = new File(out.getParentFile(), "fixtures/robot3d");
            if (f.isDirectory()) return f;
        } catch (URISyntaxException | RuntimeException ignored) {
            // fall through
        }
        String[] tries = {"robot/test/fixtures/robot3d", "test/fixtures/robot3d", "fixtures/robot3d"};
        for (String t : tries) {
            File f = new File(t);
            if (f.isDirectory()) return f;
        }
        throw new IllegalStateException("robot/test/fixtures/robot3d not found");
    }

    private static byte[] fixtureBytes() throws IOException {
        return Files.readAllBytes(new File(fixtureDir(), "robot3d.json").toPath());
    }

    private static String fixtureText() throws IOException {
        return new String(fixtureBytes(), UTF8);
    }

    /** An asset provider that has only kinetic/robot/robot3d.json (null bytes = no asset). */
    private static AssetProvider assets(final byte[] robot3d) {
        return new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return robot3d != null && KineticRobot.ASSET_PATH.equals(path) ? robot3d.clone() : null;
            }
        };
    }

    /** Writes &lt;tmp&gt;/robot/robot3d.json and returns it. */
    private File writeStorage(String text) throws IOException {
        File dir = new File(tmp, KineticRobot.STORAGE_SUBDIR);
        assertTrue(dir.isDirectory() || dir.mkdirs());
        File f = new File(dir, KineticRobot.FILE_NAME);
        FileOutputStream fo = new FileOutputStream(f);
        try {
            fo.write(text.getBytes(UTF8));
        } finally {
            fo.close();
        }
        return f;
    }

    private static void deleteTree(File f) {
        if (f == null) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    /** Kinetic log lines about robot3d.json since the test began. */
    private List<String> robotLogs() {
        List<String> out = new ArrayList<String>();
        synchronized (logs) {
            for (String[] l : logs) if ("kinetic".equals(l[1]) && l[2].contains("robot3d")) out.add(l[2]);
        }
        return out;
    }

    /** A one-POI file with this format and these extra POI members (JSON text without braces). */
    private static String onePoi(String format, String poiMembers) {
        return "{\n  \"format\": \"" + format + "\",\n  \"pois\": [\n    {\"id\": \"camera\", \"name\": \"Camera\", "
                + "\"type\": \"camera\", \"xIn\": 1, \"yIn\": 2, \"zIn\": 3" + poiMembers + "}\n  ]\n}\n";
    }

    // ------------------------------------------------------------------------------------------------ the fixture

    @Test
    public void readsTheFixturePoisFromTheAsset() throws IOException {
        KineticRobot.useSources(null, assets(fixtureBytes()), 0);
        List<KineticRobot.Poi> all = KineticRobot.pois();
        assertEquals(4, all.size());
        assertEquals("Camera", all.get(0).name);
        assertEquals("Intake", all.get(1).name);
        assertEquals("Shooter exit", all.get(2).name);
        assertEquals("Center of mass", all.get(3).name);

        KineticRobot.Poi cam = KineticRobot.poi("Camera");
        assertNotNull(cam);
        assertEquals("camera", cam.id);
        assertEquals(KineticRobot.Poi.CAMERA, cam.type);
        assertEquals(6.5, cam.xIn, EPS);
        assertEquals(-3.25, cam.yIn, EPS);
        assertEquals(9.75, cam.zIn, EPS);
        assertEquals(-12.5, cam.yawDeg, EPS);
        assertEquals(20, cam.pitchDeg, EPS);
        assertEquals(0, cam.rollDeg, EPS);
        assertTrue(cam.hasFov());
        assertEquals(54.5, cam.hfovDeg, EPS); // the Limelight 3A preset
        assertEquals(42, cam.vfovDeg, EPS);

        KineticRobot.Poi shot = KineticRobot.poi("Shooter exit");
        assertEquals(KineticRobot.Poi.SHOOTER_EXIT, shot.type);
        assertEquals(-2.25, shot.xIn, EPS);
        assertEquals(1.5, shot.yIn, EPS);
        assertEquals(13.125, shot.zIn, EPS);
        assertEquals(180, shot.yawDeg, EPS);
        assertEquals(35, shot.pitchDeg, EPS);
        assertFalse(shot.hasFov());
        assertEquals(0, shot.hfovDeg, EPS);
        assertEquals(0, shot.vfovDeg, EPS);

        assertEquals(KineticRobot.Poi.INTAKE, KineticRobot.poi("Intake").type);
        assertEquals(KineticRobot.Poi.CENTER_OF_MASS, KineticRobot.poi("Center of mass").type);
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void readsTheFixtureFromTheStorageFolder() throws IOException {
        writeStorage(fixtureText());
        KineticRobot.useSources(tmp, null, 0);
        assertEquals(4, KineticRobot.pois().size());
        assertEquals(9.0, KineticRobot.poi("Intake").xIn, EPS);
        assertEquals(2.5, KineticRobot.poi("Intake").zIn, EPS);
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void unitsAreAsStoredInchesAndDegrees() {
        KineticRobot.useSources(null, assets(onePoi(KineticRobot.FORMAT,
                ", \"yawDeg\": 90, \"pitchDeg\": -45, \"rollDeg\": 180, \"camera\": {\"hfovDeg\": 70.25, \"vfovDeg\": "
                        + "50.5, \"resolution\": [1280, 960]}").getBytes(UTF8)), 0);
        KineticRobot.Poi p = KineticRobot.poi("Camera");
        assertEquals(1, p.xIn, EPS);
        assertEquals(2, p.yIn, EPS);
        assertEquals(3, p.zIn, EPS);
        assertEquals(90, p.yawDeg, EPS); // degrees, not radians
        assertEquals(-45, p.pitchDeg, EPS);
        assertEquals(180, p.rollDeg, EPS);
        assertEquals(70.25, p.hfovDeg, EPS);
        assertEquals(50.5, p.vfovDeg, EPS);
    }

    @Test
    public void findsByNameIgnoringCaseAndSpacesThenById() throws IOException {
        KineticRobot.useSources(null, assets(fixtureBytes()), 0);
        KineticRobot.Poi exact = KineticRobot.poi("Shooter exit");
        assertSame(exact, KineticRobot.poi("  shooter EXIT "));
        assertSame(exact, KineticRobot.poi("shooter-exit"));
        assertNull(KineticRobot.poi("Shooter"));
        assertNull(KineticRobot.poi(null));
        assertNull(KineticRobot.poi(""));
    }

    @Test
    public void poisIsUnmodifiable() throws IOException {
        KineticRobot.useSources(null, assets(fixtureBytes()), 0);
        List<KineticRobot.Poi> all = KineticRobot.pois();
        try {
            all.clear();
            fail("pois() must be unmodifiable");
        } catch (UnsupportedOperationException expected) {
            // ok
        }
        assertSame(all, KineticRobot.pois());
    }

    // ------------------------------------------------------------------------------------------------ missing and bad

    @Test
    public void aMissingFileIsNormal() {
        KineticRobot.useSources(tmp, assets(null), 0);
        assertNull(KineticRobot.poi("Camera"));
        assertTrue(KineticRobot.pois().isEmpty());
        KineticRobot.reload();
        assertNull(KineticRobot.poi("Camera"));
        assertTrue("a missing file logs nothing", robotLogs().isEmpty());

        KineticRobot.useSources(null, null, 0); // no storage folder and no asset provider
        assertNull(KineticRobot.poi("Camera"));
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void aBadFileLogsOneLineAndNeverThrows() throws IOException {
        writeStorage("{ \"format\": \"kinetic.robot3d/1\", \"pois\": [ ");
        KineticRobot.useSources(tmp, null, 0);
        assertNull(KineticRobot.poi("Camera"));
        assertNull(KineticRobot.poi("Intake"));
        assertTrue(KineticRobot.pois().isEmpty());
        List<String> l = robotLogs();
        assertEquals(l.toString(), 1, l.size());
        assertTrue(l.get(0), l.get(0).contains("not valid JSON"));

        logs.clear();
        writeStorage("[1, 2, 3]");
        KineticRobot.reload();
        assertTrue(KineticRobot.pois().isEmpty());
        assertEquals(1, robotLogs().size());

        logs.clear();
        writeStorage("{\"format\": \"something-else/1\", \"pois\": []}");
        KineticRobot.reload();
        assertTrue(KineticRobot.pois().isEmpty());
        assertEquals(1, robotLogs().size());
    }

    @Test
    public void badValuesTakeDefaultsWithOneLogLine() {
        String text = "{\"format\": \"kinetic.robot3d/1\", \"pois\": [\n"
                + "  {\"id\": \"a\", \"name\": \"A\", \"type\": \"laser\", \"xIn\": \"far\", \"yIn\": 1, \"zIn\": 2,"
                + " \"pitchDeg\": 120},\n"
                + "  42,\n"
                + "  {\"id\": \"b\", \"name\": \"B\", \"type\": \"camera\", \"xIn\": 4, \"yIn\": 5, \"zIn\": 6,"
                + " \"camera\": {\"hfovDeg\": 0, \"vfovDeg\": 30, \"resolution\": [640, 480]}},\n"
                + "  {\"name\": \"C\", \"xIn\": 7, \"yIn\": 8, \"zIn\": 9}\n"
                + "]}\n";
        KineticRobot.useSources(null, assets(text.getBytes(UTF8)), 0);
        List<KineticRobot.Poi> all = KineticRobot.pois();
        assertEquals("the entry that is not an object is left out", 3, all.size());
        KineticRobot.Poi a = KineticRobot.poi("A");
        assertEquals(KineticRobot.Poi.CUSTOM, a.type);
        assertEquals(0, a.xIn, EPS);
        assertEquals(1, a.yIn, EPS);
        assertEquals(0, a.pitchDeg, EPS);
        KineticRobot.Poi b = KineticRobot.poi("B");
        assertEquals(4, b.xIn, EPS);
        assertEquals(54.5, b.hfovDeg, EPS); // a bad field of view takes the Limelight 3A default
        assertEquals(30, b.vfovDeg, EPS);
        KineticRobot.Poi c = KineticRobot.poi("C");
        assertEquals("poi-4", c.id);
        assertEquals(9, c.zIn, EPS);
        List<String> l = robotLogs();
        assertEquals(l.toString(), 1, l.size());
        assertTrue(l.get(0), l.get(0).contains("bad values"));
    }

    @Test
    public void unknownKeysAreIgnored() {
        String text = "{\"format\": \"kinetic.robot3d/1\", \"futureTop\": {\"x\": [1, 2]}, \"name\": \"R\","
                + " \"pois\": [{\"id\": \"camera\", \"name\": \"Camera\", \"type\": \"camera\", \"xIn\": 1, \"yIn\": 2,"
                + " \"zIn\": 3, \"futurePoi\": \"yes\", \"direction\": [1, 0, 0], \"color\": \"#2f80ed\","
                + " \"camera\": {\"hfovDeg\": 60, \"vfovDeg\": 45, \"resolution\": [800, 600], \"futureCam\": true}}],"
                + " \"components\": [{\"name\": \"Turret\", \"kind\": \"rotate\"}]}";
        KineticRobot.useSources(null, assets(text.getBytes(UTF8)), 0);
        KineticRobot.Poi p = KineticRobot.poi("Camera");
        assertNotNull(p);
        assertEquals(3, p.zIn, EPS);
        assertEquals(60, p.hfovDeg, EPS);
        assertTrue("unknown keys log nothing", robotLogs().isEmpty());
    }

    @Test
    public void aByteOrderMarkIsSkipped() throws IOException {
        byte[] body = fixtureBytes();
        byte[] withBom = new byte[body.length + 3];
        withBom[0] = (byte) 0xEF;
        withBom[1] = (byte) 0xBB;
        withBom[2] = (byte) 0xBF;
        System.arraycopy(body, 0, withBom, 3, body.length);
        KineticRobot.useSources(null, assets(withBom), 0);
        assertEquals(4, KineticRobot.pois().size());
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void aNewerMajorFormatIsRefused() {
        KineticRobot.useSources(null, assets(onePoi("kinetic.robot3d/2", "").getBytes(UTF8)), 0);
        assertNull(KineticRobot.poi("Camera"));
        assertTrue(KineticRobot.pois().isEmpty());
        List<String> l = robotLogs();
        assertEquals(l.toString(), 1, l.size());
        assertTrue(l.get(0), l.get(0).contains("format version 2"));
        assertTrue(l.get(0), l.get(0).contains("Update the Kinetic library"));
    }

    // ------------------------------------------------------------------------------------------------ which copy

    @Test
    public void aNewerStorageFileWinsOverTheAssetAndAnOlderOneDoesNot() throws IOException {
        long apkTime = 1700000000000L;
        byte[] apk = fixtureBytes(); // Camera xIn 6.5
        File f = writeStorage(fixtureText().replace("\"xIn\": 6.5", "\"xIn\": 1.75"));

        assertTrue(f.setLastModified(apkTime + 60000));
        KineticRobot.useSources(tmp, assets(apk), apkTime);
        assertEquals("newer storage copy", 1.75, KineticRobot.poi("Camera").xIn, EPS);

        assertTrue(f.setLastModified(apkTime - 60000));
        KineticRobot.useSources(tmp, assets(apk), apkTime);
        assertEquals("older storage copy: the asset wins", 6.5, KineticRobot.poi("Camera").xIn, EPS);

        KineticRobot.useSources(tmp, assets(apk), 0);
        assertEquals("unknown install time: the storage copy wins", 1.75, KineticRobot.poi("Camera").xIn, EPS);

        KineticRobot.useSources(tmp, assets(null), apkTime);
        assertEquals("no asset: the storage copy is used", 1.75, KineticRobot.poi("Camera").xIn, EPS);
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void reloadPicksUpAChange() throws IOException {
        File f = writeStorage(fixtureText());
        KineticRobot.useSources(tmp, null, 0);
        assertEquals(6.5, KineticRobot.poi("Camera").xIn, EPS);

        writeStorage(fixtureText().replace("\"xIn\": 6.5", "\"xIn\": 3.5"));
        assertEquals("cached until reload", 6.5, KineticRobot.poi("Camera").xIn, EPS);
        KineticRobot.reload();
        assertEquals(3.5, KineticRobot.poi("Camera").xIn, EPS);

        assertTrue(f.delete());
        KineticRobot.reload();
        assertNull(KineticRobot.poi("Camera"));
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void readsTheAssetThroughTheCore() throws IOException {
        KineticCore core = KineticCore.get();
        AssetProvider before = core.assets();
        File storage = core.storageDir();
        Assume.assumeTrue("the core's storage folder has its own robot3d.json",
                storage == null || !new File(new File(storage, KineticRobot.STORAGE_SUBDIR), KineticRobot.FILE_NAME).exists());
        try {
            core.setAssets(assets(fixtureBytes()));
            KineticRobot.useCoreSources();
            assertEquals(4, KineticRobot.pois().size());
            assertEquals(20, KineticRobot.poi("Camera").pitchDeg, EPS);
        } finally {
            core.setAssets(before);
            KineticRobot.useCoreSources();
        }
    }

    @Test
    public void aCallBeforeKineticStartsIsNotKept() throws Exception {
        KineticRobot.useSources(null, null, 0); // no storage folder and no asset provider yet
        assertNull(KineticRobot.poi("Camera"));
        assertTrue(KineticRobot.pois().isEmpty());
        // Kinetic starts (the asset provider appears without useSources, which would clear the cache): the next call
        // reads the file, with no reload()
        Field f = KineticRobot.class.getDeclaredField("testAssets");
        f.setAccessible(true);
        f.set(null, assets(fixtureBytes()));
        assertEquals(6.5, KineticRobot.poi("Camera").xIn, EPS);
        assertEquals(4, KineticRobot.pois().size());
        assertTrue(robotLogs().isEmpty());
    }

    @Test
    public void anExplicitNullTypeOrCameraIsABadValue() {
        KineticRobot.useSources(null, assets(onePoi(KineticRobot.FORMAT, ", \"camera\": null")
                .replace("\"type\": \"camera\"", "\"type\": null").getBytes(UTF8)), 0);
        KineticRobot.Poi p = KineticRobot.poi("Camera");
        assertEquals(KineticRobot.Poi.CUSTOM, p.type);
        assertFalse(p.hasFov());
        List<String> l = robotLogs();
        assertEquals(l.toString(), 1, l.size());
        assertTrue(l.get(0), l.get(0).contains("2 bad values"));
    }

    @Test
    public void competitionModeReadsTheSameFile() throws IOException {
        KineticCore core = KineticCore.get();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        try {
            KineticRobot.useSources(null, assets(fixtureBytes()), 0);
            assertEquals(6.5, KineticRobot.poi("Camera").xIn, EPS);
            assertEquals(4, KineticRobot.pois().size());
        } finally {
            core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        }
    }

    @Test
    public void theDemoSidecarParsesTheSameWay() throws IOException {
        File demo = null;
        File root = null;
        File dir = fixtureDir();
        for (int up = 0; up < 6 && dir != null && demo == null; up++) {
            File f = new File(dir, "app/src/assets/robot3d/demo-robot3d.json");
            if (f.isFile()) {
                demo = f;
                root = dir;
            }
            dir = dir.getParentFile();
        }
        Assume.assumeTrue("app/src/assets/robot3d/demo-robot3d.json not found", demo != null);
        // the demo camera's one source is the simulator's DemoConstants.Vision (make-demo-robot.mjs reads it the same way)
        File constants = new File(root, "robot/sim/src/com/kinetic/sim/DemoConstants.java");
        assertTrue(constants + " not found", constants.isFile());
        String vision = new String(Files.readAllBytes(constants.toPath()), UTF8);
        int at = vision.indexOf("public static final class Vision");
        assertTrue("DemoConstants.java has no class Vision", at >= 0);
        vision = vision.substring(at);
        KineticRobot.useSources(null, assets(Files.readAllBytes(demo.toPath())), 0);
        List<KineticRobot.Poi> all = KineticRobot.pois();
        assertEquals(4, all.size());
        KineticRobot.Poi cam = KineticRobot.poi("Camera");
        assertEquals(KineticRobot.Poi.CAMERA, cam.type);
        assertEquals(visionValue(vision, "CAMERA_FORWARD_IN"), cam.xIn, EPS);
        assertEquals(visionValue(vision, "CAMERA_LEFT_IN"), cam.yIn, EPS);
        assertEquals(visionValue(vision, "CAMERA_HEIGHT_IN"), cam.zIn, EPS);
        assertEquals(visionValue(vision, "CAMERA_YAW_DEG"), cam.yawDeg, EPS);
        assertEquals(visionValue(vision, "CAMERA_PITCH_UP_DEG"), cam.pitchDeg, EPS);
        Matcher rolled = Pattern.compile("\\bCAMERA_RESULTS_ROLLED_180 = (true|false);").matcher(vision);
        assertTrue("DemoConstants.Vision has no CAMERA_RESULTS_ROLLED_180", rolled.find());
        assertEquals("true".equals(rolled.group(1)) ? 180 : 0, cam.rollDeg, EPS);
        assertEquals(54.5, cam.hfovDeg, EPS);
        assertEquals(42, cam.vfovDeg, EPS);
        assertEquals(KineticRobot.Poi.INTAKE, KineticRobot.poi("Intake").type);
        assertEquals(25, KineticRobot.poi("Shooter exit").pitchDeg, EPS);
        assertEquals(-0.75, KineticRobot.poi("Center of mass").xIn, EPS);
        assertTrue(robotLogs().isEmpty());
    }

    /** A numeric default from DemoConstants.Vision's source text ("NAME = value;"); fails when it is missing. */
    private static double visionValue(String vision, String name) {
        Matcher m = Pattern.compile("\\b" + name + " = (-?[\\d.]+);").matcher(vision);
        assertTrue("DemoConstants.Vision has no " + name, m.find());
        return Double.parseDouble(m.group(1));
    }

    // ------------------------------------------------------------------------------------------------ cost

    @Test
    public void lookupsAllocateNothingAfterTheFirstCall() throws IOException {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        KineticRobot.useSources(null, assets(fixtureBytes()), 0);
        Runnable r = new Runnable() {
            @Override
            public void run() {
                KineticRobot.poi("Camera");
                KineticRobot.poi(" shooter exit ");
                KineticRobot.poi("center-of-mass");
                KineticRobot.poi("Nothing here");
                KineticRobot.pois();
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
