// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.AssetProvider;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Points of interest (POIs) measured on the robot's CAD model in Kinetic's 3D Field page: the camera, the intake, the
 * shooter exit, the center of mass, and any others the team placed. Team code reads them instead of hand-measured
 * constants:
 *
 * <pre>
 *   KineticRobot.Poi cam = KineticRobot.poi("Camera");
 *   if (cam != null) {
 *       cameraForwardIn = cam.xIn;
 *       cameraLeftIn = cam.yIn;
 *       cameraHeightIn = cam.zIn;
 *       cameraPitchDeg = cam.pitchDeg;
 *   }
 * </pre>
 *
 * <p>The POIs come from {@code robot3d.json} (format {@code kinetic.robot3d/1}, the file the app saves next to the robot
 * model). Two copies can exist: the one built into the robot app (the APK asset {@code kinetic/robot/robot3d.json},
 * from {@code TeamCode/src/main/assets/kinetic/robot/}) and one on the robot's storage
 * ({@code <Kinetic storage folder>/robot/robot3d.json}). The storage copy is used when it is newer than the installed
 * robot app (or the install time is unknown, or the app has no copy); otherwise the built-in copy is used. This is the
 * same rule as the Auto Builder files.
 *
 * <p>Units are as stored: inches and degrees, in the robot frame (origin at the tracking point, the odometry pose point;
 * +X forward, +Y left, +Z up from the floor). Yaw is counter-clockwise from +X (left positive), pitch is up positive, and
 * roll is right-handed about the POI's forward axis.
 *
 * <p>The file is read and parsed once, on the first call after Kinetic has started, and kept; later calls allocate
 * nothing. {@link #reload()} reads it again. A missing file is normal: {@link #poi(String)} returns null and nothing is logged. A file that cannot be used
 * (not JSON, not a robot3d file, or a newer format) or that has bad values gives one Kinetic log line per read; bad
 * values take their defaults, so one bad value never hides the other POIs. Unknown keys are ignored.
 *
 * <p>Never throws. Thread-safe. Competition mode reads the same files (matches need the measurements) and sends nothing
 * to the app; its log line goes only to the robot log.
 *
 * <p>{@link #parse(String)} reads {@code robot3d.json} text with no robot, storage folder, or APK asset, so a desktop
 * (JVM) test can check the CAD-measured offsets:
 *
 * <pre>
 *   KineticRobot.Parsed robot = KineticRobot.parse(new String(Files.readAllBytes(path), "UTF-8"));
 *   assertTrue(robot.error(), robot.ok());
 *   assertEquals(6.5, robot.poi("Camera").xIn, 1e-9);
 * </pre>
 */
public final class KineticRobot {
    /** The file name of the robot model sidecar. */
    public static final String FILE_NAME = "robot3d.json";
    /** The APK asset path of the built-in copy. */
    public static final String ASSET_PATH = "kinetic/robot/" + FILE_NAME;
    /** The sub folder of the Kinetic storage folder that holds the storage copy. */
    public static final String STORAGE_SUBDIR = "robot";
    /** The format this library reads. */
    public static final String FORMAT = "kinetic.robot3d/1";
    /** The format major this library reads; another major is refused with one log line. */
    public static final int FORMAT_MAJOR = 1;
    /** Larger files are refused (the app writes a few kilobytes; a part list rarely passes 1 MB). */
    static final int MAX_BYTES = 4 * 1024 * 1024;

    private static final String FORMAT_PREFIX = "kinetic.robot3d/";
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String[] TYPES = {Poi.CAMERA, Poi.INTAKE, Poi.SHOOTER_EXIT, Poi.SENSOR, Poi.WHEEL,
            Poi.CENTER_OF_MASS, Poi.CUSTOM};
    /** Limelight 3A field of view (the app's camera preset): the default for a bad camera value. */
    private static final double DEFAULT_HFOV = 54.5, DEFAULT_VFOV = 42;

    /** Why a text was refused (internal codes; {@link Parsed#error()} gives the sentence). */
    private static final int OK = 0, ERR_NO_TEXT = 1, ERR_TOO_LONG = 2, ERR_JSON = 3, ERR_NOT_OBJECT = 4,
            ERR_FORMAT = 5, ERR_VERSION = 6, ERR_INTERNAL = 7;

    private static final Object LOCK = new Object();
    private static final Parsed EMPTY = new Parsed(new Poi[0], OK, null, 0, 0, null);
    /**
     * No storage folder and no asset provider yet (Kinetic has not started): no POIs, and not kept, so a call made before
     * Kinetic starts does not hide the file for the rest of the run.
     */
    private static final Parsed NO_SOURCES = new Parsed(new Poi[0], OK, null, 0, 0, null);
    /** The parsed file; null until the first call (and while there are no sources). */
    private static volatile Parsed data;

    // test sources (package-private hooks): when set, they replace the core's storage folder, assets, and APK time
    private static volatile boolean testSources;
    private static volatile File testStorage;
    private static volatile AssetProvider testAssets;
    private static volatile long testApkTime;

    private KineticRobot() {
    }

    /**
     * One point of interest, in the robot frame (inches and degrees, as stored). Immutable. Camera POIs also carry the
     * field of view ({@link #hasFov()}); the others have 0 there.
     */
    public static final class Poi {
        /** POI types, as stored in the file. An unknown type reads as {@link #CUSTOM}. */
        public static final String CAMERA = "camera", INTAKE = "intake", SHOOTER_EXIT = "shooterExit",
                SENSOR = "sensor", WHEEL = "wheel", CENTER_OF_MASS = "centerOfMass", CUSTOM = "custom";

        /** Unique within the file; {@link KineticRobot#poi(String)} also finds a POI by its id. */
        public final String id;
        /** The name team code asks for. */
        public final String name;
        /** One of the type constants. */
        public final String type;
        /** Position: forward, left, and up from the tracking point (inches). */
        public final double xIn, yIn, zIn;
        /** Direction: yaw (left positive), pitch (up positive), and roll (degrees). */
        public final double yawDeg, pitchDeg, rollDeg;
        /** Camera field of view (degrees); 0 when the POI has no camera fields. */
        public final double hfovDeg, vfovDeg;

        Poi(String id, String name, String type, double xIn, double yIn, double zIn, double yawDeg, double pitchDeg,
            double rollDeg, double hfovDeg, double vfovDeg) {
            this.id = id;
            this.name = name;
            this.type = type;
            this.xIn = xIn;
            this.yIn = yIn;
            this.zIn = zIn;
            this.yawDeg = yawDeg;
            this.pitchDeg = pitchDeg;
            this.rollDeg = rollDeg;
            this.hfovDeg = hfovDeg;
            this.vfovDeg = vfovDeg;
        }

        /** True when the file gives this POI a camera field of view. */
        public boolean hasFov() {
            return hfovDeg > 0 && vfovDeg > 0;
        }

        @Override
        public String toString() {
            return "Poi(" + name + ", " + type + ", x " + xIn + " in, y " + yIn + " in, z " + zIn + " in, yaw " + yawDeg
                    + " deg, pitch " + pitchDeg + " deg, roll " + rollDeg + " deg"
                    + (hasFov() ? ", fov " + hfovDeg + " x " + vfovDeg + " deg" : "") + ")";
        }
    }

    /**
     * One parsed {@code robot3d.json} text (from {@link #parse(String)}): the POIs in file order, or why the text could
     * not be used. Immutable; lookups allocate nothing.
     */
    public static final class Parsed {
        private final Poi[] pois;
        private final List<Poi> list;
        private final Map<String, Poi> byName;
        private final int code;
        private final String detail;
        private final int major;
        private final String error;
        private final int problemCount;
        private final String firstProblem;

        Parsed(Poi[] pois, int code, String detail, int major, int problemCount, String firstProblem) {
            this.pois = pois;
            this.list = Collections.unmodifiableList(Arrays.asList(pois));
            Map<String, Poi> m = new HashMap<String, Poi>();
            for (Poi p : pois) if (!m.containsKey(p.name)) m.put(p.name, p);
            this.byName = m;
            this.code = code;
            this.detail = detail;
            this.major = major;
            this.error = errorText(code, detail, major);
            this.problemCount = problemCount;
            this.firstProblem = firstProblem;
        }

        /**
         * True when the text is a robot3d file this library reads. It may still have bad values, which took their
         * defaults ({@link #problemCount()}).
         */
        public boolean ok() {
            return code == OK;
        }

        /**
         * Why the text could not be used (no text, not JSON, not a JSON object, not a robot3d file, or another format
         * version), as one sentence; null when {@link #ok()}. A refused text has no POIs.
         */
        public String error() {
            return error;
        }

        /** How many bad values took their defaults (or were left out, for a list entry that is not a POI). */
        public int problemCount() {
            return problemCount;
        }

        /** The first bad value, for example {@code pois[0].xIn: expected a number}; null when there were none. */
        public String firstProblem() {
            return firstProblem;
        }

        /** Every POI, in file order (an unmodifiable list, empty when the text was refused). */
        public List<Poi> pois() {
            return list;
        }

        /**
         * The POI with this name, or null when there is none. Same rules as {@link KineticRobot#poi(String)}: the name
         * matches exactly first, then ignoring case and spaces at either end, then as the POI's id.
         */
        public Poi poi(String name) {
            if (name == null) return null;
            Poi p = byName.get(name);
            if (p != null) return p;
            Poi[] all = pois;
            for (int i = 0; i < all.length; i++) {
                if (sameName(all[i].name, name)) return all[i];
            }
            for (int i = 0; i < all.length; i++) {
                if (all[i].id.equals(name)) return all[i];
            }
            return null;
        }

        @Override
        public String toString() {
            if (!ok()) return "Parsed(refused: " + error + ")";
            return "Parsed(" + pois.length + (pois.length == 1 ? " POI" : " POIs")
                    + (problemCount > 0 ? ", " + problemCount + (problemCount == 1 ? " bad value" : " bad values")
                    + ", first " + firstProblem : "") + ")";
        }

        private static String errorText(int code, String detail, int major) {
            switch (code) {
                case OK:
                    return null;
                case ERR_NO_TEXT:
                    return "There is no text (null).";
                case ERR_TOO_LONG:
                    return "The text is longer than " + MAX_BYTES + " characters.";
                case ERR_JSON:
                    return "The text is not valid JSON (" + detail + ").";
                case ERR_NOT_OBJECT:
                    return "The text is not a JSON object.";
                case ERR_FORMAT:
                    return "The text's format is not \"" + FORMAT + "\".";
                case ERR_VERSION:
                    return "The text is format version " + major + ", and this Kinetic library reads version "
                            + FORMAT_MAJOR + "." + (major > FORMAT_MAJOR ? " Update the Kinetic library." : "");
                default:
                    return "Kinetic could not read the text (" + detail + ").";
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ public API

    /**
     * The POI with this name, or null when there is none (or no file). The name matches exactly first, then ignoring
     * case and spaces at either end, then as the POI's id. No allocation after the first call.
     */
    public static Poi poi(String name) {
        try {
            if (name == null) return null;
            return data().poi(name);
        } catch (Throwable t) {
            Kinetic.failOnce("KineticRobot.poi", name, t);
            return null;
        }
    }

    /** Every POI, in file order (an unmodifiable list, empty when there is no file). No allocation after the first call. */
    public static List<Poi> pois() {
        try {
            return data().list;
        } catch (Throwable t) {
            Kinetic.failOnce("KineticRobot.pois", "", t);
            return EMPTY.list;
        }
    }

    /** Reads {@code robot3d.json} again (for example after the app saved a new copy to the robot). */
    public static void reload() {
        try {
            synchronized (LOCK) {
                Parsed loaded = load();
                data = loaded == NO_SOURCES ? null : loaded;
            }
        } catch (Throwable t) {
            Kinetic.failOnce("KineticRobot.reload", "", t);
        }
    }

    /**
     * Parses {@code robot3d.json} text with no robot, storage folder, or APK asset (for desktop JVM tests and tools).
     * Same rules as the robot's own read: a refused text (null, not JSON, not an object, not format
     * {@code kinetic.robot3d/1}, or longer than the size limit) has no POIs and an {@link Parsed#error()}; bad values
     * take their defaults and are counted in {@link Parsed#problemCount()}; unknown keys are ignored; a leading byte
     * order mark is skipped. Never throws, logs nothing, and does not change what {@link #poi(String)} returns.
     */
    public static Parsed parse(String json) {
        try {
            return parseText(json);
        } catch (Throwable t) {
            return new Parsed(new Poi[0], ERR_INTERNAL, String.valueOf(t), 0, 0, null);
        }
    }

    // ------------------------------------------------------------------------------------------------ test hooks

    /** Tests: read from this storage folder, asset provider, and APK time (ms) instead of the core's. Clears the cache. */
    static void useSources(File storageDir, AssetProvider assets, long apkTimeMs) {
        synchronized (LOCK) {
            testStorage = storageDir;
            testAssets = assets;
            testApkTime = apkTimeMs;
            testSources = true;
            data = null;
        }
    }

    /** Tests: read from the core again. Clears the cache. */
    static void useCoreSources() {
        synchronized (LOCK) {
            testSources = false;
            testStorage = null;
            testAssets = null;
            testApkTime = 0;
            data = null;
        }
    }

    // ------------------------------------------------------------------------------------------------ loading

    private static Parsed data() {
        Parsed d = data;
        if (d != null) return d;
        synchronized (LOCK) {
            if (data != null) return data;
            Parsed loaded = load();
            if (loaded != NO_SOURCES) data = loaded;
            return loaded;
        }
    }

    /** Reads and parses the effective copy. Never throws; logs at most one line. */
    private static Parsed load() {
        File storage;
        AssetProvider assets;
        long apkTime;
        if (testSources) {
            storage = testStorage;
            assets = testAssets;
            apkTime = testApkTime;
        } else {
            KineticCore core = KineticCore.get();
            storage = core.storageDir();
            assets = core.assets();
            apkTime = core.autoFiles() == null ? 0 : core.autoFiles().apkTime();
        }
        if (storage == null && assets == null) return NO_SOURCES;
        byte[] apk = null;
        if (assets != null) {
            try {
                apk = assets.read(ASSET_PATH);
            } catch (Throwable ignored) {
                // an unreadable asset counts as missing
            }
        }
        File f = storage == null ? null : new File(new File(storage, STORAGE_SUBDIR), FILE_NAME);
        if (f != null && f.isFile() && (apk == null || apkTime <= 0 || f.lastModified() >= apkTime)) {
            String where = f.getPath();
            if (f.length() > MAX_BYTES) {
                log("Kinetic did not read " + where + ": it is larger than " + MAX_BYTES + " bytes.");
            } else {
                byte[] b = null;
                try {
                    b = readFile(f);
                } catch (IOException e) {
                    log("Kinetic could not read " + where + ": " + e.getMessage());
                }
                if (b != null) return parse(b, where);
            }
        }
        if (apk == null) return EMPTY;
        String where = "the robot app (assets/" + ASSET_PATH + ")";
        if (apk.length > MAX_BYTES) {
            log("Kinetic did not read " + FILE_NAME + " from " + where + ": it is larger than " + MAX_BYTES + " bytes.");
            return EMPTY;
        }
        return parse(apk, where);
    }

    private static byte[] readFile(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
                // the bytes are already read
            }
        }
    }

    private static void log(String msg) {
        try {
            KineticCore.get().logInternal("warn", msg);
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }

    // ------------------------------------------------------------------------------------------------ parsing

    /** Problems found while reading one file: a count and the first one (for the single log line). */
    private static final class Problems {
        int count;
        String first;

        void add(String path, String message) {
            if (count++ == 0) first = path + ": " + message;
        }
    }

    /**
     * Parses robot3d.json text the way the app's {@code parseRobot3d} does for the fields the robot uses. Refused files
     * (not JSON, not an object, a missing or different format) give no POIs; bad values take their defaults. Logs one
     * line when anything was refused or replaced.
     */
    private static Parsed parse(byte[] bytes, String where) {
        Parsed p = parseText(new String(bytes, UTF8));
        switch (p.code) {
            case OK:
                if (p.problemCount > 0) {
                    log("Kinetic read " + where + " with " + p.problemCount
                            + (p.problemCount == 1 ? " bad value" : " bad values") + " (defaults used), first "
                            + p.firstProblem + ".");
                }
                break;
            case ERR_JSON:
                log("Kinetic could not use " + where + ": it is not valid JSON (" + p.detail + ").");
                break;
            case ERR_NOT_OBJECT:
                log("Kinetic could not use " + where + ": it is not a JSON object.");
                break;
            case ERR_FORMAT:
                log("Kinetic could not use " + where + ": its format is not \"" + FORMAT + "\".");
                break;
            case ERR_VERSION:
                log("Kinetic could not use " + where + ": it is format version " + p.major + ", and this Kinetic"
                        + " library reads version " + FORMAT_MAJOR + "."
                        + (p.major > FORMAT_MAJOR ? " Update the Kinetic library." : ""));
                break;
            default:
                log("Kinetic could not use " + where + ": " + p.error);
                break;
        }
        return p;
    }

    /** The shared parser: never logs. Throws only on a bug (the public {@link #parse(String)} catches it). */
    private static Parsed parseText(String text) {
        if (text == null) return new Parsed(new Poi[0], ERR_NO_TEXT, null, 0, 0, null);
        if (text.length() > MAX_BYTES) return new Parsed(new Poi[0], ERR_TOO_LONG, null, 0, 0, null);
        if (text.length() > 0 && text.charAt(0) == (char) 0xFEFF) text = text.substring(1);
        Object root;
        try {
            root = Json.parse(text);
        } catch (RuntimeException e) {
            return new Parsed(new Poi[0], ERR_JSON, e.getMessage(), 0, 0, null);
        }
        if (!(root instanceof Map)) return new Parsed(new Poi[0], ERR_NOT_OBJECT, null, 0, 0, null);
        Map<?, ?> o = (Map<?, ?>) root;
        Object fmt = o.get("format");
        int major = formatMajor(fmt);
        if (major < 0) return new Parsed(new Poi[0], ERR_FORMAT, null, 0, 0, null);
        if (major != FORMAT_MAJOR) return new Parsed(new Poi[0], ERR_VERSION, null, major, 0, null);
        Problems pr = new Problems();
        List<Poi> out = new ArrayList<Poi>();
        Object list = o.get("pois");
        if (list != null) {
            if (!(list instanceof List)) {
                pr.add("pois", "expected a list");
            } else {
                List<?> l = (List<?>) list;
                for (int i = 0; i < l.size(); i++) {
                    Object item = l.get(i);
                    String path = "pois[" + i + "]";
                    if (item instanceof Map) out.add(readPoi((Map<?, ?>) item, path, i, pr));
                    else pr.add(path, "expected a POI (an object); it was left out");
                }
            }
        }
        return new Parsed(out.toArray(new Poi[0]), OK, null, 0, pr.count, pr.first);
    }

    /** The major of a "kinetic.robot3d/N" format string, or -1 when it is missing or not that form. */
    private static int formatMajor(Object fmt) {
        if (!(fmt instanceof String)) return -1;
        String s = (String) fmt;
        if (!s.startsWith(FORMAT_PREFIX) || s.length() == FORMAT_PREFIX.length()
                || s.length() > FORMAT_PREFIX.length() + 6) {
            return -1;
        }
        int n = 0;
        for (int i = FORMAT_PREFIX.length(); i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return -1;
            n = n * 10 + (c - '0');
        }
        return n;
    }

    private static Poi readPoi(Map<?, ?> o, String path, int i, Problems pr) {
        Object rawId = o.get("id");
        String id = rawId instanceof String ? ((String) rawId).trim() : "";
        if (rawId == null) pr.add(path + ".id", "missing");
        else if (!(rawId instanceof String)) pr.add(path + ".id", "expected text");
        if (id.isEmpty()) id = "poi-" + (i + 1);
        String name = str(o, "name", path, id, true, pr);
        String type = type(o, path, pr);
        double x = num(o, "xIn", path, 0, true, pr);
        double y = num(o, "yIn", path, 0, true, pr);
        double z = num(o, "zIn", path, 0, true, pr);
        double yaw = num(o, "yawDeg", path, 0, false, pr);
        double pitch = num(o, "pitchDeg", path, 0, false, pr);
        if (pitch < -90 || pitch > 90) {
            pr.add(path + ".pitchDeg", "expected -90 to 90");
            pitch = 0;
        }
        double roll = num(o, "rollDeg", path, 0, false, pr);
        double hfov = 0, vfov = 0;
        Object cam = o.get("camera");
        if (cam instanceof Map) {
            Map<?, ?> c = (Map<?, ?>) cam;
            String cp = path + ".camera";
            hfov = fov(c, "hfovDeg", cp, DEFAULT_HFOV, pr);
            vfov = fov(c, "vfovDeg", cp, DEFAULT_VFOV, pr);
        } else if (cam != null || o.containsKey("camera")) {
            pr.add(path + ".camera", "expected an object");
        }
        return new Poi(id, name, type, x, y, z, yaw, pitch, roll, hfov, vfov);
    }

    private static String str(Map<?, ?> o, String key, String path, String def, boolean required, Problems pr) {
        Object v = o.get(key);
        if (v == null) {
            if (required || o.containsKey(key)) pr.add(path + "." + key, "missing");
            return def;
        }
        if (!(v instanceof String)) {
            pr.add(path + "." + key, "expected text");
            return def;
        }
        return (String) v;
    }

    private static String type(Map<?, ?> o, String path, Problems pr) {
        Object v = o.get("type");
        if (v == null) {
            if (o.containsKey("type")) pr.add(path + ".type", "not a POI type");
            return Poi.CUSTOM;
        }
        for (String t : TYPES) {
            if (t.equals(v)) return t;
        }
        pr.add(path + ".type", "not a POI type");
        return Poi.CUSTOM;
    }

    private static double num(Map<?, ?> o, String key, String path, double def, boolean required, Problems pr) {
        Object v = o.get(key);
        if (v == null) {
            if (required || o.containsKey(key)) pr.add(path + "." + key, "missing");
            return def;
        }
        if (!(v instanceof Number)) {
            pr.add(path + "." + key, "expected a number");
            return def;
        }
        double d = ((Number) v).doubleValue();
        if (Double.isNaN(d) || Double.isInfinite(d)) {
            pr.add(path + "." + key, "expected a finite number");
            return def;
        }
        return d;
    }

    /** A field of view: more than 0 and less than 180 degrees (required on a camera). */
    private static double fov(Map<?, ?> c, String key, String path, double def, Problems pr) {
        double d = num(c, key, path, def, true, pr);
        if (d <= 0 || d >= 180) {
            pr.add(path + "." + key, "expected more than 0 and less than 180");
            return def;
        }
        return d;
    }

    /** True when {@code stored} equals {@code asked} ignoring case and spaces at either end (allocates nothing). */
    private static boolean sameName(String stored, String asked) {
        int s0 = 0, s1 = stored.length(), a0 = 0, a1 = asked.length();
        while (s0 < s1 && stored.charAt(s0) <= ' ') s0++;
        while (s1 > s0 && stored.charAt(s1 - 1) <= ' ') s1--;
        while (a0 < a1 && asked.charAt(a0) <= ' ') a0++;
        while (a1 > a0 && asked.charAt(a1 - 1) <= ' ') a1--;
        int n = s1 - s0;
        return n == a1 - a0 && stored.regionMatches(true, s0, asked, a0, n);
    }
}
