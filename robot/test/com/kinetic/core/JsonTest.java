package com.kinetic.core;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class JsonTest {
    @Test
    public void roundTripNested() {
        String s = "{\"t\":\"x\",\"a\":[1,2.5,-3e2,true,false,null,\"s\"],\"o\":{\"k\":{}},\"e\":[]}";
        Object v = Json.parse(s);
        assertEquals(s.replace("-3e2", "-300"), Json.write(v));
        Map<String, Object> m = Json.parseObject(s);
        List<?> a = (List<?>) m.get("a");
        assertEquals(1L, a.get(0));
        assertEquals(2.5, a.get(1));
        assertEquals(-300.0, a.get(2));
        assertEquals(Boolean.TRUE, a.get(3));
        assertNull(a.get(5));
    }

    @Test
    public void escapesAndUnicode() {
        String raw = "quote\" backslash\\ slash/ nl\n cr\r tab\t bs\b ff\f ctl\u0001 \u2215 \u00e9 \ud83d\ude00 \u2028";
        String json = Json.write(raw);
        assertTrue(json.contains("\\\""));
        assertTrue(json.contains("\\\\"));
        assertTrue(json.contains("\\n"));
        assertTrue(json.contains("\\u0001"));
        assertTrue(json.contains("\\u2028"));
        assertEquals(raw, Json.parse(json));
        // escaped unicode, including a surrogate pair, parses to the same string
        assertEquals("\u00e9\ud83d\ude00/", Json.parse("\"\\u00e9\\ud83d\\ude00\\/\""));
    }

    @Test
    public void numbers() {
        assertEquals("1200", Json.write(1200.0));
        assertEquals("0.1", Json.write(0.1));
        assertEquals("0.1", Json.write(0.1f));
        assertEquals("-0.5", Json.write(-0.5));
        assertEquals("0", Json.write(-0.0));
        assertEquals("null", Json.write(Double.NaN));
        assertEquals("null", Json.write(Double.POSITIVE_INFINITY));
        assertEquals("123456789012", Json.write(123456789012L));
        assertEquals(1.0E-7, (Double) Json.parse(Json.write(1e-7)), 0);
        assertEquals(1.5e300, (Double) Json.parse(Json.write(1.5e300)), 0);
        assertEquals(9007199254740993L, Json.parse("9007199254740993"));
        assertEquals(-12L, Json.parse("-12"));
        assertEquals(12.0, Json.parse("1.2E1"));
    }

    @Test
    public void arraysAndEnums() {
        assertEquals("[[24,1000],[36,1150]]", Json.write(new double[][]{{24, 1000}, {36, 1150}}));
        assertEquals("[1,2]", Json.write(new int[]{1, 2}));
        assertEquals("[true,false]", Json.write(new boolean[]{true, false}));
        assertEquals("[\"a\",null]", Json.write(new String[]{"a", null}));
        assertEquals("\"SECONDS\"", Json.write(java.util.concurrent.TimeUnit.SECONDS));
        assertEquals("\"c\"", Json.write('c'));
        assertEquals("{\"raw\":[1, 2]}", Json.write(Json.obj("raw", new Json.Raw("[1, 2]"))));
        assertEquals(Arrays.asList(1L, 2L), Json.parse(" [ 1 , 2 ] "));
    }

    @Test
    public void rejectsBadJson() {
        String[] bad = {"", "{", "[1,]", "{\"a\" 1}", "tru", "\"abc", "{\"a\":1} x", "01x", "\"\\q\"", "-"};
        for (String b : bad) {
            try {
                Json.parse(b);
                fail("should reject: " + b);
            } catch (IllegalArgumentException expected) {
                // ok
            }
        }
    }
}
