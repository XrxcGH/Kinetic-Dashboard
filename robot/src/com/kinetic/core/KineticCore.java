// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.File;
import java.io.IOException;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The Kinetic robot server: one TCP port for HTTP (GET /api/...) and WebSocket (/ws), the topic store, tunables, telemetry
 * snapshots, OpMode state, gamepad injection, the gamepad monitor, and the hardware monitor. Pure Java; platform
 * specifics come in through the small interfaces in this package (FTC glue in com.kinetic.ftc, simulator in
 * com.kinetic.sim).
 *
 * Threads (all daemon): one accept thread, one reader thread per connection, one writer thread per WebSocket client, one
 * broadcaster (50 Hz) that emits every server-to-client message in order, one gamepad injector (50 Hz), and one hardware
 * monitor. The gamepad thread also samples the Driver Station gamepads for the gamepad monitor. Robot threads only
 * touch concurrent queues and short per-topic locks.
 */
public final class KineticCore {
    public static final int PROTOCOL_VERSION = 1;
    public static final int DEFAULT_PORT = 5810;
    /** The port Kinetic tries when its port is in use, or first when it yields 5810 to NextFTC (ServerConfig). */
    public static final int FALLBACK_PORT = 5812;
    /** Why the server is on its port (hello serverPort.reason): the configured port, the fallback because the port was
     * in use, or the fallback because NextFTC's telemetry server is in the robot code and the policy is "yield". */
    public static final String REASON_CONFIGURED = "configured", REASON_FALLBACK_BUSY = "fallback-busy",
            REASON_FALLBACK_NEXTFTC = "fallback-nextftc";
    public static final String VERSION = "1.9.41";
    /**
     * {@code hello.features.soloRun.version}: the robot's solo-test rules (1 = the first, Kinetic 1.9.1; protocol.ts
     * {@code SoloRunFeature}).
     */
    public static final int SOLO_RUN_VERSION = 1;
    public static final String DEVICE_TESTER_OPMODE = "Kinetic Device Tester";
    /** The built-in drive tuning OpMode (protocol.ts {@code DRIVE_TUNING_OPMODE}); it registers the drive TestHandler. */
    public static final String DRIVE_TUNING_OPMODE = "Kinetic Drive Tuning";
    /**
     * The built-in mechanism tuning OpMode (protocol.ts {@code MECHANISM_TUNING_OPMODE}); it registers the mechanism
     * TestHandler. A compile-time constant, so the OpMode's {@code @TeleOp} name and the simulator both use it.
     */
    public static final String MECHANISM_TUNING_OPMODE = "Kinetic Mechanism Tuning";
    public static final String STOP_OPMODE = "$Stop$Robot$";
    public static final String LAYOUT_FILE = "layout.json";
    /** U+2215 DIVISION SLASH: replaces '/' in telemetry captions so they stay one topic level. */
    public static final char DIVISION_SLASH = (char) 0x2215;
    /** Name of the competition flag file in the FIRST folder: {@code /sdcard/FIRST/kinetic.competition}. */
    public static final String COMPETITION_FILE_NAME = "kinetic.competition";
    /** Competition-mode sources (bits of a vote mask): robot code, the flag file, and the app's command. */
    public static final int VOTE_CODE = 1, VOTE_FILE = 2, VOTE_APP = 4;
    /** How long the server keeps running after it tells the app it is closing (CompetitionMsg.closingInMs). */
    public static final int COMPETITION_CLOSING_MS = 250;
    /** Read-only boolean topic: false while robot code locked live tuning. */
    public static final String LIVE_TUNING_TOPIC = "Kinetic/LiveTuning";
    /** Gamepad monitor: a request lapses when the app has not renewed it for this long (GAMEPAD_MONITOR_LEASE_MS). */
    public static final long GAMEPAD_MONITOR_LEASE_MS = 5000;
    /** Gamepad monitor: rate limits and default (hz of GamepadMonitorCmd). */
    public static final double GAMEPAD_MONITOR_MIN_HZ = 5, GAMEPAD_MONITOR_MAX_HZ = 50, GAMEPAD_MONITOR_DEFAULT_HZ = 25;
    /**
     * Gamepad monitor: an unchanged snapshot is sent again after this long, so the app (which treats a snapshot older
     * than 2 s as stale) can tell an idle controller from a robot that stopped reporting.
     */
    public static final long GAMEPAD_MONITOR_KEEPALIVE_MS = 1000;

