// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.Kinetic.DriveMode;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import java.util.Collections;
import java.util.Map;
import java.util.Random;

/**
 * What lasts for the robot app's session: the match-wide alliance, the drive mode, and the heading reset. Public only
 * for KineticAuto; robot code uses {@link Kinetic}.
 * <p>
 * Who decides the alliance (the one rule set; docs/robot-api.md "Match alliance" says it for teams, and the app's half
 * is in app/src/robot/allianceRule.ts):
 * <ol>
 *   <li>The newest pick by a person wins, wherever it was made: the app's chip, the "Auto/Alliance" chooser, another
 *       dashboard, or robot code ({@link Kinetic#setAlliance}, a gamepad picker). Every pick is taken at once, by the
 *       broadcaster's hook, and shown on both controls.</li>
 *   <li>While nobody picked, the OpMode's own default is used. A default never beats a pick.</li>
 *   <li>A dashboard cannot pick while an OpMode runs: the control it was made on goes back, and the log says so.</li>
 *   <li>An auto fixed to one alliance (Options.alliance) runs for it. The pick stays for the next OpMode, and the topic's
 *       meta says which alliance is in use ("inUse"), and that it is fixed ("fixed", also while nobody picked).</li>
 *   <li>A pick ends when the robot app restarts. Each has an id (meta "pick"), so the app can tell whether somebody
 *       picked while it was not connected.</li>
 * </ol>
 */
