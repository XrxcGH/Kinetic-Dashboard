// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Collection;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Which values of the app stop something, and when each accepted stop was sent: a command that the app sent before a
 * stop must not undo it when it arrives after it, as over a connection that the app had given up. What comes after the
 * stop on the stop's own connection was also sent after it, whatever its time says.
 */
final class StopOrder {
    /** "ticks/s", "RPM", "motor deg/s", "power": one or two words per time. Not a gain such as "V/(deg/s)". */
    private static final Pattern SPEED_UNITS = Pattern.compile(
            "power|rpm|rps|tps|[^\\s/()]+( [^\\s/()]+)?(/| per )(s|sec|second|min|minute)", Pattern.CASE_INSENSITIVE);
    private static final Pattern SPEED_NAME = Pattern.compile(".*(rpm|rps|tps|velocity|speed|power)");
    /**
     * Words of a limit or a helper, where 0 can move something: a profile with a top speed of 0 is off, and jumps. They
     * count anywhere in the name ("HOLDPOWER"), the short ones only as a word: a wrong match only refuses a 0.
     */
    private static final Pattern NO_STOP = Pattern.compile("max|min|limit|hold|gravity|feed ?forward|gain|ratio|tol"
            + "|thresh|band|ready|accel|decel|slew|offset|scale|profile|cruise|brake|stall|keep|static|support|grip"
            + "|margin|window|error|above|below|at ?speed"
            + "|(^|[ 0-9])(cap|ff|k ?[svagpid])(rpm|rps|tps|velocity|speed|power|[ 0-9]|$)");
    /** What moves to a position: a speed of 0 there is not known to be a stop. Its power is. */
    private static final Pattern TO_POSITION = Pattern.compile("arm|lift|elevator|slide|pivot|wrist|turret|hood|exten"
            + "|climber|elbow|shoulder|tilt|bucket|claw|telescop");

    private static final class Stop {
        final double sentTs;
        final Object from;

        Stop(double sentTs, Object from) {
            this.sentTs = sentTs;
            this.from = from;
        }
    }

    private final Map<String, Stop> stops = new HashMap<String, Stop>(); // what was stopped -> its newest stop

    /**
     * Whether {@code value} certainly stops what it is for: false, or 0 for a speed or a power. Any other 0 can move
     * something. The app has the same rule (src/robot/silentGate.ts).
     *
     * @param meta the topic's or the tunable's role, units, and mech, or null
     */
    static boolean stops(Object value, String name, Map<String, Object> meta) {
        if (Boolean.FALSE.equals(value)) return true;
        if (!(value instanceof Number) || ((Number) value).doubleValue() != 0) return false;
        Object role = meta == null ? null : meta.get("role");
        if ("velocity".equals(role) || "output".equals(role) || "appliedVolts".equals(role)) return true;
        if (role != null && !"setpoint".equals(role) && !"goal".equals(role)) return false;
        Object mech = meta == null ? null : meta.get("mech");
        Object type = mech instanceof Map ? ((Map<?, ?>) mech).get("type") : null;
        if (type != null) return "flywheel".equals(type) || "roller".equals(type);
        String words = words(name);
        if (NO_STOP.matcher(words).find()) return false;
        Object u = meta == null ? null : meta.get("units");
        String units = u instanceof String ? ((String) u).trim() : "";
        boolean power = units.isEmpty() ? words.endsWith("power") : "power".equalsIgnoreCase(units);
        if (!power && TO_POSITION.matcher(words).find()) return false;
        return (units.isEmpty() ? SPEED_NAME.matcher(words) : SPEED_UNITS.matcher(units)).matches();
    }

    /** "Shooter.MAX_RPM", "maxRpm": the words in lower case, one space apart. */
    private static String words(String name) {
        return String.valueOf(name).replaceAll("([a-z0-9])([A-Z])", "$1 $2").replaceAll("([A-Z]+)([A-Z][a-z])", "$1 $2")
                .replaceAll("[^A-Za-z0-9]+", " ").toLowerCase(Locale.ROOT);
    }

    /** An accepted stop from connection {@code from}. One without {@code sentTs} counts as sent when it arrived. */
    synchronized void stopped(Object from, Map<String, Object> m, String... keys) {
        Double ts = Json.num(m, "sentTs");
        double now = KineticCore.now(); // never later: the app's guess can be of a clock that restarted
        double at = ts == null ? now : Math.min(ts, now);
        for (String key : keys) {
            Stop last = stops.get(key);
            if (last == null || at > last.sentTs) stops.put(key, new Stop(at, from));
            else if (at == last.sentTs && from != last.from) stops.put(key, new Stop(at, null));
        }
    }

    /** Refuses a command that the app sent before a stop that is already here, or at the same time elsewhere. */
    synchronized void refuseOlder(Object from, Map<String, Object> m, String what, String... keys) {
        for (String key : keys) refuseOlder(from, m, what, stops.get(key));
    }

    /** {@link #refuseOlder} for the constants {@code ids}, or for all of them when null. */
    synchronized void refuseOlderTune(Object from, Map<String, Object> m, String what, Collection<String> ids) {
        Collection<String> all = ids == null ? stops.keySet() : ids;
        for (String id : all) {
            if (ids != null) refuseOlder(from, m, what, stops.get("tune/" + id));
            else if (id.startsWith("tune/")) refuseOlder(from, m, what, stops.get(id));
        }
    }

    private static void refuseOlder(Object from, Map<String, Object> m, String what, Stop stop) {
        Double ts = Json.num(m, "sentTs");
        if (ts == null || stop == null || ts > stop.sentTs || from != null && from == stop.from) return;
        throw new IllegalStateException(what + " was sent before the stop, so the robot ignored it.");
    }
}
