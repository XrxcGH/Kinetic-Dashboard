package com.kinetic.desktop.host;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.CodeSource;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The simulator's process entry point, for the app's "Run in simulator" (FS6) and for headless runs.
 *
 * <p>Started with the Route O class path (spec §5.2): the Kinetic desktop jar (this host, the desktop SDK, and the
 * configuration reader) first, then the team's compiled classes, the app's {@code R.jar}, and the runtime jars. The
 * code path FIRST's class scan walks is that class path without Kinetic's desktop entries, unless
 * {@code --code-path} gives one.
 *
 * <pre>
 * java -cp &lt;desktop jar&gt;;&lt;TeamCode classes&gt;;&lt;R.jar&gt;;&lt;runtime jars&gt; com.kinetic.desktop.host.HostMain
 *   --root DIR            the robot's storage (its /sdcard); default build/sdcard
 *   --config FILE         the active robot configuration XML (default: none; every device is created and flagged)
 *   --sim-file FILE       the robot's sim file (kinetic-sim.json): physics for its motors, mechanisms, and drivetrain
 *   --motor-catalog FILE  Kinetic's motor catalog (motorCatalog.json) for the sim file's motors
 *   --assets DIR          the app's assets folder (TeamCode/src/main/assets merged with the libraries')
 *   --values PATH         Android resources (library AARs, res folders), path-separated
 *   --code-path PATH      what FIRST's class scan walks (default: the class path without Kinetic's own entries)
 *   --kinetic-lib PATH    Kinetic's robot library (classes or jar) for a project without Kinetic installed
 *   --port N              the Kinetic server port (writes server.json in the storage); default 5810, fallback 5812
 *   --fallback-port N     the fallback port (default 5812, or the port plus 1)
 *   --web-port N          the Robot Controller web server for FTC Dashboard (default 8080; 0 for none)
 *   --mode M              realtime (default) or lockstep
 *   --step-ms N           lockstep step and real-time loop period in ms (default 1)
 *   --register NAME=CLASS registers an OpMode as the team's FtcOpModeRegister would (repeatable)
 *   --run NAME            INIT this OpMode after boot
 *   --start-after-ms N    START it after N ms of simulated time in INIT
 *   --stop-after-ms N     STOP it after N ms of simulated time running
 *   --exit-when-stopped   end the process when that OpMode stops
 *   --topics PREFIX       report Kinetic topics whose names start with PREFIX when they change
 *   --list                list the OpModes and exit
 *   --verbose             report every robot log line, not only warnings and errors
 * </pre>
 *
 * Reports go to standard output, one JSON object per line after {@value #PREFIX}: {@code ready}, {@code notice},
 * {@code log}, {@code state}, {@code error}, {@code globalError}, {@code stuck}, {@code topic}, {@code stopped}. Commands
 * come on standard input, one per line: {@code init NAME}, {@code start}, {@code stop}, {@code list}, {@code quit}.
 * INIT, START, and STOP go through Kinetic's {@code OpModeControl} when a Kinetic core runs, as the app's buttons do.
 * Exit codes: 0 done, 2 bad arguments, 3 the robot did not boot, 4 an OpMode was stuck, 5 the simulator failed.
 */
public final class HostMain {
    public static final String PREFIX = "@kinetic-host ";
    static final int EXIT_OK = 0, EXIT_USAGE = 2, EXIT_BOOT = 3, EXIT_STUCK = 4, EXIT_ERROR = 5;

    /** Reports in UTF-8 whatever the console's code page (topic names use U+2215 for a slash). */
    private static final PrintStream OUT = utf8Out();

    private static PrintStream utf8Out() {
        try {
            return new PrintStream(new FileOutputStream(FileDescriptor.out), true, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            return System.out;
        }
    }

    private HostMain() { }

    public static void main(String[] args) {
        int code;
        try {
            code = run(args);
        } catch (UsageException e) {
            System.err.println(e.getMessage());
            code = EXIT_USAGE;
        } catch (RuntimeException | Error e) {
            // the robot's threads would keep the process alive: report and exit
            emit("error", "message", "The simulator failed: " + e, "stack", Runner.stack(e));
            code = EXIT_ERROR;
        }
        OUT.flush();
        System.exit(code);
    }

    /** The parsed command line. */
    static final class Args {
        String root, config, simFile, motorCatalog, assets, values, codePath, kineticLib, run, topics;
        int port = -1, fallbackPort = -1, webPort = DesktopWebServer.DEFAULT_PORT;
        SimClock.Mode mode = SimClock.Mode.REAL_TIME;
        long stepMs = 1, startAfterMs = -1, stopAfterMs = -1;
        boolean exitWhenStopped, list, verbose;
        final Map<String, String> register = new LinkedHashMap<String, String>();
    }

    static final class UsageException extends Exception {
        UsageException(String m) {
            super(m);
        }
    }

    static Args parse(String[] a) throws UsageException {
        Args r = new Args();
        for (int i = 0; i < a.length; i++) {
            String k = a[i];
            switch (k) {
                case "--root": r.root = value(a, ++i, k); break;
                case "--config": r.config = value(a, ++i, k); break;
                case "--sim-file": r.simFile = value(a, ++i, k); break;
                case "--motor-catalog": r.motorCatalog = value(a, ++i, k); break;
                case "--assets": r.assets = value(a, ++i, k); break;
                case "--values": r.values = value(a, ++i, k); break;
                case "--code-path": r.codePath = value(a, ++i, k); break;
                case "--kinetic-lib": r.kineticLib = value(a, ++i, k); break;
                case "--port": r.port = intValue(a, ++i, k); break;
                case "--fallback-port": r.fallbackPort = intValue(a, ++i, k); break;
                case "--web-port": r.webPort = intValue(a, ++i, k); break;
                case "--step-ms": r.stepMs = intValue(a, ++i, k); break;
                case "--run": r.run = value(a, ++i, k); break;
                case "--start-after-ms": r.startAfterMs = intValue(a, ++i, k); break;
                case "--stop-after-ms": r.stopAfterMs = intValue(a, ++i, k); break;
                case "--topics": r.topics = value(a, ++i, k); break;
                case "--exit-when-stopped": r.exitWhenStopped = true; break;
                case "--list": r.list = true; break;
                case "--verbose": r.verbose = true; break;
                case "--mode": {
                    String m = value(a, ++i, k);
                    if (m.equals("realtime")) r.mode = SimClock.Mode.REAL_TIME;
                    else if (m.equals("lockstep")) r.mode = SimClock.Mode.LOCKSTEP;
                    else throw new UsageException("--mode must be realtime or lockstep, not \"" + m + "\".");
                    break;
                }
                case "--register": {
                    String v = value(a, ++i, k);
                    int eq = v.lastIndexOf('=');
                    if (eq <= 0 || eq == v.length() - 1) throw new UsageException("--register needs NAME=CLASS, not \"" + v + "\".");
                    r.register.put(v.substring(0, eq), v.substring(eq + 1));
                    break;
                }
                default:
                    throw new UsageException("Unknown option \"" + k + "\". See HostMain's documentation for the options.");
            }
        }
        if (r.stepMs < 1) throw new UsageException("--step-ms must be at least 1.");
        if (r.webPort < 0) throw new UsageException("--web-port must be 0 (none) or a port.");
        if ((r.startAfterMs >= 0 || r.stopAfterMs >= 0 || r.exitWhenStopped) && r.run == null) {
            throw new UsageException("--start-after-ms, --stop-after-ms, and --exit-when-stopped need --run NAME.");
        }
        if (r.stopAfterMs >= 0 && r.startAfterMs < 0) throw new UsageException("--stop-after-ms needs --start-after-ms.");
        if (r.fallbackPort >= 0 && r.port < 0) throw new UsageException("--fallback-port needs --port.");
        if (r.port >= 0) {
            if (r.fallbackPort < 0) r.fallbackPort = r.port == 5810 ? 5812 : r.port + 1;
            checkPort(r.port, "--port");
            checkPort(r.fallbackPort, "--fallback-port");
            if (r.port == r.fallbackPort) throw new UsageException("--port and --fallback-port must be different.");
        }
        return r;
    }

    /** The Kinetic library's port rules (ServerConfig.validate), so a bad port is an error here, not a silent default. */
    private static void checkPort(int p, String option) throws UsageException {
        if (p < 1024 || p > 65535) throw new UsageException(option + " must be a whole number from 1024 to 65535.");
        String user = p >= 5800 && p <= 5809 ? "the Limelight (5800 to 5809)" : p == 8000 ? "FTC Dashboard"
                : p == 8001 || p == 8002 ? "Panels" : p == 8080 ? "the Robot Controller's web server" : null;
        if (user != null) throw new UsageException(option + " cannot be " + p + ": " + user + " uses it.");
    }

    private static String value(String[] a, int i, String k) throws UsageException {
        if (i >= a.length) throw new UsageException(k + " needs a value.");
        return a[i];
    }

    private static int intValue(String[] a, int i, String k) throws UsageException {
        String v = value(a, i, k);
        try {
            return Integer.parseInt(v.trim());
        } catch (NumberFormatException e) {
            throw new UsageException(k + " needs a whole number, not \"" + v + "\".");
        }
    }

    // ------------------------------------------------------------------------------------------------ run

    static int run(String[] argv) throws UsageException {
        Args a = parse(argv);
        // the desktop SDK reads these once, when its first class loads: set them before touching any SDK class
        setIfGiven("kinetic.desktop.root", a.root);
        setIfGiven("kinetic.desktop.config", a.config == null ? null : new File(a.config).getAbsolutePath());
        setIfGiven("kinetic.desktop.assets", a.assets);
        setIfGiven("kinetic.desktop.values", a.values);
        System.setProperty("kinetic.desktop.codePath", a.codePath != null ? a.codePath : defaultCodePath());
        System.setProperty("java.awt.headless", "true");
        try {
            writeServerConfig(a);
        } catch (IOException e) {
            emit("notice", "text", "The Kinetic port setting was not written: " + e.getMessage());
        }
        return Runner.run(a);
    }

    private static void setIfGiven(String key, String value) {
        if (value != null) System.setProperty(key, value);
    }

    /** The class path without the Kinetic desktop entries (this host, the desktop SDK, and the configuration reader). */
    static String defaultCodePath() {
        Set<String> own = new HashSet<String>();
        for (String c : new String[]{HostMain.class.getName(), "com.kinetic.desktop.DesktopEnv",
                "com.kinetic.desktop.config.RobotConfigXml"}) {
            File f = codeSourceOf(c);
            if (f != null) own.add(canonical(f));
        }
        List<String> keep = new ArrayList<String>();
        for (String e : System.getProperty("java.class.path", "").split(File.pathSeparator)) {
            if (e.isEmpty()) continue;
            if (own.contains(canonical(new File(e)))) continue;
            keep.add(e);
        }
        return String.join(File.pathSeparator, keep);
    }

    private static File codeSourceOf(String className) {
        try {
            Class<?> c = Class.forName(className, false, HostMain.class.getClassLoader());
            CodeSource cs = c.getProtectionDomain().getCodeSource();
            URL u = cs == null ? null : cs.getLocation();
            return u == null ? null : new File(u.toURI());
        } catch (ClassNotFoundException | LinkageError | SecurityException | URISyntaxException
                 | IllegalArgumentException e) {
            return null;
        }
    }

    private static String canonical(File f) {
        try {
            return f.getCanonicalPath();
        } catch (IOException e) {
            return f.getAbsolutePath();
        }
    }

    /** {@code --port}: the Kinetic server's port in the simulated robot's storage, read by Kinetic's own hooks. */
    private static void writeServerConfig(Args a) throws IOException {
        if (a.port < 0) return; // checked in parse
        int fallback = a.fallbackPort;
        String root = System.getProperty("kinetic.desktop.root", "build" + File.separator + "sdcard");
        File dir = new File(new File(new File(root), "FIRST"), "kinetic");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cannot create " + dir);
        String json = "{\n  \"port\": " + a.port + ",\n  \"fallbackPort\": " + fallback + ",\n  \"nextFtc\": \"yield\"\n}\n";
        Files.write(new File(dir, "server.json").toPath(), json.getBytes(StandardCharsets.UTF_8));
    }

    // ------------------------------------------------------------------------------------------------ output

    /** Writes one report line: {@code @kinetic-host {"event":...,k:v,...}}. */
    static void emit(String event, Object... kv) {
        StringBuilder b = new StringBuilder(PREFIX).append("{\"event\":");
        Json.string(b, event);
        for (int i = 0; i + 1 < kv.length; i += 2) {
            b.append(',');
            Json.string(b, String.valueOf(kv[i]));
            b.append(':');
            Json.value(b, kv[i + 1]);
        }
        b.append('}');
        synchronized (OUT) {
            OUT.println(b);
            OUT.flush();
        }
    }

    /** A tiny JSON writer for the report lines. */
    static final class Json {
        private Json() { }

        static void value(StringBuilder b, Object v) {
            if (v == null) {
                b.append("null");
            } else if (v instanceof Boolean || v instanceof Integer || v instanceof Long) {
                b.append(v);
            } else if (v instanceof Number) {
                double d = ((Number) v).doubleValue();
                if (Double.isNaN(d) || Double.isInfinite(d)) b.append("null");
                else b.append(v);
            } else if (v instanceof Map) {
                b.append('{');
                boolean first = true;
                for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) {
                    if (!first) b.append(',');
                    first = false;
                    string(b, String.valueOf(e.getKey()));
                    b.append(':');
                    value(b, e.getValue());
                }
                b.append('}');
            } else if (v instanceof Iterable) {
                b.append('[');
                boolean first = true;
                for (Object o : (Iterable<?>) v) {
                    if (!first) b.append(',');
                    first = false;
                    value(b, o);
                }
                b.append(']');
            } else {
                string(b, String.valueOf(v));
            }
        }

        static void string(StringBuilder b, String s) {
            b.append('"');
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                switch (c) {
                    case '"': b.append("\\\""); break;
                    case '\\': b.append("\\\\"); break;
                    case '\n': b.append("\\n"); break;
                    case '\r': b.append("\\r"); break;
                    case '\t': b.append("\\t"); break;
                    default:
                        if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", (int) c));
                        else b.append(c);
                }
            }
            b.append('"');
        }
    }

    /** Reads stdin commands until the end of input. */
    static void readCommands(Runner r) {
        Thread t = new Thread(() -> {
            try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
                for (String line; (line = in.readLine()) != null; ) {
                    if (!r.command(line.trim())) return;
                }
            } catch (IOException ignored) {
                // no more commands
            }
        }, "Kinetic host commands");
        t.setDaemon(true);
        t.start();
    }
}
