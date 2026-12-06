package com.kinetic.adapt.fakes.dash;

import java.util.ArrayList;
import java.util.List;
import java.util.SortedMap;
import java.util.TreeMap;

/**
 * Fake of FTC Dashboard's {@code TelemetryPacket}: private {@code data}, {@code log}, {@code field}, and
 * {@code fieldOverlay}. Like FTC Dashboard, a new packet's {@code field} starts with the operations of FTC Dashboard's
 * {@code DEFAULT_FIELD} (alpha 0.4, the season image, alpha 1.0, and a 7 by 7 grid) unless it is made with
 * {@code false}.
 */
public class TelemetryPacket {
    private long timestamp;
    private final SortedMap<String, String> data = new TreeMap<String, String>();
    private final List<String> log = new ArrayList<String>();
    private final Canvas field = new Canvas();
    private final Canvas fieldOverlay = new Canvas();

    public TelemetryPacket() {
        this(true);
    }

    public TelemetryPacket(boolean drawDefaultField) {
        if (drawDefaultField) {
            field.setAlpha(0.4);
            field.drawImage("/dash/season-field.png", 0, 0, 144, 144);
            field.setAlpha(1.0);
            field.drawGrid(0, 0, 144, 144, 7, 7);
        }
    }

    public void put(String key, Object value) {
        data.put(key, value == null ? "null" : value.toString());
    }

    public void addLine(String line) {
        log.add(line);
    }

    public void clearLines() {
        log.clear();
    }

    public Canvas field() {
        return field;
    }

    public Canvas fieldOverlay() {
        return fieldOverlay;
    }

    public long addTimestamp() {
        timestamp = System.currentTimeMillis();
        return timestamp;
    }
}
