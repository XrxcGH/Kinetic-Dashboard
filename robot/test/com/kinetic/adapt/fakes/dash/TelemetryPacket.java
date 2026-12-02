package com.kinetic.adapt.fakes.dash;

import java.util.ArrayList;
import java.util.List;
import java.util.SortedMap;
import java.util.TreeMap;

/** Fake of FTC Dashboard 0.4.x {@code TelemetryPacket}: private data, log, and fieldOverlay. */
public class TelemetryPacket {
    private long timestamp;
    private final SortedMap<String, String> data = new TreeMap<String, String>();
    private final List<String> log = new ArrayList<String>();
    private final Canvas fieldOverlay = new Canvas();

    public void put(String key, Object value) {
        data.put(key, value == null ? "null" : value.toString());
    }

    public void addLine(String line) {
        log.add(line);
    }

    public void clearLines() {
        log.clear();
    }

    public Canvas fieldOverlay() {
        return fieldOverlay;
    }

    public long addTimestamp() {
        timestamp = System.currentTimeMillis();
        return timestamp;
    }
}
