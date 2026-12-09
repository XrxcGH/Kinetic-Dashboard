package com.kinetic.core;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class TunablesTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @SuppressWarnings("unchecked")
    private static Map<String, Object> field(List<Object> groups, String id) {
        for (Object g : groups) {
            for (Object f : (List<Object>) ((Map<String, Object>) g).get("fields")) {
                Map<String, Object> m = (Map<String, Object>) f;
                if (id.equals(m.get("id"))) return m;
            }
        }
        return null;
    }

    @Test
    @SuppressWarnings("unchecked")
    public void discoversTypesGroupsAndReadOnly() {
        KineticCore core = new KineticCore();
        core.tunables().register(TunFixtureA.class);
        Object parsed = Json.parse(Json.write(core.tunables().groupsJson()));
        List<Object> groups = (List<Object>) parsed;
        List<String> names = new java.util.ArrayList<String>();
        for (Object g : groups) names.add((String) ((Map<String, Object>) g).get("name"));
        assertEquals(Arrays.asList("TunFixtureA", "TunFixtureA.Inner", "TunFixtureA.Inner.Deeper"), names);

        String[][] expect = {{"D", "double"}, {"F", "float"}, {"I", "int"}, {"L", "long"}, {"S", "short"},
                {"B", "byte"}, {"BOOL", "boolean"}, {"C", "char"}, {"STR", "string"}, {"MODE", "enum"},
                {"DA", "double[]"}, {"FA", "float[]"}, {"IA", "int[]"}, {"LA", "long[]"}, {"BA", "boolean[]"},
                {"SA", "string[]"}, {"TABLE", "double[][]"}, {"IT", "int[][]"}};
        for (String[] e : expect) {
            Map<String, Object> f = field(groups, "TunFixtureA." + e[0]);
            assertNotNull(e[0], f);
            assertEquals(e[0], e[1], f.get("type"));
            assertNull(e[0], f.get("readOnly"));
            assertEquals(false, f.get("modified"));
            assertEquals(false, f.get("saved"));
            assertEquals("TunFixtureA", f.get("group"));
            assertEquals(TunFixtureA.class.getName(), f.get("className"));
        }
        assertEquals(Arrays.asList("A", "B", "C"), field(groups, "TunFixtureA.MODE").get("enumValues"));
        assertTrue(field(groups, "TunFixtureA.TABLE").get("value") instanceof List);
        // static final primitives/Strings/enums are read-only; private, instance, and unsupported fields are skipped
        for (String ro : new String[]{"CONST", "NAME", "FINAL_MODE"}) {
            Map<String, Object> f = field(groups, "TunFixtureA." + ro);
            assertEquals(ro, true, f.get("readOnly"));
            assertTrue(((String) f.get("readOnlyReason")).startsWith("static final"));
        }
        assertTrue(((String) field(groups, "TunFixtureA.CONST").get("readOnlyReason")).contains("javac"));
        assertNull(field(groups, "TunFixtureA.hidden"));
        assertNull(field(groups, "TunFixtureA.instance"));
        assertNull(field(groups, "TunFixtureA.unsupported"));
        assertNull(field(groups, "TunFixtureA.Mode.A")); // enum constants are not tunables
        assertNotNull(field(groups, "TunFixtureA.Inner.X"));
        assertEquals("TunFixtureA.Inner.Deeper", field(groups, "TunFixtureA.Inner.Deeper.Y").get("group"));
    }

    @Test
    public void setsEveryTypeWithConversion() {
        KineticCore core = new KineticCore();
        Tunables t = core.tunables();
        t.register(TunFixtureA.class);
        t.set("TunFixtureA.D", 2.25);
        assertEquals(2.25, TunFixtureA.D, 0);
        t.set("TunFixtureA.D", 3L); // integers are fine for doubles
        assertEquals(3.0, TunFixtureA.D, 0);
        t.set("TunFixtureA.F", 0.5);
        assertEquals(0.5f, TunFixtureA.F, 0);
        t.set("TunFixtureA.I", 42L);
        assertEquals(42, TunFixtureA.I);
        t.set("TunFixtureA.I", 43.0); // integral double accepted
        assertEquals(43, TunFixtureA.I);
        expectError(t, "TunFixtureA.I", 1.5, "whole number");
        expectError(t, "TunFixtureA.I", 1e12, "between");
        expectError(t, "TunFixtureA.B", 300L, "between");
        expectError(t, "TunFixtureA.I", "7", "needs a number");
        t.set("TunFixtureA.L", 9007199254740993L);
        assertEquals(9007199254740993L, TunFixtureA.L);
        t.set("TunFixtureA.S", -5L);
        assertEquals(-5, TunFixtureA.S);
        t.set("TunFixtureA.BOOL", false);
        assertFalse(TunFixtureA.BOOL);
        expectError(t, "TunFixtureA.BOOL", 1L, "true or false");
        t.set("TunFixtureA.C", "z");
        assertEquals('z', TunFixtureA.C);
        expectError(t, "TunFixtureA.C", "zz", "single character");
        t.set("TunFixtureA.STR", "héllo");
        assertEquals("héllo", TunFixtureA.STR);
        t.set("TunFixtureA.MODE", "C");
        assertSame(TunFixtureA.Mode.C, TunFixtureA.MODE);
        expectError(t, "TunFixtureA.MODE", "D", "one of A, B, or C");
        // non-final arrays are replaced (any length)
        double[] before = TunFixtureA.DA;
        t.set("TunFixtureA.DA", Arrays.<Object>asList(1L, 2.5, 3L));
        assertArrayEquals(new double[]{1, 2.5, 3}, TunFixtureA.DA, 0);
        assertFalse(before == TunFixtureA.DA);
        t.set("TunFixtureA.SA", Arrays.<Object>asList("x", "y"));
        assertArrayEquals(new String[]{"x", "y"}, TunFixtureA.SA);
        t.set("TunFixtureA.IT", Arrays.<Object>asList(Arrays.<Object>asList(5L, 6L, 7L)));
        assertArrayEquals(new int[]{5, 6, 7}, TunFixtureA.IT[0]);
        // final arrays are edited in place when the shape matches
        double[][] table = TunFixtureA.TABLE;
        double[] row0 = table[0];
        t.set("TunFixtureA.TABLE", Arrays.<Object>asList(Arrays.<Object>asList(31L, 1160L), Arrays.<Object>asList(40.5, 1210L)));
        assertSame(table, TunFixtureA.TABLE);
        assertSame(row0, TunFixtureA.TABLE[0]);
        assertArrayEquals(new double[]{31, 1160}, TunFixtureA.TABLE[0], 0);
        assertArrayEquals(new double[]{40.5, 1210}, TunFixtureA.TABLE[1], 0);
        expectError(t, "TunFixtureA.TABLE", Arrays.<Object>asList(Arrays.<Object>asList(1L, 2L)), "length");
        expectError(t, "TunFixtureA.TABLE", Arrays.<Object>asList(Arrays.<Object>asList(1L), Arrays.<Object>asList(1L, 2L)),
                "different length");
        assertArrayEquals(new double[]{31, 1160}, TunFixtureA.TABLE[0], 0); // unchanged after a rejected shape
        // read-only fields reject changes
        expectError(t, "TunFixtureA.CONST", 8L, "read-only");
        expectError(t, "TunFixtureA.FINAL_MODE", "A", "read-only");
        expectError(t, "TunFixtureA.NOPE", 1L, "Unknown tunable");

        Map<String, Object> f = t.fieldJson("TunFixtureA.TABLE");
        assertEquals(true, f.get("modified"));
        assertEquals("[[24,1000],[36,1150]]", Json.write(f.get("defaultValue")));
    }

    private static void expectError(Tunables t, String id, Object v, String fragment) {
        try {
            t.set(id, v);
            fail("expected an error for " + id + " = " + v);
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains(fragment));
        }
    }

    @Test
    public void saveLoadAndRevert() throws Exception {
        File dir = tmp.newFolder("storage");
        KineticCore core = new KineticCore();
        final List<String> heard = new java.util.ArrayList<String>();
        core.addTunableListener(new Tunables.Listener() {
            @Override
            public void onChanged(String id, Object value) {
                heard.add(id + "=" + Json.write(value));
            }
        });
        Tunables t = core.tunables();
        t.setStorageDir(dir);
        t.register(TunFixtureB.class);
        t.set("TunFixtureB.SPEED", 1500L);
        t.set("TunFixtureB.KP", 0.05);
        t.set("TunFixtureB.TABLE", Arrays.<Object>asList(Arrays.<Object>asList(1L, 9L)));
        assertTrue(heard.contains("TunFixtureB.SPEED=1500"));
        List<String> saved = t.save(null); // every modified field
        assertEquals(3, saved.size());
        Map<String, Object> file = Json.parseObject(Tunables.readFile(new File(dir, Tunables.FILE_NAME)));
        assertEquals(1500L, file.get("TunFixtureB.SPEED"));
        assertEquals(0.05, file.get("TunFixtureB.KP"));
        assertEquals(true, t.fieldJson("TunFixtureB.SPEED").get("saved"));
        assertEquals(3, t.savedActiveCount());

        // revert one: back to the compiled default and forgotten in the file
        t.revert(Collections.singletonList("TunFixtureB.KP"));
        assertEquals(0.02, TunFixtureB.KP, 0);
        assertFalse(Json.parseObject(Tunables.readFile(new File(dir, Tunables.FILE_NAME))).containsKey("TunFixtureB.KP"));
        assertEquals(false, t.fieldJson("TunFixtureB.KP").get("saved"));

        // "restart": put compiled defaults back, register again in a new core -> saved overrides are applied
        TunFixtureB.SPEED = 1150;
        TunFixtureB.TABLE[0][0] = 24;
        TunFixtureB.TABLE[0][1] = 1000;
        KineticCore core2 = new KineticCore();
        core2.tunables().setStorageDir(dir);
        core2.tunables().register(TunFixtureB.class);
        assertEquals(1500, TunFixtureB.SPEED);
        assertArrayEquals(new double[]{1, 9}, TunFixtureB.TABLE[0], 0);
        Map<String, Object> f = core2.tunables().fieldJson("TunFixtureB.SPEED");
        assertEquals(1150L, Json.parse(Json.write(f.get("defaultValue"))));
        assertEquals(true, f.get("saved"));
        assertEquals(true, f.get("modified"));

        // revert all
        core2.tunables().revert(null);
        assertEquals(1150, TunFixtureB.SPEED);
        assertArrayEquals(new double[]{24, 1000}, TunFixtureB.TABLE[0], 0);
        assertTrue(Json.parseObject(Tunables.readFile(new File(dir, Tunables.FILE_NAME))).isEmpty());
        assertEquals(0, core2.tunables().savedActiveCount());
    }

    @Test
    public void overridesApplyToClassesRegisteredBeforeStart() throws Exception {
        File dir = tmp.newFolder("early");
        FileOutputStream fo = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        fo.write("{\"TunFixtureC.GAIN\": 7.5, \"TunFixtureC.MODE\": \"FAST\", \"TunFixtureC.LIMIT\": 99, \"Other.X\": 1}"
                .getBytes("UTF-8"));
        fo.close();
        KineticCore core = new KineticCore();
        core.tunables().register(TunFixtureC.class); // storage unknown yet: nothing applied
        assertEquals(1.0, TunFixtureC.GAIN, 0);
        core.start(0, dir);
        try {
            assertEquals(7.5, TunFixtureC.GAIN, 0);
            assertSame(TunFixtureC.Mode.FAST, TunFixtureC.MODE);
            assertEquals(5, TunFixtureC.LIMIT); // static final: ignored with a warning
            assertEquals(1.0, ((Number) Json.parse(Json.write(core.tunables().fieldJson("TunFixtureC.GAIN")
                    .get("defaultValue")))).doubleValue(), 0);
            assertEquals(2, core.tunables().savedActiveCount());
            // unknown ids stay in the file when saving
            core.tunables().save(null);
            assertTrue(Json.parseObject(Tunables.readFile(new File(dir, Tunables.FILE_NAME))).containsKey("Other.X"));
        } finally {
            core.stop();
        }
    }
}
