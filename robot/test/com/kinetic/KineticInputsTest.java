package com.kinetic;

import com.kinetic.core.InputsTestAccess;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Kinetic.inputs (MECH T39): every public field of an inputs object under group/field, @KineticInput role and units in
 * the topic meta, only changed values put, the field list built once per class, unsupported fields skipped with one log
 * line, nothing published in competition mode, and no allocation when nothing changed.
 */
public class KineticInputsTest {
    public enum Mode {
        IDLE, MOVING
    }

    public static class ArmInputs {
        @KineticInput(role = KineticRoles.POSITION, units = "deg")
        public double angle = 12.5;
        @KineticInput(units = "V")
        public float volts = 11.5f;
        public int count = 3;
        public long ticks = 1234567L;
        public short small = 7;
        public byte tiny = -2;
        public boolean atLimit = true;
        public String note = "ready";
        public Mode mode = Mode.MOVING;
        @KineticInput(role = KineticRoles.CURRENT, units = "A")
        public double[] currents = {1.5, 2.5};
        public int[] ids = {4, 9};
        public long[] stamps = {10L, 20L};
        public float[] gains = {0.5f};
        public boolean[] switches = {true, false};
        public String[] labels = {"a", "b"};
        public static double ignoredStatic = 99;
        double notPublic = 5;
    }

    public static class Unsupported {
        public double ok = 1;
        public List<String> list = new ArrayList<String>();
        public char letter = 'x';
        public Double boxed = 2.0;
    }

    public static class Inner {
        public double x = 1;
    }

    public static class Module {
        @KineticInput(role = KineticRoles.VELOCITY, units = "in/s")
        public double velocity = 30;
        public Inner deeper = new Inner();
    }

    public static class DriveInputs {
        public double heading = 0.5;
        public Module left = new Module();
        public Module right = null;
    }

    /** Package-private class with public fields (generated IO code may nest one like this). */
    static class Hidden {
        public double value = 4;
    }

