package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.Json;
import com.kinetic.core.Topic;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static com.kinetic.KineticTestSupport.wire;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Wire type and value of every Kinetic.put overload. */
public class KineticValuesTest {
    enum Mode { NEAR, FAR }

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @Test
    public void primitivesBecomeDoubleTopics() {
        Kinetic.put("V/double", 1.5);
        Kinetic.put("V/float", 0.25f);
        Kinetic.put("V/int", 7);
        Kinetic.put("V/long", 9007199254740993L);
        Kinetic.put("V/char", 'A');
        short sh = 3;
        Kinetic.put("V/short", sh);
        for (String n : new String[]{"V/double", "V/float", "V/int", "V/long", "V/char", "V/short"}) {
            assertEquals(n, Topic.DOUBLE, topic(n).type());
            assertEquals(n, "value", topic(n).kind());
            assertTrue(n, value(n) instanceof Double);
        }
        assertEquals(1.5, (Double) value("V/double"), 0);
        assertEquals(0.25, (Double) value("V/float"), 0);
        assertEquals("7", wire("V/int"));
        assertEquals(9007199254740992.0, (Double) value("V/long"), 0); // exact only below 2^53
        assertEquals(65.0, (Double) value("V/char"), 0);
        assertEquals(3.0, (Double) value("V/short"), 0);
        Kinetic.put("V/bool", true);
        assertEquals(Topic.BOOLEAN, topic("V/bool").type());
        assertEquals(Boolean.TRUE, value("V/bool"));
        Kinetic.put("V/str", "hi");
        Kinetic.put("V/nullStr", (String) null);
        assertEquals("hi", value("V/str"));
        assertEquals("", value("V/nullStr"));
        assertEquals(Topic.STRING, topic("V/nullStr").type());
    }

    @Test
    public void nonFiniteNumbersAreJsonNull() {
        Kinetic.put("V/nan", Double.NaN);
        Kinetic.put("V/inf", Double.POSITIVE_INFINITY);
        assertEquals("null", wire("V/nan"));
        assertEquals("null", wire("V/inf"));
        Kinetic.put("V/nan", Double.NaN); // NaN equals NaN: unchanged, no exception
        assertTrue(Double.isNaN((Double) value("V/nan")));
    }

    @Test
    public void enumsAreNames() {
        Kinetic.put("V/enum", Mode.FAR);
        assertEquals(Topic.STRING, topic("V/enum").type());
        assertEquals("FAR", value("V/enum"));
        Kinetic.put("V/enum", (Mode) null);
        assertEquals("", value("V/enum"));
    }

    @Test
    public void arraysOfEveryType() {
        Kinetic.put("A/d", new double[]{1, 2.5});
        Kinetic.put("A/f", new float[]{1.5f});
        Kinetic.put("A/i", new int[]{3, 4});
        Kinetic.put("A/l", new long[]{5L});
        Kinetic.put("A/b", new boolean[]{true, false});
        Kinetic.put("A/s", new String[]{"x", "y"});
        assertEquals(Topic.DOUBLE_ARR, topic("A/d").type());
        assertEquals(Topic.DOUBLE_ARR, topic("A/f").type());
        assertEquals(Topic.DOUBLE_ARR, topic("A/i").type());
        assertEquals(Topic.DOUBLE_ARR, topic("A/l").type());
        assertEquals(Topic.BOOLEAN_ARR, topic("A/b").type());
        assertEquals(Topic.STRING_ARR, topic("A/s").type());
        assertEquals("[1,2.5]", wire("A/d"));
        assertEquals("[1.5]", wire("A/f"));
        assertEquals("[3,4]", wire("A/i"));
        assertEquals("[5]", wire("A/l"));
        assertEquals("[true,false]", wire("A/b"));
        assertEquals("[\"x\",\"y\"]", wire("A/s"));
        // the caller may reuse its array
        double[] mine = {7, 8};
        Kinetic.put("A/d", mine);
        mine[0] = 99;
        assertArrayEquals(new double[]{7, 8}, (double[]) value("A/d"), 0);
        Kinetic.put("A/i", (int[]) null);
        assertEquals("[]", wire("A/i"));
    }

