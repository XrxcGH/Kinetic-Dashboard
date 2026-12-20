// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * A name prefix over the whole Kinetic value and input API, so a subsystem writes leaf names:
 *
 * <pre>
 *   KineticGroup shooter = Kinetic.group("Shooter");
 *   shooter.put("Velocity", flywheel.getVelocity(), "ticks/s");   // "Shooter/Velocity"
 *   double kP = shooter.number("kP", 0.1, 0, 2, 0.001);           // "Shooter/kP"
 *   KineticGroup feeder = shooter.group("Feeder");                // "Shooter/Feeder/"
 * </pre>
 *
 * <p>"Shooter" and "Shooter/" are the same group. Full names are cached per leaf (no string building per call after the
 * first). A group adds no metadata of its own (roles carry {@code meta.group}). Thread-safe; never throws into robot code;
 * a no-op in competition mode.
 */
public final class KineticGroup {
    private final String prefix;
    private final ConcurrentHashMap<String, String> names = new ConcurrentHashMap<String, String>();

    KineticGroup(String normalizedPrefix) {
        this.prefix = normalizedPrefix;
    }

    /** "Shooter" and "Shooter/" → "Shooter/"; "" and null → "" (the root). */
    static String normalize(String p) {
        if (p == null) return "";
        int end = p.length();
        while (end > 0 && p.charAt(end - 1) == '/') end--;
        return end == 0 ? "" : p.substring(0, end) + "/";
    }

    /** The prefix, with its trailing slash ("Shooter/"). */
    public String prefix() {
        return prefix;
    }

    /** The full topic name of a leaf ("Shooter/" + leaf), cached. */
    public String name(String leaf) {
        if (leaf == null) leaf = "";
        String n = names.get(leaf);
        if (n == null) {
            n = prefix + leaf;
            names.putIfAbsent(leaf, n);
        }
        return n;
    }

    /** The handle of a leaf topic (see {@link KineticTopic}). */
    public KineticTopic topic(String leaf) {
        return Kinetic.topic(name(leaf));
    }

    /** A nested group: {@code group("Shooter").group("Feeder")} is "Shooter/Feeder/". */
    public KineticGroup group(String sub) {
        if (sub == null) sub = "";
        KineticGroup g = subs.get(sub);
        if (g == null) {
            g = Kinetic.group(prefix + sub);
            subs.putIfAbsent(sub, g);
        }
        return g;
    }

    private final ConcurrentHashMap<String, KineticGroup> subs = new ConcurrentHashMap<String, KineticGroup>();

    // ------------------------------------------------------------------------------------------------ values

    public void put(String leaf, double v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, float v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, int v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, long v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, boolean v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, String v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, Enum<?> v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, double[] v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, float[] v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, int[] v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, long[] v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, boolean[] v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, String[] v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, List<?> v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, Map<String, ?> v) {
        Kinetic.put(name(leaf), v);
    }

    public void put(String leaf, Object v) {
        Kinetic.put(name(leaf), v);
    }

    /** A number with units (sent once as meta.units). */
    public void put(String leaf, double v, String units) {
        Kinetic.put(name(leaf), v, units);
    }

    public void putJson(String leaf, String json) {
        Kinetic.putJson(name(leaf), json);
    }

    // ------------------------------------------------------------------------------------------------ inputs

    public double number(String leaf, double def) {
        return Kinetic.number(name(leaf), def);
    }

    public double number(String leaf, double def, double min, double max, double step) {
        return Kinetic.number(name(leaf), def, min, max, step);
    }

    public boolean toggle(String leaf, boolean def) {
        return Kinetic.toggle(name(leaf), def);
    }

    public String text(String leaf, String def) {
        return Kinetic.text(name(leaf), def);
    }

    public String chooser(String leaf, String[] options, String def) {
        return Kinetic.chooser(name(leaf), options, def);
    }

    public <E extends Enum<E>> E chooser(String leaf, E def) {
        return Kinetic.chooser(name(leaf), def);
    }

    public boolean button(String leaf) {
        return Kinetic.button(name(leaf));
    }

    @Override
    public String toString() {
        return "KineticGroup(" + prefix + ")";
    }
}