    public static class Empty {
        public static int onlyStatic = 1;
    }

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        InputsTestAccess.clear();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                if (msg != null && msg.startsWith("Kinetic.inputs")) logs.add(level + "|" + msg);
            }
        });
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticCore.get().setLogSink(null);
        InputsTestAccess.clear();
        KineticTestSupport.reset();
    }

    @Test
    public void publishesEveryPublicFieldUnderTheGroup() {
        Kinetic.inputs("Arm", new ArmInputs());
        assertEquals(12.5, (Double) value("Arm/angle"), 0);
        assertEquals(11.5, (Double) value("Arm/volts"), 0);
        assertEquals(3.0, (Double) value("Arm/count"), 0);
        assertEquals(1234567.0, (Double) value("Arm/ticks"), 0);
        assertEquals(7.0, (Double) value("Arm/small"), 0);
        assertEquals(-2.0, (Double) value("Arm/tiny"), 0);
        assertEquals(Boolean.TRUE, value("Arm/atLimit"));
        assertEquals("ready", value("Arm/note"));
        assertEquals("MOVING", value("Arm/mode"));
        assertArrayEquals(new double[]{1.5, 2.5}, (double[]) value("Arm/currents"), 0);
        assertArrayEquals(new double[]{4, 9}, (double[]) value("Arm/ids"), 0);
        assertArrayEquals(new double[]{10, 20}, (double[]) value("Arm/stamps"), 0);
        assertArrayEquals(new double[]{0.5}, (double[]) value("Arm/gains"), 0);
        assertTrue(java.util.Arrays.equals(new boolean[]{true, false}, (boolean[]) value("Arm/switches")));
        assertArrayEquals(new String[]{"a", "b"}, (String[]) value("Arm/labels"));
        assertEquals(Topic.DOUBLE, topic("Arm/count").type());
        assertEquals(Topic.STRING, topic("Arm/mode").type());
        assertEquals(Topic.DOUBLE_ARR, topic("Arm/ids").type());
        assertEquals("value", topic("Arm/angle").kind());
        assertNull("static fields are not published", store().get("Arm/ignoredStatic"));
        assertNull("package-private fields are not published", store().get("Arm/notPublic"));
        assertTrue(logs.toString(), logs.isEmpty());
    }

    @Test
    public void groupWithSlashNullStringsAndBareNames() {
        ArmInputs a = new ArmInputs();
        a.note = null;
        a.mode = null;
        Kinetic.inputs("Arm/", a);
        assertEquals("", value("Arm/note"));
        assertEquals("", value("Arm/mode"));
        assertNull(store().get("Arm//note"));
        Kinetic.inputs(null, new Hidden());
        assertEquals(4.0, (Double) value("value"), 0);
        Kinetic.inputs("Arm", null); // logged once, never throws
        Kinetic.inputs("Arm", null);
        assertEquals(1, logs.size());
    }

    @Test
    public void roleAndUnitsReachTheTopicMeta() {
        Kinetic.inputs("Arm", new ArmInputs());
        assertEquals(KineticRoles.POSITION, meta("Arm/angle", "role"));
        assertEquals("deg", meta("Arm/angle", "units"));
        assertEquals("Arm", meta("Arm/angle", "group"));
        assertEquals("V", meta("Arm/volts", "units"));
        assertNull("no role, no group", meta("Arm/volts", "group"));
        assertNull(meta("Arm/volts", "role"));
        assertEquals(KineticRoles.CURRENT, meta("Arm/currents", "role"));
        assertEquals("A", meta("Arm/currents", "units"));
        assertNull("no annotation, no meta", topic("Arm/count").meta());
    }

    @Test
    public void unchangedValuesAreNotPutAgain() {
        ArmInputs a = new ArmInputs();
        Kinetic.inputs("Arm", a);
        String[] names = {"Arm/angle", "Arm/volts", "Arm/count", "Arm/ticks", "Arm/atLimit", "Arm/note", "Arm/mode",
                "Arm/currents", "Arm/ids", "Arm/switches", "Arm/labels"};
        long[] writes = new long[names.length];
        for (int i = 0; i < names.length; i++) writes[i] = topic(names[i]).writeCount();
        for (int k = 0; k < 5; k++) Kinetic.inputs("Arm", a);
        for (int i = 0; i < names.length; i++) {
            assertEquals(names[i] + " was not written again", writes[i], topic(names[i]).writeCount());
        }
        a.angle = 13;
        a.mode = Mode.IDLE;
        a.ids[1] = 10;
        Kinetic.inputs("Arm", a);
        assertEquals(writes[0] + 1, topic("Arm/angle").writeCount());
        assertEquals(13.0, (Double) value("Arm/angle"), 0);
        assertEquals(writes[6] + 1, topic("Arm/mode").writeCount());
        assertEquals("IDLE", value("Arm/mode"));
        assertEquals(writes[8] + 1, topic("Arm/ids").writeCount());
        assertArrayEquals(new double[]{4, 10}, (double[]) value("Arm/ids"), 0);
        assertEquals(writes[1], topic("Arm/volts").writeCount());
        assertEquals(writes[5], topic("Arm/note").writeCount());
    }

    @Test
    public void aRemovedTopicIsPublishedAgain() {
        ArmInputs a = new ArmInputs();
        Kinetic.inputs("Arm", a);
        KineticTestSupport.reset();
        Kinetic.inputs("Arm", a);
        assertEquals(12.5, (Double) value("Arm/angle"), 0);
        assertEquals("deg", meta("Arm/angle", "units"));
        assertEquals("ready", value("Arm/note"));
    }

    @Test
    public void theFieldListIsBuiltOncePerClass() {
        ArmInputs a = new ArmInputs();
        for (int i = 0; i < 20; i++) {
            Kinetic.inputs("Arm", a);
            Kinetic.inputs("Wrist", new ArmInputs());
        }
        assertEquals(1, InputsTestAccess.scans());
        assertEquals(12.5, (Double) value("Wrist/angle"), 0);
        assertEquals("Wrist", meta("Wrist/angle", "group"));
        Kinetic.inputs("Other", new Hidden());
        assertEquals(2, InputsTestAccess.scans());
    }

    @Test
    public void unsupportedFieldsAreSkippedWithOneLogLine() {
        for (int i = 0; i < 5; i++) {
            Kinetic.inputs("Odd", new Unsupported());
            Kinetic.inputs("Odd2", new Unsupported());
        }
        assertEquals(1.0, (Double) value("Odd/ok"), 0);
        assertNull(store().get("Odd/list"));
        assertNull(store().get("Odd/letter"));
        assertNull(store().get("Odd/boxed"));
        assertEquals(logs.toString(), 1, logs.size());
        String line = logs.get(0);
        assertTrue(line, line.startsWith("warn|"));
        assertTrue(line, line.contains("Unsupported"));
        assertTrue(line, line.contains("list (List)"));
        assertTrue(line, line.contains("letter (char)"));
        assertTrue(line, line.contains("boxed (Double)"));
        Kinetic.inputs("Nothing", new Empty());
        Kinetic.inputs("Nothing", new Empty());
        assertEquals(logs.toString(), 2, logs.size());
        assertTrue(logs.get(1), logs.get(1).contains("no public fields"));
    }

    @Test
    public void nestedObjectsArePublishedOneLevelDeep() {
        DriveInputs d = new DriveInputs();
        Kinetic.inputs("Drive", d);
        Kinetic.inputs("Drive", d);
        assertEquals(0.5, (Double) value("Drive/heading"), 0);
        assertEquals(30.0, (Double) value("Drive/left/velocity"), 0);
        assertEquals(KineticRoles.VELOCITY, meta("Drive/left/velocity", "role"));
        assertEquals("in/s", meta("Drive/left/velocity", "units"));
        assertEquals("Drive/left", meta("Drive/left/velocity", "group"));
        assertNull("a null nested object publishes nothing", store().get("Drive/right/velocity"));
        assertNull("two levels deep is skipped", store().get("Drive/left/deeper/x"));
        assertEquals(logs.toString(), 1, logs.size());
        assertTrue(logs.get(0), logs.get(0).contains("deeper"));
        d.right = new Module();
        d.right.velocity = 31;
        Kinetic.inputs("Drive", d);
        assertEquals(31.0, (Double) value("Drive/right/velocity"), 0);
    }

    @Test
    public void competitionModePublishesNothing() {
        Kinetic.competitionMode(true);
        Kinetic.inputs("Arm", new ArmInputs());
        Kinetic.inputs("Drive", new DriveInputs());
        Kinetic.inputs("Odd", new Unsupported());
        assertNull(store().get("Arm/angle"));
        assertNull(store().get("Drive/heading"));
        assertNull(store().get("Odd/ok"));
        assertEquals("no reflection in competition mode", 0, InputsTestAccess.scans());
        assertTrue(logs.toString(), logs.isEmpty());
        Kinetic.competitionMode(false);
        Kinetic.inputs("Arm", new ArmInputs());
        assertEquals(12.5, (Double) value("Arm/angle"), 0);
    }

    @Test
    public void unchangedInputsAllocateNothing() {
        final com.sun.management.ThreadMXBean bean = KineticMechanismControlTest.allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final ArmInputs a = new ArmInputs();
        final DriveInputs d = new DriveInputs();
        long used = KineticMechanismControlTest.allocated(bean, new Runnable() {
            @Override
            public void run() {
                Kinetic.inputs("AllocArm", a);
                Kinetic.inputs("AllocDrive", d);
            }
        }, 100000);
        assertTrue("100 000 unchanged calls allocated " + used + " bytes", used < 1024);
    }

    @Test
    public void competitionModeAllocatesNothing() {
        final com.sun.management.ThreadMXBean bean = KineticMechanismControlTest.allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final ArmInputs a = new ArmInputs();
        final int[] n = {0};
        Kinetic.competitionMode(true);
        long used = KineticMechanismControlTest.allocated(bean, new Runnable() {
            @Override
            public void run() {
                a.angle = n[0]++ % 360;
                a.count = n[0];
                Kinetic.inputs("CompArm", a);
            }
        }, 100000);
        assertTrue("100 000 calls in competition mode allocated " + used + " bytes", used < 1024);
        assertNull(store().get("CompArm/angle"));
    }
}
