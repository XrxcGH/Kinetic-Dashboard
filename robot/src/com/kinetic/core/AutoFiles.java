// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Auto Builder file storage on the robot: the files written by the desktop app live on the
 * SD card under {@code <storageDir>/autos/} (kinetic.project.json, paths/NAME.kpath, autos/NAME.kauto); the files built
 * into the robot app are APK assets under {@code kinetic/}. For each relative path the newer copy wins: the SD card copy
 * is used when it exists and (there is no APK copy, the APK time is unknown, or its mtime is not older than the APK).
 * <p>
 * Also serves the robot endpoints {@code GET /api/autos} and {@code GET | PUT | DELETE /api/autos/file?path=REL}.
 * Thread-safe: HTTP threads and the OpMode thread may call it at the same time. This class knows nothing about the
 * file contents beyond "a JSON object with version 1" (the auto runtime is in com.kinetic.auto).
 */
public final class AutoFiles {
    public static final int MAX_BYTES = 1048576;
    /** APK asset folder: kinetic/paths/x.kpath. */
    public static final String ASSET_DIR = "kinetic";
    /** SD card sub folder of the Kinetic storage folder: &lt;storageDir&gt;/autos/paths/x.kpath. */
    public static final String SD_SUBDIR = "autos";
    public static final String PROJECT_FILE = "kinetic.project.json";
    public static final String PATHS_DIR = "paths";
    public static final String AUTOS_DIR = "autos";
    public static final String PATH_EXT = ".kpath";
    public static final String AUTO_EXT = ".kauto";

