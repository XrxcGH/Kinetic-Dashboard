package com.kinetic.core;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

/** hello.build and /api/build leave out an empty build user or computer instead of sending "". */
public class BuildInfoTest {
    private static Map<String, Object> buildInfo(final String json) {
        KineticCore core = new KineticCore();
        core.setAssets(new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return "kinetic/build.json".equals(path) ? json.getBytes(WsCodec.UTF8) : null;
            }
        });
        return core.buildInfo();
    }

    @Test
    public void emptyUserAndHostAreLeftOut() {
        Map<String, Object> b = buildInfo("{\"commit\":\"abc1234\",\"user\":\"\",\"host\":\"\"}");
        assertFalse(b.containsKey("user"));
        assertFalse(b.containsKey("host"));
        assertEquals("abc1234", b.get("commit"));
    }

    @Test
    public void filledUserAndHostAreKept() {
        Map<String, Object> b = buildInfo("{\"commit\":\"abc1234\",\"user\":\"student\",\"host\":\"laptop\"}");
        assertEquals("student", b.get("user"));
        assertEquals("laptop", b.get("host"));
    }
}
