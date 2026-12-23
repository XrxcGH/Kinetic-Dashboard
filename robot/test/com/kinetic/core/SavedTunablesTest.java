package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Saves and reverts that cannot finish, and the files on the robot after a power loss during a write. */
public class SavedTunablesTest {
    private static final String P = "TunNestedFixture.PARAMS.";
    private static final String PLAIN = "TunNestedFixture.plain";

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private File dir, file;
    private KineticCore core;
    private final List<String> heard = new ArrayList<String>();

    @Before
    public void setUp() throws Exception {
        resetFixtures();
        dir = tmp.newFolder("storage");
        file = new File(dir, Tunables.FILE_NAME);
    }

    @After
    public void tearDown() {
        if (core != null) core.stop();
        resetFixtures();
    }

    private static void resetFixtures() {
        TunNestedFixture.reset();
        TunFixtureB.SPEED = 1150;
        TunFixtureB.KP = 0.02;
    }

    /** A new core (a robot start) with the storage folder and both fixtures registered. */
    private Tunables start() {
        if (core != null) core.stop();
        core = new KineticCore();
        core.addTunableListener(new Tunables.Listener() {
            @Override
            public void onChanged(String id, Object value) {
                heard.add(id + "=" + Json.write(value));
            }
        });
        core.tunables().setStorageDir(dir);
        core.tunables().register(TunFixtureB.class, TunNestedFixture.class);
        return core.tunables();
    }

    private static void write(File f, String text) throws IOException {
        FileOutputStream out = new FileOutputStream(f);
        try {
            out.write(text.getBytes("UTF-8"));
        } finally {
            out.close();
        }
    }

    private Map<String, Object> onDisk() throws IOException {
        return Json.parseObject(Io.readFile(file));
    }

    private static String saveFails(Tunables t, Collection<String> ids) {
        try {
            t.save(ids);
        } catch (IOException e) {
            return e.getMessage();
        }
        fail("the save must fail");
        return null;
    }

    private static String revertFails(Tunables t, Collection<String> ids) {
        try {
            t.revert(ids);
        } catch (IOException e) {
            return e.getMessage();
        }
        fail("the revert must fail");
        return null;
    }

    // ------------------------------------------------------------------------------------------------ save

    @Test
    public void refusedSaveChangesNothing() throws Exception {
        Tunables t = start();
        t.set("TunFixtureB.KP", 0.5);
        String msg = saveFails(t, Arrays.asList("TunFixtureB.KP", "Nope"));
        assertTrue(msg, msg.contains("Nope"));
        assertEquals(false, t.fieldJson("TunFixtureB.KP").get("saved"));
        t.set("TunFixtureB.SPEED", 1500L);
        t.save(Arrays.asList("TunFixtureB.SPEED"));
        assertEquals("{TunFixtureB.SPEED=1500}", onDisk().toString());
    }

    @Test
    public void saveThatCannotWriteChangesNothing() throws Exception {
        Tunables t = start();
        t.set("TunFixtureB.KP", 0.5);
        File blocker = new File(dir, Tunables.FILE_NAME + ".tmp");
        assertTrue(blocker.mkdir()); // the temporary file cannot be opened
        saveFails(t, null);
        assertEquals(false, t.fieldJson("TunFixtureB.KP").get("saved"));
        assertFalse(file.exists());
    }

    @Test
    public void saveAllKeepsTheSavedValueOfAnUnreadableField() throws Exception {
        write(file, "{\"" + P + "inPerTick\": 0.75}");
        Tunables t = start();
        assertEquals(0.75, TunNestedFixture.PARAMS.inPerTick, 0);
        TunNestedFixture.PARAMS = null;
        t.set("TunFixtureB.KP", 0.5);
        assertEquals(Arrays.asList("TunFixtureB.KP"), t.save(null));
        assertEquals(0.75, onDisk().get(P + "inPerTick"));
        assertEquals(0.5, onDisk().get("TunFixtureB.KP"));
        assertEquals("nothing else is written", 2, onDisk().size());
    }

    @Test
    public void namedSaveSavesTheRestAndNamesTheUnreadableField() throws Exception {
        write(file, "{\"" + P + "inPerTick\": 0.75}");
        Tunables t = start();
        TunNestedFixture.PARAMS = null;
        t.set("TunFixtureB.KP", 0.5);
        heard.clear();
        String msg = saveFails(t, Arrays.asList(P + "inPerTick", "TunFixtureB.KP"));
        assertTrue(msg, msg.contains(P + "inPerTick"));
        assertFalse(msg, msg.contains("TunFixtureB.KP"));
        assertEquals(0.75, onDisk().get(P + "inPerTick"));
        assertEquals(0.5, onDisk().get("TunFixtureB.KP"));
        assertEquals(Arrays.asList("TunFixtureB.KP=0.5"), heard);
    }

    @Test
    public void valueThatJsonCannotHoldKeepsTheSavedOne() throws Exception {
        write(file, "{\"TunFixtureB.KP\": 0.5}");
        Tunables t = start();
        TunFixtureB.KP = Double.NaN;
        t.save(null);
        assertEquals(0.5, onDisk().get("TunFixtureB.KP"));
    }

    // ------------------------------------------------------------------------------------------------ revert

