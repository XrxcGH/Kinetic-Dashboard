package com.kinetic.tuning.fakes.rr1;

import java.util.HashMap;
import java.util.Map;

/** FTC Dashboard's TelemetryPacket shape (synthetic): what an action writes its numbers into. */
public class TelemetryPacket {
    public static int made;
    public final Map<String, Object> data = new HashMap<String, Object>();

    public TelemetryPacket() {
        made++;
    }

    public void put(String key, Object value) {
        data.put(key, value);
    }
}
