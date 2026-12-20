// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;

/**
 * The robot server's port settings, saved in {@code server.json} in the Kinetic storage folder
 * ({@code /sdcard/FIRST/kinetic/server.json} on a robot):
 *
 * <pre>{ "port": 5810, "fallbackPort": 5812, "nextFtc": "yield" }</pre>
 *
 * {@code port} is the port Kinetic tries first, {@code fallbackPort} the one it tries when {@code port} is in use, and
 * {@code nextFtc} what Kinetic does when NextFTC's telemetry server (which also uses 5810) is in the robot code:
 * {@code "yield"} starts Kinetic on the fallback port, {@code "keep"} keeps Kinetic on {@code port}. A missing file gives
 * the defaults silently; an unreadable or invalid one gives the defaults and one warning. Changes take effect when the
 * Robot Controller app restarts. Pure Java (no Android), so it is unit-tested.
 */
public final class ServerConfig {
    public static final String FILE_NAME = "server.json";
    /** NextFTC policy: Kinetic moves to the fallback port when NextFTC's telemetry server is in the robot code. */
    public static final String NEXTFTC_YIELD = "yield";
    /** NextFTC policy: Kinetic keeps its port (NextFTC's server then cannot bind it). */
    public static final String NEXTFTC_KEEP = "keep";
    /** The lowest and highest port the settings accept. */
    public static final int MIN_PORT = 1024, MAX_PORT = 65535;

    public final int port;
    public final int fallbackPort;
    public final String nextFtc;

    public ServerConfig(int port, int fallbackPort, String nextFtc) {
        this.port = port;
        this.fallbackPort = fallbackPort;
        this.nextFtc = nextFtc;
    }

    /** 5810, 5812, and "yield". */
    public static ServerConfig defaults() {
        return new ServerConfig(KineticCore.DEFAULT_PORT, KineticCore.FALLBACK_PORT, NEXTFTC_YIELD);
    }

    // ------------------------------------------------------------------------------------------------ reading

    /**
     * Reads {@code <storageDir>/server.json}. A missing folder or file gives the defaults silently. A file that cannot be
     * read, is not valid JSON, or holds invalid values gives the defaults and one warning through {@code log} (which may
     * be null). Never throws.
     */
    public static ServerConfig read(File storageDir, KineticCore log) {
        if (storageDir == null) return defaults();
        File f = new File(storageDir, FILE_NAME);
        try {
            if (!f.isFile()) return defaults();
        } catch (Throwable t) {
            return defaults();
        }
        try {
            String text = readText(f);
            ServerConfig c = parse(Json.parseObject(text));
            c.validate();
            return c;
        } catch (Throwable t) {
            String why = t.getMessage() != null ? t.getMessage() : t.toString();
            if (log != null) {
                log.logInternal("warn", "Ignoring " + f.getAbsolutePath() + " (" + why + "); using port "
                        + KineticCore.DEFAULT_PORT + " with fallback " + KineticCore.FALLBACK_PORT + ".");
            }
            return defaults();
        }
    }

    private static String readText(File f) throws IOException {
        InputStream in = new FileInputStream(f);
        try {
            return new String(Io.readAll(in), WsCodec.UTF8);
        } finally {
            in.close();
        }
    }

    /**
     * Builds a config from a JSON object (the file, or the app's {@code serverConfig} command). Missing keys take the
     * default value; a key with the wrong type throws {@link IllegalArgumentException} with a plain sentence. Does not
     * check the ranges: call {@link #validate()}.
     */
    public static ServerConfig parse(Map<String, Object> m) {
        ServerConfig d = defaults();
        if (m == null) return d;
        int port = portValue(m.get("port"), d.port, "port");
        int fallback = portValue(m.get("fallbackPort"), d.fallbackPort, "fallback port");
        Object nf = m.get("nextFtc");
        String nextFtc;
        if (nf == null) {
            nextFtc = d.nextFtc;
        } else if (nf instanceof String) {
            nextFtc = (String) nf;
        } else {
            throw new IllegalArgumentException(nextFtcSentence());
        }
        return new ServerConfig(port, fallback, nextFtc);
    }