public final class MatchState {
    private static final Object MATCH_LOCK = new Object();
    /** KineticAuto's chooser, or one of the team's own with the options Red and Blue. */
    private static final String CHOOSER_TOPIC = "Auto/Alliance";
    /** Starts every pick id, so a pick from before the robot app restarted is never taken for a new one. */
    private static final String SESSION = Integer.toString(new Random().nextInt(Integer.MAX_VALUE), 36) + "-";
    private static final Map<String, Object> MODE_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.DRIVE_MODE, KineticRoles.META_LABEL, "Drive mode",
                    "request", Kinetic.DRIVE_MODE_REQUEST_TOPIC));
    private static final Map<String, Object> MODE_META_RESET = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.DRIVE_MODE, KineticRoles.META_LABEL, "Drive mode",
                    "request", Kinetic.DRIVE_MODE_REQUEST_TOPIC, "reset", Kinetic.RESET_HEADING_TOPIC));
    private static final Map<String, Object> REQUEST_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_LABEL, "Drive mode request"));

    // all guarded by MATCH_LOCK (the volatile ones are also read without it in competition mode)
    private static volatile String matchAlliance; // "red", "blue", or null
    private static volatile boolean alliancePicked; // by a person or by setAlliance: no OpMode's default replaces it
    private static int picks; // the picks since the robot app started
    private static long pickedAt; // System.nanoTime() of the last pick
    private static long allianceSetsSeen = -1; // the dashboard set count of the alliance topic last handled
    private static Topic chooser; // the alliance chooser last seen, its dashboard set count, and what it showed
    private static long chooserSets;
    private static String chooserShown;
    private static int chooserPicks; // picks when the chooser was last read
    private static String fixed; // the alliance the current OpMode's auto is fixed to, or null
    private static long fixedRun; // the OpMode transition count when it was set
    private static boolean fixedInInit;
    private static Map<String, Object> allianceMeta; // the topic's meta, and what it was made from
    private static String metaPick, metaInUse, metaFixed;
    private static int metaPicks;
    private static volatile DriveMode chosenMode; // null until the dashboard, setDriveMode, or toggleDriveMode picks one
    private static volatile DriveMode lastMode; // the mode driveMode last returned (null = never called)
    private static boolean headingUsed; // driveHeading was called: the Reset heading button exists
    private static boolean resetPending; // resetHeading() or the dashboard's button, applied by the next driveHeading
    private static boolean hasReset;
    private static double resetHeadingRad;
    private static long resetRun = Long.MIN_VALUE; // the OpMode transition count when the reset was taken
    private static boolean resetInInit;

    private MatchState() {
    }

    /** "red" or "blue" (the same String constants every time), or null. */
    private static String normAlliance(Object a) {
        if (!(a instanceof String)) return null;
        String s = ((String) a).trim();
        if (s.equalsIgnoreCase("red")) return "red";
        if (s.equalsIgnoreCase("blue")) return "blue";
        return null;
    }

    private static boolean opModeRunning() {
        return "RUNNING".equals(Kinetic.core().opModeState());
    }

    /**
     * Runs on the broadcaster thread from the start of the robot app (Kinetic adds it): the topic is there before any
     * OpMode, so a pick always reaches the robot, and a pick on the dashboard is taken at once, even when robot code
     * first reads {@link Kinetic#alliance()} after START (and one made while an OpMode runs is refused at once).
     */
    static final Runnable ALLIANCE_HOOK = new Runnable() {
        @Override
        public void run() {
            if (!Kinetic.off()) alliance();
        }
    };

    /** The id of the pick in use, or "" while nobody picked. Caller holds MATCH_LOCK. */
    private static String pickId() {
        return alliancePicked ? SESSION + picks : "";
    }

    /** The alliance the running auto is fixed to when it is not the match-wide one, else null. Holds MATCH_LOCK. */
    private static String inUse() {
        if (fixed == null) return null;
        long run = opModeTransitions();
        // the same OpMode: nothing changed since, or only START after its INIT
        if (run != fixedRun && !(fixedInInit && run == fixedRun + 1 && opModeRunning())) fixed = null;
        return fixed == null || fixed.equals(matchAlliance) ? null : fixed;
    }

    /**
     * The match topic. Its meta says whether the alliance is only a default, which pick it is, the alliance in use when
     * that is another one, and the one the auto is fixed to. Apps before 1.9.32 take "inUse" for another alliance than
     * the topic's, so the fixed one has its own key. Caller holds MATCH_LOCK.
     */
    private static Topic allianceTopic() {
        String use = inUse();
        if (allianceMeta == null || metaPick.isEmpty() == alliancePicked || use != metaInUse || fixed != metaFixed
                || alliancePicked && metaPicks != picks) {
            metaPick = pickId();
            metaPicks = picks;
            metaInUse = use;
            metaFixed = fixed;
            Map<String, Object> m = Json.obj(KineticRoles.META_ROLE, KineticRoles.MATCH_ALLIANCE,
                    KineticRoles.META_LABEL, "Alliance", "pick", metaPick);
            if (!alliancePicked) m.put("default", Boolean.TRUE);
            if (use != null) m.put("inUse", use);
            if (fixed != null) m.put("fixed", fixed);
            allianceMeta = Collections.unmodifiableMap(m);
        }
        Topic t = Kinetic.store().get(Kinetic.ALLIANCE_TOPIC);
        if (t != null && t.writable() && Topic.STRING.equals(t.type()) && t.meta() == allianceMeta) return t;
        String a = matchAlliance;
        return Kinetic.store().define(Kinetic.ALLIANCE_TOPIC, Topic.STRING, "text", true, allianceMeta,
                a == null ? "" : a);
    }

    /** Uses an OpMode's default ("red", "blue", or null for none) unless somebody picked. Caller holds MATCH_LOCK. */
    private static void useDefault(String def) {
        if (def != null && !alliancePicked) matchAlliance = def;
    }

    /** A new pick. Caller holds MATCH_LOCK. */
    private static void pick(String a, long at) {
        matchAlliance = a;
        pickedAt = at;
        alliancePicked = true;
        picks++;
    }

    /**
     * Takes a pick made on the "Auto/Alliance" chooser (by a person, or written by robot code), and shows the match-wide
     * pick on it; with {@code all}, a default, too. While an OpMode runs, a pick on it is refused: it goes back at once,
     * so it always shows what the robot uses. Caller holds MATCH_LOCK.
     */
    private static void syncChooser(boolean all) {
        Topic c = Kinetic.store().get(CHOOSER_TOPIC);
        if (c == null || !"chooser".equals(c.kind())) {
            chooser = null;
            return;
        }
        synchronized (c) { // a pick on the dashboard waits, so it is never written over
            String n = normAlliance(c.value());
            long sets = c.dashboardSetCount();
            boolean first = c != chooser;
            boolean person = first ? sets > 0 : sets != chooserSets;
            boolean code = !first && !person && n != null && !n.equals(chooserShown) && !n.equals(matchAlliance);
            boolean running = opModeRunning();
            if (running && first && person) return; // picked before it was read here: it counts once the OpMode ends
            String shown = chooserShown;
            boolean codePicked = picks != chooserPicks; // Kinetic.setAlliance: the only pick while an OpMode runs
            chooser = c;
            chooserSets = sets;
            chooserShown = n;
            chooserPicks = picks;
            if (running && (first || !codePicked)) {
                if (n == null || shown == null || n.equals(shown) || !person && !code) return;
                refused();
                showChoice(c, shown);
                return;
            }
            if (n != null && !running) {
                // of two picks since the last call, the later one counts, whichever control it was made on
                if (code || person && (!alliancePicked || c.dashboardSetNanos() - pickedAt >= 0)) {
                    pick(n, person ? c.dashboardSetNanos() : System.nanoTime());
                    chooserPicks = picks;
                } else if (first && matchAlliance == null) {
                    useDefault(n); // what the chooser starts on
                }
            }
            String a = matchAlliance;
            if (a != null && !a.equals(n) && (alliancePicked || all)) showChoice(c, a);
        }
    }

    /** Shows an alliance on the chooser, with its own option. Caller holds MATCH_LOCK and the topic's lock. */
    private static void showChoice(Topic c, String a) {
        Object options = c.meta() == null ? null : c.meta().get("options");
        if (!(options instanceof String[])) return;
        for (String o : (String[]) options) {
            if (!a.equals(normAlliance(o))) continue;
            Kinetic.store().setValue(c, o, KineticCore.now());
            chooserShown = a;
            return;
        }
    }

    /** Says once per run that a pick on a dashboard is not used. */
    private static void refused() {
        Kinetic.logOnce("alliance-running-" + opModeTransitions(), "warn", "The alliance cannot change while an OpMode"
                + " runs; stop it or change it in INIT");
    }

    /** For KineticAuto: its "Auto/Alliance" chooser shows the match-wide alliance, a default included. Returns it. */
    public static String showOnChooser() {
        return showOnChooser(null);
    }

    /** The same with the alliance to use while none is known (the project's), so the chooser never shows a forgotten one. */
    public static String showOnChooser(String none) {
        if (Kinetic.off()) return matchAlliance;
        synchronized (MATCH_LOCK) {
            if (alliance() == null) useDefault(normAlliance(none));
            syncChooser(true);
            return alliance();
        }
    }

    /**
     * For KineticAuto: this OpMode's auto is fixed to an alliance ("red", "blue", or null for not), whatever anybody
     * picked. Until the OpMode ends the topic says so. Returns the pick that is not used, or null.
     */
    public static String fixAlliance(String a) {
        synchronized (MATCH_LOCK) {
            fixed = normAlliance(a);
            fixedRun = opModeTransitions();
            fixedInInit = "INIT".equals(Kinetic.core().opModeState());
            return fixed == null || !alliancePicked || fixed.equals(matchAlliance) ? null : matchAlliance;
        }
    }

    /** See {@link Kinetic#alliance()}. */
    static String alliance() {
        return alliance(null);
    }

    /** See {@link Kinetic#alliance(String)}. */
    static String alliance(String defaultAlliance) {
        String def = normAlliance(defaultAlliance);
        if (def == null && defaultAlliance != null && !defaultAlliance.trim().isEmpty()) {
            Kinetic.logOnce("alliance-word-" + defaultAlliance, "warn", "Kinetic.alliance(\"" + defaultAlliance
                    + "\"): the default alliance is not red or blue, so it is not used: write \"red\" or \"blue\"");
        }
        if (Kinetic.off()) {
            if (def == null) return matchAlliance;
            synchronized (MATCH_LOCK) {
                useDefault(def);
                return matchAlliance;
            }
        }
        try {
            synchronized (MATCH_LOCK) {
                Topic t = allianceTopic();
                synchronized (t) { // a pick on the dashboard waits, so it is never written over
                    readAllianceTopic(t);
                }
                syncChooser(false);
                useDefault(def);
                synchronized (t) {
                    readAllianceTopic(t);
                    allianceTopic(); // the meta
                    String a = matchAlliance;
                    String want = a == null ? "" : a;
                    if (!want.equals(t.value())) Kinetic.store().setValue(t, want, KineticCore.now());
                    return a;
                }
            }
        } catch (Throwable e) {
            Kinetic.failOnce("alliance", Kinetic.ALLIANCE_TOPIC, e);
            return matchAlliance;
        }
    }

    /** Takes what a dashboard wrote to the topic since the last call. Caller holds MATCH_LOCK and the topic's lock. */
    private static void readAllianceTopic(Topic t) {
        long sets = t.dashboardSetCount();
        if (sets == allianceSetsSeen) return;
        allianceSetsSeen = sets;
        if (sets == 0 || alliancePicked && t.dashboardSetNanos() - pickedAt < 0) return; // a later pick came first
        String asked = normAlliance(t.value());
        if (opModeRunning()) {
            refused();
        } else if (asked != null) {
            // An app before 1.9.29 also fills an empty topic with the alliance it remembers, in lower case: no pick.
            // "Red" and "Blue" are always a person's.
            boolean filled = matchAlliance == null && asked.equals(t.value());
            if (filled) matchAlliance = asked;
            else pick(asked, t.dashboardSetNanos());
        }
    }

    /** See {@link Kinetic#setAlliance}. */
    static void setAlliance(String alliance) {
        String n = normAlliance(alliance);
        synchronized (MATCH_LOCK) {
            if (n == null) {
                matchAlliance = null;
                alliancePicked = false;
            } else if (!alliancePicked || !n.equals(matchAlliance)) { // code may call this in every loop
                pick(n, System.nanoTime());
            }
            if (Kinetic.off()) return;
            try {
                Topic t = allianceTopic();
                allianceSetsSeen = t.dashboardSetCount(); // robot code wins over an edit it did not read yet
                String want = n == null ? "" : n;
                if (!want.equals(t.value())) Kinetic.store().setValue(t, want, KineticCore.now());
            } catch (Throwable e) {
                Kinetic.failOnce("setAlliance", Kinetic.ALLIANCE_TOPIC, e);
            }
        }
    }
    /** See {@link Kinetic#driveMode(Kinetic.DriveMode)}. */
    static DriveMode driveMode(DriveMode def) {
        if (def == null) def = DriveMode.ROBOT;
        if (Kinetic.off()) {
            DriveMode c = chosenMode;
            DriveMode cur = c != null ? c : def;
            lastMode = cur; // toggleDriveMode switches from the mode in use, in competition mode too
            return cur;
        }
        try {
            synchronized (MATCH_LOCK) {
                Topic req = Kinetic.store().get(Kinetic.DRIVE_MODE_REQUEST_TOPIC);
                if (req == null || !req.writable() || !Topic.STRING.equals(req.type())) {
                    req = Kinetic.store().define(Kinetic.DRIVE_MODE_REQUEST_TOPIC, Topic.STRING, "text", true,
                            REQUEST_META, "");
                }
                Object rv = req.value();
                if (rv instanceof String && !((String) rv).isEmpty()) {
                    DriveMode m = DriveMode.parse((String) rv);
                    if (m != null) chosenMode = m;
                    else Kinetic.logOnce("drive-mode-request", "warn",
                            "Drive mode request '" + rv + "' is not field or robot");
                    Kinetic.store().setValue(req, "", KineticCore.now());
                }
                DriveMode c = chosenMode;
                DriveMode cur = c != null ? c : def;
                lastMode = cur;
                publishMode(cur);
                return cur;
            }
        } catch (Throwable e) {
            Kinetic.failOnce("driveMode", Kinetic.DRIVE_MODE_TOPIC, e);
            DriveMode c = chosenMode;
            return c != null ? c : def;
        }
    }

    /** See {@link Kinetic#setDriveMode}. */
    static void setDriveMode(DriveMode mode) {
        if (mode == null) return;
        synchronized (MATCH_LOCK) {
            chosenMode = mode;
            lastMode = mode;
            if (Kinetic.off()) return;
            try {
                publishMode(mode);
            } catch (Throwable e) {
                Kinetic.failOnce("setDriveMode", Kinetic.DRIVE_MODE_TOPIC, e);
            }
        }
    }

    /** See {@link Kinetic#toggleDriveMode}. */
    static DriveMode toggleDriveMode() {
        DriveMode cur;
        synchronized (MATCH_LOCK) {
            DriveMode c = chosenMode;
            cur = c != null ? c : (lastMode != null ? lastMode : DriveMode.ROBOT);
        }
        DriveMode next = cur == DriveMode.FIELD ? DriveMode.ROBOT : DriveMode.FIELD;
        setDriveMode(next);
        return next;
    }

    /** Caller holds MATCH_LOCK and checked off(). */
    private static void publishMode(DriveMode m) {
        Map<String, Object> meta = headingUsed ? MODE_META_RESET : MODE_META;
        Topic t = Kinetic.store().get(Kinetic.DRIVE_MODE_TOPIC);
        if (t == null || t.writable() || !Topic.STRING.equals(t.type()) || t.meta() != meta) {
            t = Kinetic.store().define(Kinetic.DRIVE_MODE_TOPIC, Topic.STRING, null, false, meta, m.wire());
        }
        if (!m.wire().equals(t.value())) Kinetic.store().setValue(t, m.wire(), KineticCore.now());
    }

    /** See {@link Kinetic#resetHeading}. */
    static void resetHeading() {
        synchronized (MATCH_LOCK) {
            resetPending = true;
        }
    }

    /** How many OpMode transitions the core has published (one per INIT, START, and STOP); -1 when unknown. */
    private static long opModeTransitions() {
        Topic t = Kinetic.store().get("Robot/OpModeState");
        return t == null ? -1 : t.writeCount();
    }

    /** See {@link Kinetic#driveHeading}. */
    static double driveHeading(double headingRad) {
        if (Double.isNaN(headingRad) || Double.isInfinite(headingRad)) return 0;
        try {
            synchronized (MATCH_LOCK) {
                boolean live = !Kinetic.off();
                if (live) {
                    if (!headingUsed) {
                        headingUsed = true;
                        DriveMode m = lastMode;
                        if (m != null) publishMode(m);
                    }
                    Topic b = InputTopics.input(Kinetic.RESET_HEADING_TOPIC, Topic.BOOLEAN, "button", Boolean.FALSE);
                    if (Kinetic.store().consumeButton(b)) resetPending = true;
                }
                long run = opModeTransitions();
                boolean init = "INIT".equals(Kinetic.core().opModeState());
                if (hasReset && run != resetRun && !(resetInInit && run == resetRun + 1 && !init)) hasReset = false;
                if (resetPending) {
                    resetPending = false;
                    hasReset = true;
                    resetHeadingRad = headingRad;
                    resetRun = run;
                    resetInInit = init;
                }
                double fwd = hasReset ? resetHeadingRad : allianceForward(live ? alliance() : matchAlliance);
                return Kinetic.Units.wrapRadians(headingRad - fwd);
            }
        } catch (Throwable e) {
            Kinetic.failOnce("driveHeading", Kinetic.RESET_HEADING_TOPIC, e);
            return Kinetic.Units.wrapRadians(headingRad);
        }
    }

    /** The field heading that points away from an alliance's wall in the field frame; 0 for no alliance. */
    static double allianceForward(String alliance) {
        if (alliance == null) return 0;
        boolean red = "red".equals(alliance);
        if ("ftc".equals(FieldMeta.fieldFrame)) return red ? Math.PI / 2 : -Math.PI / 2;
        return red ? 0 : Math.PI;
    }

    /** Forgets the match alliance, the drive mode, and the heading reset (tests). */
    static void resetMatchForTests() {
        synchronized (MATCH_LOCK) {
            matchAlliance = null;
            alliancePicked = false;
            allianceSetsSeen = -1;
            chooser = null;
            fixed = null;
            allianceMeta = null;
            chosenMode = null;
            lastMode = null;
            headingUsed = false;
            resetPending = false;
            hasReset = false;
            resetHeadingRad = 0;
            resetRun = Long.MIN_VALUE;
            resetInInit = false;
        }
    }
}
