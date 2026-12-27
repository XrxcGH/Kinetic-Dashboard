// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.Kinetic.DriveMode;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import java.util.Collections;
import java.util.Map;

/** What lasts for the robot app's session: the match-wide alliance, the drive mode, and the heading reset. */
final class MatchState {
    private static final Object MATCH_LOCK = new Object();
    private static final Map<String, Object> ALLIANCE_META = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.MATCH_ALLIANCE, KineticRoles.META_LABEL, "Alliance"));
    /** The alliance is an OpMode's default (or the app filled it in): nobody picked it. */
    private static final Map<String, Object> ALLIANCE_META_DEFAULT = Collections.unmodifiableMap(
            Json.obj(KineticRoles.META_ROLE, KineticRoles.MATCH_ALLIANCE, KineticRoles.META_LABEL, "Alliance",
                    "default", Boolean.TRUE));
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
    private static long allianceSetsSeen = -1; // the dashboard set count of the alliance topic last handled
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
     * Handles the dashboard's alliance edits on the broadcaster thread too, so an edit made while no OpMode runs is taken
     * then, even when robot code first reads {@link Kinetic#alliance()} after START (and one made while an OpMode runs is
     * refused at once).
     */
    static final Runnable ALLIANCE_HOOK = new Runnable() {
        @Override
        public void run() {
            // never defines the topic itself
            if (!Kinetic.off() && Kinetic.store().get(Kinetic.ALLIANCE_TOPIC) != null) alliance();
        }
    };

    /**
     * The match topic, defined on first use (so the dashboard can write it only once robot code reads it). Its meta
     * says whether the alliance is only a default. Caller holds MATCH_LOCK.
     */
    private static Topic allianceTopic() {
        Map<String, Object> meta = matchAlliance != null && !alliancePicked ? ALLIANCE_META_DEFAULT : ALLIANCE_META;
        Topic t = Kinetic.store().get(Kinetic.ALLIANCE_TOPIC);
        if (t != null && t.writable() && Topic.STRING.equals(t.type()) && t.meta() == meta) return t;
        String a = matchAlliance;
        t = Kinetic.store().define(Kinetic.ALLIANCE_TOPIC, Topic.STRING, "text", true, meta, a == null ? "" : a);
        Kinetic.core().addCycleHook(ALLIANCE_HOOK);
        return t;
    }

    /** Uses an OpMode's default ("red", "blue", or null for none) unless somebody picked. Caller holds MATCH_LOCK. */
    private static void useDefault(String def) {
        if (def != null && !alliancePicked) matchAlliance = def;
    }

    /** See {@link Kinetic#alliance()}. */
    static String alliance() {
        return alliance(null);
    }

    /** See {@link Kinetic#alliance(String)}. */
    static String alliance(String defaultAlliance) {
        String def = normAlliance(defaultAlliance);
        if (Kinetic.off()) {
            if (def == null) return matchAlliance;
            synchronized (MATCH_LOCK) {
                useDefault(def);
                return matchAlliance;
            }
        }
        try {
            synchronized (MATCH_LOCK) {
                // before the topic exists: the app answers an empty one with the alliance it remembers
                if (Kinetic.store().get(Kinetic.ALLIANCE_TOPIC) == null) useDefault(def);
                Topic t = allianceTopic();
                synchronized (t) { // a pick on the dashboard waits, so it is never written over
                    long sets = t.dashboardSetCount();
                    if (sets != allianceSetsSeen) {
                        allianceSetsSeen = sets;
                        String asked = normAlliance(t.value());
                        if (sets > 0) {
                            if (opModeRunning()) {
                                Kinetic.logOnce("alliance-running", "warn", "The alliance cannot change while an OpMode"
                                        + " runs; stop it or change it in INIT");
                            } else if (asked != null) {
                                // the app also sends its alliance by itself, but only while the robot knows none
                                alliancePicked = matchAlliance != null;
                                matchAlliance = asked;
                            }
                        }
                    }
                    useDefault(def);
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

    /** See {@link Kinetic#setAlliance}. */
    static void setAlliance(String alliance) {
        String n = normAlliance(alliance);
        synchronized (MATCH_LOCK) {
            matchAlliance = n;
            alliancePicked = n != null;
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
