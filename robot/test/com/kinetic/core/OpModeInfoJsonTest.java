package com.kinetic.core;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

/** OpModeInfo's JSON (protocol OpModeInfo): autoTransition round-trips, and an entry without one is unchanged. */
public class OpModeInfoJsonTest {
    private static String json(OpModeInfo o) {
        StringBuilder sb = new StringBuilder();
        o.writeJson(sb);
        return sb.toString();
    }

    @Test
    public void autoTransitionRoundTrips() {
        OpModeInfo o = new OpModeInfo("Left Auto", "Autos", "AUTONOMOUS", "ANDROID_STUDIO", "Main TeleOp");
        String s = json(o);
        assertEquals("{\"name\":\"Left Auto\",\"group\":\"Autos\",\"flavor\":\"AUTONOMOUS\",\"source\":\"ANDROID_STUDIO\","
                + "\"autoTransition\":\"Main TeleOp\"}", s);
        Map<String, Object> m = Json.parseObject(s);
        OpModeInfo back = new OpModeInfo(Json.str(m, "name"), Json.str(m, "group"), Json.str(m, "flavor"),
                Json.str(m, "source"), Json.str(m, "autoTransition"));
        assertEquals("Main TeleOp", back.autoTransition);
        assertEquals(s, json(back));
    }

    @Test
    public void absentKeyUnchanged() {
        String before = "{\"name\":\"Driver TeleOp\",\"group\":\"\",\"flavor\":\"TELEOP\",\"source\":\"ANDROID_STUDIO\"}";
        OpModeInfo four = new OpModeInfo("Driver TeleOp", null, "TELEOP", "ANDROID_STUDIO");
        assertNull(four.autoTransition);
        assertEquals(before, json(four));
        // null and empty mean "none": the key stays out
        assertEquals(before, json(new OpModeInfo("Driver TeleOp", null, "TELEOP", "ANDROID_STUDIO", null)));
        assertEquals(before, json(new OpModeInfo("Driver TeleOp", null, "TELEOP", "ANDROID_STUDIO", "")));
        assertFalse(Json.parseObject(json(four)).containsKey("autoTransition"));
        // no source: still no autoTransition key
        assertEquals("{\"name\":\"A\",\"group\":\"G\",\"flavor\":\"AUTONOMOUS\"}",
                json(new OpModeInfo("A", "G", "AUTONOMOUS", null)));
    }
}
