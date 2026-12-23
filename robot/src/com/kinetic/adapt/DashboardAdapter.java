// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** FTC Dashboard's {@code TelemetryPacket}: its keys, log lines, and (through {@link DashboardOverlay}) its drawing. */
final class DashboardAdapter {
    private DashboardAdapter() {
    }

    /**
     * One TelemetryPacket class: private {@code data} map (or {@code getData()}), {@code log} list, and the two canvases
     * ({@code field}, then {@code fieldOverlay}).
     */
    static final class PacketAccess {
        final Field data, log, overlay, fieldCanvas;
        final Method getData;
        final String key;

        PacketAccess(Class<?> c) {
            key = "Kinetic.ftcDashboardPacket: " + c.getName();
            Field d = Reflect.field(c, "data");
            data = d != null && Map.class.isAssignableFrom(d.getType()) ? d : null;
            getData = data != null ? null : Reflect.method(c, "getData", 0);
            Field l = Reflect.field(c, "log");
            log = l != null && List.class.isAssignableFrom(l.getType()) ? l : null;
            overlay = Reflect.field(c, "fieldOverlay");
            fieldCanvas = Reflect.field(c, "field");
            if (data == null && getData == null) {
                Reflect.note(key, key + " has no data map; nothing published");
            }
        }
    }

    /** Per-prefix state: key to topic name cache, the last log lines seen, and the overlay mirror's state. */
    static final class PacketState {
        final String prefix;
        final ConcurrentHashMap<String, String> names = new ConcurrentHashMap<String, String>();
        List<String> lastLog = new ArrayList<String>();
        /** The overlay's group: the prefix without its trailing "/", or "Dash" when there is none. */
        final String group;
        /** {@code Field/<group>/Overlay}, made at the first non-empty overlay. */
        Out.Slot overlaySlot;
        /** When the overlay was last converted ({@code DashboardOverlay.overlayNowNs()}), and whether it ever was. */
        long overlayAtNs;
        boolean overlayDone;
        /** The reused JSON builder and the value last published from it. */
        final StringBuilder overlayJson = new StringBuilder(512);
        Json.Raw overlayLast;

        PacketState(String prefix) {
            this.prefix = prefix;
            String g = prefix.isEmpty() ? "" : prefix.substring(0, prefix.length() - 1);
            group = g.isEmpty() ? "Dash" : g;
        }

        String name(String key) {
            if (prefix.isEmpty()) return key;
            String n = names.get(key);
            if (n == null) {
                n = prefix + key;
                names.putIfAbsent(key, n);
            }
            return n;
        }
    }

    static final ConcurrentHashMap<Class<?>, PacketAccess> PACKETS = new ConcurrentHashMap<Class<?>, PacketAccess>();
    /** Packet state by the prefix as passed (one lookup, no allocation per call). */
    static final ConcurrentHashMap<String, PacketState> PACKET_STATES = new ConcurrentHashMap<String, PacketState>();
    /** Packet state by normalized prefix ("Dash/"). */
    static final ConcurrentHashMap<String, PacketState> PACKET_STATES_BY_PREFIX = new ConcurrentHashMap<String, PacketState>();

    /** See {@link KineticAdapters#ftcDashboardPacket(Object, String, String)}. */
    static void publish(Object telemetryPacket, String prefix, String frame) {
        if (Reflect.off()) return;
        try {
            if (telemetryPacket == null) {
                Reflect.note("packet:null", "Kinetic.ftcDashboardPacket: the packet is null; nothing published");
                return;
            }
            Class<?> c = telemetryPacket.getClass();
            PacketAccess a = PACKETS.get(c);
            if (a == null) {
                a = new PacketAccess(c);
                PACKETS.putIfAbsent(c, a);
            }
            String px = prefix == null ? "" : prefix;
            PacketState st = PACKET_STATES.get(px);
            if (st == null) {
                // "Dash" and "Dash/" share one state (one name cache, one log history)
                String norm = px.isEmpty() ? "" : (px.endsWith("/") ? px : px + "/");
                PacketState n = new PacketState(norm);
                st = PACKET_STATES_BY_PREFIX.putIfAbsent(norm, n);
                if (st == null) st = n;
                PACKET_STATES.putIfAbsent(px, st);
            }

            Object data = a.data != null ? Reflect.get(telemetryPacket, a.data, a.key)
                    : Reflect.invoke(telemetryPacket, a.getData, Reflect.NO_ARGS, a.key);
            if (data instanceof Map) {
                RoadRunnerAdapter.roadRunnerKeys((Map<?, ?>) data, prefix);
                for (Map.Entry<?, ?> e : ((Map<?, ?>) data).entrySet()) {
                    Object k = e.getKey();
                    if (k == null) continue;
                    String topic = st.name(k.toString());
                    Object val = e.getValue();
                    String s = val == null ? "null" : val.toString();
                    if (s.equals("true") || s.equals("false")) {
                        Kinetic.put(topic, s.equals("true"));
                    } else {
                        double d = parseNumber(s);
                        if (d == d || s.equals("NaN")) Kinetic.put(topic, d);
                        else Kinetic.put(topic, s);
                    }
                }
            }

            Object lg = Reflect.get(telemetryPacket, a.log, a.key);
            if (lg instanceof List) {
                List<?> lines = (List<?>) lg;
                if (!lines.equals(st.lastLog)) {
                    int same = 0;
                    int m = Math.min(lines.size(), st.lastLog.size());
                    while (same < m && String.valueOf(lines.get(same)).equals(st.lastLog.get(same))) same++;
                    List<String> copy = new ArrayList<String>(lines.size());
                    for (int i = 0; i < lines.size(); i++) {
                        String line = String.valueOf(lines.get(i));
                        copy.add(line);
                        if (i >= same) Kinetic.log("info", "dashboard", line);
                    }
                    st.lastLog = copy;
                }
            }

            if (a.overlay != null || a.fieldCanvas != null) DashboardOverlay.publish(telemetryPacket, a, st, frame);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.ftcDashboardPacket", t);
        }
    }

    /**
     * Parses a decimal number (Java's {@code Double.toString} forms, {@code NaN}, {@code Infinity}) without throwing;
     * NaN when {@code s} is not one. Checks the characters first, so ordinary text costs no exception.
     */
    static double parseNumber(String s) {
        int n = s.length();
        if (n == 0 || n > 64) return Double.NaN;
        if (s.equals("NaN")) return Double.NaN;
        if (s.equals("Infinity") || s.equals("+Infinity")) return Double.POSITIVE_INFINITY;
        if (s.equals("-Infinity")) return Double.NEGATIVE_INFINITY;
        boolean digit = false;
        for (int i = 0; i < n; i++) {
            char ch = s.charAt(i);
            if (ch >= '0' && ch <= '9') {
                digit = true;
            } else if (ch == '.' || ch == 'e' || ch == 'E') {
                // allowed
            } else if ((ch == '-' || ch == '+') && (i == 0 || s.charAt(i - 1) == 'e' || s.charAt(i - 1) == 'E')) {
                // sign at the start or after the exponent
            } else {
                return Double.NaN;
            }
        }
        if (!digit) return Double.NaN;
        try {
            return Double.parseDouble(s);
        } catch (Throwable t) {
            return Double.NaN;
        }
    }
}
