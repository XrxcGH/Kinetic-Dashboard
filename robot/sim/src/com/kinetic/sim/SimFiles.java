// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.WsCodec;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * The files the simulator serves in place of a robot's: the synthetic match log, and the build info and source zip that
 * kinetic.gradle puts into a robot's APK.
 */
final class SimFiles {
    static final String MATCH_LOG_NAME = "sim-match-1.txt";

    private SimFiles() {
    }

    /**
     * Creates {@code <storage>/FIRST/matchlogs} (FTC's match-log folder) and, when it holds no file yet, one synthetic
     * match log in the simulator's log format, for a made-up run that ended just before {@code when}. Returns the
     * folder (also when it could not be created: the core then lists no match logs).
     */
    static File installMatchLog(File storage, Date when) {
        File dir = new File(new File(storage, "FIRST"), "matchlogs");
        if (!dir.isDirectory() && !dir.mkdirs()) return dir;
        File[] existing = dir.listFiles();
        if (existing != null && existing.length > 0) return dir;
        SimpleDateFormat fmt = new SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US);
        long t0 = when.getTime() - 125000; // the made-up run ends just before the simulator starts
        String[][] lines = {
                {"0", "I/opmode", KineticSim.TELEOP + ": INIT"},
                {"350", "I/telemetry", "Simulated match log: made up by the Kinetic simulator, not from a robot"},
                {"2100", "I/opmode", KineticSim.TELEOP + ": RUNNING"},
                {"2100", "I/telemetry", KineticSim.TELEOP + " started"},
                {"47800", "W/notify", "Low battery: 12.38 V (simulated)"},
                {"122100", "I/opmode", KineticSim.TELEOP + ": STOPPED"},
                {"122100", "I/opmode", KineticCore.STOP_OPMODE + ": STOPPED"}};
        try {
            PrintWriter w = new PrintWriter(new OutputStreamWriter(new FileOutputStream(new File(dir, MATCH_LOG_NAME)),
                    "UTF-8"));
            try {
                for (String[] l : lines) {
                    w.print(fmt.format(new Date(t0 + Long.parseLong(l[0]))) + " " + l[1] + ": " + l[2] + "\n");
                }
            } finally {
                w.close();
            }
        } catch (IOException e) {
            System.err.println("Cannot write the synthetic match log in " + dir + ": " + e);
        }
        return dir;
    }

    static byte[] buildInfo(File source) {
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        iso.setTimeZone(TimeZone.getTimeZone("UTC"));
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        File gitDir = source != null ? source : new File(".");
        String commit = git(gitDir, "rev-parse", "HEAD");
        m.put("commit", commit != null ? commit : "0000000000000000000000000000000000000000");
        String branch = git(gitDir, "rev-parse", "--abbrev-ref", "HEAD");
        m.put("branch", branch != null ? branch : "sim");
        String status = git(gitDir, "status", "--porcelain");
        m.put("dirty", status != null && !status.isEmpty());
        m.put("time", iso.format(new Date()));
        m.put("user", System.getProperty("user.name"));
        try {
            m.put("host", InetAddress.getLocalHost().getHostName());
        } catch (Exception e) {
            m.put("host", "localhost");
        }
        String msg = git(gitDir, "log", "-1", "--pretty=%s");
        m.put("message", msg != null ? msg : "Simulator build");
        m.put("project", source != null ? projectName(source) : "KineticSim");
        return Json.write(m).getBytes(WsCodec.UTF8);
    }

    static String projectName(File source) {
        File f = source.getAbsoluteFile();
        // walk up from TeamCode/src/main to the project folder when possible
        for (File p = f; p != null; p = p.getParentFile()) {
            if (new File(p, "settings.gradle").isFile() || new File(p, "settings.gradle.kts").isFile()) return p.getName();
        }
        return f.getName();
    }

    static String git(File dir, String... args) {
        try {
            List<String> cmd = new ArrayList<String>();
            cmd.add("git");
            cmd.add("-C");
            cmd.add(dir.getAbsolutePath());
            cmd.addAll(Arrays.asList(args));
            Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(line);
            }
            return p.waitFor() == 0 ? sb.toString().trim() : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** Zips the source folder like kinetic.gradle: build.json at the root plus the sources under their module path. */
    static byte[] zipSource(File source, byte[] buildJson) {
        try {
            File dir = source.getAbsoluteFile();
            String prefix;
            if (new File(dir, "src/main").isDirectory()) {
                prefix = dir.getName() + "/src/main/";
                dir = new File(dir, "src/main");
            } else if (dir.getName().equals("main") && dir.getParentFile() != null
                    && dir.getParentFile().getName().equals("src") && dir.getParentFile().getParentFile() != null) {
                prefix = dir.getParentFile().getParentFile().getName() + "/src/main/";
            } else {
                prefix = dir.getName() + "/";
            }
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            ZipOutputStream zos = new ZipOutputStream(bo);
            zos.putNextEntry(new ZipEntry("build.json"));
            zos.write(buildJson);
            zos.closeEntry();
            addDir(zos, dir, prefix);
            zos.close();
            return bo.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    static void addDir(ZipOutputStream zos, File dir, String prefix) throws IOException {
        File[] children = dir.listFiles();
        if (children == null) return;
        Arrays.sort(children);
        for (File f : children) {
            String n = f.getName();
            if (f.isDirectory()) {
                if (n.equals("build") || n.startsWith(".") || n.equals("node_modules") || n.equals("generated")) continue;
                addDir(zos, f, prefix + n + "/");
            } else if (f.isFile() && f.length() <= 4L * 1024 * 1024) {
                ZipEntry e = new ZipEntry(prefix + n);
                e.setTime(f.lastModified());
                zos.putNextEntry(e);
                InputStream in = new FileInputStream(f);
                try {
                    byte[] buf = new byte[16384];
                    int k;
                    while ((k = in.read(buf)) > 0) zos.write(buf, 0, k);
                } finally {
                    in.close();
                }
                zos.closeEntry();
            }
        }
    }
}
