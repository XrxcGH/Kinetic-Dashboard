// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The log routes, read only (GET and HEAD): the RC log, a list of the RC logs and the FTC match logs, and one listed file.
 * Only names from the list are served, never a path.
 */
final class LogFileRoutes {
    /** Prefix of the one-file route; the rest of the decoded path is a name from /api/logs/list. */
    static final String LOG_FILE_PREFIX = "/api/logs/file/";
    /** Name prefix of the RC log and its siblings (rotated or older copies) in the RC log's folder. */
    static final String RC_LOG_PREFIX = "robotControllerLog";

    private final KineticCore core;
    volatile File robotLogFile;
    volatile File matchLogDir;
    /** The cap the log routes use (tests lower it). */
    volatile long logMaxBytes = KineticCore.LOG_MAX_BYTES;

    LogFileRoutes(KineticCore core) {
        this.core = core;
    }

    void sendRobotLogFull(OutputStream out, boolean head) throws IOException {
        File f = robotLogFile;
        if (f == null || !f.isFile()) {
            HttpUtil.sendText(out, 404, "No robot log file" + (f == null ? "" : " at " + f));
            return;
        }
        HttpUtil.sendFile(out, f, logMaxBytes, true, head);
    }

    void sendLogList(OutputStream out) throws IOException {
        List<Object> list = new ArrayList<Object>();
        for (File f : logFiles()) {
            list.add(Json.obj("name", f.getName(), "size", f.length(), "modified", f.lastModified()));
        }
        HttpUtil.sendJson(out, list);
    }

    void sendLogFile(OutputStream out, String name, boolean head) throws IOException {
        if (safeLogName(name)) {
            for (File f : logFiles()) {
                if (f.getName().equals(name)) {
                    HttpUtil.sendFile(out, f, logMaxBytes, true, head);
                    return;
                }
            }
        }
        HttpUtil.sendText(out, 404, "No log file with that name");
    }

    /**
     * The files /api/logs/list offers and /api/logs/file serves, in order: the RC log; the files in its folder named
     * {@code robotControllerLog*.txt} or {@code robotControllerLog.txt.<n>} (by name); the files directly in the
     * match-log folder (newest first). Only plain files that sit directly in those folders (no links out of them) and
     * whose names pass {@link #safeLogName}; a name already listed is skipped.
     */
    List<File> logFiles() {
        List<File> out = new ArrayList<File>();
        Set<String> names = new HashSet<String>();
        File rc = robotLogFile;
        if (rc != null) {
            if (rc.isFile()) addLogFile(out, names, rc, null);
            File dir = rc.getAbsoluteFile().getParentFile();
            File[] sib = dir == null ? null : dir.listFiles();
            if (sib != null) {
                Arrays.sort(sib, new java.util.Comparator<File>() {
                    @Override
                    public int compare(File a, File b) {
                        return a.getName().compareTo(b.getName());
                    }
                });
                for (File f : sib) {
                    if (isRcLogName(f.getName())) addLogFile(out, names, f, dir);
                }
            }
        }
        File md = matchLogDir;
        File[] match = md == null || !md.isDirectory() ? null : md.listFiles();
        if (match != null) {
            final Map<File, Long> times = new java.util.HashMap<File, Long>();
            for (File f : match) times.put(f, f.lastModified());
            Arrays.sort(match, new java.util.Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    int c = times.get(b).compareTo(times.get(a));
                    return c != 0 ? c : a.getName().compareTo(b.getName());
                }
            });
            for (File f : match) addLogFile(out, names, f, md);
        }
        return out;
    }

    /** True for {@code robotControllerLog*.txt} and the rotated {@code robotControllerLog.txt.<n>}. */
    static boolean isRcLogName(String name) {
        if (!name.startsWith(RC_LOG_PREFIX)) return false;
        if (name.endsWith(".txt")) return true;
        String rot = RC_LOG_PREFIX + ".txt.";
        if (!name.startsWith(rot) || name.length() == rot.length()) return false;
        for (int i = rot.length(); i < name.length(); i++) {
            char c = name.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    /** A name the file route may look up: not empty, no slash, backslash, "..", or control character. */
    static boolean safeLogName(String name) {
        if (name == null || name.isEmpty()) return false;
        if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 || name.contains("..")) return false;
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (c < 0x20 || c == 0x7F) return false;
        }
        return true;
    }

    /**
     * Adds a listable file once per name; with {@code dir}, only when its real location is directly in that folder.
     * getCanonicalFile follows links on Android and Linux (the robot); a Windows JVM (the simulator) does not follow them.
     */
    private static void addLogFile(List<File> out, Set<String> names, File f, File dir) {
        String name = f.getName();
        if (!f.isFile() || !safeLogName(name) || names.contains(name)) return;
        if (dir != null) {
            try {
                File parent = f.getCanonicalFile().getParentFile();
                if (parent == null || !parent.equals(dir.getCanonicalFile())) return;
            } catch (IOException e) {
                return;
            }
        }
        names.add(name);
        out.add(f);
    }

    void sendRobotLog(OutputStream out) throws IOException {
        File f = robotLogFile;
        if (f == null || !f.isFile()) {
            HttpUtil.sendText(out, 404, "No robot log file" + (f == null ? "" : " at " + f));
            return;
        }
        RandomAccessFile raf = new RandomAccessFile(f, "r");
        byte[] data;
        try {
            long len = raf.length();
            long max = 512 * 1024;
            long start = Math.max(0, len - max);
            raf.seek(start);
            data = new byte[(int) (len - start)];
            raf.readFully(data);
            if (start > 0) {
                int nl = 0;
                while (nl < data.length && data[nl] != '\n') nl++;
                if (nl < data.length) {
                    byte[] d2 = new byte[data.length - nl - 1];
                    System.arraycopy(data, nl + 1, d2, 0, d2.length);
                    data = d2;
                }
            }
        } finally {
            raf.close();
        }
        HttpUtil.send(out, 200, "text/plain; charset=utf-8", data);
    }
}
