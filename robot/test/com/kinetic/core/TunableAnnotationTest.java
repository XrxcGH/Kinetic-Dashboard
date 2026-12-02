package com.kinetic.core;

import com.kinetic.KineticTunable;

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

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** @KineticTunable: manifest fields, validation, robot-side enforcement, and the snapshot. */
public class TunableAnnotationTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        TunAnnFixture.reset();
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + ": " + msg);
            }
        });
    }

    private Map<String, Object> field(String id) {
        return core.tunables().fieldJson(id);
    }

    private int logsContaining(String fragment) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(fragment)) n++;
        }
        return n;
    }

    private String error(String id, Object v) {
        try {
            core.tunables().set(id, v);
            return null;
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void manifestFields() {
        core.tunables().register(TunAnnFixture.class);
        Map<String, Object> kp = field("TunAnnFixture.KP");
        assertEquals("Flywheel kP", kp.get("label"));
        assertEquals("power per tps", kp.get("units"));
        assertEquals(0.0, kp.get("min"));
        assertEquals(2.0, kp.get("max"));
        assertEquals(0.001, kp.get("step"));
        assertEquals("Proportional gain.", kp.get("description"));
        assertEquals("gain", kp.get("role"));
        assertEquals(true, kp.get("declared"));
        assertEquals(true, kp.get("whileRunning"));
        Map<String, Object> wheel = field("TunAnnFixture.WHEEL");
        assertEquals(false, wheel.get("whileRunning"));
        assertNull(wheel.get("min"));
        assertNull(wheel.get("label"));
        assertEquals(0.0, field("TunAnnFixture.COUNT").get("min"));
        assertTrue(field("TunAnnFixture.COUNT").get("min") instanceof Double);
        // an unannotated field has none of the new keys (wire unchanged)
        Map<String, Object> plain = field("TunAnnFixture.PLAIN");
        for (String k : new String[]{"label", "units", "min", "max", "step", "description", "role", "declared",
                "whileRunning"}) {
            assertFalse(k, plain.containsKey(k));
        }
        // excluded field and class
        assertNull(field("TunAnnFixture.HIDDEN"));
        assertNull(field("TunAnnFixture.Secret.S"));
        assertNotNull(field("TunAnnFixture.Inner.LIMIT"));
        // group label and description from the class annotation
        List<Object> groups = core.tunables().groupsJson();
        Map<String, Object> top = (Map<String, Object>) groups.get(0);
        assertEquals("TunAnnFixture", top.get("name"));
        assertEquals("Shooter constants", top.get("label"));
        assertEquals("Flywheel settings.", top.get("description"));
        for (Object g : groups) {
            assertFalse("TunAnnFixture.Secret".equals(((Map<String, Object>) g).get("name")));
            if ("TunAnnFixture.Inner".equals(((Map<String, Object>) g).get("name"))) {
                assertFalse(((Map<String, Object>) g).containsKey("label"));
            }
        }
        // manifest extras
        Map<String, Object> man = core.tunables().manifestJson();
        assertEquals("kinetic-tuning/1", man.get("protocol"));
        assertEquals(0, man.get("overrides"));
        assertEquals("", man.get("snapshot"));
        assertNotNull(man.get("groups"));
    }

    @Test
    public void invalidAnnotationsAreUndeclaredAndLoggedOnce() {
        core.tunables().register(TunAnnFixture.class);
        for (String id : new String[]{"BAD_RANGE", "OUTSIDE", "BAD_STEP", "NOT_NUMBER"}) {
            Map<String, Object> f = field("TunAnnFixture." + id);
            assertNotNull(id, f);
            assertEquals(id, false, f.get("declared"));
            assertNull(id, f.get("min"));
            assertNull(id, f.get("max"));
            assertEquals(id, 1, logsContaining("TunAnnFixture." + id + ":"));
        }
        assertEquals(1, logsContaining("TunAnnFixture.OUTSIDE: the code value 3 is outside 0..2; its range is ignored"));
        assertEquals(1, logsContaining("min 5 is greater than max 1"));
        assertEquals(1, logsContaining("step must be a finite number of 0 or more, not -1"));
        assertEquals(1, logsContaining("a range applies only to number fields"));
        // no range: anything goes
        assertNull(error("TunAnnFixture.OUTSIDE", 50));
        assertEquals(50.0, TunAnnFixture.OUTSIDE, 0);
    }

    @Test
    public void outOfRangeIsRefused() {
        core.tunables().register(TunAnnFixture.class);
        assertEquals("TunAnnFixture.KP must be between 0 and 2, not 3", error("TunAnnFixture.KP", 3));
        assertEquals("TunAnnFixture.KP must be between 0 and 2, not -0.1", error("TunAnnFixture.KP", -0.1));
        assertEquals(0.1, TunAnnFixture.KP, 0);
        assertNull(error("TunAnnFixture.KP", 2));
        assertEquals(2.0, TunAnnFixture.KP, 0);
        assertEquals("Every value of TunAnnFixture.TABLE must be between 0 and 100, not 101",
                error("TunAnnFixture.TABLE", Arrays.<Object>asList(5L, 101L)));
        assertEquals(10, TunAnnFixture.TABLE[0]);
        assertEquals("TunAnnFixture.COUNT must be at least 0, not -1", error("TunAnnFixture.COUNT", -1));
        assertEquals("TunAnnFixture.Inner.LIMIT must be at most 10, not 11", error("TunAnnFixture.Inner.LIMIT", 11));
        assertTrue(error("TunAnnFixture.KP", Double.NaN).contains("finite"));
    }

    @Test
    public void whileRunningFalseIsRefusedWhileRunning() throws Exception {
        core.tunables().setStorageDir(tmp.newFolder("s"));
        core.tunables().register(TunAnnFixture.class);
        core.setOpModeState("Teleop", "INIT");
        assertNull("INIT is allowed", error("TunAnnFixture.WHEEL", 4.1));
        core.setOpModeState("Teleop", "RUNNING");
        assertEquals("TunAnnFixture.WHEEL can change only while no OpMode is running", error("TunAnnFixture.WHEEL", 4.2));
        assertEquals(4.1, TunAnnFixture.WHEEL, 0);
        assertNull("other fields are fine", error("TunAnnFixture.KP", 0.2));
        try {
            core.tunables().save(Collections.singletonList("TunAnnFixture.WHEEL"));
            fail("save refused");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("only while no OpMode is running"));
        }
        try {
            core.tunables().revert(Collections.singletonList("TunAnnFixture.WHEEL"));
            fail("revert refused");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("only while no OpMode is running"));
        }
        // save all / revert all skip the locked field
        List<String> saved = core.tunables().save(null);
        assertTrue(saved.contains("TunAnnFixture.KP"));
        assertFalse(saved.contains("TunAnnFixture.WHEEL"));
        core.tunables().revert(null);
        assertEquals(4.1, TunAnnFixture.WHEEL, 0);
        assertEquals(0.1, TunAnnFixture.KP, 0);
        core.setOpModeState("Teleop", "STOPPED");
        assertNull("STOPPED is allowed", error("TunAnnFixture.WHEEL", 4.3));
    }

    @Test
    public void savedValueOutsideRangeIsIgnored() throws Exception {
        File dir = tmp.newFolder("saved");
        FileOutputStream fo = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        fo.write("{\"TunAnnFixture.KP\": 5, \"TunAnnFixture.Inner.LIMIT\": 7, \"TunAnnFixture.HIDDEN\": 9}".getBytes("UTF-8"));
        fo.close();
        core.tunables().setStorageDir(dir);
        core.tunables().register(TunAnnFixture.class);
        assertEquals(0.1, TunAnnFixture.KP, 0);
        assertEquals(7.0, TunAnnFixture.Inner.LIMIT, 0);
        assertEquals("excluded: not applied", 1.0, TunAnnFixture.HIDDEN, 0);
        assertEquals(1, logsContaining("warn: Saved value for TunAnnFixture.KP ignored: TunAnnFixture.KP must be between 0 and 2"));
    }

    @Test
    public void snapshotListsOverrides() throws Exception {
        core.tunables().setStorageDir(tmp.newFolder("snap"));
        core.tunables().register(TunAnnFixture.class);
        core.tunables().set("TunAnnFixture.KP", 0.14);
        core.tunables().save(Collections.singletonList("TunAnnFixture.KP"));
        core.tunables().set("TunAnnFixture.PLAIN", 2);
        assertEquals(2, core.tunables().overrideCount());
        String snap = core.tunables().snapshotText();
        assertTrue(snap, snap.startsWith("# Kinetic tuning snapshot"));
        assertTrue(snap, snap.contains("TunAnnFixture.KP = 0.14   (code 0.1, saved on the robot)\n"));
        assertTrue(snap, snap.contains("TunAnnFixture.PLAIN = 2   (code 1)\n"));
        Map<String, Object> man = core.tunables().manifestJson();
        assertEquals(2, man.get("overrides"));
        assertEquals(snap, man.get("snapshot"));
    }

    @Test
    public void tunablesMessageCarriesTheManifest() throws Exception {
        core.tunables().register(TunAnnFixture.class);
        core.start(0, tmp.newFolder("http"));
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL("http://localhost:" + core.port()
                    + "/api/tunables").openConnection();
            java.io.InputStream in = c.getInputStream();
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close();
            Map<String, Object> m = Json.parseObject(new String(bo.toByteArray(), "UTF-8"));
            assertEquals("kinetic-tuning/1", m.get("protocol"));
            assertEquals(0L, m.get("overrides"));
            assertTrue(Json.write(m.get("groups")).contains("\"declared\":true"));
        } finally {
            core.stop();
        }
    }

    /** Explicit infinite bounds: open ends, like an omitted min or max. */
    public static class InfiniteBounds {
        @KineticTunable(min = Double.NEGATIVE_INFINITY, max = 10)
        public static double LOW_OPEN = 5;
        @KineticTunable(min = 0, max = Double.POSITIVE_INFINITY)
        public static double HIGH_OPEN = 5;
    }

    @Test
    public void infiniteAnnotationBoundUsesOneSidedText() {
        // checkRange keys on finiteness: an infinite bound is open, so the rule is one-sided
        InfiniteBounds.LOW_OPEN = 5;
        InfiniteBounds.HIGH_OPEN = 5;
        core.tunables().register(InfiniteBounds.class);
        assertEquals("TunableAnnotationTest.InfiniteBounds.LOW_OPEN must be at most 10, not 11",
                error("TunableAnnotationTest.InfiniteBounds.LOW_OPEN", 11));
        assertEquals("TunableAnnotationTest.InfiniteBounds.HIGH_OPEN must be at least 0, not -1",
                error("TunableAnnotationTest.InfiniteBounds.HIGH_OPEN", -1));
    }
}