    @Test
    public void revertAllRevertsTheRestAndNamesTheFieldsItCouldNot() throws Exception {
        write(file, "{\"" + P + "inPerTick\": 0.75, \"TunFixtureB.KP\": 0.5, \"" + PLAIN + "\": 3}");
        Tunables t = start();
        TunNestedFixture.PARAMS = null;
        heard.clear();
        String msg = revertFails(t, null);
        assertTrue(msg, msg.contains(P + "inPerTick"));
        assertFalse(msg, msg.contains("TunFixtureB.KP"));
        // fields before and after the unreadable ones
        assertEquals(0.02, TunFixtureB.KP, 0);
        assertEquals(1.0, TunNestedFixture.plain, 0);
        assertTrue(heard.toString(), heard.contains("TunFixtureB.KP=0.02"));
        assertTrue(heard.toString(), heard.contains(PLAIN + "=1"));
        assertEquals("{" + P + "inPerTick=0.75}", onDisk().toString());
        assertEquals(true, t.fieldJson(P + "inPerTick").get("saved"));
        assertEquals(false, t.fieldJson("TunFixtureB.KP").get("saved"));
    }

    @Test
    public void revertOfAnUnknownFieldChangesNothing() throws Exception {
        write(file, "{\"TunFixtureB.KP\": 0.5}");
        Tunables t = start();
        String msg = revertFails(t, Arrays.asList("TunFixtureB.KP", "Nope"));
        assertTrue(msg, msg.contains("Nope"));
        assertEquals(0.5, TunFixtureB.KP, 0);
        assertEquals(true, t.fieldJson("TunFixtureB.KP").get("saved"));
    }

    @Test
    public void revertThatCannotWriteStillTellsTheApp() throws Exception {
        write(file, "{\"TunFixtureB.KP\": 0.5}");
        Tunables t = start();
        assertTrue(new File(dir, Tunables.FILE_NAME + ".tmp").mkdir());
        heard.clear();
        revertFails(t, null);
        assertEquals(0.02, TunFixtureB.KP, 0);
        assertEquals(Arrays.asList("TunFixtureB.KP=0.02"), heard);
        assertEquals("still saved in the file, so still saved here", true, t.fieldJson("TunFixtureB.KP").get("saved"));
    }

    // ------------------------------------------------------------------------------------------------ power loss

    @Test
    public void missingFileComesBackFromACompleteTemporaryFile() throws Exception {
        File t = new File(dir, Tunables.FILE_NAME + ".tmp");
        write(t, "{\"TunFixtureB.KP\": 0.5}");
        write(new File(dir, Tunables.FILE_NAME + ".bak"), "{\"TunFixtureB.KP\": 0.25}"); // older
        start();
        assertEquals(0.5, TunFixtureB.KP, 0);
        assertEquals("the next write must not start with the only copy", 0.5, onDisk().get("TunFixtureB.KP"));
        assertFalse(t.exists());
    }

    @Test
    public void damagedFileComesBackFromTheBackup() throws Exception {
        write(file, "");
        write(new File(dir, Tunables.FILE_NAME + ".tmp"), "{\"TunFixtureB.KP\": 0."); // cut off
        write(new File(dir, Tunables.FILE_NAME + ".bak"), "{\"TunFixtureB.KP\": 0.25}");
        start();
        assertEquals(0.25, TunFixtureB.KP, 0);
        assertEquals(0.25, onDisk().get("TunFixtureB.KP"));
    }

    @Test
    public void readableFileWinsAndLeftoversGo() throws Exception {
        write(file, "{\"TunFixtureB.KP\": 0.5}");
        File t = new File(dir, Tunables.FILE_NAME + ".tmp"), b = new File(dir, Tunables.FILE_NAME + ".bak");
        write(t, "{\"TunFixtureB.KP\": 9}");
        write(b, "{\"TunFixtureB.KP\": 8}");
        start();
        assertEquals(0.5, TunFixtureB.KP, 0);
        // otherwise values a person cleared by deleting tunables.json would return
        assertFalse(t.exists());
        assertFalse(b.exists());
    }

    @Test
    public void damagedFileWithoutACopyIsIgnoredAsBefore() throws Exception {
        write(file, "{\"TunFixtureB.KP\": ");
        start();
        assertEquals(0.02, TunFixtureB.KP, 0);
        assertTrue(file.exists());
    }

    @Test
    public void writeLeavesOnlyTheFile() throws Exception {
        Tunables t = start();
        t.set("TunFixtureB.KP", 0.5);
        t.save(null);
        t.set("TunFixtureB.KP", 0.75);
        t.save(null);
        assertEquals(0.75, onDisk().get("TunFixtureB.KP"));
        assertArrayEquals(new String[]{Tunables.FILE_NAME}, dir.list());
    }

    @Test
    public void portSettingsComeBackFromACompleteTemporaryFile() throws Exception {
        write(new File(dir, ServerConfig.FILE_NAME + ".tmp"),
                "{\"port\": 5900, \"fallbackPort\": 5901, \"nextFtc\": \"keep\"}");
        assertEquals(5900, ServerConfig.read(dir, null).port);
        assertTrue(new File(dir, ServerConfig.FILE_NAME).isFile());
    }

    @Test
    public void layoutComesBackFromACompleteTemporaryFile() throws Exception {
        write(new File(dir, KineticCore.LAYOUT_FILE + ".tmp"), "{\"v\":1}");
        core = new KineticCore();
        core.start(0, dir);
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL("http://127.0.0.1:" + core.port()
                + "/api/layout").openConnection();
        assertEquals(200, c.getResponseCode());
        assertEquals("{\"v\":1}", new String(Io.readAll(c.getInputStream()), "UTF-8"));
        assertNull(c.getErrorStream());
    }
}