    private static final String NAME = "[A-Za-z0-9](?:[A-Za-z0-9 _.-]{0,62}[A-Za-z0-9_-])?";
    private static final Pattern REL = Pattern.compile(
            "(?:paths/(" + NAME + ")\\.kpath|autos/(" + NAME + ")\\.kauto|kinetic\\.project\\.json)");
    private static final Pattern WIN_DEVICE = Pattern.compile("(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\\..*)?",
            Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final byte[] MISSING = new byte[0];

    /** An error with the HTTP status the endpoints answer with (400, 413, 503, ...). */
    public static final class HttpError extends IOException {
        private static final long serialVersionUID = 1L;
        public final int status;

        public HttpError(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    private final KineticCore core;
    private final File fixedRoot;
    private final AssetProvider fixedAssets;
    private final AtomicLong version = new AtomicLong();
    private volatile long apkTime;

    /** APK files by relative path (the APK does not change while the app runs); null until first listed. */
    private Map<String, byte[]> apkFiles;
    private AssetProvider apkFilesOwner;
    /** Direct reads when the asset provider cannot list folders (MISSING = not there). */
    private final Map<String, byte[]> apkDirect = new HashMap<String, byte[]>();
    /** SD card hash cache: rel -> {mtime, size, hash}. */
    private final Map<String, Object[]> hashCache = new HashMap<String, Object[]>();

    /** Files of a KineticCore: the SD card folder is &lt;core.storageDir()&gt;/autos, the APK is core.assets(). */
    public AutoFiles(KineticCore core) {
        this.core = core;
        this.fixedRoot = null;
        this.fixedAssets = null;
    }

    /**
     * Files in an explicit folder (tests, the simulator, tools): {@code sdRoot} plays the SD card folder (it holds
     * kinetic.project.json, paths/, autos/; null = none) and {@code assets} the APK (null = none).
     */
    public AutoFiles(File sdRoot, AssetProvider assets) {
        this.core = null;
        this.fixedRoot = sdRoot;
        this.fixedAssets = assets;
    }

    // ------------------------------------------------------------------------------------------------ rules

    /** kinetic.project.json, paths/NAME.kpath, or autos/NAME.kauto with a safe NAME. */
    public static boolean validPath(String rel) {
        if (rel == null || rel.length() > 200) return false;
        Matcher m = REL.matcher(rel);
        if (!m.matches()) return false;
        String name = m.group(1) != null ? m.group(1) : m.group(2);
        if (name == null) return true;
        return !name.contains("..") && !WIN_DEVICE.matcher(name).matches();
    }

    /** FNV-1a 32-bit hash of the bytes, 8 lowercase hex digits (TS autoFileHash). */
    public static String hash(byte[] bytes) {
        int h = 0x811c9dc5;
        if (bytes != null) {
            for (byte b : bytes) {
                h ^= b & 0xff;
                h *= 0x01000193;
            }
        }
        String s = Integer.toHexString(h);
        while (s.length() < 8) s = "0" + s;
        return s;
    }

    /** The relative path of a path file ("paths/NAME.kpath"). */
    public static String pathFile(String name) {
        return PATHS_DIR + "/" + name + PATH_EXT;
    }

    /** The relative path of an auto file ("autos/NAME.kauto"). */
    public static String autoFile(String name) {
        return AUTOS_DIR + "/" + name + AUTO_EXT;
    }

    // ------------------------------------------------------------------------------------------------ sources

    /** The SD card folder (&lt;storageDir&gt;/autos), or null when there is no storage folder. */
    public File root() {
        if (core == null) return fixedRoot;
        File dir = core.storageDir();
        return dir == null ? null : new File(dir, SD_SUBDIR);
    }

    private AssetProvider assets() {
        return core == null ? fixedAssets : core.assets();
    }

    /** Version of the stored files: +1 on every successful write or delete through this object. */
    public long version() {
        return version.get();
    }

    /** When the APK was installed (ms since the epoch; 0 = unknown, then SD card copies always win). */
    public void setApkTime(long epochMs) {
        apkTime = Math.max(0, epochMs);
    }

    public long apkTime() {
        return apkTime;
    }

    private File sdFile(String rel) {
        File r = root();
        return r == null ? null : new File(r, rel.replace('/', File.separatorChar));
    }

    private synchronized Map<String, byte[]> apkListed() {
        AssetProvider a = assets();
        if (a == null) return null;
        if (apkFiles != null && apkFilesOwner == a) return apkFiles;
        Map<String, byte[]> m = new TreeMap<String, byte[]>();
        addAsset(m, a, PROJECT_FILE);
        if (a instanceof AssetLister) {
            for (String dir : new String[]{PATHS_DIR, AUTOS_DIR}) {
                String[] names = null;
                try {
                    names = ((AssetLister) a).list(ASSET_DIR + "/" + dir);
                } catch (Throwable ignored) {
                }
                if (names == null) continue;
                for (String n : names) {
                    String rel = dir + "/" + n;
                    if (validPath(rel)) addAsset(m, a, rel);
                }
            }
        }
        apkFiles = m;
        apkFilesOwner = a;
        apkDirect.clear();
        return m;
    }

    private static void addAsset(Map<String, byte[]> m, AssetProvider a, String rel) {
        byte[] b = readAsset(a, rel);
        if (b != null) m.put(rel, b);
    }

    /** The APK asset kinetic/rel, or null when it is missing, unreadable, or larger than MAX_BYTES. */
    private static byte[] readAsset(AssetProvider a, String rel) {
        byte[] b = null;
        try {
            b = a.read(ASSET_DIR + "/" + rel);
        } catch (Throwable ignored) {
        }
        return b != null && b.length <= MAX_BYTES ? b : null;
    }

    /** The APK copy of rel, or null. */
    private synchronized byte[] apkBytes(String rel) {
        Map<String, byte[]> m = apkListed();
        if (m == null) return null;
        byte[] b = m.get(rel);
        if (b != null || assets() instanceof AssetLister) return b;
        byte[] d = apkDirect.get(rel);
        if (d == null) {
            d = readAsset(assets(), rel);
            if (d == null) d = MISSING;
            apkDirect.put(rel, d);
        }
        return d == MISSING ? null : d;
    }

    private boolean sdWins(File sd, boolean apk) {
        if (sd == null || !sd.isFile()) return false;
        long at = apkTime;
        return !apk || at == 0 || sd.lastModified() >= at;
    }

    // ------------------------------------------------------------------------------------------------ reads

    /** Every file of either source, sorted by path: RobotAutoFile maps (path, size, mtime, hash, source, sdcard, apk). */
    public synchronized List<Map<String, Object>> list() {
        TreeSet<String> rels = new TreeSet<String>(sdRels());
        Map<String, byte[]> apk = apkListed();
        if (apk != null) rels.addAll(apk.keySet());
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        for (String rel : rels) {
            File f = sdFile(rel);
            boolean sd = f != null && f.isFile();
            byte[] ab = apkBytes(rel);
            boolean hasApk = ab != null;
            Map<String, Object> e;
            if (sdWins(f, hasApk)) {
                String h = sdHash(rel, f);
                if (h == null) continue;
                e = Json.obj("path", rel, "size", f.length(), "mtime", f.lastModified(), "hash", h, "source", "sdcard");
            } else if (hasApk) {
                e = Json.obj("path", rel, "size", ab.length, "mtime", apkTime, "hash", hash(ab), "source", "apk");
            } else {
                continue;
            }
            e.put("sdcard", sd);
            e.put("apk", hasApk);
            out.add(e);
        }
        return out;
    }

    /** Relative paths of the SD card files (valid names only). */
    private List<String> sdRels() {
        List<String> out = new ArrayList<String>();
        File r = root();
        if (r == null || !r.isDirectory()) return out;
        if (new File(r, PROJECT_FILE).isFile()) out.add(PROJECT_FILE);
        for (String dir : new String[]{PATHS_DIR, AUTOS_DIR}) {
            String[] names = new File(r, dir).list();
            if (names == null) continue;
            Arrays.sort(names);
            for (String n : names) {
                String rel = dir + "/" + n;
                if (validPath(rel) && new File(new File(r, dir), n).isFile()) out.add(rel);
            }
        }
        return out;
    }

    private String sdHash(String rel, File f) {
        long mt = f.lastModified();
        long size = f.length();
        Object[] c = hashCache.get(rel);
        if (c != null && ((Long) c[0]) == mt && ((Long) c[1]) == size) return (String) c[2];
        byte[] b = readFile(f);
        if (b == null) return null;
        String h = hash(b);
        hashCache.put(rel, new Object[]{mt, size, h});
        return h;
    }

    /** The effective copy of rel (newer wins), or null when neither source has it or the path is not valid. */
    public synchronized byte[] read(String rel) {
        if (!validPath(rel)) return null;
        File f = sdFile(rel);
        byte[] ab = apkBytes(rel);
        if (sdWins(f, ab != null)) {
            byte[] b = readFile(f);
            if (b != null) return b;
        }
        return ab == null ? null : ab.clone();
    }

    /** "sdcard", "apk", or null: where the effective copy of rel comes from. */
    public synchronized String sourceOf(String rel) {
        if (!validPath(rel)) return null;
        File f = sdFile(rel);
        boolean apk = apkBytes(rel) != null;
        if (sdWins(f, apk)) return "sdcard";
        return apk ? "apk" : null;
    }

    /** Modification time of the effective copy (ms; an APK copy reports the APK time or 0); -1 when missing. */
    public synchronized long mtime(String rel) {
        String s = sourceOf(rel);
        if (s == null) return -1;
        if ("apk".equals(s)) return apkTime;
        File f = sdFile(rel);
        return f == null ? -1 : f.lastModified();
    }

    /** Names (without extension) of the paths or autos of either source, sorted case-insensitively. */
    public synchronized String[] names(String dir) {
        String ext = PATHS_DIR.equals(dir) ? PATH_EXT : AUTO_EXT;
        TreeSet<String> set = new TreeSet<String>(String.CASE_INSENSITIVE_ORDER);
        addNames(set, sdRels(), dir, ext);
        Map<String, byte[]> apk = apkListed();
        if (apk != null) addNames(set, apk.keySet(), dir, ext);
        return set.toArray(new String[0]);
    }

    /** Adds the names (without dir/ and ext) of the paths in rels that are inside dir. */
    private static void addNames(Set<String> set, Collection<String> rels, String dir, String ext) {
        String prefix = dir + "/";
        for (String rel : rels) {
            if (rel.startsWith(prefix)) set.add(rel.substring(prefix.length(), rel.length() - ext.length()));
        }
    }

    /**
     * A cheap fingerprint of the stored files (version, the SD card folder, and every SD card file's name, size, and
     * mtime) for change detection; it does not read file contents.
     */
    public synchronized String stamp() {
        StringBuilder sb = new StringBuilder();
        sb.append(version.get()).append('|').append(apkTime).append('|');
        File r = root();
        sb.append(r == null ? "-" : r.getPath());
        for (String rel : sdRels()) {
            File f = sdFile(rel);
            sb.append('|').append(rel).append(':').append(f.length()).append(':').append(f.lastModified());
        }
        return sb.toString();
    }

    static byte[] readFile(File f) {
        if (f == null || !f.isFile()) return null;
        InputStream in = null;
        try {
            in = new FileInputStream(f);
            return Io.readAll(in);
        } catch (IOException e) {
            return null;
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ writes

    /**
     * Stores {@code body} (a JSON object with version 1; kpath and kauto files must carry name = the file name) on the
     * SD card, atomically (temp file, sync, rename). The bytes are stored exactly as received. Returns the
     * RobotAutoPutResult map. Throws {@link HttpError} (400 invalid, 413 too large, 503 no storage) or IOException.
     */
    public synchronized Map<String, Object> write(String rel, byte[] body) throws IOException {
        if (!validPath(rel)) throw new HttpError(400, "This is not a valid Auto Builder file path");
        if (body == null) throw new HttpError(400, "The file is empty");
        if (body.length > MAX_BYTES) throw new HttpError(413, "The file is larger than " + MAX_BYTES + " bytes");
        validate(rel, body);
        File r = root();
        if (r == null) throw new HttpError(503, "This robot has no storage folder for autos");
        File f = sdFile(rel);
        File dir = f.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create the folder " + dir);
        File tmp = new File(dir, f.getName() + ".tmp");
        FileOutputStream fo = new FileOutputStream(tmp);
        try {
            fo.write(body);
            fo.flush();
            try {
                fo.getFD().sync();
            } catch (IOException ignored) {
                // some file systems cannot sync; the rename below is still atomic
            }
        } finally {
            fo.close();
        }
        if (!tmp.renameTo(f)) {
            // Linux replaces the target atomically; other systems need the old file gone first
            if (f.exists() && !f.delete()) {
                tmp.delete();
                throw new IOException("Cannot replace " + f);
            }
            if (!tmp.renameTo(f)) {
                tmp.delete();
                throw new IOException("Cannot write " + f);
            }
        }
        version.incrementAndGet();
        String h = hash(body);
        hashCache.put(rel, new Object[]{f.lastModified(), f.length(), h});
        return Json.obj("ok", true, "path", rel, "size", body.length, "mtime", f.lastModified(), "hash", h);
    }

    /** Throws HttpError 400 unless body is UTF-8 JSON: an object with version 1 (and the right name). */
    static void validate(String rel, byte[] body) throws HttpError {
        String text;
        try {
            text = WsCodec.UTF8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(body)).toString();
        } catch (CharacterCodingException e) {
            throw new HttpError(400, "The file is not UTF-8 text");
        }
        Object parsed;
        try {
            parsed = Json.parse(text);
        } catch (RuntimeException e) {
            throw new HttpError(400, "The file is not valid JSON");
        }
        if (!(parsed instanceof Map)) throw new HttpError(400, "The file is not a JSON object");
        Map<?, ?> o = (Map<?, ?>) parsed;
        Object v = o.get("version");
        if (!(v instanceof Number) || ((Number) v).doubleValue() != 1) {
            throw new HttpError(400, "The file's version must be 1");
        }
        String expected = null;
        if (rel.startsWith(PATHS_DIR + "/")) expected = rel.substring(PATHS_DIR.length() + 1, rel.length() - PATH_EXT.length());
        if (rel.startsWith(AUTOS_DIR + "/")) expected = rel.substring(AUTOS_DIR.length() + 1, rel.length() - AUTO_EXT.length());
        if (expected != null && !expected.equals(o.get("name"))) {
            throw new HttpError(400, "The name inside the file must be “" + expected + "” (the file name)");
        }
    }

    /**
     * Deletes the SD card copy of rel. Returns the RobotAutoDeleteResult map (deleted = false when the SD card has no
     * copy; apkCopy = the APK still has one). Throws HttpError 400 for a bad path, IOException when it cannot delete.
     */
    public synchronized Map<String, Object> delete(String rel) throws IOException {
        if (!validPath(rel)) throw new HttpError(400, "This is not a valid Auto Builder file path");
        File f = sdFile(rel);
        boolean apk = apkBytes(rel) != null;
        boolean deleted = false;
        if (f != null && f.isFile()) {
            if (!f.delete()) throw new IOException("Cannot delete " + f);
            deleted = true;
            hashCache.remove(rel);
            version.incrementAndGet();
        }
        return Json.obj("ok", true, "path", rel, "deleted", deleted, "apkCopy", apk);
    }

    // ------------------------------------------------------------------------------------------------ HTTP

    /** True for the two endpoint paths this class serves. */
    public static boolean handles(String path) {
        return "/api/autos".equals(path) || "/api/autos/file".equals(path);
    }

    /** Serves GET /api/autos and GET | HEAD | PUT | DELETE /api/autos/file?path=REL (req.body holds a PUT body). */
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        String p = req.path == null ? "" : req.path;
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        String m = req.method == null ? "GET" : req.method.toUpperCase(Locale.ROOT);
        try {
            if ("/api/autos".equals(p)) {
                if (!"GET".equals(m) && !"HEAD".equals(m)) throw new HttpError(405, "Only GET is supported here");
                File r = root();
                if (r == null && assets() == null) throw new HttpError(503, "This robot has no storage folder for autos");
                long at = apkTime;
                HttpUtil.sendJson(out, Json.obj("root", r == null ? null : r.getAbsolutePath(),
                        "apkTime", at > 0 ? (Object) at : null, "version", version.get(), "files", list()));
                return;
            }
            if (!"/api/autos/file".equals(p)) throw new HttpError(404, "Not found: " + req.path);
            String rel = req.param("path");
            if (rel == null || !validPath(rel)) {
                throw new HttpError(400, "Give a valid file path, for example ?path=paths/Left.kpath");
            }
            if ("GET".equals(m) || "HEAD".equals(m)) {
                byte[] b;
                String src;
                synchronized (this) {
                    b = read(rel);
                    src = sourceOf(rel);
                }
                if (b == null) throw new HttpError(404, "There is no file “" + rel + "” on this robot");
                HttpUtil.writeHead(out, 200, "application/json; charset=utf-8", b.length,
                        "X-Kinetic-Source: " + src + "\r\nX-Kinetic-Hash: " + hash(b)
                                + "\r\nAccess-Control-Expose-Headers: X-Kinetic-Source, X-Kinetic-Hash\r\n");
                if (!"HEAD".equals(m)) out.write(b);
                out.flush();
            } else if ("PUT".equals(m)) {
                String ct = req.header("content-type");
                if (ct != null && !ct.toLowerCase(Locale.ROOT).contains("json")) {
                    throw new HttpError(415, "Send the file with Content-Type: application/json");
                }
                if (req.body == null) throw new HttpError(411, "Send the file with a Content-Length header");
                HttpUtil.sendJson(out, write(rel, req.body));
            } else if ("DELETE".equals(m)) {
                Map<String, Object> r = delete(rel);
                if (Boolean.TRUE.equals(r.get("deleted"))) {
                    HttpUtil.sendJson(out, r);
                } else if (Boolean.TRUE.equals(r.get("apkCopy"))) {
                    throw new HttpError(404, "Only the robot app has “" + rel
                            + "” (built in); there is no SD card copy to delete");
                } else {
                    throw new HttpError(404, "There is no file “" + rel + "” on this robot");
                }
            } else {
                throw new HttpError(405, "Use GET, PUT, or DELETE");
            }
        } catch (HttpError e) {
            HttpUtil.sendText(out, e.status, e.getMessage());
        } catch (IOException e) {
            HttpUtil.sendText(out, 500, "The robot could not store the file: " + e.getMessage());
        } catch (RuntimeException e) {
            HttpUtil.sendText(out, 500, "The robot could not handle the request: " + e);
        }
    }
}
