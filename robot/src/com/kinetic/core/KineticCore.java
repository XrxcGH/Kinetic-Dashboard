// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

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
    public static final String VERSION = "1.9.20";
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
     * Whole ms since Kinetic was loaded (monotonic) for the gamepad watchdog, lease, and keepalive: the Control Hub has no
     * battery-backed clock and the Driver Station can set it on connect, so the wall clock can jump.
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

    private final TopicStore store = new TopicStore();
    private final Tunables tunables = new Tunables(this);
    private final CopyOnWriteArrayList<WsClient> clients = new CopyOnWriteArrayList<WsClient>();
    /** Open HTTP connections (camera streams are long responses): stop() closes them with the server. */
    private final Map<Socket, Boolean> httpSockets = new ConcurrentHashMap<Socket, Boolean>();
    private final ConcurrentLinkedQueue<Out> outbox = new ConcurrentLinkedQueue<Out>();
    private final ConcurrentHashMap<String, HttpHandler> routes = new ConcurrentHashMap<String, HttpHandler>();
    private final CopyOnWriteArrayList<Map<String, Object>> cameras = new CopyOnWriteArrayList<Map<String, Object>>();
    private final CopyOnWriteArrayList<Tunables.Listener> tunableListeners = new CopyOnWriteArrayList<Tunables.Listener>();
    private final CopyOnWriteArrayList<Runnable> cycleHooks = new CopyOnWriteArrayList<Runnable>();
    private final AtomicInteger clientIds = new AtomicInteger();
    private final ArrayDeque<String> logRing = new ArrayDeque<String>();
    private static final int LOG_RING_SIZE = 200;
    /** Number of the last line put in logRing (guarded by logRing): a client skips a broadcast its sync replayed. */
    private long logSeq;
    /** A connection is logged once it has lasted this long; shorter ones are only counted (CONNECT_SUMMARY_MS). */
    static final long CONNECT_LOG_MIN_MS = 2000;
    /** At most one line per this long sums up the short connections (a browser or capture tool reconnecting). */
    static final long CONNECT_SUMMARY_MS = 60000;
    // connection log state (guarded by connLogLock): each WsClient.connLog, and the short connections not yet summed up
    private final Object connLogLock = new Object();
    private int shortConnections;
    private long shortSinceMs;
    private final AutoFiles autoFiles = new AutoFiles(this);

    private volatile boolean running;
    private volatile ServerSocket serverSocket;
    private volatile int port;
    private volatile File storageDir;

    // competition mode and the live-tuning lock (see the "competition mode" section)
    private final Object competitionLock = new Object();
    private volatile boolean off;
    private volatile int votes;
    private volatile File competitionFlagFile;
    private volatile boolean appWroteFlagFile;
    private volatile boolean startRequested;
    private volatile int startPort;
    /** The ports start tries, in order, and the reason reported for the first one (later ones: fallback-busy). */
    private volatile int[] startPorts;
    private volatile String startFirstReason = REASON_CONFIGURED;
    /** Why the server is on its current port (null before the first successful start). */
    private volatile String portReason;
    /** The saved port settings reported in hello (serverPort.config); null when the platform did not set them. */
    private volatile ServerConfig serverConfigInfo;
    /** Ports whose failed bind was already logged (each is logged once per process). Guarded by this core. */
    private final Set<Integer> bindFailLogged = new HashSet<Integer>();
    /** Other dashboards and libraries found in the robot code (hello coexist); null = not reported. */
    private volatile List<Map<String, Object>> coexist;
    /** Incremented by every start: the server's loops exit when it changes, so a quick stop/start never runs two. */
    private volatile int generation;
    private volatile boolean liveTuning = true;

    // platform
    private volatile OpModeControl opModeControl;
    private volatile DeviceProvider deviceProvider;
    private volatile HardwareMonitor hardwareMonitor;
    private volatile GamepadSink gamepadSink;
    private volatile GamepadSource gamepadSource;
    private volatile AssetProvider assets;
    private volatile LogSink logSink;
    private volatile File robotLogFile;
    private volatile HwSetHandler hwSetHandler;
    // tuning tests (see the "tuning tests" section): one handler per target kind, the simulator hook, the client that
    // started the last test (its samples go to it), and the hello.features.tuning list last advertised
    private final CopyOnWriteArrayList<TestHandler> testHandlers = new CopyOnWriteArrayList<TestHandler>();
    private volatile SimHandler simHandler;
    private volatile WsClient testClient;
    private volatile String lastTestKind;
    private volatile String tuningAdvertised = "";
    /** Kinetic.tuning.requireHold: hello.features.soloRun.requireHold. */
    private volatile boolean soloRequireHold;

    // hello
    private volatile String robotName = "Robot Controller";
    private volatile String sdk;
    private volatile String rcApp;
    private volatile String device;
    private volatile boolean sim;
    private volatile Map<String, Object> buildInfo;
    private volatile boolean buildLoaded;
    private volatile Boolean sourceAvailable;

    // OpModes / devices / telemetry
    private volatile List<OpModeInfo> opModes = Collections.emptyList();
    private volatile String opName;
    private volatile String opState = "STOPPED";
    private volatile double opTs;
    /** When the current run began: its INIT, kept when it goes on to RUNNING. */
    private volatile double opRunTs;
    /** The OpMode of an accepted INIT that the platform has not reported yet, else null. */
    private volatile String requestedInit;
    /**
     * An INIT or START this old is refused. A packet lost twice in a row is sent again within about 0.9 s, and the app's
     * guess of this clock is behind by the link's delay, so a slow link that works stays below it.
     */
    private static final double LATE_MS = 1500;
    private volatile List<DeviceInfo> devices;
    private volatile String configName;
    /** The hardware map (or other configuration token) and device count the device list was last read for. */
    private Object deviceMapToken;
    private int deviceMapCount = -1;
    private volatile String telemetryJson;
    private volatile boolean telemetryDirty;
    private volatile boolean tunablesDirty;
    /** When robot code last published "Robot/Battery" itself (Kinetic.battery). */
    private volatile long batteryFromCodeNanos;
    private volatile boolean batteryFromCodeSeen;
    private volatile boolean batteryNeeded;
    private double lastTelemetrySent = -1e9;

    // gamepad + hardware monitor
    private final Slot[] slots = {new Slot(1), new Slot(2)};
    private volatile boolean hwEnabled;
    private static final double HW_DEFAULT_HZ = 5;
    private volatile double hwHz = HW_DEFAULT_HZ;
    /** hwMonitor scope "hubs": only the hub readings (HubMonitor), no per-device reads. Reset whenever the monitor stops. */
    private volatile boolean hwHubsOnly;
    /** The three fields above are the merge of these: each client's request {hz, 1 = hubs only}, guarded by monitorLock. */
    private final Map<WsClient, double[]> hwRequests = new LinkedHashMap<WsClient, double[]>();
    // Kinetic/MonitorMs: pass durations since the last publish (monitor thread only)
    private boolean monitorMsStarted;
    private long monitorMsSince;
    private long monitorMsSumNanos;
    private int monitorMsPasses;
    // Robot/Loop*: one timer for Kinetic.loop() and telemetry.update(), guarded by itself
    private final LoopTimer loopTimer = new LoopTimer();
    /** Robot/LoopMs written by robot code itself (an older guide's snippet): the core then skips it. Guarded by loopTimer. */
    private final CodeWriterWatch loopMsWatch = new CodeWriterWatch(LOOP_MS_CODE_HOLD_NANOS);

    // gamepad monitor: one lease per requesting client {hz, last renewal ms}, guarded by monitorLock; the rest is touched
    // by the gamepad thread only (and by tests through gamepadMonitorTick)
    private final Object monitorLock = new Object();
    private final Map<WsClient, double[]> monitorLeases = new LinkedHashMap<WsClient, double[]>();
    private boolean monitorOn;
    private long monitorTicks;
    private final double[][] padScratch = {GamepadSnapshot.create(), GamepadSnapshot.create()};
    private final double[][] padLast = {GamepadSnapshot.create(), GamepadSnapshot.create()};
    private final boolean[] padHasLast = new boolean[2];
    private final long[] padSentMs = new long[2];
    private final String[] padType = new String[2];
    private final Topic[] padTopics = new Topic[2];
    private final Topic[] padTypeTopics = new Topic[2];
    private final Map<String, long[]> monitorFails = new ConcurrentHashMap<String, long[]>();

    /** How many times the gamepad thread tries to zero a held slot after the server stopped (20 ms apart). */
    private static final int RELEASE_TRIES = 100;

    /** A laptop gamepad that sent nothing for this long is released. */
    private static final long GAMEPAD_TIMEOUT_MS = 500;

    private static final class Slot {
        final int n;
        /** Held around "read the slot, then apply", so a stopped server's thread and a new one never interleave. */
        final Object applyLock = new Object();
        volatile boolean enabled; // volatile, like lastMs: laptopGamepadActive reads them without the lock
        boolean zeroPending;
        GamepadState state;
        volatile long lastMs;

        Slot(int n) {
            this.n = n;
        }
    }

    private static final class Out {
        final WsClient target; // null = all synced clients
        final String json;
        final boolean droppable;
        final int sync; // 0 = message, 1 = initial sync, 2 = re-sync
        final long logSeq; // the line's number in logRing; 0 = not a log line kept in the ring

        Out(WsClient target, String json, boolean droppable, int sync) {
            this(target, json, droppable, sync, 0);
        }

        Out(WsClient target, String json, boolean droppable, int sync, long logSeq) {
            this.target = target;
            this.json = json;
            this.droppable = droppable;
            this.sync = sync;
            this.logSeq = logSeq;
        }
    }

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
        for (WsClient c : clients) {
            if (c.synced && !c.isClosed()) return true;
        }
        return false;
    }

    public int clientCount() {
        int n = 0;
        for (WsClient c : clients) if (!c.isClosed()) n++;
        return n;
    }

    public String opModeName() {
        return opName;
    }

    public String opModeState() {
        return opState;
    }

    // ------------------------------------------------------------------------------------------------ configuration

    public void setRobotInfo(String name, String sdk, String rcApp, String device, boolean sim) {
        if (name != null && !name.isEmpty()) this.robotName = name;
        this.sdk = sdk;
        this.rcApp = rcApp;
        this.device = device;
        this.sim = sim;
    }

    public void setOpModeControl(OpModeControl c) {
        this.opModeControl = c;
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
        if (r != null) cycleHooks.addIfAbsent(r);
    }

    /** The platform's reader of the Driver Station gamepads (the gamepad monitor); null turns the monitor off. */
    public void setGamepadSource(GamepadSource s) {
        this.gamepadSource = s;
    }

    public void setAssets(AssetProvider a) {
        this.assets = a;
        this.buildLoaded = false;
        this.sourceAvailable = null;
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
        this.logSink = s;
    }

    public void setRobotLogFile(File f) {
        this.robotLogFile = f;
    }

    /**
     * The FTC match-log folder ({@code FIRST/matchlogs} on a robot, {@code <storage>/FIRST/matchlogs} in the simulator),
     * whose files {@code /api/logs/list} offers next to the RC logs; null (the default) or a missing folder lists none.
     */
    public void setMatchLogDir(File dir) {
        this.matchLogDir = dir;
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
        try {
            if (h == null) {
                for (TestHandler old : testHandlers) dropTestHandler(old, "The tuning OpMode stopped.");
            } else {
                String kind = h.targetKind();
                for (TestHandler old : testHandlers) {
                    if (old != h && kind != null && kind.equals(old.targetKind())) {
                        dropTestHandler(old, "Another tuning handler took over.");
                    }
                }
                if (!testHandlers.contains(h)) {
                    testHandlers.add(h);
                    h.attach(new TestSink());
                }
            }
        } catch (Throwable t) {
            logInternal("error", "Cannot register the tuning handler: " + t);
        }
        refreshTuningFeatures();
    }

    /** Unregisters {@code h} (stopping its test) if it is registered. Never throws. */
    public void removeTestHandler(TestHandler h) {
        if (h == null) return;
        dropTestHandler(h, "The tuning OpMode stopped.");
        refreshTuningFeatures();
    }

    /** The registered handler for {@code kind} ("drive" or "mechanism"), or null. */
    public TestHandler testHandler(String kind) {
        for (TestHandler h : testHandlers) {
            if (kind != null && kind.equals(safeKind(h))) return h;
        }
        return null;
    }

    /** The first registered test handler (the drive one before the mechanism one), or null. */
    public TestHandler testHandler() {
        TestHandler d = testHandler(TestHandler.KIND_DRIVE);
        if (d != null) return d;
        for (TestHandler h : testHandlers) return h;
        return null;
    }

    /** Registered by the simulator only (null to unregister): the simFault and simDrag commands. */
    public void setSimHandler(SimHandler h) {
        this.simHandler = h;
        refreshTuningFeatures();
    }

    public SimHandler simHandler() {
        return simHandler;
    }

    public void addTunableListener(Tunables.Listener l) {
        if (l != null) tunableListeners.add(l);
    }

    /** Serves GET requests for an exact path. */
    public void route(String path, HttpHandler h) {
        routes.put(path, h);
    }

    public static String cameraPath(String name) {
        return "/camera/" + name.toLowerCase(Locale.ROOT).replace(' ', '-');
    }

    /**
     * Registers a camera; an http(s) URL is proxied at /camera/&lt;lowercase name&gt;. Like every camera this server
     * serves, its live frame rate, data rate, and viewer count are counted and listed in hello and /api/info.
     */
    public synchronized void camera(String name, String upstreamUrl) {
        String path = cameraPath(name);
        HttpHandler existing = unwrapCamera(routes.get(path));
        if (existing instanceof MjpegProxy) {
            ((MjpegProxy) existing).setUpstream(upstreamUrl);
        } else {
            putCameraRoute(path, new MjpegProxy(name, upstreamUrl));
        }
        addCameraInfo(name, path, null);
    }

    /**
     * Registers a camera served by a custom handler (the simulator's fake stream). The handler is wrapped so its live
     * frame rate, data rate, and viewer count appear in hello and /api/info.
     */
    public synchronized void camera(String name, HttpHandler handler) {
        String path = cameraPath(name);
        putCameraRoute(path, handler);
        addCameraInfo(name, path, null);
    }

    /**
     * Registers a camera served by a custom handler that applies stream caps (a camera stream source the robot
     * compresses itself): hello and /api/info list the caps as the camera's {@code stream} entry ({@code maxFps},
     * {@code maxWidthPx}, {@code quality}), next to the live counters. A cap of 0 or less is not listed.
     */
    public synchronized void camera(String name, HttpHandler handler, int maxFps, int maxWidthPx, int quality) {
        String path = cameraPath(name);
        putCameraRoute(path, handler);
        Map<String, Object> caps = new LinkedHashMap<String, Object>();
        if (maxFps > 0) caps.put("maxFps", maxFps);
        if (maxWidthPx > 0) caps.put("maxWidthPx", maxWidthPx);
        if (quality > 0) caps.put("quality", quality);
        addCameraInfo(name, path, caps);
    }

    /** Routes a camera through its counting wrapper; a replaced handler that is Closeable is closed. */
    private void putCameraRoute(String path, HttpHandler handler) {
        HttpHandler cur = routes.get(path);
        if (cur instanceof CountedCamera && ((CountedCamera) cur).inner == handler) return;
        HttpHandler old = unwrapCamera(cur);
        routes.put(path, handler instanceof CountedCamera ? handler : new CountedCamera(handler));
        if (old != handler) closeCamera(old);
    }

    private static HttpHandler unwrapCamera(HttpHandler h) {
        return h instanceof CountedCamera ? ((CountedCamera) h).inner : h;
    }

    /** Closes a camera handler that holds resources (java.io.Closeable); never throws. */
    private static void closeCamera(HttpHandler h) {
        if (!(h instanceof java.io.Closeable)) return;
        try {
            ((java.io.Closeable) h).close();
        } catch (Throwable ignored) {
        }
    }

    /**
     * Lists a camera, or updates its entry in place (same position). Registering it again unchanged does nothing, so a
     * camera call repeated every loop neither allocates nor copies the list.
     */
    private synchronized void addCameraInfo(String name, String path, Map<String, Object> caps) {
        Map<String, Object> want = caps != null && !caps.isEmpty() ? caps : null;
        for (int i = 0; i < cameras.size(); i++) {
            Map<String, Object> c = cameras.get(i);
            if (!name.equals(c.get("name"))) continue;
            Object had = c.get("stream");
            if (path.equals(c.get("url")) && (want == null ? had == null : want.equals(had))) return;
            cameras.set(i, cameraInfo(name, path, want));
            return;
        }
        cameras.add(cameraInfo(name, path, want));
    }

    private static Map<String, Object> cameraInfo(String name, String path, Map<String, Object> caps) {
        Map<String, Object> info = Json.obj("name", name, "url", path);
        if (caps != null) info.put("stream", caps);
        return info;
    }

    /**
     * The camera entries for hello and /api/info: name, url, the caps ({@code stream}) when the camera reports them, and
     * {@code live} = {fps, kbps, viewers} counted over the last second for every camera this server serves.
     */
    private List<Object> cameraEntries() {
        List<Object> out = new ArrayList<Object>();
        long now = CountedCamera.nowMs();
        for (Map<String, Object> c : cameras) {
            Map<String, Object> e = new LinkedHashMap<String, Object>(c);
            HttpHandler h = routes.get(String.valueOf(c.get("url")));
            if (h instanceof CountedCamera) e.put("live", ((CountedCamera) h).live(now));
            out.add(e);
        }
        return out;
    }

    /**
     * Unregisters a camera: its /camera/&lt;name&gt; route is removed and it is no longer listed in hello, /api/info, or
     * the status page. A handler that is Closeable (a camera stream source) is closed, so its stream stops. Returns
     * false if no camera had that name.
     */
    public synchronized boolean removeCamera(String name) {
        if (name == null) return false;
        boolean removed = false;
        for (Map<String, Object> c : cameras) {
            if (name.equals(c.get("name"))) {
                cameras.remove(c);
                removed = true;
            }
        }
        if (removed) closeCamera(unwrapCamera(routes.remove(cameraPath(name))));
        return removed;
    }

    /** Names of the registered cameras, in registration order. */
    public List<String> cameraNames() {
        List<String> out = new ArrayList<String>();
        for (Map<String, Object> c : cameras) out.add(String.valueOf(c.get("name")));
        return out;
    }

    // ------------------------------------------------------------------------------------------------ competition mode

    /**
     * True while competition mode is on (any source): the server does not run, and the Kinetic API returns at once.
     * One volatile read; called at the top of every Kinetic API call.
     */
    public boolean off() {
        return off;
    }

    /**
     * Where the competition flag file lives (the FTC glue sets {@code /sdcard/FIRST/kinetic.competition}, the simulator
     * its storage folder). Set it before {@link #start}: start checks it so the port is never opened while it exists.
     */
    public void setCompetitionFlagFile(File f) {
        competitionFlagFile = f;
    }

    public File competitionFlagFile() {
        return competitionFlagFile;
    }

    /** The sources that turned competition mode on: "code", "file", "app" (empty when it is off). */
    public List<String> competitionSources() {
        int v = votes;
        List<String> out = new ArrayList<String>();
        if ((v & VOTE_CODE) != 0) out.add("code");
        if ((v & VOTE_FILE) != 0) out.add("file");
        if ((v & VOTE_APP) != 0) out.add("app");
        return out;
    }

    /**
     * Adds or clears competition-mode votes (a mask of VOTE_CODE, VOTE_FILE, VOTE_APP). Any vote turns competition mode
     * on: a running server tells the app (CompetitionMsg), then stops after {@link #COMPETITION_CLOSING_MS}. When the
     * last vote clears, a server that had been started is started again on the same port. Never throws.
     */
    public void setCompetitionVote(int mask, boolean on) {
        try {
            int before, after;
            synchronized (competitionLock) {
                before = votes;
                after = on ? (before | mask) : (before & ~mask);
                if (after == before) return;
                votes = after;
                off = after != 0;
            }
            // outside competitionLock: start() and stop() lock this core (start() takes competitionLock inside it)
            if (before == 0 && after != 0) {
                onCompetitionOn();
            } else if (before != 0 && after == 0) {
                onCompetitionOff();
            }
        } catch (Throwable t) {
            logInternal("error", "Competition mode switch failed: " + t);
        }
    }

    /**
     * Checks the flag file (one File.exists): present adds the file vote; absent clears it, and also the app's vote when
     * the app's command wrote the file. The FTC glue calls this once a second, so adb push / adb shell rm act live.
     */
    public void checkCompetitionFlagFile() {
        try {
            File f = competitionFlagFile;
            if (f == null) return;
            int v = votes;
            if (f.exists()) {
                if ((v & VOTE_FILE) == 0) setCompetitionVote(VOTE_FILE, true);
            } else {
                int clear = VOTE_FILE | (appWroteFlagFile ? VOTE_APP : 0);
                if ((v & clear) != 0) {
                    appWroteFlagFile = false;
                    setCompetitionVote(clear, false);
                }
            }
        } catch (Throwable t) {
            logInternal("warn", "Cannot check the competition flag file: " + t);
        }
    }

    /**
     * Creates (on) or deletes (off) the flag file and updates the votes to match (deleting also clears the app's vote).
     * Returns true when the file is now in the requested state. Used by the Driver Station OpMode and the app's command.
     */
    public boolean writeCompetitionFlag(boolean on) {
        File f = competitionFlagFile;
        boolean ok = false;
        if (on) {
            ok = writeCompetitionFlagFileOnly();
        } else if (f != null) {
            try {
                ok = !f.exists() || f.delete();
            } catch (Throwable t) {
                logInternal("warn", "Cannot delete the competition flag file " + f + ": " + t);
            }
        }
        if (on && ok) {
            setCompetitionVote(VOTE_FILE, true);
        } else if (!on && ok) {
            appWroteFlagFile = false;
            setCompetitionVote(VOTE_FILE | VOTE_APP, false);
        }
        return ok;
    }

    /** Creates the flag file (votes unchanged). True when it exists afterward. */
    private boolean writeCompetitionFlagFileOnly() {
        File f = competitionFlagFile;
        if (f == null) return false;
        try {
            File dir = f.getParentFile();
            if (dir != null && !dir.isDirectory()) dir.mkdirs();
            if (!f.exists()) {
                FileOutputStream fo = new FileOutputStream(f);
                try {
                    fo.write(("Kinetic competition mode: while this file exists, the Kinetic server does not run.\n"
                            + "Delete it (Driver Station OpMode \"Kinetic Competition Mode\", or adb shell rm "
                            + f.getAbsolutePath() + ") to turn Kinetic back on.\n").getBytes(WsCodec.UTF8));
                } finally {
                    fo.close();
                }
            }
            return f.exists();
        } catch (Throwable t) {
            logInternal("warn", "Cannot write the competition flag file " + f + ": " + t);
            return false;
        }
    }

    private void onCompetitionOn() {
        stopAllTests("Competition mode is on: tests never run during competition (R704).");
        logInternal("warn", "Kinetic competition mode is on (sources: " + joinList(competitionSources())
                + "); the Kinetic server " + (running ? "stops" : "does not run"));
        if (!running) return;
        broadcast(competitionJson(), false);
        final int g = generation;
        Io.daemon("kinetic-competition", new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(COMPETITION_CLOSING_MS);
                } catch (InterruptedException ignored) {
                }
                synchronized (KineticCore.this) {
                    if (off && generation == g && running) stop();
                }
            }
        });
    }

    private void onCompetitionOff() {
        logInternal("info", "Kinetic competition mode is off");
        restartAfterCompetition();
    }

    /**
     * Starts a server that had been started before competition mode: first on the port it had (so the app reconnects to
     * the same address, keeping its previous reason), then on the saved list like {@link #startOnFirstFree}. Never calls
     * {@code start(int, File)}, which would replace the saved list with one port. Never throws.
     */
    private synchronized void restartAfterCompetition() {
        try {
            if (!startRequested || running) return;
            int had = port;
            String hadReason = portReason;
            prepareStart(storageDir, startPort); // a flag file that appeared meanwhile keeps it off
            if (off) return;
            bindFirstFree(had, hadReason);
        } catch (Throwable t) {
            logInternal("error", "Cannot restart the Kinetic server: " + t);
        }
    }

    private String competitionJson() {
        File f = competitionFlagFile;
        String path = null;
        try {
            if (f != null && f.exists()) path = f.getAbsolutePath();
        } catch (Throwable ignored) {
        }
        return Json.write(Json.obj("t", "competition", "enabled", true, "sources", competitionSources(),
                "closingInMs", COMPETITION_CLOSING_MS, "flagFile", path, "message",
                "Competition mode is on: the Kinetic server stops so only the Driver Station talks to the robot"
                        + " (FTC rules R704 and R904)."));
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

    private void requireLiveTuning() {
        if (!liveTuning) throw new IllegalStateException("Live tuning is locked by the robot code");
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
        if (off) {
            logInternal("warn", "Kinetic competition mode is on (sources: " + joinList(competitionSources())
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
            if (off) {
                logInternal("warn", "Kinetic competition mode is on (sources: " + joinList(competitionSources())
                        + "); the server is not started");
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
        if (entries == null) {
            coexist = null;
            return;
        }
        List<Map<String, Object>> copy = new ArrayList<Map<String, Object>>(entries.size());
        for (Map<String, Object> e : entries) {
            if (e != null) copy.add(Collections.unmodifiableMap(new LinkedHashMap<String, Object>(e)));
        }
        coexist = Collections.unmodifiableList(copy);
    }

    /** The list set by {@link #setCoexist}, or null. */
    public List<Map<String, Object>> coexist() {
        return coexist;
    }

    /** The storage folder, the start request, and the flag-file vote: the part of starting that never binds. */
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
        File flag = competitionFlagFile;
        try {
            if (flag != null && flag.exists()) setCompetitionVote(VOTE_FILE, true);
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
                acceptLoop(acceptOn, gen);
            }
        });
        Io.daemon("kinetic-broadcast", new Runnable() {
            @Override
            public void run() {
                broadcastLoop(gen);
            }
        });
        Io.daemon("kinetic-gamepad", new Runnable() {
            @Override
            public void run() {
                gamepadLoop(gen);
            }
        });
        Io.daemon("kinetic-hwmon", new Runnable() {
            @Override
            public void run() {
                hwMonitorLoop(gen);
            }
        });
        publishOpModeTopics();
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
        for (WsClient c : clients) c.close();
        clients.clear();
        synchronized (monitorLock) {
            monitorLeases.clear();
            monitorOn = false;
        }
        // camera streams and other open HTTP responses end too (competition mode: nothing keeps flowing)
        for (Socket s : httpSockets.keySet()) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        httpSockets.clear();
    }

    // ------------------------------------------------------------------------------------------------ logging

    public void log(String level, String src, String msg) {
        try {
            String lv = normalizeLevel(level);
            String s = src == null || src.isEmpty() ? "robot" : src;
            String m = msg == null ? "" : msg;
            if (off) {
                // competition mode: only the robot's own log file (no in-memory ring, nothing queued for the app)
                LogSink offSink = logSink;
                if (offSink != null) offSink.log(lv, s, m);
                return;
            }
            String json = Json.write(Json.obj("t", "log", "ts", round3(now()), "level", lv, "src", s, "msg", m));
            boolean transient_ = "notify".equals(s) || "selectTab".equals(s);
            long seq = 0;
            if (!transient_) {
                synchronized (logRing) {
                    seq = ++logSeq;
                    logRing.addLast(json);
                    while (logRing.size() > LOG_RING_SIZE) logRing.removeFirst();
                }
            }
            if (running) outbox.add(new Out(null, json, !transient_, 0, seq));
            LogSink sink = logSink;
            if (sink != null) sink.log(lv, s, m);
        } catch (Throwable ignored) {
            // never throw into robot code
        }
    }

    public void logInternal(String level, String msg) {
        log(level, "kinetic", msg);
    }

    static String normalizeLevel(String level) {
        if (level == null) return "info";
        String l = level.toLowerCase(Locale.ROOT);
        if (l.startsWith("warn")) return "warn";
        if (l.startsWith("err")) return "error";
        if (l.startsWith("debug") || l.startsWith("verbose")) return "debug";
        return "info";
    }

    // ------------------------------------------------------------------------------------------------ robot-side state

    public void setOpModes(List<OpModeInfo> list) {
        this.opModes = Collections.unmodifiableList(new ArrayList<OpModeInfo>(list));
        broadcast(opModesJson(), false);
    }

    public List<OpModeInfo> opModes() {
        return opModes;
    }

    /** Reports an OpMode transition (state: STOPPED, INIT, or RUNNING). The stop OpMode counts as "no OpMode". */
    public void setOpModeState(String name, String state) {
        if (name != null && (name.isEmpty() || STOP_OPMODE.equals(name))) {
            name = null;
            state = "STOPPED";
        }
        String prevName = opName;
        String prevState = opState;
        if ("INIT".equals(state) && name != null && !name.equals(prevName)) {
            // a different OpMode starts: drop the previous OpMode's telemetry captions
            for (Topic t : store.all()) {
                if (t.name.startsWith("Telemetry/")) store.remove(t.name);
            }
        }
        if ("STOPPED".equals(state) && name == null && prevName != null) name = prevName;
        if (state.equals(prevState) && (name == null ? prevName == null : name.equals(prevName)) && !"INIT".equals(state)) {
            return; // e.g. postStop followed by the SDK's idle OpMode: nothing changed
        }
        boolean goesOn = "RUNNING".equals(state) && "INIT".equals(prevState) && name != null && name.equals(prevName);
        double ts = now();
        if (!goesOn) opRunTs = ts;
        opName = name;
        opState = state;
        opTs = ts;
        if ("INIT".equals(state)) requestedInit = null; // last: until here otherRun must still count it
        resetLoopTimer();
        if (!"RUNNING".equals(state) && !"INIT".equals(state) && hwSetHandler != null && name != null
                && DEVICE_TESTER_OPMODE.equals(name)) {
            hwSetHandler = null;
        }
        if (!"RUNNING".equals(state) && !"INIT".equals(state) && name != null) {
            for (TestHandler h : testHandlers) {
                if (name.equals(safeOpMode(h))) dropTestHandler(h, "The " + name + " OpMode stopped.");
            }
        }
        refreshTuningFeatures();
        broadcast(opModeStateJson(), false);
        publishOpModeTopics();
        if (prevState == null || !prevState.equals(state) || prevName == null || !prevName.equals(name)) {
            if (name != null) log("info", "opmode", name + ": " + state);
        }
    }

    private void publishOpModeTopics() {
        String n = opName;
        store.put("Robot/OpMode", Topic.STRING, n == null ? "" : n);
        store.put("Robot/OpModeState", Topic.STRING, opState);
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
        if (deviceProvider == null) return false;
        synchronized (this) {
            if (mapToken == deviceMapToken && deviceCount == deviceMapCount) return false;
            deviceMapToken = mapToken;
            deviceMapCount = deviceCount;
        }
        refreshDevices();
        return true;
    }

    /** Re-reads the device list from the provider and broadcasts it. */
    public void refreshDevices() {
        DeviceProvider p = deviceProvider;
        if (p == null) return;
        try {
            loadDevices(p);
            broadcast(devicesJson(), false);
        } catch (Throwable t) {
            logInternal("warn", "Cannot list devices: " + t);
        }
    }

    /**
     * Publishes one telemetry snapshot (rate-limited to 25 Hz; the last one is always sent).
     * items: {caption or null, display text}. captions: {caption, raw value (Number, Boolean, or String)}.
     */
    public void publishTelemetry(String opMode, List<String[]> items, List<Object[]> captions) {
        if (off) return; // competition mode
        try {
            List<Object> its = new ArrayList<Object>(items.size());
            for (String[] it : items) {
                if (it[0] != null) its.add(Json.obj("k", it[0], "v", it[1] == null ? "" : it[1]));
                else its.add(Json.obj("v", it[1] == null ? "" : it[1]));
            }
            telemetryJson = Json.write(Json.obj("t", "telemetry", "ts", round3(now()), "opMode", opMode, "items", its));
            telemetryDirty = true;
            if (captions != null) {
                for (Object[] c : captions) {
                    String cap = c[0] == null ? "" : ((String) c[0]).trim();
                    if (cap.isEmpty()) continue;
                    String name = "Telemetry/" + cap.replace('/', DIVISION_SLASH);
                    Object raw = c[1];
                    if (raw instanceof Number) {
                        store.put(name, Topic.DOUBLE, "telemetry", ((Number) raw).doubleValue());
                    } else if (raw instanceof Boolean) {
                        store.put(name, Topic.BOOLEAN, "telemetry", raw);
                    } else {
                        store.put(name, Topic.STRING, "telemetry", raw == null ? "" : String.valueOf(raw));
                    }
                }
            }
        } catch (Throwable t) {
            // never throw into robot code
        }
    }

    /** Robot code published "Robot/Battery" itself (Kinetic.battery): the hub monitor skips its write for a while. */
    public void noteBatteryFromCode() {
        batteryFromCodeNanos = System.nanoTime();
        batteryFromCodeSeen = true;
    }

    /** True when robot code published "Robot/Battery" in the last {@code ms} milliseconds. */
    public boolean batteryFromCodeWithin(long ms) {
        return batteryFromCodeSeen && System.nanoTime() - batteryFromCodeNanos < ms * 1000000L;
    }

    /** Robot code drives with "Robot/Battery" (volts mode of KineticMecanum), so it is read without a laptop too. */
    public void needBattery() {
        batteryNeeded = true;
    }

    /**
     * True when the once-a-second battery reading may run: a command on the hub's bus, which the OpMode's own reads wait
     * for. Only while an app shows it or robot code drives with it, never in competition mode (nothing is sent then), and
     * not while robot code sends its own reading ({@link #noteBatteryFromCode}, for 3 s).
     */
    public boolean batteryReadAllowed() {
        return !off && (batteryNeeded || diagPollAllowed()) && !batteryFromCodeWithin(3000);
    }

    public void putHardware(String name, double v) {
        store.put(name, Topic.DOUBLE, "hardware", v);
    }

    // ------------------------------------------------------------------------------------------------ tunables hooks

    void onTunablesChanged() {
        tunablesDirty = true;
    }

    void onTunableChanged(String id, Object value) {
        Map<String, Object> f = tunables.fieldJson(id);
        if (f != null) broadcast(Json.write(Json.obj("t", "tunable", "field", f)), false);
        for (Tunables.Listener l : tunableListeners) {
            try {
                l.onChanged(id, value);
            } catch (Throwable t) {
                logInternal("error", "Tunable listener failed for " + id + ": " + t);
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ messages

    private void broadcast(String json, boolean droppable) {
        if (running) outbox.add(new Out(null, json, droppable, 0));
    }

    private void sendTo(WsClient c, String json) {
        outbox.add(new Out(c, json, false, 0));
    }

    public Map<String, Object> helloPayload() {
        Map<String, Object> robot = Json.obj("name", robotName);
        if (sdk != null) robot.put("sdk", sdk);
        if (rcApp != null) robot.put("rcApp", rcApp);
        if (device != null) robot.put("device", device);
        if (sim) robot.put("sim", true);
        robot.put("wallMs", System.currentTimeMillis()); // maps recording times to robot log times
        Map<String, Object> features = Json.obj("opmodeControl", opModeControl != null, "gamepad", gamepadSink != null,
                "hwMonitor", hardwareMonitor != null, "source", isSourceAvailable(), "tunables", true);
        features.put("competitionMode", true);
        features.put("liveTuning", liveTuning);
        features.put("roles", true);
        features.put("gamepadMonitor", gamepadSource != null);
        features.put("controls", true);
        features.put("diag", hardwareMonitor instanceof HubMonitor);
        features.put("logsFull", true);
        features.put("tuning", tuningKinds());
        features.put("soloRun", Json.obj("version", SOLO_RUN_VERSION, "requireHold", soloRequireHold));
        features.put("driveFfTurn", true); // FF_CHECK runs params.variant "turn" (DriveFollowTests.FfCheck)
        SimHandler sh = simHandler;
        if (sh != null) {
            features.put("simFaults", safeBool(sh, true));
            features.put("simDrag", safeBool(sh, false));
        }
        Map<String, Object> hello = Json.obj("protocol", PROTOCOL_VERSION, "server", "kinetic-robot/" + VERSION, "ts",
                round3(now()), "robot", robot, "build", buildInfo(), "cameras", cameraEntries(),
                "features", features);
        if (running) {
            Map<String, Object> sp = Json.obj("port", port, "reason", portReason != null ? portReason : REASON_CONFIGURED);
            ServerConfig cfg = serverConfigInfo;
            if (cfg != null) sp.put("config", cfg.toJson());
            hello.put("serverPort", sp);
        }
        List<Map<String, Object>> co = coexist;
        if (co != null) hello.put("coexist", new ArrayList<Object>(co));
        return hello;
    }

    private String helloJson() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("t", "hello");
        m.putAll(helloPayload());
        return Json.write(m);
    }

    private String opModesJson() {
        return Json.write(Json.obj("t", "opmodes", "list", opModes));
    }

    private String opModeStateJson() {
        return Json.write(Json.obj("t", "opmodeState", "name", opName, "state", opState, "ts", round3(opTs)));
    }

    private String devicesJson() {
        List<DeviceInfo> d = devices;
        Map<String, Object> m = Json.obj("t", "devices", "devices", d == null ? new ArrayList<DeviceInfo>() : d);
        if (configName != null) m.put("configName", configName);
        return Json.write(m);
    }

    private String gamepadStatusJson() {
        boolean e1, e2;
        synchronized (slots[0]) {
            e1 = slots[0].enabled;
        }
        synchronized (slots[1]) {
            e2 = slots[1].enabled;
        }
        return Json.write(Json.obj("t", "gamepadStatus", "slot1", Json.obj("injecting", e1), "slot2",
                Json.obj("injecting", e2)));
    }

    private String tunablesJson() {
        Map<String, Object> m = Json.obj("t", "tunables");
        m.putAll(tunables.manifestJson());
        return Json.write(m);
    }

    public Map<String, Object> buildInfo() {
        if (!buildLoaded) {
            buildLoaded = true;
            AssetProvider a = assets;
            if (a != null) {
                try {
                    byte[] b = a.read("kinetic/build.json");
                    if (b != null) {
                        Map<String, Object> m = Json.parseObject(new String(b, WsCodec.UTF8));
                        // an empty user or computer name says nothing: leave it out rather than send ""
                        if ("".equals(m.get("user"))) m.remove("user");
                        if ("".equals(m.get("host"))) m.remove("host");
                        buildInfo = m;
                    }
                } catch (Throwable t) {
                    logInternal("warn", "Cannot read kinetic/build.json: " + t.getMessage());
                }
            }
        }
        return buildInfo;
    }

    // the Driver Station line for a build with uncommitted changes
    /**
     * The Driver Station warning for a robot app built from a checkout with uncommitted changes ({@code dirty} in
     * {@code kinetic/build.json}), such as {@code "Built with uncommitted changes (main@abc1234)"}, or null for a clean
     * build, a build without git, or an app built without the Kinetic build snapshot. {@code ftc/KineticTelemetry} shows
     * it during INIT only, as a line of text; it never stops an OpMode. Never throws.
     *
     * @return the warning text, or null when there is nothing to warn about
     */
    public String dirtyBuildNotice() {
        try {
            Map<String, Object> b = buildInfo();
            if (b == null || !Boolean.TRUE.equals(b.get("dirty"))) return null;
            Object commit = b.get("commit");
            Object branch = b.get("branch");
            String c = commit instanceof String ? (String) commit : "";
            if (c.length() > 7) c = c.substring(0, 7);
            String label = branch instanceof String && !((String) branch).isEmpty()
                    ? (c.isEmpty() ? (String) branch : branch + "@" + c) : c;
            return label.isEmpty() ? "Built with uncommitted changes" : "Built with uncommitted changes (" + label + ")";
        } catch (Throwable t) {
            return null;
        }
    }

    private boolean isSourceAvailable() {
        Boolean s = sourceAvailable;
        if (s == null) {
            AssetProvider a = assets;
            byte[] b = null;
            try {
                b = a == null ? null : a.read("kinetic/source.zip");
            } catch (Throwable ignored) {
            }
            s = b != null && b.length > 0;
            sourceAvailable = s;
        }
        return s;
    }

    // ------------------------------------------------------------------------------------------------ broadcaster

    private void broadcastLoop(int gen) {
        long lastTunablePoll = 0, lastPing = 0;
        boolean errorLogged = false;
        while (running && gen == generation) {
            long t0 = System.currentTimeMillis();
            for (Runnable h : cycleHooks) {
                try {
                    h.run();
                } catch (Throwable ignored) {
                    // a hook never stops the broadcaster
                }
            }
            try {
                tick();
                connectionLogTick(t0);
                if (t0 - lastTunablePoll >= 1000) {
                    lastTunablePoll = t0;
                    List<String> changed = tunables.pollChanged();
                    if (changed != null) {
                        for (String id : changed) onTunableChanged(id, tunables.get(id));
                    }
                }
                if (t0 - lastPing >= 5000) {
                    lastPing = t0;
                    byte[] ping = WsCodec.encode(WsCodec.OP_PING, new byte[0], true, null);
                    for (WsClient c : clients) {
                        if (c.isClosed()) {
                            clients.remove(c);
                        } else if (t0 - c.lastReceiveMs > 30000) {
                            logInternal("warn", "Dashboard " + c.remote + " stopped answering; disconnecting it");
                            c.close();
                        } else {
                            c.sendFrame(ping);
                        }
                    }
                }
            } catch (Throwable t) {
                if (!errorLogged) {
                    errorLogged = true;
                    logInternal("error", "Broadcaster error: " + t);
                }
            }
            long sleep = 20 - (System.currentTimeMillis() - t0);
            if (sleep > 0) {
                try {
                    Thread.sleep(sleep);
                } catch (InterruptedException e) {
                    return;
                }
            }
        }
    }

    private void tick() {
        // 1. queued messages and syncs, in order
        Out o;
        while ((o = outbox.poll()) != null) {
            if (o.sync != 0) {
                doSync(o.target, o.sync == 1);
            } else if (o.target != null) {
                o.target.send(o.json, o.droppable);
            } else {
                for (WsClient c : clients) {
                    // a log line the client's sync already replayed from the ring is not sent again
                    if (c.synced && (o.logSeq == 0 || o.logSeq > c.logFloor)) c.send(o.json, o.droppable);
                }
            }
        }
        // 2. topic declarations
        List<Topic> ann = store.drainAnnouncements();
        if (ann != null) sendAll(Json.write(Json.obj("t", "announce", "topics", ann)), false);
        List<String> unann = store.drainUnannouncements();
        if (unann != null) sendAll(Json.write(Json.obj("t", "unannounce", "names", unann)), false);
        if (tunablesDirty) {
            tunablesDirty = false;
            sendAll(tunablesJson(), false);
        }
        // 3. telemetry at most 25 Hz
        double now = now();
        if (telemetryDirty && now - lastTelemetrySent >= 40) {
            telemetryDirty = false;
            lastTelemetrySent = now;
            String tj = telemetryJson;
            if (tj != null) sendAll(tj, true);
        }
        // 4. values
        TopicStore.Batch b = store.drainValues();
        if (!b.isEmpty()) {
            for (WsClient c : clients) {
                if (c.synced) c.offerValues(b);
            }
        }
    }

    private void sendAll(String json, boolean droppable) {
        for (WsClient c : clients) {
            if (c.synced) c.send(json, droppable);
        }
    }

    private void doSync(WsClient c, boolean initial) {
        if (c.isClosed()) return;
        // an empty list may be from before the configuration loaded: read it again (a sync is rare and never in a match)
        List<DeviceInfo> known = devices;
        if ((known == null || known.isEmpty()) && deviceProvider != null) refreshDevicesQuiet();
        c.send(helloJson(), false);
        c.send(opModesJson(), false);
        c.send(opModeStateJson(), false);
        c.send(Json.write(Json.obj("t", "topics", "topics", store.all())), false);
        c.send(Json.write(Json.obj("t", "values", "ts", round3(now()), "v", store.allValues())), false);
        c.send(tunablesJson(), false);
        c.send(devicesJson(), false);
        String tj = telemetryJson;
        if (tj != null) c.send(tj, false);
        c.send(gamepadStatusJson(), false);
        if (initial) {
            List<String> logs;
            synchronized (logRing) {
                logs = new ArrayList<String>(logRing);
                c.logFloor = logSeq;
            }
            for (String l : logs) c.send(l, true);
        }
        c.synced = true;
    }

    private void refreshDevicesQuiet() {
        try {
            loadDevices(deviceProvider);
        } catch (Throwable ignored) {
        }
    }

    /** Reads the device list and the configuration name from the provider. */
    private void loadDevices(DeviceProvider p) {
        List<DeviceInfo> l = p.listDevices();
        devices = l == null ? null : new ArrayList<DeviceInfo>(l);
        configName = p.configName();
    }

    // ------------------------------------------------------------------------------------------------ connections

    private void acceptLoop(ServerSocket ss, int gen) {
        while (running && gen == generation) {
            if (ss.isClosed()) return;
            final Socket s;
            try {
                s = ss.accept();
            } catch (IOException e) {
                if (running && gen == generation && !ss.isClosed()) logInternal("warn", "Accept failed: " + e.getMessage());
                continue;
            }
            Io.daemon("kinetic-conn", new Runnable() {
                @Override
                public void run() {
                    handleConnection(s);
                }
            });
        }
    }

    private void handleConnection(Socket s) {
        boolean ws = false;
        httpSockets.put(s, Boolean.TRUE);
        if (!running) {
            // stop() ran between accept and here: it could not see this socket
            httpSockets.remove(s);
            try {
                s.close();
            } catch (IOException ignored) {
            }
            return;
        }
        try {
            s.setTcpNoDelay(true);
            s.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            HttpUtil.Request req = HttpUtil.readRequest(in);
            if (req == null) return;
            String upgrade = req.header("upgrade");
            if (upgrade != null && upgrade.toLowerCase(Locale.ROOT).contains("websocket")) {
                ws = true;
                handleWebSocket(s, req, in, out);
                return;
            }
            if ("PUT".equals(req.method) || "POST".equals(req.method)) {
                long n = HttpUtil.contentLength(req);
                if (n > AutoFiles.MAX_BYTES) {
                    HttpUtil.sendText(out, 413, "The request body is larger than " + AutoFiles.MAX_BYTES + " bytes");
                    return;
                }
                if (n >= 0) req.body = HttpUtil.readBody(in, (int) n);
            }
            handleHttp(req, out);
        } catch (Throwable t) {
            // client went away or bad request
        } finally {
            httpSockets.remove(s);
            if (!ws) {
                try {
                    s.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private void handleWebSocket(Socket s, HttpUtil.Request req, InputStream in, OutputStream out) throws IOException {
        String key = req.header("sec-websocket-key");
        if (key == null) {
            HttpUtil.sendText(out, 400, "Missing Sec-WebSocket-Key");
            s.close();
            return;
        }
        // a web page open on a laptop can reach the robot too; tools that are not browsers send no Origin
        String origin = req.header("origin");
        if (origin != null && !HttpUtil.isAppOrigin(origin)) {
            HttpUtil.sendText(out, 403, "Only the Kinetic app can connect: this page's address is not the app's");
            s.close();
            return;
        }
        String resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + WsCodec.acceptKey(key) + "\r\n\r\n";
        out.write(resp.getBytes(WsCodec.UTF8));
        out.flush();
        s.setSoTimeout(0);
        WsClient c = new WsClient(clientIds.incrementAndGet(), s, this);
        clients.add(c);
        outbox.add(new Out(c, null, false, 1));
        c.startWriter();
        // "Dashboard connected" is logged once the connection lasts CONNECT_LOG_MIN_MS (connectionLogTick)
        c.readLoop(in); // blocks until the connection closes
    }

    void onClientClosed(WsClient c) {
        clients.remove(c);
        if (c != null && c == testClient) {
            testClient = null;
            stopAllTests("Connection lost: the laptop that started the test disconnected, so the motors were stopped.");
        }
        synchronized (monitorLock) {
            monitorLeases.remove(c);
            if (hwRequests.remove(c) != null) mergeHwRequests();
        }
        // logged under the lock, so a connect line written by connectionLogTick always comes before this one
        synchronized (connLogLock) {
            boolean logged = c.connLog == 1;
            boolean lasted = logged || System.currentTimeMillis() - c.connectedMs >= CONNECT_LOG_MIN_MS;
            c.connLog = 2;
            if (!lasted) {
                if (shortConnections == 0) shortSinceMs = System.currentTimeMillis();
                shortConnections++;
                return;
            }
            if (!logged) logInternal("info", "Dashboard connected from " + c.remote);
            logInternal("info", "Dashboard disconnected (" + c.remote + ")");
        }
    }

    /**
     * Logs each connection once it has lasted CONNECT_LOG_MIN_MS, and at most once per CONNECT_SUMMARY_MS the number of
     * shorter ones, so a browser or capture tool that reconnects often does not fill the log (broadcaster thread).
     */
    void connectionLogTick(long nowMs) {
        synchronized (connLogLock) {
            for (WsClient c : clients) {
                if (c.connLog == 0 && !c.isClosed() && nowMs - c.connectedMs >= CONNECT_LOG_MIN_MS) {
                    c.connLog = 1;
                    logInternal("info", "Dashboard connected from " + c.remote);
                }
            }
            if (shortConnections > 0 && nowMs - shortSinceMs >= CONNECT_SUMMARY_MS) {
                int n = shortConnections;
                shortConnections = 0;
                logInternal("info", "Dashboard: " + n + (n == 1 ? " short connection" : " short connections")
                        + " (under " + CONNECT_LOG_MIN_MS / 1000 + " s) in the last minute");
            }
        }
    }

    private void handleHttp(HttpUtil.Request req, OutputStream out) throws IOException {
        if ("OPTIONS".equals(req.method)) {
            HttpUtil.sendPreflight(out, req.header("origin"));
            return;
        }
        String p = req.path;
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        if (p.equals(LimelightApi.ROUTE) || p.startsWith(LimelightApi.ROUTE + "/")) {
            // the Limelight REST proxy (GET and POST; LimelightApi applies its own allow-list and limits)
            HttpHandler ll = routes.get(LimelightApi.ROUTE);
            if (ll != null) ll.handle(req, out);
            else HttpUtil.sendText(out, 404, "This robot has no Limelight proxy");
            return;
        }
        boolean read = "GET".equals(req.method) || "HEAD".equals(req.method);
        boolean autoWrite = p.equals("/api/autos/file") && ("PUT".equals(req.method) || "DELETE".equals(req.method));
        if (!read && !autoWrite) {
            HttpUtil.sendText(out, 405, "Only GET is supported");
            return;
        }
        String origin = req.header("origin");
        if (autoWrite && origin != null && !HttpUtil.isAppOrigin(origin)) {
            // the preflight already refuses other pages; this holds when a page gets around it
            HttpUtil.sendText(out, 403, "Only the Kinetic app can change the robot's autos");
            return;
        }
        if (AutoFiles.handles(p)) {
            autoFiles.handle(req, out);
            return;
        }
        HttpHandler custom = routes.get(p);
        if (custom != null) {
            custom.handle(req, out);
            return;
        }
        if (p.equals("/") || p.equals("/index.html")) {
            HttpUtil.send(out, 200, "text/html; charset=utf-8", rootPage().getBytes(WsCodec.UTF8));
        } else if (p.equals("/api/info")) {
            HttpUtil.sendJson(out, helloPayload());
        } else if (p.equals("/api/build")) {
            Map<String, Object> b = buildInfo();
            if (b == null) HttpUtil.sendText(out, 404, "This robot app was built without the Kinetic build snapshot");
            else HttpUtil.sendJson(out, b);
        } else if (p.equals("/api/source.zip")) {
            AssetProvider a = assets;
            byte[] zip = a == null ? null : a.read("kinetic/source.zip");
            if (zip == null) {
                HttpUtil.sendText(out, 404, "This robot app was built without the Kinetic source snapshot");
            } else {
                HttpUtil.writeHead(out, 200, "application/zip", zip.length,
                        "Content-Disposition: attachment; filename=\"source.zip\"\r\n");
                out.write(zip);
                out.flush();
            }
        } else if (p.equals("/api/tunables")) {
            HttpUtil.sendJson(out, tunables.manifestJson());
        } else if (p.equals("/api/topics")) {
            HttpUtil.sendJson(out, Json.obj("topics", store.all(), "values", store.allValues()));
        } else if (p.equals("/api/logs/robot")) {
            sendRobotLog(out);
        } else if (p.equals("/api/logs/robot/full")) {
            sendRobotLogFull(out, "HEAD".equals(req.method));
        } else if (p.equals("/api/logs/list")) {
            sendLogList(out);
        } else if (req.path.startsWith(LOG_FILE_PREFIX)) {
            sendLogFile(out, req.path.substring(LOG_FILE_PREFIX.length()), "HEAD".equals(req.method));
        } else if (p.equals("/api/layout")) {
            sendLayout(out);
        } else if (p.equals("/ws")) {
            HttpUtil.sendText(out, 426, "Connect with a WebSocket client");
        } else {
            HttpUtil.sendText(out, 404, "Not found: " + req.path);
        }
    }

    private String rootPage() {
        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset=\"utf-8\"><title>Kinetic</title>");
        sb.append("<style>body{font-family:sans-serif;margin:2em;max-width:40em}code{background:#eee;padding:2px 4px}"
                + "</style></head><body>");
        sb.append("<h1>Kinetic is running</h1>");
        sb.append("<p>Robot: <b>").append(HttpUtil.htmlEscape(robotName)).append("</b>. Server kinetic-robot/")
                .append(VERSION).append(", protocol ").append(PROTOCOL_VERSION).append(".</p>");
        sb.append("<p>Open the Kinetic desktop app and connect to this robot (port ").append(port)
                .append("). WebSocket endpoint: <code>/ws</code>.</p><ul>");
        String[] links = {"/api/info", "/api/build", "/api/topics", "/api/tunables", "/api/logs/robot",
                "/api/logs/robot/full", "/api/logs/list", "/api/layout", "/api/autos", "/api/source.zip"};
        for (String l : links) sb.append("<li><a href=\"").append(l).append("\">").append(l).append("</a></li>");
        for (Map<String, Object> c : cameras) {
            String u = String.valueOf(c.get("url"));
            sb.append("<li><a href=\"").append(HttpUtil.htmlEscape(u)).append("\">Camera: ")
                    .append(HttpUtil.htmlEscape(String.valueOf(c.get("name")))).append("</a></li>");
        }
        sb.append("</ul></body></html>");
        return sb.toString();
    }

    // ------------------------------------------------------------------------------------------------ log files
    // Read only (GET and HEAD, like every route but the Auto Builder's files): the full RC log, a list of the RC logs and
    // the FTC match logs, and one listed file. Only names from the list are served, never a path.

    /** Cap of /api/logs/robot/full and /api/logs/file: a larger file sends its last 32 MB, cut at a line start. */
    public static final long LOG_MAX_BYTES = 32L * 1024 * 1024;
    /** Prefix of the one-file route; the rest of the decoded path is a name from /api/logs/list. */
    static final String LOG_FILE_PREFIX = "/api/logs/file/";
    /** Name prefix of the RC log and its siblings (rotated or older copies) in the RC log's folder. */
    static final String RC_LOG_PREFIX = "robotControllerLog";

    private volatile File matchLogDir;
    /** The cap the log routes use (tests lower it). */
    volatile long logMaxBytes = LOG_MAX_BYTES;

    private void sendRobotLogFull(OutputStream out, boolean head) throws IOException {
        File f = robotLogFile;
        if (f == null || !f.isFile()) {
            HttpUtil.sendText(out, 404, "No robot log file" + (f == null ? "" : " at " + f));
            return;
        }
        HttpUtil.sendFile(out, f, logMaxBytes, true, head);
    }

    private void sendLogList(OutputStream out) throws IOException {
        List<Object> list = new ArrayList<Object>();
        for (File f : logFiles()) {
            list.add(Json.obj("name", f.getName(), "size", f.length(), "modified", f.lastModified()));
        }
        HttpUtil.sendJson(out, list);
    }

    private void sendLogFile(OutputStream out, String name, boolean head) throws IOException {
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

    private void sendRobotLog(OutputStream out) throws IOException {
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

    private void sendLayout(OutputStream out) throws IOException {
        File dir = storageDir;
        if (dir != null) {
            File f = new File(dir, LAYOUT_FILE);
            if (f.isFile()) {
                HttpUtil.send(out, 200, "application/json; charset=utf-8",
                        Tunables.readFile(f).getBytes(WsCodec.UTF8));
                return;
            }
        }
        AssetProvider a = assets;
        byte[] b = null;
        try {
            b = a == null ? null : a.read("kinetic/layout.json");
        } catch (Throwable ignored) {
        }
        if (b != null) {
            HttpUtil.send(out, 200, "application/json; charset=utf-8", b);
        } else {
            HttpUtil.sendText(out, 404, "No dashboard layout is stored on this robot");
        }
    }

    // ------------------------------------------------------------------------------------------------ client commands

    @SuppressWarnings("unchecked")
    void onClientMessage(WsClient c, String text) {
        Map<String, Object> m;
        try {
            m = Json.parseObject(text);
        } catch (Exception e) {
            logInternal("warn", "Bad message from " + c.remote + ": " + e.getMessage());
            return;
        }
        String t = Json.str(m, "t");
        Object req = m.get("req");
        try {
            if ("ping".equals(t)) {
                Object id = m.get("id");
                sendTo(c, Json.write(Json.obj("t", "pong", "id", id == null ? 0 : id, "ts", round3(now()))));
            } else if ("sync".equals(t)) {
                outbox.add(new Out(c, null, false, 2));
                reply(c, req, null, null);
            } else if ("set".equals(t)) {
                handleSet(m);
                reply(c, req, null, null);
            } else if ("competition".equals(t)) {
                if (!Json.bool(m, "enabled", false)) {
                    throw new IllegalArgumentException("Competition mode can be turned off only on the robot: the Driver"
                            + " Station OpMode \"Kinetic Competition Mode\", or delete the flag file");
                }
                boolean written = competitionFlagFile != null && writeCompetitionFlagFileOnly();
                appWroteFlagFile = written;
                logInternal("info", "Dashboard: competition mode on" + (written ? " (flag file " + competitionFlagFile + ")" : ""));
                reply(c, req, null, null);
                setCompetitionVote(VOTE_APP, true);
            } else if ("tune".equals(t)) {
                requireLiveTuning();
                String id = Json.str(m, "id");
                if (id == null) throw new IllegalArgumentException("tune needs an id");
                tunables.set(id, m.get("value"));
                reply(c, req, null, tunables.fieldJson(id));
            } else if ("tuneSave".equals(t)) {
                requireLiveTuning();
                List<String> ids = stringList(m.get("ids"));
                List<String> done = tunables.save(ids);
                if (!done.isEmpty()) logInternal("info", "Saved tuned values: " + joinList(done));
                reply(c, req, null, Json.obj("ids", done));
            } else if ("tuneRevert".equals(t)) {
                requireLiveTuning();
                List<String> ids = stringList(m.get("ids"));
                List<String> done = tunables.revert(ids);
                if (!done.isEmpty()) logInternal("info", "Reverted tuned values: " + joinList(done));
                reply(c, req, null, Json.obj("ids", done));
            } else if ("opmode".equals(t)) {
                reply(c, req, null, handleOpMode(m));
            } else if ("gamepad".equals(t)) {
                handleGamepad(m);
                reply(c, req, null, null);
            } else if ("hwMonitor".equals(t)) {
                handleHwMonitor(c, m);
                reply(c, req, null, null);
            } else if ("gamepadMonitor".equals(t)) {
                handleGamepadMonitor(c, m, monoMs());
                reply(c, req, null, null);
            } else if ("hwSet".equals(t)) {
                String msg = handleHwSet(m);
                reply(c, req, null, msg == null ? null : Json.obj("msg", msg));
            } else if ("layoutPut".equals(t)) {
                handleLayoutPut(m);
                reply(c, req, null, null);
            } else if (TEST_COMMANDS.contains(t)) {
                Object data = handleTest(c, t, m);
                reply(c, req, null, data);
            } else if ("simFault".equals(t) || "simDrag".equals(t)) {
                reply(c, req, null, handleSim(t, m));
            } else if ("serverConfig".equals(t)) {
                File f = handleServerConfig(m);
                reply(c, req, null, Json.obj("restartNeeded", true, "file", f.getAbsolutePath()));
            } else {
                throw new IllegalArgumentException("Unknown command '" + t + "'");
            }
        } catch (Throwable e) {
            String err = e.getMessage() != null ? e.getMessage() : e.toString();
            if (req != null) reply(c, req, err, null);
            else logInternal("warn", "Command '" + t + "' failed: " + err);
        }
    }

    private void reply(WsClient c, Object req, String error, Object data) {
        if (req == null) return;
        Map<String, Object> r = Json.obj("t", "result", "re", req, "ok", error == null);
        if (error != null) r.put("error", error);
        if (data != null) r.put("data", data);
        sendTo(c, Json.write(r));
    }

    @SuppressWarnings("unchecked")
    private static List<String> stringList(Object o) {
        if (!(o instanceof List)) return null;
        List<String> out = new ArrayList<String>();
        for (Object x : (List<Object>) o) out.add(String.valueOf(x));
        return out;
    }

    @SuppressWarnings("unchecked")
    private void handleSet(Map<String, Object> m) {
        String name = Json.str(m, "name");
        if (name == null) throw new IllegalArgumentException("set needs a topic name");
        Topic t = store.get(name);
        if (t == null) throw new IllegalArgumentException("Unknown topic '" + name + "'");
        if (!t.writable) throw new IllegalArgumentException("Topic '" + name + "' is read-only");
        if (off) throw new IllegalStateException("Kinetic competition mode is on");
        requireLiveTuning();
        Object v = m.get("value");
        Object conv;
        String type = t.type;
        if (Topic.DOUBLE.equals(type)) {
            if (!(v instanceof Number)) throw new IllegalArgumentException(name + " needs a number");
            double d = ((Number) v).doubleValue();
            Map<String, Object> meta = t.meta;
            if (meta != null && "number".equals(t.kind)) {
                Object lo = meta.get("min"), hi = meta.get("max");
                double min = lo instanceof Number ? ((Number) lo).doubleValue() : Double.NEGATIVE_INFINITY;
                double max = hi instanceof Number ? ((Number) hi).doubleValue() : Double.POSITIVE_INFINITY;
                if (d < min || d > max) {
                    String rule = Tunables.ruleText(lo instanceof Number, min, hi instanceof Number, max);
                    throw new IllegalArgumentException(name + " must be " + rule + ", not " + Tunables.fmt(d));
                }
            }
            conv = d;
        } else if (Topic.BOOLEAN.equals(type)) {
            if (!(v instanceof Boolean)) throw new IllegalArgumentException(name + " needs true or false");
            conv = v;
        } else if (Topic.STRING.equals(type)) {
            if (v == null) throw new IllegalArgumentException(name + " needs a string");
            conv = String.valueOf(v);
            Map<String, Object> meta = t.meta;
            Object opts = meta == null ? null : meta.get("options");
            if ("chooser".equals(t.kind) && opts instanceof String[]) {
                boolean found = false;
                for (String s : (String[]) opts) if (s.equals(conv)) found = true;
                if (!found) throw new IllegalArgumentException("'" + conv + "' is not an option of " + name);
            }
        } else if (Topic.DOUBLE_ARR.equals(type)) {
            if (!(v instanceof List)) throw new IllegalArgumentException(name + " needs an array of numbers");
            List<Object> l = (List<Object>) v;
            double[] a = new double[l.size()];
            for (int i = 0; i < a.length; i++) {
                if (!(l.get(i) instanceof Number)) throw new IllegalArgumentException(name + " needs numbers");
                a[i] = ((Number) l.get(i)).doubleValue();
            }
            conv = a;
        } else if (Topic.STRING_ARR.equals(type)) {
            if (!(v instanceof List)) throw new IllegalArgumentException(name + " needs an array of strings");
            List<Object> l = (List<Object>) v;
            String[] a = new String[l.size()];
            for (int i = 0; i < a.length; i++) a[i] = String.valueOf(l.get(i));
            conv = a;
        } else if (Topic.BOOLEAN_ARR.equals(type)) {
            if (!(v instanceof List)) throw new IllegalArgumentException(name + " needs an array of booleans");
            List<Object> l = (List<Object>) v;
            boolean[] a = new boolean[l.size()];
            for (int i = 0; i < a.length; i++) a[i] = Boolean.TRUE.equals(l.get(i));
            conv = a;
        } else {
            conv = new Json.Raw(Json.write(v));
        }
        synchronized (t) {
            t.lastSetByDashboardSeq++;
            store.setValue(t, conv, now());
        }
    }

    /** The answer's data: null, or {@code otherRun} for an automatic STOP that was ignored. */
    @SuppressWarnings("unchecked")
    private Map<String, Object> handleOpMode(Map<String, Object> m) throws Exception {
        OpModeControl ctl = opModeControl;
        if (ctl == null) throw new IllegalStateException("OpMode control is not available on this robot");
        String action = Json.str(m, "action");
        if ("init".equals(action)) {
            String name = Json.str(m, "name");
            if (name == null || name.isEmpty()) throw new IllegalArgumentException("init needs an OpMode name");
            List<OpModeInfo> list = opModes;
            if (!list.isEmpty()) {
                boolean found = false;
                for (OpModeInfo i : list) if (i.name.equals(name)) found = true;
                if (!found) throw new IllegalArgumentException("Unknown OpMode '" + name + "'");
            }
            refuseLate("INIT", m);
            logInternal("info", "Dashboard: INIT " + name);
            requestedInit = name;
            try {
                ctl.init(name);
            } catch (Exception e) {
                requestedInit = null;
                throw e;
            }
        } else if ("start".equals(action)) {
            if (!"INIT".equals(opState)) throw new IllegalStateException("No OpMode is in INIT; press INIT first");
            String name = Json.str(m, "name"); // the app's Drive Station sends it; no name starts what is in INIT
            String inInit = opName;
            if (name != null && !name.isEmpty() && !name.equals(inInit)) {
                throw new IllegalStateException(inInit + " is in INIT, not " + name + ". Press INIT again.");
            }
            refuseLate("START", m);
            logInternal("info", "Dashboard: START " + inInit);
            ctl.start();
        } else if ("stop".equals(action)) {
            Object run = m.get("run");
            String other = run instanceof Map ? otherRun((Map<String, Object>) run) : null;
            if (other != null) {
                logInternal("info", "Dashboard: automatic STOP ignored: it was for another run, and " + other + " is active");
                return Json.obj("otherRun", other);
            }
            logInternal("info", "Dashboard: STOP " + (opName == null ? "" : opName));
            ctl.stop();
            requestedInit = null;
        } else {
            throw new IllegalArgumentException("Unknown OpMode action '" + action + "'");
        }
        return null;
    }

    /**
     * Refuses an INIT or START that waited in a paused connection: nobody expects the robot to move any more. {@code
     * sentTs} is this clock ({@link #now()}) as the app knew it when it sent the command. The app's guess can only be
     * behind by the network's delay, so a clock that restarted, or no time at all, never makes a command late.
     */
    private static void refuseLate(String what, Map<String, Object> m) {
        Double sentTs = Json.num(m, "sentTs");
        double late = sentTs == null ? 0 : now() - sentTs;
        if (!(late > LATE_MS)) return;
        throw new IllegalStateException(String.format(Locale.US,
                "%s arrived %.1f s late, so the robot ignored it. Press INIT again.", what, late / 1000));
    }

    /**
     * The OpMode in INIT or running when it is certainly not the run that an automatic STOP is for ({@code name}, and
     * {@code ts}, the opmodeState.ts the app last saw, when it knows one), else null: in doubt, STOP stops.
     */
    private String otherRun(Map<String, Object> run) {
        String name = Json.str(run, "name");
        String current = opName;
        if (name == null || name.isEmpty() || current == null || "STOPPED".equals(opState)) return null;
        if (name.equals(requestedInit)) return null; // its INIT is about to take the place of the current one
        if (!name.equals(current)) return current;
        Double ts = Json.num(run, "ts");
        return ts != null && ts < round3(opRunTs) ? current : null;
    }

    @SuppressWarnings("unchecked")
    private void handleGamepad(Map<String, Object> m) {
        if (gamepadSink == null) throw new IllegalStateException("Gamepad injection is not available on this robot");
        Double slotD = Json.num(m, "slot");
        int slot = slotD == null ? 0 : slotD.intValue();
        if (slot != 1 && slot != 2) throw new IllegalArgumentException("Gamepad slot must be 1 or 2");
        boolean enabled = Json.bool(m, "enabled", false);
        Slot s = slots[slot - 1];
        boolean changed;
        synchronized (s) {
            changed = s.enabled != enabled;
            if (enabled) {
                Object st = m.get("state");
                s.state = GamepadState.fromJson(st instanceof Map ? (Map<String, Object>) st : null);
                s.lastMs = monoMs();
                s.enabled = true;
                s.zeroPending = false;
            } else if (s.enabled) {
                s.enabled = false;
                s.zeroPending = true;
            }
        }
        if (changed) {
            broadcast(gamepadStatusJson(), false);
            logInternal("info", "Virtual gamepad " + slot + (enabled ? " enabled" : " disabled"));
        }
    }

    /** See {@link com.kinetic.Kinetic#laptopGamepadActive}. A few volatile reads. */
    public boolean laptopGamepadActive(int slot) {
        if (off || !running || slot < 1 || slot > slots.length) return false;
        Slot s = slots[slot - 1];
        return s.enabled && monoMs() - s.lastMs <= GAMEPAD_TIMEOUT_MS;
    }

    private void gamepadLoop(int gen) {
        try {
            while (running && gen == generation) {
                for (Slot s : slots) {
                    boolean timedOut = false;
                    synchronized (s.applyLock) {
                        GamepadState apply = null;
                        boolean zero;
                        synchronized (s) {
                            if (s.enabled) {
                                if (monoMs() - s.lastMs > GAMEPAD_TIMEOUT_MS) {
                                    s.enabled = false;
                                    s.zeroPending = true;
                                    timedOut = true;
                                } else {
                                    apply = s.state;
                                }
                            }
                            zero = s.zeroPending;
                        }
                        GamepadSink sink = gamepadSink;
                        if (zero) {
                            zeroSlot(s); // refused: still pending, so the next cycle tries again
                        } else if (sink != null && apply != null) {
                            try {
                                sink.apply(s.n, apply);
                            } catch (Throwable t) {
                                // OpMode changing; try again next cycle
                            }
                        }
                    }
                    if (timedOut) {
                        broadcast(gamepadStatusJson(), false);
                        logInternal("warn", "Virtual gamepad " + s.n + " stopped: no update for 500 ms");
                    }
                }
                try {
                    gamepadMonitorTick(monoMs());
                } catch (Throwable t) {
                    monitorFail("gamepadMonitor", t);
                }
                try {
                    Thread.sleep(20);
                } catch (InterruptedException e) {
                    break;
                }
            }
        } finally {
            releaseGamepads(gen);
        }
    }

    /** Zeroes one slot in the OpMode; false (and still pending) when that failed. The caller holds the slot's applyLock. */
    private boolean zeroSlot(Slot s) {
        GamepadSink sink = gamepadSink;
        if (sink == null) return false;
        try {
            sink.apply(s.n, null);
        } catch (Throwable t) {
            return false; // OpMode changing
        }
        synchronized (s) {
            s.zeroPending = false;
        }
        return true;
    }

    /**
     * The server stopped (competition mode, or the robot app closing) while a laptop gamepad was on: zeroes it, so the
     * OpMode does not keep the last stick position. Runs on the gamepad thread, after its last apply. An OpMode that is
     * just changing can refuse, so it tries for about {@link #RELEASE_TRIES} * 20 ms. When the server is already running
     * again, the slot stays pending and the new gamepad thread zeroes it.
     */
    private void releaseGamepads(int gen) {
        List<Slot> held = new ArrayList<Slot>(2);
        for (Slot s : slots) {
            synchronized (s) {
                if (!s.enabled && !s.zeroPending) continue;
                s.enabled = false;
                s.zeroPending = true;
            }
            held.add(s);
        }
        // both slots on every try: one that refuses never delays the other
        for (int i = 0; i < RELEASE_TRIES && !held.isEmpty(); i++) {
            for (Slot s : new ArrayList<Slot>(held)) {
                boolean released;
                synchronized (s.applyLock) {
                    if (running && gen != generation) return; // the new gamepad thread zeroes what is pending
                    released = zeroSlot(s);
                }
                if (!released) continue;
                held.remove(s);
                logInternal("info", "Virtual gamepad " + s.n + " released: the Kinetic server stopped");
            }
            if (held.isEmpty()) return;
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                // keep trying: the robot may still be moving
            }
        }
        for (Slot s : held) {
            logInternal("warn", "Virtual gamepad " + s.n + " could not be released after the Kinetic server stopped."
                    + " If the robot is still moving, press STOP on the Driver Station.");
        }
    }

    /** Convenience for platforms: stops the gamepad injection of both slots (zeroes them once). */
    public void stopGamepads() {
        for (Slot s : slots) {
            synchronized (s) {
                if (s.enabled) {
                    s.enabled = false;
                    s.zeroPending = true;
                }
            }
        }
        broadcast(gamepadStatusJson(), false);
    }

    // ------------------------------------------------------------------------------------------------ gamepad monitor

    /**
     * The app's GamepadMonitorCmd: enabled:true starts or renews this client's request (a lease of
     * {@link #GAMEPAD_MONITOR_LEASE_MS}) at hz (5..50, default 25); enabled:false ends it (and never fails, so the app
     * can always stop it). The monitor runs while any client holds a live lease, at the highest rate asked for.
     */
    void handleGamepadMonitor(WsClient c, Map<String, Object> m, long nowMs) {
        boolean enabled = Json.bool(m, "enabled", false);
        if (enabled && gamepadSource == null) {
            throw new IllegalStateException("The gamepad monitor is not available on this robot");
        }
        Double hzD = Json.num(m, "hz");
        double hz = hzD == null || Double.isNaN(hzD) ? GAMEPAD_MONITOR_DEFAULT_HZ
                : Math.max(GAMEPAD_MONITOR_MIN_HZ, Math.min(GAMEPAD_MONITOR_MAX_HZ, hzD));
        synchronized (monitorLock) {
            if (enabled) {
                monitorLeases.put(c, new double[]{hz, nowMs});
            } else {
                monitorLeases.remove(c);
            }
        }
    }

    /** True while some client held a live gamepad monitor lease at the last tick (tests and diagnostics). */
    boolean isGamepadMonitorOn() {
        synchronized (monitorLock) {
            return monitorOn;
        }
    }

    /**
     * One 20 ms tick of the gamepad thread: drops lapsed and closed leases, then every round(50 / hz) ticks samples both
     * slots, unless competition mode is on or no dashboard is connected. Each slot is sampled into a reused scratch buffer
     * and published (as a copy: the store keeps the reference it gets) only when it changed, or again after
     * {@link #GAMEPAD_MONITOR_KEEPALIVE_MS} so the app can tell an idle controller from a silent robot. The type topic is
     * written only when it changes. A failure in one slot never stops the other.
     */
    void gamepadMonitorTick(long nowMs) {
        double hz = 0;
        boolean wasOn, lapsed = false;
        synchronized (monitorLock) {
            if (monitorLeases.isEmpty() && !monitorOn) return; // the usual case: no iterator every 20 ms all match long
            Iterator<Map.Entry<WsClient, double[]>> it = monitorLeases.entrySet().iterator();
            while (it.hasNext()) {
                Map.Entry<WsClient, double[]> e = it.next();
                if (e.getKey().isClosed()) {
                    it.remove();
                } else if (nowMs - (long) e.getValue()[1] > GAMEPAD_MONITOR_LEASE_MS) {
                    it.remove();
                    lapsed = true;
                } else {
                    hz = Math.max(hz, e.getValue()[0]);
                }
            }
            wasOn = monitorOn;
            monitorOn = hz > 0;
        }
        if (hz <= 0) {
            if (wasOn) {
                // a lapse (the app went away without turning it off) stays at info; a page closing it is debug
                if (lapsed) logInternal("info", "Gamepad monitor off: the app stopped renewing it");
                else logInternal("debug", "Gamepad monitor off");
            }
            return;
        }
        if (!wasOn) {
            logInternal("debug", "Gamepad monitor on at " + Math.round(hz) + " Hz");
            monitorTicks = 0;
            padHasLast[0] = false;
            padHasLast[1] = false;
        }
        long every = Math.max(1, Math.round(50 / hz));
        long tick = monitorTicks++;
        if (tick % every != 0) return;
        GamepadSource src = gamepadSource;
        if (src == null || off || !isDashboardConnected()) return;
        for (int i = 0; i < 2; i++) {
            try {
                samplePad(src, i, nowMs);
            } catch (Throwable t) {
                monitorFail("gamepadMonitor(slot " + (i + 1) + ")", t);
            }
        }
    }

    private void samplePad(GamepadSource src, int i, long nowMs) {
        int slot = i + 1;
        double[] scratch = padScratch[i];
        GamepadSnapshot.clear(scratch);
        String type = src.sample(slot, scratch);
        if (type == null) return; // no data for this slot
        scratch[GamepadSnapshot.VERSION_INDEX] = GamepadSnapshot.VERSION;
        boolean injected;
        Slot s = slots[i];
        synchronized (s) {
            injected = s.enabled;
        }
        GamepadSnapshot.setFlag(scratch, GamepadSnapshot.FLAG_INJECTED, injected);

        String name = GamepadSnapshot.topic(slot);
        Topic t = padTopics[i];
        if (t == null || store.get(name) != t) {
            t = store.define(name, Topic.DOUBLE_ARR, null, false, Collections.unmodifiableMap(Json.obj(
                    "role", GamepadSnapshot.ROLE, "group", "gamepad" + slot)), null);
            padTopics[i] = t;
            padHasLast[i] = false;
        }
        if (!padHasLast[i]) {
            // the first sample after the monitor (re)starts always goes out, even when it equals the store's last value
            System.arraycopy(scratch, 0, padLast[i], 0, GamepadSnapshot.LENGTH);
            padHasLast[i] = true;
            padSentMs[i] = nowMs;
            synchronized (t) {
                t.value = null;
                store.setValue(t, scratch.clone(), now());
            }
        } else if (!Arrays.equals(scratch, padLast[i])) {
            System.arraycopy(scratch, 0, padLast[i], 0, GamepadSnapshot.LENGTH);
            padSentMs[i] = nowMs;
            store.setValue(t, scratch.clone(), now());
        } else if (nowMs - padSentMs[i] >= GAMEPAD_MONITOR_KEEPALIVE_MS) {
            padSentMs[i] = nowMs;
            synchronized (t) {
                t.value = null; // an equal value is otherwise skipped; sent again so the app sees the robot is live
                store.setValue(t, scratch.clone(), now());
            }
        }

        String typeName = GamepadSnapshot.typeTopic(slot);
        Topic tt = padTypeTopics[i];
        if (tt == null || store.get(typeName) != tt) {
            tt = store.define(typeName, Topic.STRING, null, false, Collections.unmodifiableMap(Json.obj(
                    "role", GamepadSnapshot.TYPE_ROLE, "group", "gamepad" + slot)), null);
            padTypeTopics[i] = tt;
            padType[i] = null;
        }
        if (!type.equals(padType[i])) {
            padType[i] = type;
            store.setValue(tt, type, now());
        }
    }

    /** Logs a gamepad monitor failure: the first one per key, then at most one "(repeated N times)" line every 10 s. */
    private void monitorFail(String key, Throwable t) {
        try {
            long now = monoMs();
            long[] st = monitorFails.get(key);
            if (st == null) {
                monitorFails.put(key, new long[]{0, now});
                logInternal("error", key + " failed: " + t);
                return;
            }
            long repeated = -1;
            synchronized (st) {
                st[0]++;
                if (now - st[1] >= 10000) {
                    repeated = st[0];
                    st[0] = 0;
                    st[1] = now;
                }
            }
            if (repeated > 0) logInternal("error", key + " failed again (repeated " + repeated + " times): " + t);
        } catch (Throwable ignored) {
            // never stop the gamepad thread
        }
    }

    /** Hub passes run at most this often (Hz); see {@link #hubEvery(double)}. */
    static final double HUB_MAX_HZ = 2;
    /** Every this-many hub passes is a slow one (5 V rail, bus currents, temperature, status flags). */
    static final int HUB_SLOW_EVERY = 4;
    private static final Map<String, Object> MS_META = Collections.unmodifiableMap(Json.obj("units", "ms"));
    private static final Map<String, Object> MB_META = Collections.unmodifiableMap(Json.obj("units", "MB"));
    private static final Map<String, Object> HZ_META = Collections.unmodifiableMap(Json.obj("units", "Hz"));
    static final String LOOP_MS = "Robot/LoopMs";
    /** How long the core leaves Robot/LoopMs to robot code after it saw robot code write it (as LoopTimer's code hold). */
    static final long LOOP_MS_CODE_HOLD_NANOS = LoopTimer.CODE_HOLD_NANOS;
    private static final Map<String, Object> LOOP_MS_META = Collections.unmodifiableMap(Json.obj(
            "role", com.kinetic.KineticRoles.LOOP_TIME, "units", "ms"));
    private static final Map<String, Object> HUB_WARNINGS_META = Collections.unmodifiableMap(Json.obj(
            "role", com.kinetic.KineticRoles.HUB_WARNINGS));

    void handleHwMonitor(Map<String, Object> m) {
        handleHwMonitor(null, m);
    }

    /**
     * The app's HwMonitorCmd: sets or ends this client's request (c may be null in tests). The monitor runs while any
     * client asks for it: "all" beats "hubs", and the highest rate wins. A request ends with its client's connection.
     */
    void handleHwMonitor(WsClient c, Map<String, Object> m) {
        HardwareMonitor mon = hardwareMonitor;
        if (mon == null) throw new IllegalStateException("The hardware monitor is not available");
        boolean en = Json.bool(m, "enabled", false);
        Double hz = Json.num(m, "hz");
        Object sc = m.get("scope");
        boolean hubsOnly;
        if (sc == null || "all".equals(sc)) {
            hubsOnly = false;
        } else if ("hubs".equals(sc)) {
            hubsOnly = true;
        } else {
            throw new IllegalArgumentException("hwMonitor scope must be \"all\" or \"hubs\", not \"" + sc + "\"");
        }
        if (hubsOnly && en && !(mon instanceof HubMonitor)) {
            throw new IllegalStateException("This robot cannot read its hubs (hwMonitor scope \"hubs\")");
        }
        synchronized (monitorLock) {
            if (!en) {
                hwRequests.remove(c);
            } else if (c == null || !c.isClosed()) { // a closed client's onClientClosed may have run already
                double[] had = hwRequests.get(c);
                double rate = hz != null ? Math.max(1, Math.min(20, hz)) : had != null ? had[0] : HW_DEFAULT_HZ;
                hwRequests.put(c, new double[]{rate, hubsOnly ? 1 : 0});
            }
            mergeHwRequests();
        }
    }

    /** Sets what the monitor does from every client's request. The caller holds monitorLock. */
    private void mergeHwRequests() {
        HardwareMonitor mon = hardwareMonitor;
        boolean en = !hwRequests.isEmpty();
        boolean hubsOnly = en; // the scope never outlives the monitor
        double hz = 0;
        for (double[] r : hwRequests.values()) {
            hz = Math.max(hz, r[0]);
            if (r[1] == 0) hubsOnly = false;
        }
        if (en) hwHz = hz;
        if (en != hwEnabled || hubsOnly != hwHubsOnly) {
            String what;
            if (!en) what = "off";
            else if (hubsOnly) what = "on at " + hwHz + " Hz: the hubs only (at most " + (int) HUB_MAX_HZ + " Hz)";
            else if (mon instanceof HubMonitor) what = "on at " + hwHz + " Hz: all devices, and the hubs at most "
                    + (int) HUB_MAX_HZ + " Hz";
            else what = "on at " + hwHz + " Hz: all devices";
            logInternal("debug", "Hardware monitor " + what);
        }
        hwHubsOnly = hubsOnly;
        hwEnabled = en;
    }

    /** The hardware monitor's merged rate, or 0 while no client asks for it (tests). */
    double hwMonitorHz() {
        return hwEnabled ? hwHz : 0;
    }

    /** True while the app's hardware monitor asked for the hubs only (tests). */
    boolean hwHubsOnly() {
        return hwHubsOnly;
    }

    /** The hub pass runs on every n-th monitor tick: ceil(hz / 2), so hubs are read at most twice a second. */
    static long hubEvery(double hz) {
        long n = (long) Math.ceil(hz / HUB_MAX_HZ);
        return n < 1 ? 1 : n;
    }

    private void hwMonitorLoop(int gen) {
        long tick = 0;
        while (running && gen == generation) {
            long sleep = 200;
            if (hwEnabled && clientCount() > 0) {
                double hz = hwHz;
                try {
                    monitorPass(tick, System.nanoTime());
                } catch (Throwable t) {
                    // per-device errors are handled by the monitor; ignore the rest
                }
                tick++;
                sleep = (long) (1000 / hz);
            } else {
                tick = 0; // the next start reads the hubs (slow readings included) on its first pass
            }
            try {
                Thread.sleep(sleep);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    /**
     * One hardware monitor tick ({@code tick} counts from 0 since the monitor started): the per-device sample unless the
     * scope is "hubs" (motor current only at 5 Hz or slower), and on every {@link #hubEvery}-th tick the hub pass, slow on
     * every 4th hub pass. The pass is timed and {@code Kinetic/MonitorMs} (the mean pass, ms) published at most once a
     * second; {@code nowNanos} is the tick's System.nanoTime, used for that rate limit only.
     */
    void monitorPass(long tick, long nowNanos) {
        HardwareMonitor mon = hardwareMonitor;
        if (mon == null || off) return; // competition mode: no hub or device read while the server winds down
        double hz = hwHz;
        long t0 = System.nanoTime();
        if (!hwHubsOnly) {
            try {
                mon.sample(this, hz <= 5);
            } catch (Throwable t) {
                // per-device errors are handled by the monitor
            }
        }
        if (mon instanceof HubMonitor) {
            long every = hubEvery(hz);
            if (tick % every == 0) {
                boolean slow = (tick / every) % HUB_SLOW_EVERY == 0;
                try {
                    ((HubMonitor) mon).sampleHubs(this, slow);
                } catch (Throwable t) {
                    // per-hub errors are handled by the monitor
                }
            }
        }
        long dt = System.nanoTime() - t0;
        monitorMsSumNanos += dt;
        monitorMsPasses++;
        if (monitorMsStarted && nowNanos - monitorMsSince < 1000000000L) return;
        double ms = monitorMsSumNanos / (double) monitorMsPasses / 1e6;
        monitorMsStarted = true;
        monitorMsSince = nowNanos;
        monitorMsSumNanos = 0;
        monitorMsPasses = 0;
        putMeta("Kinetic/MonitorMs", Topic.DOUBLE, null, round3(ms), MS_META);
    }

    /**
     * A hardware reading with meta (units, group): the hub monitor's {@code HW/<hub>/<prop>} topics. type is
     * {@link Topic#DOUBLE}, {@link Topic#BOOLEAN}, or {@link Topic#STRING}; meta may be null. The topic is (re)declared
     * only when it is new or its type or meta changed.
     */
    public void putHardware(String name, String type, Object value, Map<String, Object> meta) {
        if (name == null || type == null || value == null) return;
        putMeta(name, type, "hardware", value, meta);
    }

    private void putMeta(String name, String type, String kind, Object value, Map<String, Object> meta) {
        Topic t = store.get(name);
        if (t == null || !type.equals(t.type) || (meta != null && !TopicStore.metaEquals(meta, t.meta))) {
            t = store.define(name, type, t == null ? kind : null, false, meta, null);
        }
        if (value instanceof Double) store.setDouble(t, ((Double) value).doubleValue(), now());
        else store.setValue(t, value, now());
    }

    // ------------------------------------------------------------------------------------------------ diagnostics

    /**
     * True when the 1 Hz diagnostics poll (hub warnings, heap) may run: the server runs, competition mode is off, and at
     * least one app is connected. The FTC glue checks it before it reads the hubs, so nothing is read otherwise.
     */
    public boolean diagPollAllowed() {
        return running && !off && clientCount() > 0;
    }

    /**
     * {@code Robot/HubWarnings} (string[], role hubWarnings): the SDK's hub warnings, de-duplicated, in order. A null list
     * means the read failed (unknown) and publishes nothing. A no-op unless {@link #diagPollAllowed()}.
     */
    public void publishHubWarnings(List<String> warnings) {
        if (warnings == null || !diagPollAllowed()) return;
        try {
            List<String> out = new ArrayList<String>(warnings.size());
            for (String w : warnings) {
                if (w != null && !out.contains(w)) out.add(w);
            }
            putMeta("Robot/HubWarnings", Topic.STRING_ARR, null, out.toArray(new String[0]), HUB_WARNINGS_META);
        } catch (Throwable t) {
            // never throw into the caller's thread
        }
    }

    /**
     * {@code Robot/HeapUsedMB} (total minus free) and {@code Robot/HeapMaxMB} of the robot's JVM (plain Java, no hub
     * command). A no-op unless {@link #diagPollAllowed()}.
     */
    public void publishHeap() {
        if (!diagPollAllowed()) return;
        try {
            Runtime rt = Runtime.getRuntime();
            double mb = 1024.0 * 1024.0;
            putMeta("Robot/HeapUsedMB", Topic.DOUBLE, null,
                    Math.round((rt.totalMemory() - rt.freeMemory()) / mb * 10) / 10.0, MB_META);
            long max = rt.maxMemory();
            if (max > 0 && max != Long.MAX_VALUE) {
                putMeta("Robot/HeapMaxMB", Topic.DOUBLE, null, Math.round(max / mb * 10) / 10.0, MB_META);
            }
        } catch (Throwable t) {
            // never throw into the caller's thread
        }
    }

    /**
     * One OpMode loop at {@code nowNanos} (System.nanoTime) from a {@link LoopTimer} source: Kinetic.loop() or the
     * telemetry wrapper's update(). Once a second, while an OpMode is in INIT or running, publishes {@code Robot/LoopMs}
     * (mean, role loopTime), {@code Robot/LoopMsP95}, {@code Robot/LoopMsMax}, and {@code Robot/LoopHz}. A no-op in
     * competition mode and while the server is stopped. Never throws; allocates only when it publishes.
     *
     * <p>One writer per topic: while robot code puts {@code Robot/LoopMs} itself (an older guide's snippet,
     * {@code Kinetic.topic("Robot/LoopMs").role(KineticRoles.LOOP_TIME).put(ms)}), the core leaves that topic and its role
     * alone, and takes it back {@link #LOOP_MS_CODE_HOLD_NANOS} after robot code stopped (see {@link CodeWriterWatch}).
     * The other three topics are always the core's.
     */
    public void loopTick(long nowNanos, int source) {
        if (off || !running) return;
        try {
            String st = opState;
            if (!"RUNNING".equals(st) && !"INIT".equals(st)) return;
            double mean, p95, max, hz;
            synchronized (loopTimer) {
                if (!loopTimer.tick(nowNanos, source) || !loopTimer.due(nowNanos)) return;
                mean = loopTimer.meanMs();
                p95 = loopTimer.p95Ms();
                max = loopTimer.maxMs();
                hz = loopTimer.hz();
                loopTimer.nextWindow(nowNanos);
                if (!loopMsWatch.codeHolds(store.get(LOOP_MS), nowNanos)) {
                    putMeta(LOOP_MS, Topic.DOUBLE, null, round3(mean), LOOP_MS_META);
                    loopMsWatch.ownWrite(store.get(LOOP_MS));
                }
            }
            putMeta("Robot/LoopMsP95", Topic.DOUBLE, null, round3(p95), MS_META);
            putMeta("Robot/LoopMsMax", Topic.DOUBLE, null, round3(max), MS_META);
            putMeta("Robot/LoopHz", Topic.DOUBLE, null, Math.round(hz * 10) / 10.0, HZ_META);
        } catch (Throwable t) {
            // never throw into robot code
        }
    }

    private void resetLoopTimer() {
        synchronized (loopTimer) {
            loopTimer.reset();
            loopMsWatch.reset(store.get(LOOP_MS));
        }
    }

    /**
     * The app's hwSet command, passed to the Device Tester's {@link HwSetHandler} (which validates the device and the
     * value and queues it for its OpMode thread). Checked here: competition mode (no device command ever, R704), the
     * tester OpMode in INIT or running, a prop, a device name (not for {@code stop}, {@code clearFault}, or
     * {@code currentLimit}), and a value (not for {@code stop} or {@code clearFault}).
     */
    private String handleHwSet(Map<String, Object> m) throws Exception {
        if (off) {
            throw new IllegalStateException("Competition mode is on: device commands never run during competition"
                    + " (R704)");
        }
        HwSetHandler h = hwSetHandler;
        boolean active = DEVICE_TESTER_OPMODE.equals(opName) && ("INIT".equals(opState) || "RUNNING".equals(opState));
        if (!active || h == null) {
            throw new IllegalStateException("Device commands are accepted only while the \"" + DEVICE_TESTER_OPMODE
                    + "\" OpMode is in INIT or running; select it on the Driver Station or in Kinetic first");
        }
        String name = Json.str(m, "name");
        String prop = Json.str(m, "prop");
        if (prop == null || prop.isEmpty()) {
            throw new IllegalArgumentException("hwSet needs prop: power, position, velocity, stop, currentLimit,"
                    + " clearFault, signCheck, pairNudge, servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch,"
                    + " or snapshot");
        }
        boolean stop = "stop".equals(prop), clear = "clearFault".equals(prop);
        boolean noName = stop || clear || "currentLimit".equals(prop);
        if (!noName && (name == null || name.isEmpty())) {
            throw new IllegalArgumentException("hwSet needs a device name");
        }
        Double v = Json.num(m, "value");
        if (!stop && !clear && v == null) throw new IllegalArgumentException("hwSet " + prop + " needs a value");
        return h.handle(name, prop, v == null ? 0 : v);
    }

    /**
     * The app's serverConfig command: saves the port settings in server.json (used when the Robot Controller app next
     * starts). Refused while an OpMode runs. Returns the file.
     */
    File handleServerConfig(Map<String, Object> m) throws IOException {
        if ("RUNNING".equals(opState)) {
            throw new IllegalStateException("Stop the OpMode first; the port is saved only while no OpMode runs.");
        }
        File dir = storageDir;
        if (dir == null) throw new IOException("Kinetic has no storage folder");
        if (!m.containsKey("port") || !m.containsKey("fallbackPort") || !m.containsKey("nextFtc")) {
            throw new IllegalArgumentException("serverConfig needs port, fallbackPort, and nextFtc");
        }
        ServerConfig cfg = ServerConfig.parse(m);
        cfg.validate();
        File f = cfg.write(dir);
        serverConfigInfo = cfg;
        logInternal("info", "Dashboard: saved the server port settings (port " + cfg.port + ", fallback "
                + cfg.fallbackPort + ", NextFTC: " + cfg.nextFtc + ") in " + f.getAbsolutePath()
                + "; restart the Robot Controller app to use them");
        return f;
    }

    private void handleLayoutPut(Map<String, Object> m) throws IOException {
        File dir = storageDir;
        if (dir == null) throw new IOException("Kinetic has no storage folder");
        if (!m.containsKey("layout")) throw new IllegalArgumentException("layoutPut needs a layout");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create " + dir);
        File f = new File(dir, LAYOUT_FILE);
        File tmp = new File(dir, LAYOUT_FILE + ".tmp");
        FileOutputStream fo = new FileOutputStream(tmp);
        try {
            fo.write(Json.write(m.get("layout")).getBytes(WsCodec.UTF8));
        } finally {
            fo.close();
        }
        if (f.exists() && !f.delete()) throw new IOException("Cannot replace " + f);
        if (!tmp.renameTo(f)) throw new IOException("Cannot write " + f);
        logInternal("info", "Dashboard layout saved on the robot");
    }

    // ------------------------------------------------------------------------------------------------ tuning tests

    /** The test* commands (docs/protocol.md, "Tuning tests"). */
    static final Set<String> TEST_COMMANDS = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList("testStart",
            "testStop", "testHeartbeat", "testApply", "testRead", "testRebuild", "testAck", "testResend",
            "testClearFault")));

    /**
     * One test* command. testStop and testHeartbeat reach every registered handler and are never refused (nothing to
     * stop is not an error). The others are refused with a readable message in competition mode, with no handler for the
     * target kind, or while the handler's OpMode is not in INIT or running. testStart names its target kind; testApply,
     * testRead, testAck, and testResend go to the handler of the optional {@code targetKind}, else the kind of the last
     * test started, else the drive handler; testRebuild is for the drive handler only; testClearFault clears every
     * handler's latched fault.
     */
    Object handleTest(WsClient c, String t, Map<String, Object> m) throws Exception {
        if ("testStop".equals(t) || "testHeartbeat".equals(t)) {
            // every handler hears it, even when one of them throws
            Object data = null;
            Exception first = null;
            for (TestHandler h : testHandlers) {
                try {
                    Object d = h.handle(t, m);
                    if (d != null) data = d;
                } catch (Exception e) {
                    if (first == null) first = e;
                }
            }
            if (first != null) throw first;
            return data;
        }
        if (off) {
            throw new IllegalStateException("Kinetic competition mode is on: tests never run during competition (R704).");
        }
        if ("testStart".equals(t)) {
            Object tg = m.get("target");
            String kind = tg instanceof Map ? Json.str(castMap(tg), "kind") : null;
            if (!TestHandler.KIND_DRIVE.equals(kind) && !TestHandler.KIND_MECHANISM.equals(kind)) {
                throw new IllegalArgumentException("testStart needs target.kind \"drive\" or \"mechanism\".");
            }
            TestHandler h = activeTestHandler(kind);
            for (TestHandler other : testHandlers) {
                if (other != h && safeRunning(other)) {
                    throw new IllegalStateException("A " + safeKind(other) + " test is running: stop it before starting"
                            + " another.");
                }
            }
            // set before the handler starts the test (its first samples go to c); put back when it refuses, so a
            // refused start from another laptop never takes over a running test's samples or its disconnect stop
            WsClient prevClient = testClient;
            String prevKind = lastTestKind;
            testClient = c;
            lastTestKind = kind;
            try {
                return h.handle(t, m);
            } catch (Exception e) {
                testClient = prevClient;
                lastTestKind = prevKind;
                throw e;
            }
        }
        if ("testClearFault".equals(t)) {
            if (testHandlers.isEmpty()) activeTestHandler(lastTestKind != null ? lastTestKind : TestHandler.KIND_DRIVE);
            for (TestHandler h : testHandlers) h.handle(t, m);
            return null;
        }
        if ("testRebuild".equals(t)) {
            if (testHandler(TestHandler.KIND_DRIVE) == null && testHandler(TestHandler.KIND_MECHANISM) != null) {
                throw new IllegalStateException("testRebuild is for drive targets only: mechanism values take effect at"
                        + " once or at the next INIT.");
            }
            return activeTestHandler(TestHandler.KIND_DRIVE).handle(t, m);
        }
        String kind = Json.str(m, "targetKind");
        if (kind == null) kind = lastTestKind;
        if (kind == null || testHandler(kind) == null) {
            kind = testHandler(TestHandler.KIND_DRIVE) != null || testHandler(TestHandler.KIND_MECHANISM) == null
                    ? TestHandler.KIND_DRIVE : TestHandler.KIND_MECHANISM;
        }
        return activeTestHandler(kind).handle(t, m);
    }

    /** The handler for {@code kind}, or a readable refusal when there is none or its OpMode is not in INIT or running. */
    private TestHandler activeTestHandler(String kind) {
        TestHandler h = testHandler(kind);
        String opMode = TestHandler.KIND_MECHANISM.equals(kind) ? MECHANISM_TUNING_OPMODE : DRIVE_TUNING_OPMODE;
        if (h == null) {
            throw new IllegalStateException("No " + kind + " tests are available: select the \"" + opMode + "\" OpMode on"
                    + " the Driver Station (INIT is enough) or in Kinetic first.");
        }
        String name = safeOpMode(h);
        if (name != null && !(name.equals(opName) && ("INIT".equals(opState) || "RUNNING".equals(opState)))) {
            throw new IllegalStateException("Tests are accepted only while the \"" + name + "\" OpMode is in INIT or"
                    + " running; select it on the Driver Station or in Kinetic first.");
        }
        return h;
    }

    /** simFault and simDrag: simulator only. */
    Object handleSim(String t, Map<String, Object> m) throws Exception {
        if (off) throw new IllegalStateException("Kinetic competition mode is on");
        SimHandler h = simHandler;
        if (h == null) throw new IllegalStateException(t + " works only in the Kinetic simulator.");
        if ("simFault".equals(t)) {
            if (!h.faults()) throw new IllegalStateException("This simulator has no simulated faults.");
            String flag = Json.str(m, "flag");
            if (flag == null || flag.isEmpty()) throw new IllegalArgumentException("simFault needs a flag");
            Double v = Json.num(m, "value");
            return h.simFault(flag, Json.bool(m, "on", false), v == null ? Double.NaN : v);
        }
        if (!h.drag()) throw new IllegalStateException("This simulator cannot drag mechanisms.");
        String group = Json.str(m, "group");
        if (group == null || group.isEmpty()) throw new IllegalArgumentException("simDrag needs a group");
        Double v = Json.num(m, "value");
        if (v == null || Double.isNaN(v) || Double.isInfinite(v)) throw new IllegalArgumentException("simDrag needs a value");
        return h.simDrag(group, v, Json.bool(m, "done", false));
    }

    /** Stops every registered handler's test now (competition mode, the laptop that started it disconnected). */
    private void stopAllTests(String reason) {
        for (TestHandler h : testHandlers) {
            try {
                h.stopNow(reason);
            } catch (Throwable t) {
                // stopNow never throws
            }
        }
    }

    private void dropTestHandler(TestHandler h, String reason) {
        if (!testHandlers.remove(h)) return;
        try {
            h.stopNow(reason);
        } catch (Throwable ignored) {
            // stopNow never throws
        }
        try {
            h.attach(null);
        } catch (Throwable ignored) {
            // a handler must not stop the unregistration
        }
    }

    /**
     * Sets {@code hello.features.soloRun.requireHold} (robot code's {@code Kinetic.tuning.requireHold}): the app uses the
     * hold-to-run control for every powered test, and the tuning runner refuses a powered test started any other way.
     * Connected apps get a fresh hello when it changes.
     */
    public void setSoloRequireHold(boolean on) {
        if (soloRequireHold == on) return;
        soloRequireHold = on;
        refreshTuningFeatures();
    }

    /**
     * {@code hello.features.soloRun.requireHold}: false unless robot code called
     * {@code Kinetic.tuning.requireHold(true)}.
     */
    public boolean soloRequireHold() {
        return soloRequireHold;
    }

    /** {@code hello.features.tuning}: the kinds whose handler accepts commands right now, drive first. */
    List<String> tuningKinds() {
        List<String> out = new ArrayList<String>();
        for (String k : new String[] {TestHandler.KIND_DRIVE, TestHandler.KIND_MECHANISM}) {
            TestHandler h = testHandler(k);
            if (h == null) continue;
            String name = safeOpMode(h);
            if (name == null || (name.equals(opName) && ("INIT".equals(opState) || "RUNNING".equals(opState)))) {
                out.add(k);
            }
        }
        return out;
    }

    /**
     * Sends a fresh hello (with the initial-sync state, so the app's lists stay whole) to every synced client when
     * {@code hello.features.tuning}, the simulator features, or {@code hello.features.soloRun} changed since the last
     * advertisement.
     */
    private void refreshTuningFeatures() {
        SimHandler sh = simHandler;
        String sig = joinList(tuningKinds()) + (sh == null ? "" : "|sim") + (soloRequireHold ? "|hold" : "");
        if (sig.equals(tuningAdvertised)) return;
        tuningAdvertised = sig;
        if (!running) return;
        for (WsClient c : clients) {
            if (c.synced && !c.isClosed()) outbox.add(new Out(c, null, false, 1));
        }
    }

    /** Sends a handler's messages: testSamples to the laptop that started the test, everything else to every app. */
    private final class TestSink implements TestHandler.Sink {
        @Override
        public void send(String json, boolean droppable) {
            if (json == null || off) return;
            WsClient owner = testClient;
            if (owner != null && !owner.isClosed() && json.startsWith("{\"t\":\"testSamples\"")) {
                outbox.add(new Out(owner, json, false, 0));
            } else {
                broadcast(json, droppable);
            }
        }
    }

    private static String safeKind(TestHandler h) {
        try {
            return h.targetKind();
        } catch (Throwable t) {
            return null;
        }
    }

    private static String safeOpMode(TestHandler h) {
        try {
            return h.opModeName();
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean safeRunning(TestHandler h) {
        try {
            return h.running();
        } catch (Throwable t) {
            return false;
        }
    }

    private static boolean safeBool(SimHandler h, boolean faults) {
        try {
            return faults ? h.faults() : h.drag();
        } catch (Throwable t) {
            return false;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> castMap(Object o) {
        return (Map<String, Object>) o;
    }

    // ------------------------------------------------------------------------------------------------ camera counters

    /**
     * Wraps a camera's handler and counts what it serves: connected viewers, bytes, and frames (one per multipart
     * boundary, or one per response for a single image). Each connection keeps its own 1 s window; a camera reports the
     * highest frame rate of its viewers (each viewer gets the same stream), the sum of their data rates, and the viewer
     * count. Thread safe; nothing is allocated per frame or per write (only per connection).
     */
    static final class CountedCamera implements HttpHandler {
        /** Length of one counting window. */
        static final long WINDOW_MS = 1000;
        final HttpHandler inner;
        final CopyOnWriteArrayList<CountingStream> viewers = new CopyOnWriteArrayList<CountingStream>();

        CountedCamera(HttpHandler inner) {
            this.inner = inner;
        }

        static long nowMs() {
            return System.nanoTime() / 1000000L;
        }

        @Override
        public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
            CountingStream cs = new CountingStream(out, nowMs());
            viewers.add(cs);
            try {
                inner.handle(req, cs);
            } finally {
                viewers.remove(cs);
            }
        }

        /** {fps, kbps, viewers} over each viewer's last full window (0 with no viewers). */
        Map<String, Object> live(long now) {
            double fps = 0, kbps = 0;
            int n = 0;
            for (CountingStream cs : viewers) {
                n++;
                synchronized (cs) {
                    cs.roll(now);
                    if (cs.fps > fps) fps = cs.fps;
                    kbps += cs.kbps;
                }
            }
            return Json.obj("fps", Math.round(fps * 10) / 10.0, "kbps", Math.round(kbps * 10) / 10.0, "viewers", n);
        }
    }

    /**
     * An OutputStream that passes everything through and counts bytes and frames. It reads the response head (up to
     * 2 KB) for the Content-Type: a multipart boundary counts one frame per "--boundary" in the body (a boundary written
     * with its own leading dashes works too), and an image/* response counts one frame.
     */
    static final class CountingStream extends OutputStream {
        private static final int HEAD_MAX = 2048;
        private final OutputStream out;
        private byte[] head = new byte[256];
        private int headLen;
        private boolean inHead = true;
        private boolean isImage;
        private byte[] pattern; // "--" + boundary; null = do not count frames
        private int[] fail;
        private int matched;
        // counting window (guarded by this)
        private long windowStart;
        private long curBytes, curFrames;
        double fps, kbps;
        long totalBytes, totalFrames;

        CountingStream(OutputStream out, long now) {
            this.out = out;
            this.windowStart = now;
        }

        @Override
        public void write(int b) throws IOException {
            out.write(b);
            count(b, null, 0, 1, CountedCamera.nowMs());
        }

        @Override
        public void write(byte[] b, int off, int len) throws IOException {
            out.write(b, off, len);
            count(0, b, off, len, CountedCamera.nowMs());
        }

        @Override
        public void flush() throws IOException {
            out.flush();
        }

        @Override
        public void close() throws IOException {
            out.close();
        }

        /** Counts len bytes (from b, or the single byte one when b is null) written at now. */
        synchronized void count(int one, byte[] b, int off, int len, long now) {
            int frames = 0;
            for (int i = 0; i < len; i++) {
                int c = (b == null ? one : b[off + i]) & 0xff;
                if (inHead) {
                    headByte(c);
                    if (!inHead && isImage) frames++;
                } else if (pattern != null) {
                    while (matched > 0 && pattern[matched] != (byte) c) matched = fail[matched - 1];
                    if (pattern[matched] == (byte) c) matched++;
                    if (matched == pattern.length) {
                        frames++;
                        matched = 0;
                    }
                }
            }
            roll(now);
            curBytes += len;
            curFrames += frames;
            totalBytes += len;
            totalFrames += frames;
        }

        private void headByte(int c) {
            if (headLen == head.length) {
                if (head.length >= HEAD_MAX) {
                    inHead = false; // not an HTTP head we understand: count bytes only
                    return;
                }
                head = Arrays.copyOf(head, Math.min(HEAD_MAX, head.length * 2));
            }
            head[headLen++] = (byte) c;
            if (headLen >= 4 && head[headLen - 4] == '\r' && head[headLen - 3] == '\n' && head[headLen - 2] == '\r'
                    && head[headLen - 1] == '\n') {
                inHead = false;
                parseHead(new String(head, 0, headLen, WsCodec.UTF8));
                head = null;
            }
        }

        private void parseHead(String h) {
            for (String line : h.split("\r\n")) {
                String l = line.toLowerCase(Locale.ROOT);
                if (!l.startsWith("content-type:")) continue;
                String type = l.substring("content-type:".length()).trim();
                if (type.startsWith("image/")) {
                    isImage = true;
                    return;
                }
                int bi = l.indexOf("boundary=");
                if (!type.startsWith("multipart/") || bi < 0) return;
                // the boundary keeps its case: take it from the original line
                String bnd = line.substring(bi + "boundary=".length()).trim();
                int semi = bnd.indexOf(';');
                if (semi >= 0) bnd = bnd.substring(0, semi).trim();
                if (bnd.length() >= 2 && bnd.charAt(0) == '"' && bnd.charAt(bnd.length() - 1) == '"') {
                    bnd = bnd.substring(1, bnd.length() - 1);
                }
                while (bnd.startsWith("-")) bnd = bnd.substring(1);
                if (bnd.isEmpty()) return;
                setPattern(("--" + bnd).getBytes(WsCodec.UTF8));
                return;
            }
        }

        private void setPattern(byte[] p) {
            int[] f = new int[p.length];
            int k = 0;
            for (int i = 1; i < p.length; i++) {
                while (k > 0 && p[i] != p[k]) k = f[k - 1];
                if (p[i] == p[k]) k++;
                f[i] = k;
            }
            fail = f;
            pattern = p;
        }

        /** Closes the window when it is at least WINDOW_MS old: its rates become the reported ones. */
        void roll(long now) {
            long dt = now - windowStart;
            if (dt < CountedCamera.WINDOW_MS) return;
            fps = curFrames * 1000.0 / dt;
            kbps = curBytes * 8.0 / dt; // bytes * 8 / (dt / 1000 s) / 1000
            curFrames = 0;
            curBytes = 0;
            windowStart = now;
        }
    }
}