    private static int portValue(Object v, int def, String label) {
        if (v == null) return def;
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (d == Math.rint(d) && !Double.isInfinite(d) && Math.abs(d) <= Integer.MAX_VALUE) return (int) d;
        }
        throw new IllegalArgumentException(rangeSentence(label));
    }

    // ------------------------------------------------------------------------------------------------ validation

    /**
     * Checks the values; throws {@link IllegalArgumentException} with a sentence the app shows as is. Rules: each port is
     * a whole number from 1024 to 65535; not 5800 to 5809 (the Limelight); not 8000 (FTC Dashboard), 8001 or 8002
     * (Panels), or 8080 (the Robot Controller's web server); the two ports differ; {@code nextFtc} is "yield" or "keep".
     */
    public void validate() {
        checkPort(port, "port", "The port");
        checkPort(fallbackPort, "fallback port", "The fallback port");
        if (port == fallbackPort) throw new IllegalArgumentException("The port and the fallback port must be different.");
        if (!NEXTFTC_YIELD.equals(nextFtc) && !NEXTFTC_KEEP.equals(nextFtc)) {
            throw new IllegalArgumentException(nextFtcSentence());
        }
    }

    private static void checkPort(int p, String label, String subject) {
        if (p < MIN_PORT || p > MAX_PORT) throw new IllegalArgumentException(rangeSentence(label));
        String user = reservedBy(p);
        if (user != null) {
            throw new IllegalArgumentException(subject + " cannot be " + p + ": " + user + " uses it. Pick another port.");
        }
    }

    /** Who uses a port Kinetic must not take, or null. */
    static String reservedBy(int p) {
        if (p >= 5800 && p <= 5809) return "the Limelight (5800 to 5809)";
        if (p == 8000) return "FTC Dashboard";
        if (p == 8001 || p == 8002) return "Panels";
        if (p == 8080) return "the Robot Controller's web server";
        return null;
    }

    private static String rangeSentence(String label) {
        return "The " + label + " must be a whole number from " + MIN_PORT + " to " + MAX_PORT + ".";
    }

    private static String nextFtcSentence() {
        return "The NextFTC setting must be \"" + NEXTFTC_YIELD + "\" or \"" + NEXTFTC_KEEP + "\".";
    }

    // ------------------------------------------------------------------------------------------------ writing

    /**
     * Writes {@code <storageDir>/server.json} (UTF-8, one key per line so it is easy to edit by hand) through a temporary
     * file and a rename. Returns the file.
     */
    public File write(File storageDir) throws IOException {
        if (storageDir == null) throw new IOException("Kinetic has no storage folder");
        if (!storageDir.isDirectory() && !storageDir.mkdirs()) throw new IOException("Cannot create " + storageDir);
        File f = new File(storageDir, FILE_NAME);
        File tmp = new File(storageDir, FILE_NAME + ".tmp");
        StringBuilder sb = new StringBuilder("{\n");
        sb.append("  \"port\": ").append(port).append(",\n");
        sb.append("  \"fallbackPort\": ").append(fallbackPort).append(",\n");
        sb.append("  \"nextFtc\": ");
        Json.writeString(sb, nextFtc);
        sb.append("\n}\n");
        OutputStream out = new FileOutputStream(tmp);
        try {
            out.write(sb.toString().getBytes(WsCodec.UTF8));
        } finally {
            out.close();
        }
        if (!tmp.renameTo(f)) {
            // Linux and Android replace the old file in one step; other systems need it gone first
            if (f.exists() && !f.delete()) {
                tmp.delete();
                throw new IOException("Cannot replace " + f);
            }
            if (!tmp.renameTo(f)) {
                tmp.delete();
                throw new IOException("Cannot rename " + tmp + " to " + f);
            }
        }
        return f;
    }

    // ------------------------------------------------------------------------------------------------ port order

    /**
     * The ports to try, in order: {@code [fallbackPort, port]} when the policy is "yield" and NextFTC's telemetry server
     * is in the robot code, else {@code [port, fallbackPort]}.
     */
    public int[] portOrder(boolean nextFtcPresent) {
        if (yields(nextFtcPresent)) return new int[]{fallbackPort, port};
        return new int[]{port, fallbackPort};
    }

    /** The reason reported for the first port of {@link #portOrder}: "fallback-nextftc" or "configured". */
    public String firstReason(boolean nextFtcPresent) {
        return yields(nextFtcPresent) ? KineticCore.REASON_FALLBACK_NEXTFTC : KineticCore.REASON_CONFIGURED;
    }

    private boolean yields(boolean nextFtcPresent) {
        return nextFtcPresent && NEXTFTC_YIELD.equals(nextFtc);
    }

    /** {port, fallbackPort, nextFtc} for the hello message. */
    public Map<String, Object> toJson() {
        return Json.obj("port", port, "fallbackPort", fallbackPort, "nextFtc", nextFtc);
    }

    @Override
    public String toString() {
        return Json.write(toJson());
    }
}
