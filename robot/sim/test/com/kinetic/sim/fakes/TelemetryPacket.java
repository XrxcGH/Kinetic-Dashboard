// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

import java.util.HashMap;
import java.util.Map;

/** Stand-in for FTC Dashboard's TelemetryPacket (synthetic): what a Road Runner action writes its numbers into. */
public class TelemetryPacket {
    public final Map<String, Object> data = new HashMap<String, Object>();

    public TelemetryPacket() {
    }

    public void put(String key, Object value) {
        data.put(key, value);
    }
}
