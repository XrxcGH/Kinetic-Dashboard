// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * A season pack ({@code kinetic.season/1}, the app's {@code app/shared/seasons/*.season.json}) as the simulator reads it
 * (plan item 10 S52, PRACTICE-MATCH-SPEC §5): the periods (the AUTO seconds), the staging (the preload and the pieces
 * that start in zones), the possession limit (the first rule with a {@code possession} check, G407 in BIOBUZZ), and the
 * two tip params of the demo CELL model, {@code tipThreshold} and {@code firstTipLaunches}.
 * <p>
 * Each param comes from {@code --season-param name=value} when one is given, else from the pack's default. A null
 * {@code tipThreshold} turns the CELL model off; a null {@code firstTipLaunches} uses {@code tipThreshold}. The app owns
 * the pack format and its full validator ({@code app/shared/season.ts}); this reader checks only what the simulator
 * uses, and {@link #load} turns any problem into one plain line, so the simulator then runs as it does without
 * {@code --season}.
 */
final class SeasonPack {
    static final String FORMAT = "kinetic.season/1";
    /** The param: launched pieces in the up CELL for every tip after the first. */
    static final String TIP_THRESHOLD = "tipThreshold";
    /** The param: launched pieces in the up CELL for the first tip (with the starting pieces already in it). */
    static final String FIRST_TIP_LAUNCHES = "firstTipLaunches";
    /** {@code --season none}: run without a season pack (the run-sim scripts pass a pack by default). */
    static final String NONE = "none";

    /** One period of the match, in order. */
    static final class Period {
        final String id, label;
        final double seconds;

        Period(String id, String label, double seconds) {
            this.id = id;
            this.label = label;
            this.seconds = seconds;
        }
    }

    /** Pieces that start the match in a zone ({@code staging.startInZones}). */
    static final class Staged {
        final String zone, element;
        final int count;

        Staged(String zone, String element, int count) {
            this.zone = zone;
            this.element = element;
            this.count = count;
        }
    }

    final String id, name, years;
    final List<Period> periods;
    /** Pieces each robot starts with ({@code staging.preload.count}); -1 when the pack has no preload. */
    final int preload;
    /** The preload's element id ("pollen" in BIOBUZZ) and rule id ("G304"); null when the pack does not say. */
    final String preloadElement, preloadRule;
    final List<Staged> startInZones;
    /** The possession check's max (4 in BIOBUZZ); 0 when the pack has no {@code possession} check. */
    final int possessionMax;
    /** The rule id of the possession check ("G407"); null when there is none. */
    final String possessionRule;
    /** The achievement ids of the pack, in order. */
    final List<String> achievements;
    /** Every param after the overrides: id to value (null = not set), in the pack's order. */
    final Map<String, Double> params;

    private SeasonPack(String id, String name, String years, List<Period> periods, int preload, String preloadElement,
            String preloadRule, List<Staged> startInZones, int possessionMax, String possessionRule,
            List<String> achievements, Map<String, Double> params) {
        this.id = id;
        this.name = name;
        this.years = years;
        this.periods = Collections.unmodifiableList(periods);
        this.preload = preload;
        this.preloadElement = preloadElement;
        this.preloadRule = preloadRule;
        this.startInZones = Collections.unmodifiableList(startInZones);
        this.possessionMax = possessionMax;
        this.possessionRule = possessionRule;
        this.achievements = Collections.unmodifiableList(achievements);
        this.params = Collections.unmodifiableMap(params);
    }

    // ------------------------------------------------------------------------------------------------ values

    /** The AUTO period's seconds (the period with id "auto"). */
    double autoSeconds() {
        return period("auto").seconds;
    }

    /** The period with this id, or null. */
    Period period(String periodId) {
        for (Period p : periods) if (p.id.equals(periodId)) return p;
        return null;
    }

    /** A param's value after the overrides, or null when it is not set. */
    Double param(String paramId) {
        return params.get(paramId);
    }

    /** Launched pieces in the up CELL for every tip after the first; null turns the CELL model off. */
    Integer tipThreshold() {
        Double v = params.get(TIP_THRESHOLD);
        return v == null ? null : (int) Math.round(v);
    }

    /** Launched pieces in the up CELL for the first tip; {@link #tipThreshold()} when it is not set. */
    Integer firstTipLaunches() {
        Double v = params.get(FIRST_TIP_LAUNCHES);
        return v == null ? tipThreshold() : Integer.valueOf((int) Math.round(v));
    }

    /** True when the pack has an achievement with this id. */
    boolean hasAchievement(String achievementId) {
        return achievements.contains(achievementId);
    }

    /** A short name for messages: "BIOBUZZ 2026-27". */
    String title() {
        return years == null || years.isEmpty() ? name : name + " " + years;
    }

    /** Seconds for messages: "30" for 30.0, "27.5" for 27.5. */
    static String secondsText(double s) {
        return s == Math.rint(s) ? String.valueOf((long) s) : String.valueOf(s);
    }

    // ------------------------------------------------------------------------------------------------ --season-param

    /**
     * Adds one {@code --season-param} value ("tipThreshold=8"; "tipThreshold=null" clears the pack's default) to
     * {@code into}; a later value for the same name wins. Returns null, or a plain message when the text is not
     * name=value.
     */
    static String addParam(String text, Map<String, String> into) {
        int eq = text == null ? -1 : text.indexOf('=');
        String key = eq > 0 ? text.substring(0, eq).trim() : "";
        if (key.isEmpty()) {
            return "--season-param needs name=value (for example " + TIP_THRESHOLD + "=8), got \"" + text + "\".";
        }
        into.put(key, text.substring(eq + 1).trim());
        return null;
    }

    // ------------------------------------------------------------------------------------------------ loading

    /**
     * Reads a pack file. Returns null when it cannot be used, after adding one plain line to {@code notes} (the
     * simulator then runs as it does without --season). Overrides that cannot be used add a line each and keep the
     * pack's default.
     */
    static SeasonPack load(File file, Map<String, String> overrides, List<String> notes) {
        String text;
        try {
            text = new String(Files.readAllBytes(file.toPath()), Charset.forName("UTF-8"));
        } catch (IOException e) {
            notes.add("--season: cannot read " + file.getPath() + " (" + reason(e) + "), so the simulator runs without"
                    + " a season pack.");
            return null;
        }
        try {
            return parse(text, overrides, notes);
        } catch (IllegalArgumentException e) {
            notes.add("--season: " + file.getPath() + " is not a season pack the simulator can use (" + e.getMessage()
                    + "), so it runs without one.");
            return null;
        }
    }

    private static String reason(IOException e) {
        if (e instanceof java.nio.file.NoSuchFileException) return "no such file";
        if (e instanceof java.nio.file.AccessDeniedException) return "access denied";
        String m = e.getMessage();
        return m == null || m.isEmpty() ? e.getClass().getSimpleName() : m;
    }

    /**
     * Parses a pack. Throws IllegalArgumentException with a plain reason ("periods[1].seconds must be a number above
     * 0") when it cannot be used; overrides that cannot be used add a line each to {@code notes}.
     */
    static SeasonPack parse(String json, Map<String, String> overrides, List<String> notes) {
        Map<String, Object> root;
        try {
            root = Json.parseObject(json.length() > 0 && json.charAt(0) == 0xFEFF ? json.substring(1) : json);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("not valid JSON: " + e.getMessage().replaceFirst("^JSON: ", ""));
        }
        Object format = root.get("format");
        if (!FORMAT.equals(format)) {
            throw new IllegalArgumentException(format instanceof String
                    ? "its format is " + format + ", and the simulator reads " + FORMAT
                    : "it has no \"format\": \"" + FORMAT + "\"");
        }
        String id = text(root, "id", "id");
        String name = root.get("name") instanceof String ? (String) root.get("name") : id;
        String years = root.get("years") instanceof String ? (String) root.get("years") : "";

        List<Period> periods = new ArrayList<Period>();
        List<Object> ps = list(root, "periods", "periods");
        for (int i = 0; i < ps.size(); i++) {
            Map<String, Object> p = object(ps.get(i), "periods[" + i + "]");
            String pid = text(p, "id", "periods[" + i + "].id");
            Double s = Json.num(p, "seconds");
            if (s == null || !(s > 0) || Double.isInfinite(s)) {
                throw new IllegalArgumentException("periods[" + i + "].seconds must be a number above 0");
            }
            String label = p.get("label") instanceof String ? (String) p.get("label") : pid;
            periods.add(new Period(pid, label, s));
        }
        boolean hasAuto = false;
        for (Period p : periods) hasAuto |= "auto".equals(p.id);
        if (!hasAuto) throw new IllegalArgumentException("it has no period with the id \"auto\"");

        int preload = -1;
        String preloadElement = null, preloadRule = null;
        List<Staged> zones = new ArrayList<Staged>();
        Object stagingObj = root.get("staging");
        if (stagingObj != null) {
            Map<String, Object> staging = object(stagingObj, "staging");
            Object pre = staging.get("preload");
            if (pre != null) {
                Map<String, Object> p = object(pre, "staging.preload");
                preload = count(p, "count", "staging.preload.count");
                preloadElement = p.get("element") instanceof String ? (String) p.get("element") : null;
                preloadRule = p.get("rule") instanceof String ? (String) p.get("rule") : null;
            }
            Object sz = staging.get("startInZones");
            if (sz != null) {
                List<Object> zs = list(staging, "startInZones", "staging.startInZones");
                for (int i = 0; i < zs.size(); i++) {
                    String at = "staging.startInZones[" + i + "]";
                    Map<String, Object> z = object(zs.get(i), at);
                    zones.add(new Staged(text(z, "zone", at + ".zone"), text(z, "element", at + ".element"),
                            count(z, "count", at + ".count")));
                }
            }
        }

        int possessionMax = 0;
        String possessionRule = null;
        Object rulesObj = root.get("rules");
        if (rulesObj instanceof List) {
            List<?> rules = (List<?>) rulesObj;
            for (int i = 0; i < rules.size() && possessionRule == null; i++) {
                if (!(rules.get(i) instanceof Map)) continue;
                @SuppressWarnings("unchecked")
                Map<String, Object> r = (Map<String, Object>) rules.get(i);
                Object check = r.get("check");
                List<?> checks = check instanceof List ? (List<?>) check
                        : check == null ? Collections.emptyList() : Collections.singletonList(check);
                for (Object c : checks) {
                    if (!(c instanceof Map) || !"possession".equals(((Map<?, ?>) c).get("kind"))) continue;
                    @SuppressWarnings("unchecked")
                    Map<String, Object> cm = (Map<String, Object>) c;
                    int max = count(cm, "max", "rules[" + i + "].check.max");
                    if (max < 1) throw new IllegalArgumentException("rules[" + i + "].check.max must be at least 1");
                    possessionMax = max;
                    possessionRule = r.get("id") instanceof String ? (String) r.get("id") : "possession";
                    break;
                }
            }
        }

        List<String> achievements = new ArrayList<String>();
        Object achObj = root.get("achievements");
        if (achObj instanceof List) {
            for (Object a : (List<?>) achObj) {
                if (a instanceof Map && ((Map<?, ?>) a).get("id") instanceof String) {
                    achievements.add((String) ((Map<?, ?>) a).get("id"));
                }
            }
        }

        Map<String, Double> params = new LinkedHashMap<String, Double>();
        Object paramsObj = root.get("params");
        if (paramsObj instanceof List) {
            List<?> pl = (List<?>) paramsObj;
            for (int i = 0; i < pl.size(); i++) {
                Map<String, Object> p = object(pl.get(i), "params[" + i + "]");
                String pid = text(p, "id", "params[" + i + "].id");
                Object def = p.get("default");
                Double v = null;
                if (def != null) {
                    if (!(def instanceof Number)) {
                        throw new IllegalArgumentException("params[" + i + "].default must be a number or null");
                    }
                    v = ((Number) def).doubleValue();
                    if (isTipParam(pid) && !wholeAtLeastOne(v)) {
                        throw new IllegalArgumentException("params[" + i + "].default must be a whole number of at"
                                + " least 1, or null");
                    }
                }
                params.put(pid, v);
            }
        }
        if (overrides != null) {
            for (Map.Entry<String, String> o : overrides.entrySet()) {
                String key = o.getKey(), value = o.getValue();
                if (!params.containsKey(key)) {
                    notes.add("--season-param " + key + ": the pack has no param with that id, so it is ignored.");
                    continue;
                }
                if (value.isEmpty() || value.equalsIgnoreCase("null")) {
                    params.put(key, null);
                    continue;
                }
                Double v;
                try {
                    v = Double.parseDouble(value);
                } catch (NumberFormatException e) {
                    v = null;
                }
                boolean ok = v != null && !v.isNaN() && !v.isInfinite() && (!isTipParam(key) || wholeAtLeastOne(v));
                if (!ok) {
                    notes.add("--season-param " + key + " needs " + (isTipParam(key) ? "a whole number of at least 1"
                            : "a number") + " or null, got \"" + value + "\", so the pack's default is used.");
                    continue;
                }
                params.put(key, v);
            }
        }
        return new SeasonPack(id, name, years, periods, preload, preloadElement, preloadRule, zones, possessionMax,
                possessionRule, achievements, params);
    }

    private static boolean isTipParam(String paramId) {
        return TIP_THRESHOLD.equals(paramId) || FIRST_TIP_LAUNCHES.equals(paramId);
    }

    private static boolean wholeAtLeastOne(double v) {
        return v >= 1 && v == Math.rint(v) && v <= Integer.MAX_VALUE;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object o, String at) {
        if (!(o instanceof Map)) throw new IllegalArgumentException(at + " must be an object");
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Map<String, Object> m, String key, String at) {
        Object o = m.get(key);
        if (!(o instanceof List)) throw new IllegalArgumentException(at + " must be a list");
        return (List<Object>) o;
    }

    private static String text(Map<String, Object> m, String key, String at) {
        Object o = m.get(key);
        if (!(o instanceof String) || ((String) o).trim().isEmpty()) {
            throw new IllegalArgumentException(at + " must be a text value");
        }
        return (String) o;
    }

    private static int count(Map<String, Object> m, String key, String at) {
        Double v = Json.num(m, key);
        if (v == null || v < 0 || v != Math.rint(v) || v > Integer.MAX_VALUE) {
            throw new IllegalArgumentException(at + " must be a whole number of at least 0");
        }
        return (int) Math.round(v);
    }

    /** One line for the simulator's start output. */
    String summary() {
        StringBuilder sb = new StringBuilder("Season pack: ").append(title()).append(" (AUTO ")
                .append(secondsText(autoSeconds())).append(" s");
        if (preload >= 0) {
            sb.append(", preload ").append(preload).append(preload == 1 ? " piece" : " pieces");
        }
        if (possessionMax > 0) {
            sb.append(String.format(Locale.US, ", at most %d held (%s)", possessionMax, possessionRule));
        }
        return sb.append(')').toString();
    }
}