    private static final long START_NANOS = System.nanoTime();
    private static final KineticCore INSTANCE = new KineticCore();

    /** The process-wide instance used by the static {@code Kinetic} API. */
    public static KineticCore get() {
        return INSTANCE;
    }

    /** Robot time in ms since Kinetic was loaded (monotonic). */
    public static double now() {
        return (System.nanoTime() - START_NANOS) / 1e6;
    }

    /**
     * Whole ms since Kinetic was loaded (monotonic) for the gamepad watchdog, lease, and keepalive, the send loop,
     * and the connections: the Control Hub has no battery-backed clock and the Driver Station can set it on connect, so
     * the wall clock can jump.
     */
    static long monoMs() {
        return (System.nanoTime() - START_NANOS) / 1000000L;
    }

    public static double round3(double d) {
        return Math.round(d * 1000.0) / 1000.0;
    }

    /** "a", "a and b", "a, b, and c". */
    public static String joinList(List<String> items) {
        int n = items.size();
        if (n == 0) return "";
        if (n == 1) return items.get(0);
        if (n == 2) return items.get(0) + " and " + items.get(1);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) {
            if (i > 0) sb.append(", ");
            if (i == n - 1) sb.append("and ");
            sb.append(items.get(i));
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------------------------------------ state

    final TopicStore store = new TopicStore();
    final Tunables tunables = new Tunables(this);
    private final CopyOnWriteArrayList<Tunables.Listener> tunableListeners = new CopyOnWriteArrayList<Tunables.Listener>();
    final AutoFiles autoFiles = new AutoFiles(this);

    volatile boolean running;
    private volatile ServerSocket serverSocket;
    volatile int port;
    volatile File storageDir;
    private volatile boolean startRequested;
    private volatile int startPort;
    /** The ports start tries, in order, and the reason reported for the first one (later ones: fallback-busy). */
    private volatile int[] startPorts;
    private volatile String startFirstReason = REASON_CONFIGURED;
    /** Why the server is on its current port (null before the first successful start). */
    volatile String portReason;
    /** The saved port settings reported in hello (serverPort.config); null when the platform did not set them. */
    volatile ServerConfig serverConfigInfo;
    /** Ports whose failed bind was already logged (each is logged once per process). Guarded by this core. */
    private final Set<Integer> bindFailLogged = new HashSet<Integer>();
    /** Incremented by every start: the server's loops exit when it changes, so a quick stop/start never runs two. */
    volatile int generation;
    volatile boolean liveTuning = true;

    // platform
    volatile OpModeControl opModeControl;
    volatile DeviceProvider deviceProvider;
    volatile HardwareMonitor hardwareMonitor;
    volatile GamepadSink gamepadSink;
    volatile GamepadSource gamepadSource;
    volatile AssetProvider assets;
    volatile HwSetHandler hwSetHandler;
    volatile SimHandler simHandler;

    /** Guards the clients' requests of both monitors: GamepadMonitor's leases and HardwareMonitorLoop's requests. */
    final Object monitorLock = new Object();

    // one job each; they share this core's state and its lock
    final CompetitionMode competition = new CompetitionMode(this);
    final HelloInfo hello = new HelloInfo(this);
    final Broadcaster broadcaster = new Broadcaster(this);
    final RobotLog robotLog = new RobotLog(this);
    final ClientConnections connections = new ClientConnections(this);
    final HttpRoutes http = new HttpRoutes(this);
    final LogFileRoutes logRoutes = new LogFileRoutes(this);
    final CameraRoutes cameraRoutes = new CameraRoutes(this);
    final ClientCommands commands = new ClientCommands(this);
    final OpModeTracker opMode = new OpModeTracker(this);
    final StopOrder stopOrder = new StopOrder();
    final DeviceList deviceList = new DeviceList(this);
    final GamepadInjector gamepads = new GamepadInjector(this);
    final GamepadMonitor padMonitor = new GamepadMonitor(this);
    final HardwareMonitorLoop hwMonitor = new HardwareMonitorLoop(this);
    final RobotReadings readings = new RobotReadings(this);
    final TuningTests tests = new TuningTests(this);

    public KineticCore() {
    }

    // ------------------------------------------------------------------------------------------------ accessors

    public TopicStore topics() {
        return store;
    }

    public Tunables tunables() {
        return tunables;
    }

    public int port() {
        return port;
    }

    public boolean isRunning() {
        return running;
    }

    public File storageDir() {
        return storageDir;
    }

    public boolean isDashboardConnected() {
        for (WsClient c : connections.clients) {
            if (c.synced && !c.isClosed()) return true;
        }
        return false;
    }

    public int clientCount() {
        int n = 0;
        for (WsClient c : connections.clients) if (!c.isClosed()) n++;
        return n;
    }

    public String opModeName() {
        return opMode.opName;
    }

    public String opModeState() {
        return opMode.opState;
    }

    /** The INITs since the robot app started: another number means another OpMode, or the same one again. */
    public long opModeInits() {
        return opMode.inits();
    }

    // ------------------------------------------------------------------------------------------------ configuration

    public void setRobotInfo(String name, String sdk, String rcApp, String device, boolean sim) {
        hello.setRobotInfo(name, sdk, rcApp, device, sim);
    }

    public void setOpModeControl(OpModeControl c) {
        this.opModeControl = c;
        opMode.controlChanged();
    }

    public void setDeviceProvider(DeviceProvider p) {
        this.deviceProvider = p;
    }

    public void setHardwareMonitor(HardwareMonitor m) {
        this.hardwareMonitor = m;
    }

    public void setGamepadSink(GamepadSink s) {
        this.gamepadSink = s;
    }

    /**
     * Runs r on the broadcaster thread before every send cycle (50 Hz while the server runs). Adding the same object
     * again does nothing. r must be quick; what it throws is ignored. The facade uses it to publish control maps whose
     * last change waited for more calls (Kinetic.controls).
     */
    public void addCycleHook(Runnable r) {
        if (r != null) broadcaster.cycleHooks.addIfAbsent(r);
    }

    /** The platform's reader of the Driver Station gamepads (the gamepad monitor); null turns the monitor off. */
    public void setGamepadSource(GamepadSource s) {
        this.gamepadSource = s;
    }

    public void setAssets(AssetProvider a) {
        this.assets = a;
        hello.buildLoaded = false;
        hello.sourceAvailable = null;
    }

    /** The platform's asset provider (files built into the robot app), or null. */
    public AssetProvider assets() {
        return assets;
    }

    /** Auto Builder files: SD card copies under &lt;storageDir&gt;/autos merged with the APK's kinetic/ assets. */
    public AutoFiles autoFiles() {
        return autoFiles;
    }

    public void setLogSink(LogSink s) {
        robotLog.logSink = s;
    }

    public void setRobotLogFile(File f) {
        logRoutes.robotLogFile = f;
    }

    /**
     * The FTC match-log folder ({@code FIRST/matchlogs} on a robot, {@code <storage>/FIRST/matchlogs} in the simulator),
     * whose files {@code /api/logs/list} offers next to the RC logs; null (the default) or a missing folder lists none.
     */
    public void setMatchLogDir(File dir) {
        logRoutes.matchLogDir = dir;
    }

    /** Registered by the device tester OpMode while it runs (null to unregister). */
    public void setHwSetHandler(HwSetHandler h) {
        this.hwSetHandler = h;
    }

    public HwSetHandler hwSetHandler() {
        return hwSetHandler;
    }

    /**
     * Registers the tuning OpMode's (or the simulator's) handler for its target kind, replacing (and stopping) one
     * already registered for that kind; null unregisters every handler. The handler is attached to a sink that sends its
     * messages to the app. While its OpMode is in INIT or running, {@code hello.features.tuning} lists the kind; a
     * connected app gets a fresh hello when that list changes. Never throws.
     */
    public void setTestHandler(TestHandler h) {
        tests.setTestHandler(h);
    }

    /** Unregisters {@code h} (stopping its test) if it is registered. Never throws. */
    public void removeTestHandler(TestHandler h) {
        tests.removeTestHandler(h);
    }

    /** The registered handler for {@code kind} ("drive" or "mechanism"), or null. */
    public TestHandler testHandler(String kind) {
        return tests.testHandler(kind);
    }

    /** The first registered test handler (the drive one before the mechanism one), or null. */
    public TestHandler testHandler() {
        return tests.testHandler();
    }

    /** Registered by the simulator only (null to unregister): the simFault and simDrag commands. */
    public void setSimHandler(SimHandler h) {
        this.simHandler = h;
        tests.refreshTuningFeatures();
    }

    public SimHandler simHandler() {
        return simHandler;
    }

    public void addTunableListener(Tunables.Listener l) {
        if (l != null) tunableListeners.add(l);
    }

    /** Serves GET requests for an exact path. */
    public void route(String path, HttpHandler h) {
        http.routes.put(path, h);
    }

    public static String cameraPath(String name) {
        return "/camera/" + name.toLowerCase(Locale.ROOT).replace(' ', '-');
    }

    /**
     * Registers a camera; an http(s) URL is proxied at /camera/&lt;lowercase name&gt;. Like every camera this server
     * serves, its live frame rate, data rate, and viewer count are counted and listed in hello and /api/info.
     */
    public synchronized void camera(String name, String upstreamUrl) {
        cameraRoutes.camera(name, upstreamUrl);
    }

    /**
     * Registers a camera served by a custom handler (the simulator's fake stream). The handler is wrapped so its live
     * frame rate, data rate, and viewer count appear in hello and /api/info.
     */
    public synchronized void camera(String name, HttpHandler handler) {
        cameraRoutes.camera(name, handler);
    }

    /**
     * Registers a camera served by a custom handler that applies stream caps (a camera stream source the robot
     * compresses itself): hello and /api/info list the caps as the camera's {@code stream} entry ({@code maxFps},
     * {@code maxWidthPx}, {@code quality}), next to the live counters. A cap of 0 or less is not listed.
     */
    public synchronized void camera(String name, HttpHandler handler, int maxFps, int maxWidthPx, int quality) {
        cameraRoutes.camera(name, handler, maxFps, maxWidthPx, quality);
    }

    /**
     * Unregisters a camera: its /camera/&lt;name&gt; route is removed and it is no longer listed in hello, /api/info, or
     * the status page. A handler that is Closeable (a camera stream source) is closed, so its stream stops. Returns
     * false if no camera had that name.
     */
    public synchronized boolean removeCamera(String name) {
        return cameraRoutes.removeCamera(name);
    }

    /** Names of the registered cameras, in registration order. */
    public List<String> cameraNames() {
        return cameraRoutes.cameraNames();
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    /**
     * True while competition mode is on (any source): the server does not run, and the Kinetic API returns at once.
     * One volatile read; called at the top of every Kinetic API call.
     */
    public boolean off() {
        return competition.off;
    }

    /**
     * Where the competition flag file lives (the FTC glue sets {@code /sdcard/FIRST/kinetic.competition}, the simulator
     * its storage folder). Set it before {@link #start}: start checks it so the port is never opened while it exists.
     */
    public void setCompetitionFlagFile(File f) {
        competition.competitionFlagFile = f;
    }

    public File competitionFlagFile() {
        return competition.competitionFlagFile;
    }

    /** The sources that turned competition mode on: "code", "file", "app" (empty when it is off). */
    public List<String> competitionSources() {
        return competition.competitionSources();
    }

    /**
     * Adds or clears competition-mode votes (a mask of VOTE_CODE, VOTE_FILE, VOTE_APP). Any vote turns competition mode
     * on: a running server tells the app (CompetitionMsg), then stops after {@link #COMPETITION_CLOSING_MS}. When the
     * last vote clears, a server that had been started is started again on the same port. Never throws.
     */
    public void setCompetitionVote(int mask, boolean on) {
        competition.setCompetitionVote(mask, on);
    }

    /**
     * Checks the flag file (one File.exists): present adds the file vote; absent clears it, and also the app's vote when
     * the app's command wrote the file. The FTC glue calls this once a second, so adb push / adb shell rm act live.
     */
    public void checkCompetitionFlagFile() {
        competition.checkCompetitionFlagFile();
    }

    /**
     * Creates (on) or deletes (off) the flag file and updates the votes to match (deleting also clears the app's vote).
     * Returns true when the file is now in the requested state. Used by the Driver Station OpMode and the app's command.
     */
    public boolean writeCompetitionFlag(boolean on) {
        return competition.writeCompetitionFlag(on);
    }

    /**
     * Starts a server that had been started before competition mode: first on the port it had (so the app reconnects to
     * the same address, keeping its previous reason), then on the saved list like {@link #startOnFirstFree}. Never calls
     * {@code start(int, File)}, which would replace the saved list with one port. Never throws.
     */
    synchronized void restartAfterCompetition() {
        try {
            if (!startRequested || running) return;
            int had = port;
            String hadReason = portReason;
            prepareStart(storageDir, startPort); // a flag file that appeared meanwhile keeps it off
            if (competition.off) return;
            bindFirstFree(had, hadReason);
        } catch (Throwable t) {
            logInternal("error", "Cannot restart the Kinetic server: " + t);
        }
    }

    /** False while robot code locked live tuning: set, tune, tuneSave, and tuneRevert are refused. */
    public boolean liveTuning() {
        return liveTuning;
    }

    /** Locks (false) or unlocks (true) live tuning, and publishes {@link #LIVE_TUNING_TOPIC}. Default true. */
    public void setLiveTuning(boolean on) {
        boolean changed = liveTuning != on;
        liveTuning = on;
        store.put(LIVE_TUNING_TOPIC, Topic.BOOLEAN, on);
        if (changed) logInternal("info", on ? "Live tuning unlocked by the robot code" : "Live tuning locked by the robot code");
    }

    // ------------------------------------------------------------------------------------------------ lifecycle

    /**
     * Starts the server (idempotent). storageDir holds tunables.json and layout.json. While competition mode is on (the
     * flag file exists or robot code asked), the storage folder is still set up but the port is not opened; the server
     * starts when competition mode turns off. Binds exactly this port and throws when it cannot (see
     * {@link #startOnFirstFree} for a list of ports with a fallback).
     */
    public synchronized void start(int port, File storageDir) throws IOException {
        if (running) return;
        prepareStart(storageDir, port);
        startPorts = new int[]{port};
        startFirstReason = REASON_CONFIGURED;
        if (competition.off) {
            logInternal("warn", "Kinetic competition mode is on (sources: " + joinList(competition.competitionSources())
                    + "); the server is not started");
            return;
        }
        ServerSocket ss = bindOn(port);
        portReason = REASON_CONFIGURED;
        startOn(ss);
    }

    /**
     * Starts the server on the first port of {@code ports} that is free (idempotent: returns the bound port when it
     * already runs). The list and {@code firstReason} are saved, so leaving competition mode tries them again. The first
     * port reports {@code firstReason} ({@link #REASON_CONFIGURED} or {@link #REASON_FALLBACK_NEXTFTC}), a later one
     * {@link #REASON_FALLBACK_BUSY}. Each port whose bind fails is logged once. While competition mode is on it binds
     * nothing and returns -1, like {@link #start}. Returns the bound port, or -1 when none was free. Never throws.
     */
    public synchronized int startOnFirstFree(int[] ports, String firstReason, File storageDir) {
        try {
            if (running) return port;
            int[] list = ports != null && ports.length > 0 ? ports.clone() : new int[]{DEFAULT_PORT};
            prepareStart(storageDir, list[0]);
            startPorts = list;
            startFirstReason = firstReason != null ? firstReason : REASON_CONFIGURED;
            if (competition.off) {
                logInternal("warn", "Kinetic competition mode is on (sources: "
                        + joinList(competition.competitionSources()) + "); the server is not started");
                return -1;
            }
            return bindFirstFree(0, null);
        } catch (Throwable t) {
            logInternal("error", "Cannot start the Kinetic server: " + t);
            return -1;
        }
    }

    /** Why the server is on its port: "configured", "fallback-busy", or "fallback-nextftc"; null before the first start. */
    public String portReason() {
        return portReason;
    }

    /** The ports the last start call tries, in order (a copy; null before the first start call). */
    int[] startPorts() {
        int[] p = startPorts;
        return p == null ? null : p.clone();
    }

    /** The saved port settings reported in hello as serverPort.config (the FTC glue sets what it read from server.json). */
    public void setServerConfigInfo(ServerConfig c) {
        serverConfigInfo = c;
    }

    /** The port settings reported in hello, or null. */
    public ServerConfig serverConfigInfo() {
        return serverConfigInfo;
    }

    /**
     * The other dashboards and libraries found in the robot code, reported in hello as {@code coexist} (each entry: id,
     * and optionally version, ports, and note). Stores a copy; null clears it. Hello is not sent again (a second hello
     * would reset the app's log list): new connections and {@code GET /api/info} see the new list.
     */
    public void setCoexist(List<Map<String, Object>> entries) {
        hello.setCoexist(entries);
    }

    /** The list set by {@link #setCoexist}, or null. */
    public List<Map<String, Object>> coexist() {
        return hello.coexist;
    }

    /**
     * The storage folder, the start request, and the flag-file vote: the part of starting that never binds. The simulator
     * (LocalOnly) finds this method, {@link #startOn}, and {@link #portReason} in this class by name.
     */
    private void prepareStart(File storageDir, int port) {
        if (storageDir != null) {
            if (!storageDir.isDirectory() && !storageDir.mkdirs()) {
                logInternal("warn", "Cannot create the storage folder " + storageDir);
            }
            this.storageDir = storageDir;
            tunables.setStorageDir(storageDir);
        }
        startPort = port;
        startRequested = true;
        File flag = competition.competitionFlagFile;
        try {
            if (flag != null && flag.exists()) competition.setCompetitionVote(VOTE_FILE, true);
        } catch (Throwable ignored) {
        }
    }

    /** Opens the listening socket on this port (0 = any free port); throws when the port cannot be bound. */
    private static ServerSocket bindOn(int port) throws IOException {
        ServerSocket ss = new ServerSocket();
        try {
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress(port));
        } catch (IOException e) {
            closeQuietly(ss);
            throw e;
        } catch (RuntimeException e) {
            closeQuietly(ss); // a port outside 0 to 65535
            throw e;
        }
        return ss;
    }

    private static void closeQuietly(ServerSocket ss) {
        try {
            ss.close();
        } catch (IOException ignored) {
        }
    }

    /** Starts the server's threads on a bound socket. */
    private void startOn(ServerSocket ss) {
        this.serverSocket = ss;
        this.port = ss.getLocalPort();
        running = true;
        final int gen = ++generation;
        final ServerSocket acceptOn = ss;
        Io.daemon("kinetic-accept", new Runnable() {
            @Override
            public void run() {
                connections.acceptLoop(acceptOn, gen);
            }
        });
        Io.daemon("kinetic-broadcast", new Runnable() {
            @Override
            public void run() {
                broadcaster.broadcastLoop(gen);
            }
        });
        Io.daemon("kinetic-gamepad", new Runnable() {
            @Override
            public void run() {
                gamepads.gamepadLoop(gen);
            }
        });
        Io.daemon("kinetic-hwmon", new Runnable() {
            @Override
            public void run() {
                hwMonitor.hwMonitorLoop(gen);
            }
        });
        opMode.publishOpModeTopics();
        logInternal("info", "Kinetic " + VERSION + " listening on port " + this.port);
    }

    /**
     * The shared bind loop: tries {@code firstPort} with {@code firstPortReason} when firstPort is non-zero, then the
     * saved list ({@link #startPorts}: index 0 with {@link #startFirstReason}, later ones fallback-busy), each port once.
     * Starts on the first that binds and returns it; -1 (one error log) when none does. Caller holds this core's lock.
     */
    private int bindFirstFree(int firstPort, String firstPortReason) {
        int[] list = startPorts != null ? startPorts : new int[]{startPort};
        List<Integer> ports = new ArrayList<Integer>();
        List<String> reasons = new ArrayList<String>();
        if (firstPort > 0) {
            ports.add(firstPort);
            reasons.add(firstPortReason != null ? firstPortReason : REASON_CONFIGURED);
        }
        for (int i = 0; i < list.length; i++) {
            if (list[i] != 0 && ports.contains(list[i])) continue; // port 0 (any free port) is never a duplicate
            ports.add(list[i]);
            reasons.add(i == 0 ? startFirstReason : REASON_FALLBACK_BUSY);
        }
        for (int i = 0; i < ports.size(); i++) {
            int p = ports.get(i);
            ServerSocket ss;
            try {
                ss = bindOn(p);
            } catch (IOException | RuntimeException e) {
                if (bindFailLogged.add(p)) {
                    String what = e instanceof BindException ? "is in use" : "cannot be opened (" + e.getMessage() + ")";
                    logInternal("warn", "Port " + p + " " + what
                            + (i + 1 < ports.size() ? "; trying " + ports.get(i + 1) : ""));
                }
                continue;
            }
            portReason = reasons.get(i);
            startOn(ss);
            return this.port;
        }
        List<String> names = new ArrayList<String>();
        for (Integer p : ports) names.add(String.valueOf(p));
        logInternal("error", "Cannot start the Kinetic server: " + (names.size() == 1 ? "port " : "ports ")
                + joinList(names) + (names.size() == 1 ? " is" : " are") + " not free. The robot keeps running without"
                + " the dashboard.");
        return -1;
    }

    public synchronized void stop() {
        running = false;
        ServerSocket ss = serverSocket;
        serverSocket = null;
        if (ss != null) {
            try {
                ss.close();
            } catch (IOException ignored) {
            }
        }
        for (WsClient c : connections.clients) c.close();
        connections.clients.clear();
        synchronized (monitorLock) {
            padMonitor.monitorLeases.clear();
            padMonitor.monitorOn = false;
        }
        // camera streams and other open HTTP responses end too (competition mode: nothing keeps flowing)
        for (Socket s : connections.httpSockets.keySet()) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        connections.httpSockets.clear();
    }

    // ------------------------------------------------------------------------------------------------ logging

    public void log(String level, String src, String msg) {
        robotLog.log(level, src, msg);
    }

    public void logInternal(String level, String msg) {
        robotLog.log(level, "kinetic", msg);
    }

    // ------------------------------------------------------------------------------------------------ robot-side state

    public void setOpModes(List<OpModeInfo> list) {
        opMode.setOpModes(list);
    }

    public List<OpModeInfo> opModes() {
        return opMode.opModes;
    }

    /** Reports an OpMode transition (state: STOPPED, INIT, or RUNNING). The stop OpMode counts as "no OpMode". */
    public void setOpModeState(String name, String state) {
        opMode.setOpModeState(name, state);
    }

    /**
     * Re-reads and broadcasts the device list when the platform's configuration changed since the last read: a different
     * hardware map object ({@code mapToken}) or a different device count. The FTC platform calls this once a second from
     * its battery thread (never from the OpMode loop), because the SDK loads the active configuration only after Kinetic
     * attaches to the event loop, and loads it again on every configuration change or robot restart: without this the
     * list stays as first read (empty) until an OpMode's INIT. Cheap when nothing changed (two compares). Returns true
     * when it re-read the list.
     */
    public boolean refreshDevicesIfChanged(Object mapToken, int deviceCount) {
        return deviceList.refreshDevicesIfChanged(mapToken, deviceCount);
    }

    /** Re-reads the device list from the provider and broadcasts it. */
    public void refreshDevices() {
        deviceList.refreshDevices();
    }

    /**
     * Publishes one telemetry snapshot (rate-limited to 25 Hz; the last one is always sent).
     * items: {caption or null, display text}. captions: {caption, raw value (Number, Boolean, or String)}.
     */
    public void publishTelemetry(String opMode, List<String[]> items, List<Object[]> captions) {
        broadcaster.publishTelemetry(opMode, items, captions);
    }

    /** Robot code published "Robot/Battery" itself (Kinetic.battery): the hub monitor skips its write for a while. */
    public void noteBatteryFromCode() {
        readings.noteBatteryFromCode();
    }

    /** True when robot code published "Robot/Battery" in the last {@code ms} milliseconds. */
    public boolean batteryFromCodeWithin(long ms) {
        return readings.batteryFromCodeWithin(ms);
    }

    /** Robot code drives with "Robot/Battery" (volts mode of KineticMecanum), so it is read without a laptop too. */
    public void needBattery() {
        readings.needBattery();
    }

    /**
     * True when the once-a-second battery reading may run: a command on the hub's bus, which the OpMode's own reads wait
     * for. Only while an app shows it or robot code drives with it, never in competition mode (nothing is sent then), and
     * not while robot code sends its own reading ({@link #noteBatteryFromCode}, for 3 s).
     */
    public boolean batteryReadAllowed() {
        return readings.batteryReadAllowed();
    }

    public void putHardware(String name, double v) {
        store.put(name, Topic.DOUBLE, "hardware", v);
    }

    // ------------------------------------------------------------------------------------------------ tunables hooks

    void onTunablesChanged() {
        broadcaster.tunablesDirty = true;
    }

    /** Sends one tunable to the apps as it is now. */
    void sendTunable(String id) {
        Map<String, Object> f = tunables.fieldJson(id);
        if (f != null) broadcaster.broadcast(Json.write(Json.obj("t", "tunable", "field", f)), false);
    }

    void onTunableChanged(String id, Object value) {
        sendTunable(id);
        tellTunableListeners(id, value);
    }

    /** Only robot code's listeners: the apps get the value with the whole list ({@link #onTunablesChanged}). */
    void tellTunableListeners(String id, Object value) {
        for (Tunables.Listener l : tunableListeners) {
            try {
                l.onChanged(id, value);
            } catch (Throwable t) {
                logInternal("error", "Tunable listener failed for " + id + ": " + t);
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ hello

    public Map<String, Object> helloPayload() {
        return hello.helloPayload();
    }

    public Map<String, Object> buildInfo() {
        return hello.buildInfo();
    }

    /**
     * The Driver Station warning for a robot app built from a checkout with uncommitted changes ({@code dirty} in
     * {@code kinetic/build.json}), such as {@code "Built with uncommitted changes (main@abc1234)"}, or null for a clean
     * build, a build without git, or an app built without the Kinetic build snapshot. {@code ftc/KineticTelemetry} shows
     * it during INIT only, as a line of text; it never stops an OpMode. Never throws.
     *
     * @return the warning text, or null when there is nothing to warn about
     */
    public String dirtyBuildNotice() {
        return hello.dirtyBuildNotice();
    }

    // ------------------------------------------------------------------------------------------------ log files

    /** Cap of /api/logs/robot/full and /api/logs/file: a larger file sends its last 32 MB, cut at a line start. */
    public static final long LOG_MAX_BYTES = 32L * 1024 * 1024;

    // ------------------------------------------------------------------------------------------------ gamepads

    /** See {@link com.kinetic.Kinetic#laptopGamepadActive}. A few volatile reads. */
    public boolean laptopGamepadActive(int slot) {
        return gamepads.laptopGamepadActive(slot);
    }

    /** Convenience for platforms: stops the gamepad injection of both slots (zeroes them once). */
    public void stopGamepads() {
        gamepads.stopGamepads();
    }

    // ------------------------------------------------------------------------------------------------ readings

    /**
     * A hardware reading with meta (units, group): the hub monitor's {@code HW/<hub>/<prop>} topics. type is
     * {@link Topic#DOUBLE}, {@link Topic#BOOLEAN}, or {@link Topic#STRING}; meta may be null. The topic is (re)declared
     * only when it is new or its type or meta changed.
     */
    public void putHardware(String name, String type, Object value, Map<String, Object> meta) {
        if (name == null || type == null || value == null) return;
        readings.putMeta(name, type, "hardware", value, meta);
    }

    /**
     * True when the 1 Hz diagnostics poll (hub warnings, heap) may run: the server runs, competition mode is off, and at
     * least one app is connected. The FTC glue checks it before it reads the hubs, so nothing is read otherwise.
     */
    public boolean diagPollAllowed() {
        return readings.diagPollAllowed();
    }

    /**
     * {@code Robot/HubWarnings} (string[], role hubWarnings): the SDK's hub warnings, de-duplicated, in order. A null list
     * means the read failed (unknown) and publishes nothing. A no-op unless {@link #diagPollAllowed()}.
     */
    public void publishHubWarnings(List<String> warnings) {
        readings.publishHubWarnings(warnings);
    }

    /**
     * {@code Robot/HeapUsedMB} (total minus free) and {@code Robot/HeapMaxMB} of the robot's JVM (plain Java, no hub
     * command). A no-op unless {@link #diagPollAllowed()}.
     */
    public void publishHeap() {
        readings.publishHeap();
    }

    /**
     * One OpMode loop at {@code nowNanos} (System.nanoTime) from a {@link LoopTimer} source: Kinetic.loop() or the
     * telemetry wrapper's update(). Once a second, while an OpMode is in INIT or running, publishes {@code Robot/LoopMs}
     * (mean, role loopTime), {@code Robot/LoopMsP95}, {@code Robot/LoopMsMax}, and {@code Robot/LoopHz}. A no-op in
     * competition mode and while the server is stopped. Never throws; allocates only when it publishes.
     *
     * <p>One writer per topic: while robot code puts {@code Robot/LoopMs} itself (an older guide's snippet,
     * {@code Kinetic.topic("Robot/LoopMs").role(KineticRoles.LOOP_TIME).put(ms)}), the core leaves that topic and its role
     * alone, and takes it back {@link RobotReadings#LOOP_MS_CODE_HOLD_NANOS} after robot code stopped (see
     * {@link CodeWriterWatch}). The other three topics are always the core's.
     */
    public void loopTick(long nowNanos, int source) {
        readings.loopTick(nowNanos, source);
    }

    // ------------------------------------------------------------------------------------------------ tuning tests

    /**
     * Sets {@code hello.features.soloRun.requireHold} (robot code's {@code Kinetic.tuning.requireHold}): the app uses the
     * hold-to-run control for every powered test, and the tuning runner refuses a powered test started any other way.
     * Connected apps get a fresh hello when it changes.
     */
    public void setSoloRequireHold(boolean on) {
        tests.setSoloRequireHold(on);
    }

    /**
     * {@code hello.features.soloRun.requireHold}: false unless robot code called
     * {@code Kinetic.tuning.requireHold(true)}.
     */
    public boolean soloRequireHold() {
        return tests.soloRequireHold;
    }
}