    @Test
    public void listsFollowTheirElements() {
        Kinetic.put("L/nums", Arrays.asList(1, 2.5, 3L));
        assertEquals(Topic.DOUBLE_ARR, topic("L/nums").type());
        assertEquals("[1,2.5,3]", wire("L/nums"));
        Kinetic.put("L/strs", Arrays.asList("a", new StringBuilder("b")));
        assertEquals(Topic.STRING_ARR, topic("L/strs").type());
        assertEquals("[\"a\",\"b\"]", wire("L/strs"));
        Kinetic.put("L/bools", Arrays.asList(true, false));
        assertEquals(Topic.BOOLEAN_ARR, topic("L/bools").type());
        Kinetic.put("L/mixed", Arrays.<Object>asList(1, "a", null, Arrays.asList(2, 3)));
        assertEquals(Topic.JSON, topic("L/mixed").type());
        assertEquals("[1,\"a\",null,[2,3]]", wire("L/mixed"));
        // empty keeps the current array type; a new topic gets double[]
        Kinetic.put("L/strs", Collections.<String>emptyList());
        assertEquals(Topic.STRING_ARR, topic("L/strs").type());
        assertEquals("[]", wire("L/strs"));
        Kinetic.put("L/empty", new ArrayList<Object>());
        assertEquals(Topic.DOUBLE_ARR, topic("L/empty").type());
        // other collections and Object[] follow the same rule
        Kinetic.put("L/set", (Object) new LinkedHashSet<Integer>(Arrays.asList(4, 5)));
        assertEquals("[4,5]", wire("L/set"));
        Kinetic.put("L/boxed", (Object) new Integer[]{6, 7});
        assertEquals(Topic.DOUBLE_ARR, topic("L/boxed").type());
        Kinetic.put("L/objs", (Object) new Object[]{"a", 1});
        assertEquals(Topic.JSON, topic("L/objs").type());
    }

    @Test
    public void mapsAreJsonObjects() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("speed", 1200);
        m.put("ok", true);
        m.put("tags", new int[]{1, 2});
        Kinetic.put("M/state", m);
        assertEquals(Topic.JSON, topic("M/state").type());
        assertEquals("{\"speed\":1200,\"ok\":true,\"tags\":[1,2]}", wire("M/state"));
    }

    @Test
    public void objectDispatch() {
        Kinetic.put("O/boxedInt", (Object) Integer.valueOf(5));
        Integer boxed = 6;
        Kinetic.put("O/boxed", boxed); // resolves to put(String, Object): same double topic as before
        Kinetic.put("O/boolean", (Object) Boolean.FALSE);
        Kinetic.put("O/char", (Object) 'z');
        Kinetic.put("O/enum", (Object) Mode.NEAR);
        Kinetic.put("O/null", (Object) null);
        Kinetic.put("O/sb", new StringBuilder("text"));
        Kinetic.put("O/chars", (Object) new char[]{'h', 'i'});
        Kinetic.put("O/other", new Object() {
            @Override
            public String toString() {
                return "custom";
            }
        });
        assertEquals(Topic.DOUBLE, topic("O/boxedInt").type());
        assertEquals(6.0, (Double) value("O/boxed"), 0);
        assertEquals(Topic.BOOLEAN, topic("O/boolean").type());
        assertEquals("z", value("O/char"));
        assertEquals("NEAR", value("O/enum"));
        assertEquals("", value("O/null"));
        assertEquals("text", value("O/sb"));
        assertEquals("hi", value("O/chars"));
        assertEquals("custom", value("O/other"));
        // builders are refused (they publish with send())
        Kinetic.put("O/route", (Object) Kinetic.route("X"));
        assertNull(store().get("O/route"));
    }

    @Test
    public void unitsAreSentOnce() {
        CoreTestAccess.drainAnnouncedNames(store());
        Kinetic.put("U/vel", 100, "ticks/s");
        assertEquals(Collections.singletonList("U/vel"), CoreTestAccess.drainAnnouncedNames(store()));
        assertEquals("ticks/s", meta("U/vel", "units"));
        for (int i = 0; i < 10; i++) Kinetic.put("U/vel", 100 + i, "ticks/s");
        assertTrue("no re-announce while the units stay", CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
        assertEquals(109.0, (Double) value("U/vel"), 0);
        Kinetic.put("U/vel", 1, "rpm");
        assertEquals(Collections.singletonList("U/vel"), CoreTestAccess.drainAnnouncedNames(store()));
        assertEquals("rpm", meta("U/vel", "units"));
        // a plain put keeps the meta
        Kinetic.put("U/vel", 2.0);
        assertEquals("rpm", meta("U/vel", "units"));
        assertTrue(CoreTestAccess.drainAnnouncedNames(store()).isEmpty());
    }

    @Test
    public void typeChangeReannounces() {
        Kinetic.put("T/x", 1.0);
        CoreTestAccess.drainAnnouncedNames(store());
        Kinetic.put("T/x", "now a string");
        assertEquals(Topic.STRING, topic("T/x").type());
        assertEquals(Collections.singletonList("T/x"), CoreTestAccess.drainAnnouncedNames(store()));
        Kinetic.put("T/x", 2.0);
        assertEquals(Topic.DOUBLE, topic("T/x").type());
        assertEquals(2.0, (Double) value("T/x"), 0);
    }

    @Test
    public void putJsonValidates() {
        Kinetic.putJson("J/ok", "{\"a\":[1,2]}");
        assertEquals(Topic.JSON, topic("J/ok").type());
        Kinetic.putJson("J/bad", "{nope");
        assertNull(store().get("J/bad"));
        List<String> names = new ArrayList<String>();
        for (Topic t : store().all()) names.add(t.name);
        assertTrue(names.contains("J/ok"));
        assertEquals("{\"a\":[1,2]}", Json.write(value("J/ok")));
    }
}
