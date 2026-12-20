package org.json;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** The org.json stand-in Limelight's result parser and team code use. */
public class JSONObjectTest {
    @Test public void parseReadAndWrite() throws Exception {
        JSONObject o = new JSONObject("{\"a\":1,\"b\":\"x\",\"c\":[1,2.5,true],\"d\":null,\"e\":{\"f\":2}}");
        assertEquals(1, o.getInt("a"));
        assertEquals("x", o.getString("b"));
        JSONArray c = o.getJSONArray("c");
        assertEquals(3, c.length());
        assertEquals(2.5, c.getDouble(1), 1e-9);
        assertTrue(c.getBoolean(2));
        assertTrue(o.isNull("d"));
        assertEquals(2, o.getJSONObject("e").getInt("f"));
        assertEquals(7, o.optInt("missing", 7));
        assertEquals(0.0, o.optDouble("missing", 0.0), 0);
        assertFalse(o.has("missing"));
        o.put("g", "y");
        assertEquals("y", new JSONObject(o.toString()).getString("g"));
    }

    @Test(expected = JSONException.class)
    public void missingKeyThrows() throws Exception {
        new JSONObject().getString("nope");
    }

    @Test public void quoteEscapes() {
        assertEquals("\"a\\\"b\"", JSONObject.quote("a\"b"));
    }
}
