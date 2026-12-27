// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.RouteTopics;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Runs Auto Builder autos on the robot. Static, like {@link Kinetic}:
 * <pre>
 *   // init()
 *   KineticNamedCommands.register("intake", ...);
 *   KineticAuto.configure(myDrivetrain);
 *   // init_loop()
 *   KineticAuto.initLoop();          // dashboard chooser "Auto/Routine", alliance chooser, hot reload, route preview
 *   // start()
 *   KineticAuto.start();
 *   // loop()
 *   KineticAuto.update();
 *   // stop()
 *   KineticAuto.stop();
 * </pre>
 * Files come from {@link AutoFiles} (SD card copies sent by the desktop app, else the copies built into the robot app;
 * newer wins); they reload when they change, until the auto starts. Paths are flipped for the other alliance as the
 * project says. Coordinates are the project frame (kinetic.project.json "frame"); the drivetrain reads and drives in it.
 * <p>
 * Call everything from the OpMode thread. No method throws: failures are logged, listed in {@link #warnings()} (topic
 * "Kinetic/Auto/Warnings"), and leave the robot stopped. Published topics: Field/Auto (route plan), Field/AutoStep,
 * Field/Target, Field/AutoPose, Field/AutoTrajectory, Kinetic/Auto/Status, Name, Path, Time, Error/X, Error/Y,
 * Error/Rotation, Error/Distance, Commands, Autos, Warnings, and the choosers Auto/Routine and Auto/Alliance; once a
 * pathfind leg runs, also Kinetic/Auto/Pathfind/Goal, Status, Error, Name, and Run (see {@link #pathfindTo}).
 * Points are published in {@link Kinetic#fieldFrame()} (pedro when the robot code names none).
 */
public final class KineticAuto {
    private KineticAuto() {
    }

    /** Runner options; change them in KineticAutoOpMode.configure or before KineticAuto.configure. */
    public static final class Options {
        /**
         * "red", "blue", or null = the alliance somebody picked, else {@link #defaultAlliance}, else the match-wide
         * {@link Kinetic#alliance()} when known, else the project's default alliance.
         */
        public String alliance = null;
        /** Resets the drivetrain pose to the auto's starting pose at start (AND the auto file's resetPose). */
        public boolean resetPose = true;
        /** "warn" or "refuse" to start an auto whose paths enter no-go areas; null = the project's collisionMode. */
        public String collisionMode = null;
        /** Dashboard chooser that lists the autos. */
        public String chooserTopic = "Auto/Routine";
        /** Publishes the "Auto/Alliance" chooser (Red, Blue) when the project flips paths for the other alliance. */
        public boolean allianceChooser = true;
        /** Publishes the route plan, progress, target, pose, errors, and status topics. */
        public boolean publish = true;
        /**
         * The auto to run when none is loaded and nobody picked one on the dashboard (always in competition mode); also
         * what the chooser shows then. A pick stays for the next runs, until the robot app restarts. Null or empty = the
         * first auto by name. A name that is not on the robot = none: a warning says so, and START runs nothing until
         * somebody picks an auto. A loaded auto ({@link KineticAuto#load}) still wins.
         */
        public String defaultAuto = null;
        /**
         * "red" or "blue": the alliance while nobody picked one, whatever the OpMode before this one ran for; the
         * dashboard shows it. A pick on the dashboard, {@link KineticAuto#setAlliance}, and
         * {@link Kinetic#setAlliance} win in every OpMode until the robot app restarts; {@link #alliance} wins in this
         * one. Null = the alliance of the last OpMode, or the project's default alliance when none ran.
         */
        public String defaultAlliance = null;

        Options copy() {
            Options o = new Options();
            o.alliance = alliance;
            o.defaultAuto = defaultAuto;
            o.defaultAlliance = defaultAlliance;
            o.resetPose = resetPose;
            o.collisionMode = collisionMode;
            o.chooserTopic = chooserTopic == null || chooserTopic.isEmpty() ? "Auto/Routine" : chooserTopic;
            o.allianceChooser = allianceChooser;
            o.publish = publish;
            return o;
        }
    }

    public static final String STATUS_IDLE = "idle";
    public static final String STATUS_READY = "ready";
    public static final String STATUS_RUNNING = "running";
    public static final String STATUS_FINISHED = "finished";
    public static final String STATUS_ERROR = "error";

    static final String T_ROUTE = "Auto";
    static final String T_TARGET = "Target";
    static final String T_POSE = "AutoPose";
    static final String T_TRAJECTORY = "AutoTrajectory";
    static final String T_STATUS = "Kinetic/Auto/Status";
    static final String T_NAME = "Kinetic/Auto/Name";
    static final String T_PATH = "Kinetic/Auto/Path";
    static final String T_TIME = "Kinetic/Auto/Time";
    static final String T_ERR_X = "Kinetic/Auto/Error/X";
    static final String T_ERR_Y = "Kinetic/Auto/Error/Y";
    static final String T_ERR_ROT = "Kinetic/Auto/Error/Rotation";
    static final String T_ERR_DIST = "Kinetic/Auto/Error/Distance";
    static final String T_COMMANDS = "Kinetic/Auto/Commands";
    /** Parallel to T_COMMANDS: each name's library; absent while every name is Kinetic's. */
    static final String T_COMMAND_SOURCES = "Kinetic/Auto/CommandSources";
    static final String T_AUTOS = "Kinetic/Auto/Autos";
    static final String T_WARNINGS = "Kinetic/Auto/Warnings";
    static final String T_ALLIANCE = "Auto/Alliance";
    /** double[] {x, y, headingRad} of the running pathfind leg's goal (published frame, flipped for the alliance). */
    static final String T_PF_GOAL = "Kinetic/Auto/Pathfind/Goal";
    /** "running", "finished", "failed", "interrupted", or "idle" (after reset). */
    static final String T_PF_STATUS = "Kinetic/Auto/Pathfind/Status";
    /** Why the last pathfind leg failed, else "". */
    static final String T_PF_ERROR = "Kinetic/Auto/Pathfind/Error";
    /** The linked waypoint of an Auto Builder Pathfind to step, else "". */
    static final String T_PF_NAME = "Kinetic/Auto/Pathfind/Name";
    /** Counts pathfind legs (a new leg with the same goal is still new). */
    static final String T_PF_RUN = "Kinetic/Auto/Pathfind/Run";
    static final String PF_RUNNING = "running";
    static final String PF_FINISHED = "finished";
    static final String PF_FAILED = "failed";
    static final String PF_INTERRUPTED = "interrupted";
    private static final int MAX_WARNINGS = 50;
    private static final double RELOAD_PERIOD_S = 1.0;

    /** A loaded auto: its files and what was built from them for one alliance. */
    private static final class Loaded {
        String name;
        KineticAutoFile auto;
        /** Paths as stored (drawn for the default alliance). */
        final Map<String, KineticPath> paths = new LinkedHashMap<String, KineticPath>();
        String alliance;
        final Map<String, KineticPath> flipped = new LinkedHashMap<String, KineticPath>();
        final Map<String, KineticTrajectory> trajs = new LinkedHashMap<String, KineticTrajectory>();
        KineticAutoPlan plan;
        final List<KineticCollision.Issue> issues = new ArrayList<KineticCollision.Issue>();
        /** Errors reading the files (kept across rebuilds). */
        final List<String> fileErrors = new ArrayList<String>();
        /** fileErrors plus everything that keeps the auto from running for the built alliance. */
        final List<String> errors = new ArrayList<String>();
    }

    // configuration
    private static KineticDrivetrain drivetrain;
    private static Options options = new Options();
    private static AutoFiles filesOverride;
    private static String explicitAlliance;
    /**
     * The "Auto/Alliance" chooser, its dashboard set count, and the match-wide alliance when it was read last. Kept
     * across OpModes: a pick between two runs counts.
     */
    private static Topic allianceTopic;
    private static long allianceSets;
    private static String allianceMatch;
    /** What {@link #alliance()} last left in the chooser in this OpMode; null = not read yet. */
    private static String allianceShown;
    private static final String[] ALLIANCE_OPTIONS = {"Red", "Blue"};
    /**
     * The auto a person picked last on the dashboard (null = none), the chooser it was picked on, and that chooser's
     * dashboard set count. Kept across OpModes: a picked auto that is gone must not become another one.
     */
    private static String pick;
    private static Topic pickTopic;
    private static long pickSets;
    /** What {@link #chooser()} last left in the chooser in this OpMode; null = not read yet. */
    private static String shown;

    // files
    private static KineticProject project;
    private static String[] autoNames;
    private static String lastStamp;
    private static double lastCheckS = Double.NEGATIVE_INFINITY;
    private static String failedAttempt;
    private static final Map<String, KineticPath> pathCache = new HashMap<String, KineticPath>();
    private static final Map<String, String> pathErrors = new HashMap<String, String>();
    private static final Map<String, KineticTrajectory> trajCache = new HashMap<String, KineticTrajectory>();
    private static Loaded loaded;

    // running
    private static KineticCommand root;
    private static boolean running;
    private static boolean finished;
    private static double startS;
    private static double endS;
    private static double[] currentPose;
    private static KineticHolonomicController controller;
    /** The alliance the running auto was started for (paths that start later never switch alliances mid-run). */
    private static String runAlliance;

    // publishing
    private static final LinkedHashSet<String> warnings = new LinkedHashSet<String>();
    private static final LinkedHashSet<String> projectWarnings = new LinkedHashSet<String>();
    private static boolean warningsDirty = true;
    private static String status = STATUS_IDLE;
    private static String publishedStatus = null;
    private static int step = Integer.MIN_VALUE;
    private static String currentPath = null;
    private static int publishedCommandsVersion = -1;
    private static String publishedAutos = null;
    /** Pathfind legs started since the robot app started (Kinetic/Auto/Pathfind/Run); 0 = none published yet. */
    private static int pathfindRuns = 0;

    static {
        installSink();
    }

    private static void installSink() {
        KineticCommands.warningSink = new KineticCommands.WarningSink() {
            @Override
            public void warn(String message) {
                KineticAuto.warn(message);
            }
        };
    }

    // ------------------------------------------------------------------------------------------------ configuration

    /** Uses this drivetrain with default options. */
    public static void configure(KineticDrivetrain drivetrain) {
        configure(drivetrain, null);
    }

    /** Uses this drivetrain and options (a copy is kept). Loads the project file. */
    public static synchronized void configure(KineticDrivetrain dt, Options opts) {
        try {
            installSink();
            if (running) stopInternal();
            drivetrain = dt;
            options = opts == null ? new Options() : opts.copy();
            if (dt == null) warn("KineticAuto.configure got no drivetrain; autos cannot drive");
            ensureProject();
            setStatus(loaded != null && loaded.errors.isEmpty() ? STATUS_READY : STATUS_IDLE);
            publishLists(true);
            publishWarnings();
        } catch (Throwable t) {
            fail("configure", t);
        }
    }

    /**
     * Forgets the drivetrain, options, loaded auto, caches, warnings, and the file source (tests and a new OpMode).
     * Named commands are kept (KineticAutoOpMode clears them itself).
     */
    public static synchronized void reset() {
        try {
            if (running) readAllianceChooser();
            if (running && root != null) {
                try {
                    root.end(true);
                } catch (Throwable ignored) {
                }
            }
            if (drivetrain != null) {
                try {
                    drivetrain.driveFieldRelative(0, 0, 0);
                } catch (Throwable ignored) {
                }
            }
        } finally {
            drivetrain = null;
            options = new Options();
            filesOverride = null;
            explicitAlliance = null;
            allianceShown = null;
            shown = null;
            runAlliance = null;
            project = null;
            autoNames = null;
            lastStamp = null;
            lastCheckS = Double.NEGATIVE_INFINITY;
            failedAttempt = null;
            pathCache.clear();
            pathErrors.clear();
            trajCache.clear();
            loaded = null;
            root = null;
            running = false;
            finished = false;
            startS = 0;
            endS = 0;
            currentPose = null;
            controller = null;
            warnings.clear();
            projectWarnings.clear();
            warningsDirty = true;
            status = STATUS_IDLE;
            publishedStatus = null;
            step = Integer.MIN_VALUE;
            currentPath = null;
            publishedCommandsVersion = -1;
            publishedAutos = null;
            // the last OpMode's leg must not stay on the dashboard's field
            if (pathfindRuns > 0) Kinetic.put(T_PF_STATUS, "idle");
            installSink();
        }
    }

    /**
     * Reads files from this store instead of the robot server's (tests, the simulator, tools); null restores
     * KineticCore.get().autoFiles(). Clears the loaded auto.
     */
    public static synchronized void setFiles(AutoFiles files) {
        filesOverride = files;
        project = null;
        autoNames = null;
        lastStamp = null;
        lastCheckS = Double.NEGATIVE_INFINITY;
        failedAttempt = null;
        pathCache.clear();
        pathErrors.clear();
        trajCache.clear();
        loaded = null;
    }

    static AutoFiles files() {
        AutoFiles f = filesOverride;
        return f != null ? f : KineticCore.get().autoFiles();
    }

    /** The project (kinetic.project.json, or the defaults when there is none). Never null. */
    public static synchronized KineticProject project() {
        try {
            ensureProject();
        } catch (Throwable t) {
            fail("project", t);
        }
        return project != null ? project : KineticProject.defaults();
    }

    /**
     * The field side (inches) of the project on the robot, for frame conversions; {@code fallback} when the robot has no
     * kinetic.project.json. Reads the file, so call it once at INIT, not in a loop. Never throws.
     */
    public static double fieldSizeIn(double fallback) {
        String text;
        try {
            text = readText(AutoFiles.PROJECT_FILE);
        } catch (Throwable t) {
            return fallback;
        }
        if (text == null) return fallback;
        try {
            return KineticProject.parse(text, new ArrayList<String>()).fieldSizeIn;
        } catch (RuntimeException e) {
            return KineticProject.DEFAULT_FIELD_SIZE_IN; // what the autos use for a file that cannot be read
        }
    }

    // ------------------------------------------------------------------------------------------------ files

    private static String readText(String rel) {
        byte[] b = files().read(rel);
        return b == null ? null : new String(b, java.nio.charset.Charset.forName("UTF-8"));
    }

    private static void ensureProject() {
        if (project != null) return;
        projectWarnings.clear();
        String text = readText(AutoFiles.PROJECT_FILE);
        if (text == null) {
            project = KineticProject.defaults();
            String missing = "kinetic.project.json is not on the robot: the robot's size, drivetrain, and gains are"
                    + " the library's defaults, not yours. Send the project from the Auto Builder";
            projectWarnings.add(missing);
            logOnce(missing);
            warningsDirty = true;
            return;
        }
        try {
            List<String> w = new ArrayList<String>();
            project = KineticProject.parse(text, w);
            for (String s : w) projectWarnings.add("kinetic.project.json: " + s);
        } catch (RuntimeException e) {
            project = KineticProject.defaults();
            projectWarnings.add("kinetic.project.json cannot be read (" + e.getMessage() + "); the defaults are used");
        }
        for (String s : projectWarnings) logOnce(s);
        warningsDirty = true;
    }

    private static String[] names() {
        if (autoNames == null) autoNames = files().names(AutoFiles.AUTOS_DIR);
        return autoNames;
    }

    /** The parsed path (cached); null when it is missing or invalid (the reason is in pathErrors). */
    private static KineticPath path(String name) {
        if (pathCache.containsKey(name)) return pathCache.get(name);
        if (pathErrors.containsKey(name)) return null;
        String rel = AutoFiles.pathFile(name);
        if (!AutoFiles.validPath(rel)) {
            pathErrors.put(name, "Path “" + name + "” has a name that cannot be a file name");
            return null;
        }
        String text = readText(rel);
        if (text == null) {
            pathErrors.put(name, "Path “" + name + "” does not exist on the robot");
            return null;
        }
        try {
            List<String> w = new ArrayList<String>();
            KineticPath p = KineticPath.parse(text, name, w);
            for (String s : w) warn("Path “" + name + "”: " + s);
            pathCache.put(name, p);
            return p;
        } catch (RuntimeException e) {
            pathErrors.put(name, "Path “" + name + "” cannot be read: " + e.getMessage());
            return null;
        }
    }

    /** Trajectory of a path for an alliance (cached; CPU only). Null on failure (error[0] says why). */
    private static KineticTrajectory trajectory(String name, String alliance, KineticPath p, String[] error) {
        String key = name + "|" + alliance;
        KineticTrajectory t = trajCache.get(key);
        if (t != null) return t;
        t = KineticTrajectoryGenerator.tryGenerate(p.forAlliance(project(), alliance), project(), error);
        if (t != null) trajCache.put(key, t);
        return t;
    }

    /** Checks the files at most once a second (always when force); reloads what changed. True when something did. */
    private static boolean checkFiles(boolean force) {
        double now = KineticCommands.nowS();
        if (!force && now - lastCheckS < RELOAD_PERIOD_S) return false;
        lastCheckS = now;
        String stamp = files().stamp();
        if (stamp.equals(lastStamp)) return false;
        boolean first = lastStamp == null;
        lastStamp = stamp;
        if (first && project != null && loaded == null) {
            autoNames = null;
            return false;
        }
        project = null;
        autoNames = null;
        failedAttempt = null;
        pathCache.clear();
        pathErrors.clear();
        trajCache.clear();
        ensureProject();
        if (loaded != null && !running) {
            String name = loaded.name;
            loaded = null;
            if (!first) log("info", "Auto files changed; reloading “" + name + "”");
            load(name);
        }
        return true;
    }

    // ------------------------------------------------------------------------------------------------ choosers

    /** Sorted names of the autos on the robot. */
    public static synchronized String[] autos() {
        try {
            return names().clone();
        } catch (Throwable t) {
            fail("autos", t);
            return new String[0];
        }
    }

    /**
     * Publishes and reads the auto chooser (options.chooserTopic); "" when there are no autos. When nobody picked on the
     * dashboard (as in competition mode) it returns the loaded auto, else options.defaultAuto, else the first auto by
     * name, and the chooser shows it. When the picked auto, the loaded auto, or options.defaultAuto is not on the robot,
     * it returns "" instead of an auto that nobody chose.
     */
    public static synchronized String chooser() {
        try {
            String[] n = names();
            if (n.length == 0) return "";
            String want = loaded != null ? loaded.name : hasDefaultAuto() ? options.defaultAuto : n[0];
            String def = contains(n, want) ? want : "";
            Kinetic.chooser(options.chooserTopic, n, def);
            Topic t = Kinetic.isCompetitionMode() ? null : KineticCore.get().topics().get(options.chooserTopic);
            if (t == null) return def;
            synchronized (t) { // a pick on the dashboard waits, so it is never written over
                return choose(t, n, def);
            }
        } catch (Throwable t) {
            fail("chooser", t);
            return "";
        }
    }

    private static boolean hasDefaultAuto() {
        return options.defaultAuto != null && !options.defaultAuto.trim().isEmpty();
    }

    /**
     * The chooser's auto. It may still hold an earlier OpMode's default, so it counts only when a person picked it, or
     * robot code wrote it in this OpMode; else {@code def}. The caller holds the topic's lock.
     */
    private static String choose(Topic t, String[] n, String def) {
        String v = String.valueOf(t.value());
        long sets = t.dashboardSetCount();
        if (t != pickTopic) {
            pickTopic = t;
            pickSets = 0;
            pick = null;
        }
        boolean fresh = sets != pickSets;
        if (fresh) {
            pickSets = sets;
            pick = v;
        } else if (shown != null && !shown.equals(v)) {
            return contains(n, v) ? v : def;
        }
        String sel = def;
        if (contains(n, pick)) {
            sel = pick;
        } else if (pick != null) {
            // gone: only an auto loaded after this was seen is a new choice, not what init() or the default loaded
            if ((fresh || shown == null) && !running) loaded = null;
            sel = loaded != null && contains(n, loaded.name) ? loaded.name : "";
        }
        if (!sel.equals(v)) KineticCore.get().topics().setValue(t, sel, KineticCore.now());
        shown = sel;
        return sel;
    }

    /** Why there is no auto to start: none on the robot, or the picked or the default auto is not one of them. */
    private static String noAutoMessage() {
        if (names().length > 0 && pick != null && !Kinetic.isCompetitionMode() && !contains(names(), pick)) {
            return "The picked auto “" + pick + "” is not on the robot. Pick an auto: without one, START runs nothing";
        }
        if (names().length == 0 || !hasDefaultAuto()) {
            return "There are no autos on the robot; send one from the Auto Builder";
        }
        return "The default auto “" + options.defaultAuto + "” is not on the robot. Pick an auto: without one, START"
                + " runs nothing";
    }

    private static boolean contains(String[] a, String v) {
        if (v == null) return false;
        for (String s : a) if (s.equals(v)) return true;
        return false;
    }

    private static String normAlliance(String a) {
        if (a == null) return null;
        String s = a.trim().toLowerCase(Locale.ROOT);
        return "red".equals(s) || "blue".equals(s) ? s : null;
    }

    /** "Red" or "Blue": the chooser's option for an alliance. */
    private static String allianceOption(String a) {
        return "blue".equals(a) ? "Blue" : "Red";
    }

    /**
     * "red" or "blue": setAlliance (until the match-wide alliance changes after it), else options.alliance, else the
     * alliance somebody picked (the dashboard's alliance chip or "Auto/Alliance" chooser, or robot code), else
     * options.defaultAlliance, else the match-wide {@link Kinetic#alliance()} of the last OpMode, else the project's
     * default. While nobody picked, the OpMode's own alliance becomes the match-wide one. So does a pick on the chooser
     * while no auto runs, and the chooser shows the match-wide alliance, so the two never disagree.
     */
    public static synchronized String alliance() {
        try {
            if (explicitAlliance != null) {
                String match = Kinetic.alliance();
                if (match == null || match.equals(explicitAlliance)) return explicitAlliance;
                explicitAlliance = null; // the match-wide alliance changed after setAlliance: the newest pick wins
            }
            String o = normAlliance(options.alliance);
            if (o != null) {
                Kinetic.alliance(o); // TeleOp and the dashboard get it, too, unless somebody picked
                return o;
            }
            KineticProject p = project();
            boolean chooser = options.allianceChooser && !"none".equals(p.allianceFlip);
            if (chooser) readAllianceChooser();
            String match = Kinetic.alliance(options.defaultAlliance);
            if (!chooser) return match != null ? match : p.defaultAlliance;
            String n = normAlliance(Kinetic.chooser(T_ALLIANCE, ALLIANCE_OPTIONS,
                    allianceOption(match != null ? match : p.defaultAlliance)));
            Topic t = Kinetic.isCompetitionMode() ? null : KineticCore.get().topics().get(T_ALLIANCE);
            if (t != null) {
                synchronized (t) { // a pick that came since is read next time, not written over
                    if (t != allianceTopic || t.dashboardSetCount() == allianceSets) {
                        if (match != null && !match.equals(n)) {
                            KineticCore.get().topics().setValue(t, allianceOption(match), KineticCore.now());
                            n = match;
                        }
                        allianceTopic = t;
                        allianceSets = t.dashboardSetCount();
                        allianceMatch = match;
                        allianceShown = n;
                    }
                }
            }
            return match != null ? match : n != null ? n : p.defaultAlliance;
        } catch (Throwable t) {
            fail("alliance", t);
            return "red";
        }
    }

    /**
     * Makes a new choice on the "Auto/Alliance" chooser the match-wide alliance: a person's on the dashboard, or one
     * that robot code wrote in this OpMode. Not while an auto runs, and not when the match-wide alliance changed since.
     */
    private static void readAllianceChooser() {
        Topic t = Kinetic.isCompetitionMode() ? null : KineticCore.get().topics().get(T_ALLIANCE);
        if (t == null || t != allianceTopic) return;
        String n;
        boolean fresh;
        synchronized (t) {
            n = normAlliance(String.valueOf(t.value()));
            long sets = t.dashboardSetCount();
            fresh = sets != allianceSets || allianceShown != null && !allianceShown.equals(n);
            allianceSets = sets;
        }
        if (running) allianceShown = null; // dropped: the next alliance() shows the one in use again
        if (!fresh || running || n == null) return;
        String match = Kinetic.alliance();
        if (match == null ? allianceMatch == null : match.equals(allianceMatch)) Kinetic.setAlliance(n);
    }

    /**
     * Sets the alliance (null = back to options / chooser); rebuilds and republishes the loaded auto. A color also
     * becomes the match-wide {@link Kinetic#alliance()}, so TeleOp keeps it.
     */
    public static synchronized void setAlliance(String alliance) {
        try {
            explicitAlliance = normAlliance(alliance);
            if (explicitAlliance != null) Kinetic.setAlliance(explicitAlliance);
            if (loaded != null && !running && !alliance().equals(loaded.alliance)) rebuild();
        } catch (Throwable t) {
            fail("setAlliance", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ load

    /** Loads an auto (and its paths) and publishes its route. False (with warnings) when it cannot run. */
    public static synchronized boolean load(String autoName) {
        try {
            if (running) {
                warn("An auto is running; “" + autoName + "” was not loaded");
                return false;
            }
            ensureProject();
            warnings.clear();
            warningsDirty = true;
            Loaded l = new Loaded();
            l.name = autoName == null ? "" : autoName;
            String rel = AutoFiles.autoFile(l.name);
            String text = AutoFiles.validPath(rel) ? readText(rel) : null;
            if (text == null) {
                l.fileErrors.add("There is no auto “" + l.name + "” on the robot");
            } else {
                try {
                    List<String> w = new ArrayList<String>();
                    l.auto = KineticAutoFile.parse(text, l.name, w);
                    for (String s : w) warn("Auto “" + l.name + "”: " + s);
                } catch (RuntimeException e) {
                    l.fileErrors.add("Auto “" + l.name + "” cannot be read: " + e.getMessage());
                }
            }
            if (l.auto != null) {
                for (String pn : l.auto.pathNames()) {
                    if (pn == null || pn.isEmpty() || l.paths.containsKey(pn)) continue;
                    KineticPath p = path(pn);
                    if (p != null) l.paths.put(pn, p);
                    else if (pathErrors.containsKey(pn)) l.fileErrors.add(pathErrors.get(pn));
                }
            }
            loaded = l;
            build(l, alliance());
            publishLoaded();
            return l.errors.isEmpty();
        } catch (Throwable t) {
            fail("load(" + autoName + ")", t);
            return false;
        }
    }

    /** Builds trajectories, plan, and collision issues of a loaded auto for an alliance (CPU only). */
    private static void build(Loaded l, String alliance) {
        l.alliance = alliance;
        l.flipped.clear();
        l.trajs.clear();
        l.issues.clear();
        l.plan = null;
        l.errors.clear();
        l.errors.addAll(l.fileErrors);
        if (l.auto == null) {
            for (String e : l.errors) warn(e);
            return;
        }
        KineticProject p = project();
        for (Map.Entry<String, KineticPath> e : l.paths.entrySet()) {
            String[] err = new String[1];
            KineticTrajectory t = trajectory(e.getKey(), alliance, e.getValue(), err);
            if (t == null) {
                l.errors.add("Path “" + e.getKey() + "” cannot be driven: " + err[0]);
                continue;
            }
            l.flipped.put(e.getKey(), e.getValue().forAlliance(p, alliance));
            l.trajs.put(e.getKey(), t);
        }
        l.plan = new KineticAutoPlan(l.auto, l.flipped, l.trajs, p, alliance);
        for (String e : l.plan.errors()) {
            if (!mentionsReported(e, l)) l.errors.add(e);
        }
        for (Map.Entry<String, KineticTrajectory> e : l.trajs.entrySet()) {
            l.issues.addAll(KineticCollision.check(e.getValue(), e.getKey(), p, alliance));
        }
        for (String e : l.errors) warn(e);
        for (String w : l.plan.warnings()) warn(w);
        for (KineticCollision.Issue i : l.issues) warn(i.message);
    }

    /** True when an error about a path repeats one already reported for that path. */
    private static boolean mentionsReported(String error, Loaded l) {
        for (String e : l.errors) {
            int a = e.indexOf('“');
            int b = e.indexOf('”', a + 1);
            if (a >= 0 && b > a && error.startsWith("Path ") && error.contains(e.substring(a, b + 1))) return true;
        }
        return false;
    }

    private static void rebuild() {
        if (loaded == null) return;
        warnings.clear();
        warningsDirty = true;
        build(loaded, alliance());
        publishLoaded();
    }

    private static void publishLoaded() {
        Loaded l = loaded;
        if (l == null) return;
        setStatus(l.errors.isEmpty() ? STATUS_READY : STATUS_ERROR);
        if (options.publish) {
            Kinetic.put(T_NAME, l.name);
            if (!running) Kinetic.put(T_TIME, 0.0); // not the last run's time while the next one waits for START
            if (l.plan != null) {
                RouteTopics.send(T_ROUTE, l.plan.routePlanJson(l.alliance, publishFrame()));
            }
            setStep(-1);
        }
        publishWarnings();
    }

    // ------------------------------------------------------------------------------------------------ OpMode hooks

    /** Call from init_loop(): choosers, hot reload (at most once a second), and the route preview. */
    public static synchronized void initLoop() {
        try {
            if (running) return;
            checkFiles(false);
            publishLists(false);
            String sel = chooser();
            String a = alliance();
            if (!sel.isEmpty() && (loaded == null || !sel.equals(loaded.name))) {
                String attempt = sel + "|" + a + "|" + lastStamp;
                if (!attempt.equals(failedAttempt)) {
                    if (!load(sel)) failedAttempt = attempt;
                }
            } else if (loaded != null && !a.equals(loaded.alliance)) {
                rebuild();
            } else if (loaded == null && names().length > 0) {
                warn(noAutoMessage());
                setStatus(STATUS_ERROR);
            }
            if (drivetrain != null && options.publish) {
                double[] p = drivetrain.pose();
                if (validPose(p)) publishPose(T_POSE, p[0], p[1], p[2]);
            }
            publishWarnings();
        } catch (Throwable t) {
            fail("initLoop", t);
        }
    }

    /** Call from start(): loads the chooser's auto when none is loaded, checks it, resets the pose, and starts it. */
    public static synchronized void start() {
        try {
            if (running) return;
            finished = false;
            if (drivetrain == null) {
                error("KineticAuto.configure(drivetrain) was not called; the auto cannot start");
                return;
            }
            checkFiles(true);
            String a = alliance();
            if (loaded == null) {
                String sel = chooser();
                if (sel.isEmpty()) {
                    error(noAutoMessage());
                    return;
                }
                load(sel);
            } else if (!a.equals(loaded.alliance)) {
                rebuild();
            }
            Loaded l = loaded;
            if (l == null || l.auto == null || !l.errors.isEmpty()) {
                error("The auto “" + (l == null ? "" : l.name) + "” cannot start; see the warnings");
                return;
            }
            String mode = options.collisionMode != null ? options.collisionMode : project().collisionMode;
            if ("refuse".equals(mode) && !l.issues.isEmpty()) {
                error("The auto “" + l.name + "” was not started: its paths enter no-go areas"
                        + " (collision mode refuse)");
                return;
            }
            double[] sp = l.plan.startPose();
            currentPose = null;
            if (options.resetPose && l.auto.resetPose && sp != null) {
                drivetrain.setPose(sp[0], sp[1], sp[2] * KineticAutoMath.DEG);
                currentPose = new double[]{sp[0], sp[1], sp[2] * KineticAutoMath.DEG};
            }
            controller = new KineticHolonomicController(project().controller);
            root = KineticCommands.safe(build(l.auto.command, new int[0], l.plan));
            startS = KineticCommands.nowS();
            runAlliance = l.alliance;
            Kinetic.alliance(runAlliance); // TeleOp keeps the alliance AUTO ran for
            running = true;
            if (options.publish) Kinetic.put(T_TIME, 0.0);
            setStatus(STATUS_RUNNING);
            setStep(sp != null ? 0 : -1);
            root.initialize();
        } catch (Throwable t) {
            fail("start", t);
        }
    }

    /**
     * Starts a command tree of your own (built with {@link #pathCommand}, {@link #autoCommand}, {@link #pathfindTo},
     * and {@link KineticCommands}) instead of the chosen auto; {@link #update()} runs it. No route plan is published
     * and the pose is not reset.
     */
    public static synchronized void start(KineticCommand command) {
        try {
            if (running) stopInternal();
            finished = false;
            if (drivetrain == null) {
                error("KineticAuto.configure(drivetrain) was not called; the command cannot start");
                return;
            }
            if (command == null) {
                error("KineticAuto.start got no command");
                return;
            }
            currentPose = null;
            controller = new KineticHolonomicController(project().controller);
            root = KineticCommands.safe(command);
            startS = KineticCommands.nowS();
            runAlliance = alliance();
            Kinetic.alliance(runAlliance); // TeleOp keeps the alliance AUTO ran for
            running = true;
            if (options.publish) Kinetic.put(T_TIME, 0.0);
            setStatus(STATUS_RUNNING);
            setStep(-1);
            root.initialize();
        } catch (Throwable t) {
            fail("start(command)", t);
        }
    }

    /** Call once per loop while the auto runs: reads the pose, runs the commands, drives, and publishes. */
    public static synchronized void update() {
        try {
            publishLists(false);
            if (!running) return;
            if (!readPose()) return;
            if (options.publish) {
                Kinetic.put(T_TIME, elapsedS());
                publishPose(T_POSE, currentPose[0], currentPose[1], currentPose[2]);
            }
            root.execute();
            if (running && root.isFinished()) {
                root.end(false);
                readAllianceChooser(); // as in stopInternal
                running = false;
                finished = true;
                endS = KineticCommands.nowS();
                stopDrive();
                setStatus(STATUS_FINISHED);
                Loaded l = loaded;
                if (l != null && l.plan != null && l.plan.endStep() >= 0) setStep(l.plan.endStep());
                setPath(null);
                if (options.publish) Kinetic.put(T_TIME, elapsedS());
            }
            publishWarnings();
        } catch (Throwable t) {
            fail("update", t);
        }
    }

    /** Interrupts the running auto, stops the drivetrain, and publishes "idle". */
    public static synchronized void stop() {
        try {
            stopInternal();
            setStatus(STATUS_IDLE);
            setStep(-1);
            setPath(null);
            publishWarnings();
        } catch (Throwable t) {
            fail("stop", t);
        }
    }

    /**
     * Stops the auto and the drivetrain because something went wrong: the status is "error", and {@code why} joins the
     * warnings and the log.
     */
    public static synchronized void stopWithError(String why) {
        try {
            error(why);
        } catch (Throwable t) {
            fail("stopWithError", t);
        }
    }

    private static void stopInternal() {
        KineticCommand r = root;
        boolean was = running;
        if (was) readAllianceChooser(); // a choice made during the run does not count
        running = false;
        if (was && r != null) {
            endS = KineticCommands.nowS();
            try {
                r.end(true);
            } catch (Throwable t) {
                warn("Stopping the auto failed: " + t);
            }
        }
        stopDrive();
    }

    public static synchronized boolean isRunning() {
        return running;
    }

    /** True after the auto's commands have all finished (until the next start or stop). */
    public static synchronized boolean isFinished() {
        return finished;
    }

    /** Seconds since start (frozen when the auto ends); 0 before start. */
    public static synchronized double elapsedS() {
        if (running) return KineticCommands.nowS() - startS;
        if (endS > startS) return endS - startS;
        return 0;
    }

    /** "idle", "ready", "running", "finished", or "error". */
    public static synchronized String status() {
        return status;
    }

    /** The path being driven now, or "" when none. */
    public static synchronized String currentPath() {
        return currentPath == null ? "" : currentPath;
    }

    /** Name of the loaded auto, or "" when none. */
    public static synchronized String loadedAuto() {
        return loaded == null ? "" : loaded.name;
    }

    /** Collision issues of the loaded auto for its alliance. */
    public static synchronized List<KineticCollision.Issue> issues() {
        return loaded == null ? Collections.<KineticCollision.Issue>emptyList()
                : Collections.unmodifiableList(new ArrayList<KineticCollision.Issue>(loaded.issues));
    }

    /** The loaded auto's timeline and route plan (null when none). */
    public static synchronized KineticAutoPlan plan() {
        return loaded == null ? null : loaded.plan;
    }

    /** Everything that went wrong or deserves a look (unknown commands, collisions, load errors). */
    public static synchronized String[] warnings() {
        LinkedHashSet<String> all = new LinkedHashSet<String>(projectWarnings);
        all.addAll(warnings);
        return all.toArray(new String[0]);
    }

    // ------------------------------------------------------------------------------------------------ commands

    /**
     * A command that follows a path (flipped for the alliance when the auto starts it), with its event markers. The
     * path file is read now (call this during init), the trajectory is built when it starts.
     */
    public static synchronized KineticCommand pathCommand(String pathName) {
        try {
            ensureProject();
            if (pathName != null) path(pathName);
        } catch (Throwable t) {
            fail("pathCommand(" + pathName + ")", t);
        }
        return new PathCommand(pathName, null, null, null);
    }

    /** The command tree of an auto file (read now; call during init), for teams composing their own sequences. */
    public static synchronized KineticCommand autoCommand(String autoName) {
        try {
            ensureProject();
            String rel = AutoFiles.autoFile(autoName == null ? "" : autoName);
            String text = AutoFiles.validPath(rel) ? readText(rel) : null;
            if (text == null) {
                warn("There is no auto “" + autoName + "” on the robot");
                return KineticCommands.none();
            }
            KineticAutoFile af = KineticAutoFile.parse(text, autoName, null);
            for (String pn : af.pathNames()) path(pn);
            return build(af.command, new int[0], null);
        } catch (Throwable t) {
            fail("autoCommand(" + autoName + ")", t);
            return KineticCommands.none();
        }
    }

    /**
     * A command that plans a path from where the robot is to (x, y, rotationDeg) around the project's no-go areas
     * (when it starts) and follows it. The goal is in the project frame for the project's default alliance and is
     * flipped like the paths for the other alliance. A goal that cannot be reached is reported and skipped. While it
     * runs, the dashboard shows the planned path (Field/AutoTrajectory), the goal, and the driven trail; the goal and
     * the leg's state are published as Kinetic/Auto/Pathfind/Goal, Status, Error, Name, and Run.
     */
    public static KineticCommand pathfindTo(double x, double y, double rotationDeg) {
        return new PathfindCommand(x, y, rotationDeg, true);
    }

    /** Same; autoPeriod false ignores the no-go areas marked "auto only" (TeleOp). */
    public static KineticCommand pathfindTo(double x, double y, double rotationDeg, boolean autoPeriod) {
        return new PathfindCommand(x, y, rotationDeg, autoPeriod);
    }

    private static KineticCommand build(KineticCommandNode n, int[] node, KineticAutoPlan plan) {
        String t = n.type;
        if (KineticCommandNode.PATH.equals(t)) return new PathCommand(n.path, node, plan, null);
        if (KineticCommandNode.NAMED.equals(t)) return new StepCommand(KineticCommands.named(n.name), node, plan);
        if (KineticCommandNode.WAIT.equals(t)) return new StepCommand(KineticCommands.waitSeconds(n.seconds), node, plan);
        if (KineticCommandNode.PATHFIND.equals(t)) return new PathfindCommand(n.waypoint, n.rotationDeg, node, plan);
        KineticCommand[] kids = new KineticCommand[n.children.size()];
        for (int i = 0; i < kids.length; i++) kids[i] = build(n.children.get(i), KineticAutoPlan.append(node, i), plan);
        if (KineticCommandNode.PARALLEL.equals(t)) return KineticCommands.parallel(kids);
        if (KineticCommandNode.RACE.equals(t)) return KineticCommands.race(kids);
        if (KineticCommandNode.DEADLINE.equals(t)) {
            if (kids.length == 0) return KineticCommands.none();
            KineticCommand[] rest = Arrays.copyOfRange(kids, 1, kids.length);
            return KineticCommands.deadline(kids[0], rest);
        }
        return KineticCommands.sequential(kids);
    }

    /** A marker's command: its tree (paths not allowed), else the named command of the same name when registered. */
    private static KineticCommand markerCommand(KineticPath.EventMarker m) {
        if (m.command != null) {
            if (KineticAutoPlan.containsPath(m.command)) {
                warn("Marker “" + m.name + "” cannot drive a path; it was skipped");
                return null;
            }
            return KineticCommands.safe(build(m.command, new int[0], null));
        }
        if (KineticNamedCommands.has(m.name)) return KineticCommands.safe(KineticCommands.named(m.name));
        return null;
    }

    /**
     * Marks the route step of a named or wait leaf when it starts, unless a path is being driven in parallel (a
     * deadline or parallel group): then the drive step stays current, so the dashboard does not show the leg as done
     * while the robot is still driving it.
     */
    private static final class StepCommand implements KineticCommand {
        private final KineticCommand inner;
        private final int[] node;
        private final KineticAutoPlan plan;

        StepCommand(KineticCommand inner, int[] node, KineticAutoPlan plan) {
            this.inner = inner;
            this.node = node;
            this.plan = plan;
        }

        @Override
        public void initialize() {
            if (plan != null && plan == currentPlan()) {
                int s = plan.stepOf(node);
                if (s >= 0 && (currentPath == null || currentPath.isEmpty())) setStep(s);
            }
            inner.initialize();
        }

        @Override
        public void execute() {
            inner.execute();
        }

        @Override
        public boolean isFinished() {
            return inner.isFinished();
        }

        @Override
        public void end(boolean interrupted) {
            inner.end(interrupted);
        }
    }

    /** The running auto's alliance (a chooser change mid-run must not mirror the next path), else alliance(). */
    private static String activeAlliance() {
        String a = runAlliance;
        return running && a != null ? a : alliance();
    }

    private static KineticAutoPlan currentPlan() {
        Loaded l = loaded;
        return l == null ? null : l.plan;
    }

    /** One running event marker. */
    private static final class MarkerRun {
        final KineticPath.EventMarker marker;
        final int index;
        final double startS;
        final double endS;
        KineticCommand command;
        int state; // 0 waiting, 1 running, 2 done

        MarkerRun(KineticPath.EventMarker marker, int index, double startS, double endS) {
            this.marker = marker;
            this.index = index;
            this.startS = startS;
            this.endS = endS;
        }
    }

    /** Follows one trajectory with the holonomic controller and runs its event markers. */
    static final class PathCommand implements KineticCommand {
        private final String name;
        private final int[] node;
        private final KineticAutoPlan plan;
        private final KineticTrajectory given;
        private KineticTrajectory traj;
        private KineticPath pathObj;
        private boolean failed;
        private double t0;
        private double lastS;
        private double elapsed = -1;
        private final List<MarkerRun> markers = new ArrayList<MarkerRun>();
        private KineticHolonomicController ctl;

        PathCommand(String name, int[] node, KineticAutoPlan plan, KineticTrajectory given) {
            this.name = name == null ? "" : name;
            this.node = node;
            this.plan = plan;
            this.given = given;
        }

        @Override
        public void initialize() {
            failed = false;
            elapsed = -1;
            markers.clear();
            traj = given;
            pathObj = null;
            synchronized (KineticAuto.class) {
                String a = activeAlliance();
                if (traj == null) {
                    Loaded l = loaded;
                    if (l != null && a.equals(l.alliance) && l.trajs.containsKey(name)) {
                        traj = l.trajs.get(name);
                        pathObj = l.flipped.get(name);
                    } else {
                        KineticPath p = path(name);
                        if (p == null) {
                            String why = pathErrors.get(name);
                            warn(why != null ? why : "Path “" + name + "” does not exist on the robot");
                        } else {
                            String[] err = new String[1];
                            traj = trajectory(name, a, p, err);
                            pathObj = p.forAlliance(project(), a);
                            if (traj == null) warn("Path “" + name + "” cannot be driven: " + err[0]);
                        }
                    }
                }
            }
            if (traj == null) {
                failed = true;
                stopDrive();
                return;
            }
            KineticHolonomicController c = controller;
            if (c == null) {
                c = new KineticHolonomicController(project().controller);
                controller = c;
            }
            ctl = c;
            ctl.reset();
            t0 = KineticCommands.nowS();
            lastS = t0;
            if (pathObj != null) {
                List<KineticPath.EventMarker> ms = pathObj.eventMarkers;
                for (int i = 0; i < ms.size(); i++) {
                    KineticPath.EventMarker m = ms.get(i);
                    double s = traj.timeAtT(m.t);
                    double e = Double.isNaN(m.endT) ? Double.NaN : traj.timeAtT(m.endT);
                    markers.add(new MarkerRun(m, i, s, e));
                }
            }
            setPath(name);
            if (plan != null && plan == currentPlan() && node != null) {
                int s = plan.stepOf(node);
                if (s >= 0) setStep(s);
            }
            if (options.publish) {
                double[] poly = traj.polyline(2);
                String pf = publishFrame();
                KineticProject p = project();
                for (int i = 0; i + 1 < poly.length; i += 2) {
                    double[] q = KineticFrames.convertPoint(traj.frame(), pf, p.fieldSizeIn, poly[i], poly[i + 1]);
                    poly[i] = q[0];
                    poly[i + 1] = q[1];
                }
                Kinetic.path(T_TRAJECTORY, poly);
            }
        }

        @Override
        public void execute() {
            if (failed) return;
            double now = KineticCommands.nowS();
            elapsed = now - t0;
            double dt = now - lastS;
            lastS = now;
            KineticProject p = project();
            KineticTrajectory.State s = toProject(traj.sample(Math.min(elapsed, traj.totalTimeS())), traj.frame(), p);
            // the runner reads the pose once per update(); a command run by other code reads it itself
            double[] pose = running ? currentPose : null;
            if (pose == null) {
                pose = drivetrain == null ? null : drivetrain.pose();
                if (!validPose(pose)) {
                    failed = true;
                    warn("The drivetrain returned no pose; the path “" + name + "” stopped");
                    stopDrive();
                    return;
                }
                currentPose = pose;
            }
            double[] out = ctl.calculate(s, pose, dt);
            if (drivetrain != null) drivetrain.driveFieldRelative(out[0], out[1], out[2]);
            if (options.publish) {
                publishPose(T_TARGET, s.x, s.y, s.rotationDeg * KineticAutoMath.DEG);
                Kinetic.put(T_ERR_X, ctl.lastErrorXIn());
                Kinetic.put(T_ERR_Y, ctl.lastErrorYIn());
                Kinetic.put(T_ERR_ROT, ctl.lastErrorRotDeg());
                Kinetic.put(T_ERR_DIST, ctl.lastErrorDistanceIn());
            }
            runMarkers();
        }

        private void runMarkers() {
            for (MarkerRun m : markers) {
                if (m.state == 0 && elapsed >= m.startS) {
                    m.state = 2;
                    if (plan != null && plan == currentPlan() && node != null) {
                        int st = plan.markerStepOf(node, m.index);
                        if (st >= 0) setStep(st);
                    }
                    if (!Double.isNaN(m.endS) && elapsed >= m.endS && m.endS > m.startS) continue;
                    m.command = markerCommand(m.marker);
                    if (m.command == null) continue;
                    m.command.initialize();
                    m.state = 1;
                } else if (m.state != 1) {
                    continue;
                }
                if (!Double.isNaN(m.endS) && elapsed >= m.endS && m.endS > m.startS) {
                    m.state = 2;
                    m.command.end(true);
                    continue;
                }
                m.command.execute();
                if (m.command.isFinished()) {
                    m.state = 2;
                    m.command.end(false);
                }
            }
        }

        @Override
        public boolean isFinished() {
            if (failed) return true;
            if (elapsed < 0) return false;
            double T = traj.totalTimeS();
            if (elapsed < T) return false;
            if (pathObj != null && pathObj.endVelIn > 0) return true;
            if (elapsed >= T + KineticHolonomicController.endTimeoutS()) return true;
            return ctl.lastErrorDistanceIn() <= KineticHolonomicController.endToleranceIn()
                    && Math.abs(ctl.lastErrorRotDeg()) <= KineticHolonomicController.endToleranceDeg();
        }

        @Override
        public void end(boolean interrupted) {
            for (MarkerRun m : markers) {
                if (m.state == 1) {
                    m.state = 2;
                    m.command.end(true);
                }
            }
            if (!failed) stopDrive();
            setPath(null);
        }
    }

    /**
     * Plans with KineticPathfinder when it starts, then follows the result. The goal is either fixed (pathfindTo) or a
     * linked waypoint of the project (an Auto Builder Pathfind to step), read when it starts. Publishes the leg's goal
     * and state (Kinetic/Auto/Pathfind/...) for the dashboard; the path itself goes out as Field/AutoTrajectory.
     */
    static final class PathfindCommand implements KineticCommand {
        private final double gx;
        private final double gy;
        private final double gRot;
        private final boolean autoPeriod;
        /** Linked waypoint name of a Pathfind to step, else null (fixed goal). */
        private final String waypoint;
        private final int[] node;
        private final KineticAutoPlan plan;
        private PathCommand inner;
        private boolean active;

        PathfindCommand(double x, double y, double rotationDeg, boolean autoPeriod) {
            this.gx = x;
            this.gy = y;
            this.gRot = rotationDeg;
            this.autoPeriod = autoPeriod;
            this.waypoint = null;
            this.node = null;
            this.plan = null;
        }

        PathfindCommand(String waypoint, double rotationDeg, int[] node, KineticAutoPlan plan) {
            this.gx = Double.NaN;
            this.gy = Double.NaN;
            this.gRot = rotationDeg;
            this.autoPeriod = true;
            this.waypoint = waypoint == null ? "" : waypoint;
            this.node = node;
            this.plan = plan;
        }

        @Override
        public void initialize() {
            inner = null;
            active = false;
            KineticTrajectory traj;
            synchronized (KineticAuto.class) {
                KineticProject p = project();
                String a = activeAlliance();
                if (plan != null && plan == currentPlan() && node != null) {
                    int s = plan.stepOf(node);
                    if (s >= 0) setStep(s);
                }
                double[] goal;
                if (waypoint != null) {
                    goal = KineticAutoPlan.linkedGoal(p, waypoint, gRot, a);
                    if (goal == null) {
                        String why = waypoint.isEmpty() ? "no waypoint was chosen"
                                : "there is no waypoint “" + waypoint + "” in the project";
                        publishLeg(null, PF_FAILED, why);
                        warn(KineticAutoPlan.pathfindLabel(waypoint) + " was skipped: " + why);
                        return;
                    }
                } else {
                    goal = new double[]{gx, gy, gRot};
                    if (p.flipsFor(a)) goal = KineticFrames.flipPose(p.allianceFlip, p.frame, p.fieldSizeIn, goal);
                }
                double[] pose = running ? currentPose : null;
                if (pose == null && drivetrain != null) pose = drivetrain.pose();
                if (!validPose(pose)) {
                    publishLeg(goal, PF_FAILED, "the drivetrain returned no pose");
                    warn("Pathfinding needs the robot pose; the drivetrain returned none");
                    return;
                }
                KineticPathfinder.Result r = KineticPathfinder.find(pose[0], pose[1], pose[2] * KineticAutoMath.RAD2DEG,
                        goal[0], goal[1], goal[2], p, a, autoPeriod);
                if (r.error != null) {
                    if (KineticPathfinder.ERR_TOO_CLOSE.equals(r.error)) {
                        publishLeg(goal, PF_FINISHED, "");
                    } else {
                        publishLeg(goal, PF_FAILED, r.error);
                        warn("Pathfinding failed: " + r.error);
                    }
                    return;
                }
                if (r.warning != null) warn("Pathfinding: " + r.warning);
                String[] err = new String[1];
                traj = KineticTrajectoryGenerator.tryGenerate(r.path, p, err);
                if (traj == null) {
                    publishLeg(goal, PF_FAILED, err[0]);
                    warn("The pathfinding route cannot be driven: " + err[0]);
                    return;
                }
                publishLeg(goal, PF_RUNNING, "");
                active = true;
            }
            inner = new PathCommand(KineticPathfinder.DEFAULT_NAME, node, plan, traj);
            inner.initialize();
        }

        /** Publishes the leg's goal (project frame, {x, y, rotationDeg}; null = none, an empty array) and its state. */
        private void publishLeg(double[] goal, String state, String error) {
            if (!options.publish) return;
            pathfindRuns++;
            Kinetic.put(T_PF_RUN, pathfindRuns);
            Kinetic.put(T_PF_NAME, waypoint == null ? "" : waypoint);
            if (goal != null) {
                KineticProject p = project();
                String pf = publishFrame();
                double[] q = KineticFrames.convertPoint(p.frame, pf, p.fieldSizeIn, goal[0], goal[1]);
                double h = KineticFrames.convertRotation(p.frame, pf, goal[2]) * KineticAutoMath.DEG;
                Kinetic.put(T_PF_GOAL, new double[]{q[0], q[1], h});
            } else {
                Kinetic.put(T_PF_GOAL, new double[0]);
            }
            Kinetic.put(T_PF_ERROR, error == null ? "" : error);
            Kinetic.put(T_PF_STATUS, state);
        }

        @Override
        public void execute() {
            if (inner != null) inner.execute();
        }

        @Override
        public boolean isFinished() {
            return inner == null || inner.isFinished();
        }

        @Override
        public void end(boolean interrupted) {
            if (inner != null) inner.end(interrupted);
            inner = null;
            if (active && options.publish) Kinetic.put(T_PF_STATUS, interrupted ? PF_INTERRUPTED : PF_FINISHED);
            active = false;
        }
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static KineticTrajectory.State toProject(KineticTrajectory.State s, String frame, KineticProject p) {
        if (frame == null || KineticFrames.sameFrame(frame, p.frame)) return s;
        double[] v = s.toArray();
        double[] q = KineticFrames.convertPoint(frame, p.frame, p.fieldSizeIn, s.x, s.y);
        v[KineticTrajectory.X] = q[0];
        v[KineticTrajectory.Y] = q[1];
        v[KineticTrajectory.HEADING] = KineticFrames.convertRotation(frame, p.frame, s.headingDeg);
        v[KineticTrajectory.ROTATION] = KineticFrames.convertRotation(frame, p.frame, s.rotationDeg);
        return new KineticTrajectory.State(v);
    }

    static boolean validPose(double[] p) {
        if (p == null || p.length < 3) return false;
        for (int i = 0; i < 3; i++) if (Double.isNaN(p[i]) || Double.isInfinite(p[i])) return false;
        return true;
    }

    private static boolean readPose() {
        double[] p = null;
        try {
            p = drivetrain == null ? null : drivetrain.pose();
        } catch (Throwable t) {
            warn("Reading the drivetrain pose failed: " + t);
        }
        if (!validPose(p)) {
            error("The drivetrain returned no pose; the auto stopped");
            return false;
        }
        currentPose = new double[]{p[0], p[1], p[2]};
        return true;
    }

    private static void stopDrive() {
        KineticDrivetrain d = drivetrain;
        if (d == null) return;
        try {
            d.driveFieldRelative(0, 0, 0);
        } catch (Throwable t) {
            warn("Stopping the drivetrain failed: " + t);
        }
    }

    /** The frame of the published points: Kinetic.fieldFrame(), else pedro (the dashboard's automatic frame). */
    static String publishFrame() {
        String f = Kinetic.fieldFrame();
        return "ftc".equals(f) ? "ftc" : "pedro";
    }

    /** Publishes Field/name from a project-frame pose (x, y in inches, heading in radians). */
    private static void publishPose(String name, double x, double y, double headingRad) {
        if (!options.publish) return;
        KineticProject p = project();
        String pf = publishFrame();
        double[] q = KineticFrames.convertPoint(p.frame, pf, p.fieldSizeIn, x, y);
        double h = KineticFrames.convertRotation(p.frame, pf, headingRad * KineticAutoMath.RAD2DEG) * KineticAutoMath.DEG;
        Kinetic.pose(name, q[0], q[1], h);
    }

    private static void setStatus(String s) {
        status = s;
        if (options.publish && !s.equals(publishedStatus)) {
            Kinetic.put(T_STATUS, s);
            publishedStatus = s;
        }
    }

    private static void setStep(int i) {
        if (i == step) return;
        step = i;
        if (options.publish) Kinetic.routeStep(T_ROUTE, i);
    }

    private static void setPath(String name) {
        String v = name == null ? "" : name;
        if (v.equals(currentPath)) return;
        currentPath = v;
        if (options.publish) Kinetic.put(T_PATH, v);
    }

    private static void publishLists(boolean force) {
        if (!options.publish) return;
        int v = KineticNamedCommands.version();
        if (force || v != publishedCommandsVersion) {
            publishedCommandsVersion = v;
            String[] commandNames = KineticNamedCommands.names();
            Kinetic.put(T_COMMANDS, commandNames);
            KineticNamedCommands.publishSources(T_COMMAND_SOURCES, commandNames);
        }
        if (!running) {
            String[] n = names();
            String joined = Arrays.toString(n);
            if (force || !joined.equals(publishedAutos)) {
                publishedAutos = joined;
                Kinetic.put(T_AUTOS, n);
            }
        }
    }

    private static void publishWarnings() {
        if (!warningsDirty) return;
        warningsDirty = false;
        if (options.publish) Kinetic.put(T_WARNINGS, warnings());
    }

    private static void log(String level, String msg) {
        try {
            Kinetic.log(level, "auto", msg);
        } catch (Throwable ignored) {
        }
    }

    private static void logOnce(String msg) {
        log("warn", msg);
    }

    /** Records a warning (logged the first time it appears) and republishes the list. */
    static synchronized void warn(String msg) {
        if (msg == null) return;
        if (warnings.contains(msg)) return;
        if (warnings.size() >= MAX_WARNINGS) return;
        warnings.add(msg);
        warningsDirty = true;
        log("warn", msg);
    }

    /** An error that stops the auto: logged, listed, published, and the robot is stopped. */
    private static void error(String msg) {
        if (msg != null && !warnings.contains(msg) && warnings.size() < MAX_WARNINGS) {
            warnings.add(msg);
            warningsDirty = true;
            log("error", msg);
        }
        stopInternal();
        setStatus(STATUS_ERROR);
        setStep(-1);
        setPath(null);
        publishWarnings();
    }

    private static void fail(String what, Throwable t) {
        try {
            error("KineticAuto." + what + " failed: " + t);
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }
}
