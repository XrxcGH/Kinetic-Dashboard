// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;
import com.kinetic.core.PowerGuard;

import java.util.HashMap;
import java.util.Map;

/** The JSON the runner sends for a running test (protocol.ts {@code testProgress}). Package-private. */
final class TestMessages {
    private TestMessages() {
    }

    /** The {@code testProgress} message; {@code live} is the procedure's readouts, or null. */
    static String progressJson(String t, Map<String, Object> tgt, String state, double elapsedS, String message,
            Map<String, Object> live, Map<String, Object> f) {
        Map<String, Object> m = Json.obj("t", "testProgress", "test", t, "target", tgt, "state", state, "elapsedS",
                Math.round(elapsedS * 1000) / 1000.0);
        String msg = message;
        if (live != null) {
            Map<String, Object> values = new HashMap<String, Object>();
            for (Map.Entry<String, Object> e : live.entrySet()) {
                Object v = e.getValue();
                if ("message".equals(e.getKey())) {
                    if (msg == null && v != null) msg = String.valueOf(v);
                } else if (v instanceof Number && TuneLimits.finite(((Number) v).doubleValue())) {
                    values.put(e.getKey(), ((Number) v).doubleValue());
                }
            }
            if (!values.isEmpty()) m.put("values", values);
        }
        if (msg != null) m.put("message", msg);
        if (f != null) m.put("fault", f);
        return Json.write(m);
    }

    /** {@code {kind, what, value, message}} (protocol.ts {@code TestFault}); value 0 when the trip has none. */
    static Map<String, Object> faultJson(PowerGuard.Trip t) {
        double v = TuneLimits.finite(t.value) ? Math.round(t.value * 100) / 100.0 : 0;
        return Json.obj("kind", t.kind, "what", t.what, "value", v, "message", t.message);
    }
}
