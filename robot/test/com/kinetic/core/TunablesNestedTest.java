package com.kinetic.core;

import com.kinetic.Kinetic;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Nested-object tunables, {@code registerField}, {@code Kinetic.tunableField}, and the source key. */
public class TunablesNestedTest {
    private static final String P = "TunNestedFixture.PARAMS.";

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private Tunables t;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        TunNestedFixture.reset();
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + ": " + msg);
            }
        });
        t = core.tunables();
    }

    private int logsContaining(String fragment) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(fragment)) n++;
        }
        return n;
    }

    private static Field field(Class<?> c, String name) throws NoSuchFieldException {
        return c.getDeclaredField(name);
    }

    @Test
    public void typeOfHasAnObjectCaseForPlainClassesOnly() {
        assertEquals("object", TunableTypes.typeOf(TunNestedFixture.Params.class));
        assertEquals("object", TunableTypes.typeOf(TunNestedFixture.Node.class));
        assertEquals("double", TunableTypes.typeOf(double.class));
        assertEquals("string", TunableTypes.typeOf(String.class));
        assertEquals("enum", TunableTypes.typeOf(TunNestedFixture.Mode.class));
        assertEquals("double[]", TunableTypes.typeOf(double[].class));
        for (Class<?> c : new Class<?>[]{Object.class, Integer.class, Double.class, Boolean.class, Runnable.class,
                TunNestedFixture.Params[].class, List.class, java.util.ArrayList.class, Thread.class, Deprecated.class}) {
            assertNull(c.getName(), TunableTypes.typeOf(c));
        }
        assertEquals(3, Tunables.MAX_OBJECT_DEPTH);
    }

    @Test
    public void walksAParamsObjectAsNestedGroups() {
        t.register(TunNestedFixture.class);
        Map<String, Object> f = t.fieldJson(P + "inPerTick");
        assertNotNull(f);
        assertEquals("TunNestedFixture.PARAMS", f.get("group"));
        assertEquals("inPerTick", f.get("name"));
        assertEquals("double", f.get("type"));
        assertEquals(TunNestedFixture.Params.class.getName(), f.get("className"));
        assertEquals("kinetic", f.get("source"));
        assertEquals("0.5", Json.write(t.get(P + "inPerTick")));
        assertEquals("int", t.fieldJson(P + "lateralTicks").get("type"));
        assertEquals("boolean", t.fieldJson(P + "reversed").get("type"));
        assertEquals("double[]", t.fieldJson(P + "gains").get("type"));
        assertEquals("enum", t.fieldJson(P + "mode").get("type"));
        // level 2 and level 3 groups; level 4 is too deep
        assertEquals("TunNestedFixture.PARAMS.inner", t.fieldJson(P + "inner.kP").get("group"));
        assertEquals("TunNestedFixture.PARAMS.inner.deep", t.fieldJson(P + "inner.deep.kD").get("group"));
        assertNull(t.entry(P + "inner.deep.deeper.tooDeep"));
        // final, private, and static leaves, arrays of objects, JDK classes, and interfaces are skipped
        for (String skipped : new String[]{"fixed", "hidden", "SHARED", "many", "anything", "task"}) {
            assertNull(skipped, t.entry(P + skipped));
        }
        assertNotNull(t.entry("TunNestedFixture.Params.SHARED")); // the class walk of the nested class finds it
        // a final object field is not walked, a null one has nothing to tune, and a JDK-class field is skipped
        assertNull(t.entry("TunNestedFixture.FINAL_PARAMS.inPerTick"));
        assertNull(t.entry("TunNestedFixture.NULL_PARAMS.inPerTick"));
        assertNull(t.entry("TunNestedFixture.platform"));
        // the cycle: HEAD.weight is a field, HEAD.next (a Node inside a Node) is not walked
        assertEquals(1.0, (Double) t.get("TunNestedFixture.HEAD.weight"), 0);
        assertNull(t.entry("TunNestedFixture.HEAD.next.weight"));
        assertNotNull(t.entry("TunNestedFixture.plain"));
        assertNull(t.entry("TunNestedFixture.privateGain"));
        // the manifest carries the nested groups, each with its source on every field
        boolean found = false;
        for (Object g : t.groupsJson()) {
            @SuppressWarnings("unchecked") Map<String, Object> gm = (Map<String, Object>) g;
            if ("TunNestedFixture.PARAMS.inner.deep".equals(gm.get("name"))) {
                found = true;
                assertEquals(TunNestedFixture.Deep.class.getName(), gm.get("className"));
            }
            for (Object fo : (List<?>) gm.get("fields")) {
                assertEquals("kinetic", ((Map<?, ?>) fo).get("source"));
            }
        }
        assertTrue(found);
    }

    @Test
    public void setWritesTheObjectAndAReassignedObjectIsFollowed() {
        t.register(TunNestedFixture.class);
        t.set(P + "inPerTick", 0.75);
        assertEquals(0.75, TunNestedFixture.PARAMS.inPerTick, 0);
        t.set(P + "inner.deep.kD", 0.02);
        assertEquals(0.02, TunNestedFixture.PARAMS.inner.deep.kD, 0);
        t.set(P + "mode", "FAST");
        assertSame(TunNestedFixture.Mode.FAST, TunNestedFixture.PARAMS.mode);
        t.set(P + "gains", Arrays.<Object>asList(3L, 4.5));
        assertArrayEquals(new double[]{3, 4.5}, TunNestedFixture.PARAMS.gains, 0);
        t.pollChanged(); // publish the current values

        // robot code reassigns PARAMS: the next read follows the new object
        TunNestedFixture.Params fresh = new TunNestedFixture.Params();
        fresh.inPerTick = 2.0;
        TunNestedFixture.PARAMS = fresh;
        assertEquals(2.0, (Double) t.get(P + "inPerTick"), 0);
        List<String> changed = t.pollChanged();
        assertNotNull(changed);
        assertTrue(changed.contains(P + "inPerTick"));
        t.set(P + "inPerTick", 2.5);
        assertEquals(2.5, fresh.inPerTick, 0);
        // the default is still the value compiled into the code
        assertEquals(true, t.fieldJson(P + "inPerTick").get("modified"));
        assertEquals("0.5", Json.write(t.entry(P + "inPerTick").defaultValue));
    }

    @Test
    public void aNullObjectReadsAsNullAndRefusesASet() {
        t.register(TunNestedFixture.class);
        TunNestedFixture.PARAMS.inner = null;
        assertNull(t.get(P + "inner.kP"));
        try {
            t.set(P + "inner.kP", 1.0);
            fail("set through a null object");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("the object that holds it is null"));
        }
        TunNestedFixture.PARAMS = null;
        assertNull(t.get(P + "inPerTick"));
        t.overrideCount(); // reading every field through a null object never throws
        t.snapshotText();
        t.pollChanged();
    }

    @Test
    public void savedOverridesApplyToNestedFieldsAtRegistration() throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write(("{\"" + P + "inPerTick\": 0.6, \"" + P + "inner.kP\": 0.3}").getBytes("UTF-8"));
        out.close();
        t.setStorageDir(dir);
        t.register(TunNestedFixture.class);
        assertEquals(0.6, TunNestedFixture.PARAMS.inPerTick, 0);
        assertEquals(0.3, TunNestedFixture.PARAMS.inner.kP, 0);
        assertEquals(true, t.fieldJson(P + "inPerTick").get("saved"));
        assertTrue(t.snapshotText().contains(P + "inPerTick = 0.6"));
    }

    @Test
    public void registerFieldAddsStaticPrivateAndInstanceFieldsWithASource() throws Exception {
        t.registerField("Extra", "gain", field(TunNestedFixture.class, "privateGain"), null, "ftcDashboard");
        Map<String, Object> f = t.fieldJson("Extra.gain");
        assertNotNull(f);
        assertEquals("ftcDashboard", f.get("source"));
        assertEquals("Extra", f.get("group"));
        assertEquals("gain", f.get("name"));
        t.set("Extra.gain", 2.5);
        assertEquals(2.5, TunNestedFixture.privateGain(), 0);

        TunNestedFixture.Gains a = new TunNestedFixture.Gains(), b = new TunNestedFixture.Gains();
        Field kS = field(TunNestedFixture.Gains.class, "kS");
        t.registerField("Left", null, kS, a, "panels");
        t.registerField("Right", null, kS, b, "somethingElse");
        assertEquals("panels", t.fieldJson("Left.kS").get("source"));
        assertEquals("kinetic", t.fieldJson("Right.kS").get("source")); // an unknown source counts as Kinetic
        t.set("Left.kS", 0.07);
        assertEquals(0.07, a.kS, 0);
        assertEquals(0.05, b.kS, 0);
        // a private instance field works; a final one is read-only with a reason
        t.registerField("Left", null, field(TunNestedFixture.Gains.class, "kPrivate"), a, null);
        assertNotNull(t.entry("Left.kPrivate"));
        t.registerField("Left", null, field(TunNestedFixture.Gains.class, "kFixed"), a, null);
        Map<String, Object> fixed = t.fieldJson("Left.kFixed");
        assertEquals(true, fixed.get("readOnly"));
        assertEquals(Tunables.FINAL_FIELD_REASON, fixed.get("readOnlyReason"));
        // empty group and name fall back to the class and the field
        t.registerField("", "", field(TunNestedFixture.class, "plain"), null, null);
        assertNotNull(t.entry("TunNestedFixture.plain"));
    }

    @Test
    public void everyPathDedupesByFieldPlusOwner() throws Exception {
        t.register(TunNestedFixture.class);
        int n = t.size();
        // a static field the class walk found: a second registration under another name is skipped and logged once
        Field plain = field(TunNestedFixture.class, "plain");
        t.registerField("Other", "plain", plain, null, "ftcDashboard");
        t.registerField("Other", "plain", field(TunNestedFixture.class, "plain"), null, "panels");
        assertEquals(n, t.size());
        assertNull(t.entry("Other.plain"));
        assertEquals("kinetic", t.fieldJson("TunNestedFixture.plain").get("source")); // the first keeps its name
        assertEquals(1, logsContaining("is already the tunable TunNestedFixture.plain"));
        // a nested leaf reached again on the same object is the same field
        Field inPerTick = field(TunNestedFixture.Params.class, "inPerTick");
        t.registerField("Drive", null, inPerTick, TunNestedFixture.PARAMS, null);
        assertEquals(n, t.size());
        // the same object field walked again is skipped
        t.registerField("Again", null, field(TunNestedFixture.class, "PARAMS"), null, null);
        assertEquals(n, t.size());
        // a different object of the same class is a different field
        TunNestedFixture.Params other = new TunNestedFixture.Params();
        t.registerField("Drive", null, inPerTick, other, null);
        assertEquals(n + 1, t.size());
        t.registerField("Drive", null, inPerTick, other, null);
        assertEquals(n + 1, t.size());
        // registerField first, then the class walk: the class walk skips the field and keeps the first name
        KineticCore c2 = new KineticCore();
        c2.tunables().registerField("First", "plain", plain, null, null);
        c2.tunables().register(TunNestedFixture.class);
        assertNotNull(c2.tunables().entry("First.plain"));
        assertNull(c2.tunables().entry("TunNestedFixture.plain"));
        // an id taken by another field is not overwritten
        t.registerField("TunNestedFixture", "plain", field(TunNestedFixture.class, "privateGain"), null, null);
        assertEquals("plain", t.entry("TunNestedFixture.plain").field.getName());
        assertEquals(1, logsContaining("TunNestedFixture.plain already names"));
    }

    @Test
    public void aNewObjectUnderTheSameIdTakesOverTheTunable() throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write("{\"Lift.kS\": 0.3, \"Arm.deep.kD\": 0.4}".getBytes("UTF-8"));
        out.close();
        t.setStorageDir(dir);
        // the first OpMode's subsystem
        TunNestedFixture.Gains first = new TunNestedFixture.Gains();
        Field kS = field(TunNestedFixture.Gains.class, "kS");
        t.registerField("Lift", null, kS, first, null);
        assertEquals(0.3, first.kS, 0);
        int n = t.size();
        // the next OpMode builds a new one and registers it again: the tunable follows it and the saved value applies
        TunNestedFixture.Gains second = new TunNestedFixture.Gains();
        t.registerField("Lift", null, kS, second, null);
        assertEquals(n, t.size());
        assertEquals(0.3, second.kS, 0);
        t.set("Lift.kS", 0.09);
        assertEquals(0.09, second.kS, 0);
        assertEquals(0.3, first.kS, 0);
        assertEquals(0, logsContaining("Lift.kS already names"));

        // the same for an object field walked as a nested group
        TunNestedFixture.Inner a = new TunNestedFixture.Inner(), b = new TunNestedFixture.Inner();
        Field deep = field(TunNestedFixture.Inner.class, "deep");
        t.registerField("Arm", null, deep, a, null);
        assertEquals(0.4, a.deep.kD, 0);
        n = t.size();
        t.registerField("Arm", null, deep, b, null);
        assertEquals(n, t.size());
        assertEquals(0.4, b.deep.kD, 0);
        t.set("Arm.deep.kD", 0.5);
        assertEquals(0.5, b.deep.kD, 0);
        assertEquals(0.4, a.deep.kD, 0);
    }

    @Test
    public void anObjectThatWasNullCanBeRegisteredLater() throws Exception {
        t.register(TunNestedFixture.class);
        assertNull(t.entry("TunNestedFixture.NULL_PARAMS.inPerTick"));
        TunNestedFixture.NULL_PARAMS = new TunNestedFixture.Params();
        t.registerField("TunNestedFixture", null, field(TunNestedFixture.class, "NULL_PARAMS"), null, null);
        assertNotNull(t.entry("TunNestedFixture.NULL_PARAMS.inPerTick"));
    }

    @Test
    public void registerFieldWalksAnObjectField() throws Exception {
        TunNestedFixture.Inner holder = new TunNestedFixture.Inner();
        Field deep = field(TunNestedFixture.Inner.class, "deep");
        t.registerField("Arm", "deep", deep, holder, null);
        assertNotNull(t.entry("Arm.deep.kD"));
        assertNotNull(t.entry("Arm.deep.deeper.tooDeep")); // level 2 from this root
        t.set("Arm.deep.kD", 0.5);
        assertEquals(0.5, holder.deep.kD, 0);
        // the static final object field the class walk leaves out can be registered on purpose
        t.registerField("Final", null, field(TunNestedFixture.class, "FINAL_PARAMS"), null, null);
        assertNotNull(t.entry("Final.FINAL_PARAMS.inPerTick"));
    }

    @Test
    public void registerFieldRefusesWithoutThrowingAndLogsOnce() throws Exception {
        Field kS = field(TunNestedFixture.Gains.class, "kS");
        t.registerField("G", null, null, null, null);
        t.registerField("G", null, kS, null, null); // an instance field without its object
        t.registerField("G", null, kS, null, null);
        t.registerField("G", null, kS, "not a Gains", null); // logged once with the line above (same field)
        Field platform = field(TunNestedFixture.class, "platform");
        t.registerField("G", null, platform, null, null);
        t.registerField("G", null, platform, null, null);
        assertEquals(0, t.size());
        assertEquals(1, logsContaining("named no field"));
        assertEquals(1, logsContaining("kS is not static, so it needs the object that holds it"));
        assertEquals(1, logsContaining("platform has a type Kinetic cannot tune yet (java.lang.Object)"));
    }

    @Test
    public void kineticTunableFieldRegistersStaticAndInstanceFields() throws Exception {
        Tunables shared = KineticCore.get().tunables();
        TunNestedFixture.Gains g = new TunNestedFixture.Gains();
        Kinetic.tunableField("NestedApiStatic", field(TunNestedFixture.class, "privateGain"));
        Kinetic.tunableField("NestedApiOwner", g, field(TunNestedFixture.Gains.class, "kS"));
        Map<String, Object> s = shared.fieldJson("NestedApiStatic.privateGain");
        assertNotNull(s);
        assertEquals("kinetic", s.get("source"));
        assertNotNull(shared.fieldJson("NestedApiOwner.kS"));
        shared.set("NestedApiOwner.kS", 0.09);
        assertEquals(0.09, g.kS, 0);
        // never throws: a null field, an instance field without its object, and a null group
        Kinetic.tunableField("NestedApiBad", null);
        Kinetic.tunableField("NestedApiBad", field(TunNestedFixture.Gains.class, "kPrivate"));
        Kinetic.tunableField(null, null, null);
        assertNull(shared.entry("NestedApiBad.kPrivate"));
    }
}
