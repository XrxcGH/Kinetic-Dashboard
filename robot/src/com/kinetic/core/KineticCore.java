package com.kinetic.core;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The Kinetic robot server: one TCP port for HTTP (GET /api/...) and WebSocket (/ws), the topic store, tunables, telemetry
 * snapshots, OpMode state, gamepad injection, and the hardware monitor. Pure Java; platform specifics come in through the
 * small interfaces in this package (FTC glue in com.kinetic.ftc, simulator in com.kinetic.sim).
 *
 * Threads (all daemon): one accept thread, one reader thread per connection, one writer thread per WebSocket client, one
 * broadcaster (50 Hz) that emits every server-to-client message in order, one gamepad injector (50 Hz), and one hardware
 * monitor. Robot threads only touch concurrent queues and short per-topic locks.
 */
public final class KineticCore {
    public static final int PROTOCOL_VERSION = 1;
    public static final int DEFAULT_PORT = 5810;
    public static final String VERSION = "1.0.0";
    public static final String DEVICE_TESTER_OPMODE = "Kinetic Device Tester";
    public static final String STOP_OPMODE = "$Stop$Robot$";
    public static final String LAYOUT_FILE = "layout.json";
    /** U+2215 DIVISION SLASH: replaces '/' in telemetry captions so they stay one topic level. */
    public static final char DIVISION_SLASH = (char) 0x2215;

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
    private final ConcurrentLinkedQueue<Out> outbox = new ConcurrentLinkedQueue<Out>();
    private final ConcurrentHashMap<String, HttpHandler> routes = new ConcurrentHashMap<String, HttpHandler>();
    private final CopyOnWriteArrayList<Map<String, Object>> cameras = new CopyOnWriteArrayList<Map<String, Object>>();
    private final CopyOnWriteArrayList<Tunables.Listener> tunableListeners = new CopyOnWriteArrayList<Tunables.Listener>();
    private final AtomicInteger clientIds = new AtomicInteger();
    private final ArrayDeque<String> logRing = new ArrayDeque<String>();
    private static final int LOG_RING_SIZE = 200;

    private volatile boolean running;
    private volatile ServerSocket serverSocket;
    private volatile int port;
    private volatile File storageDir;

    // platform
    private volatile OpModeControl opModeControl;
    private volatile DeviceProvider deviceProvider;
    private volatile HardwareMonitor hardwareMonitor;
    private volatile GamepadSink gamepadSink;
    private volatile AssetProvider assets;
    private volatile LogSink logSink;
    private volatile File robotLogFile;
    private volatile HwSetHandler hwSetHandler;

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
    private volatile List<DeviceInfo> devices;
    private volatile String configName;
    private volatile String telemetryJson;
    private volatile boolean telemetryDirty;
    private volatile boolean tunablesDirty;
    private double lastTelemetrySent = -1e9;

    // gamepad + hardware monitor
    private final Slot[] slots = {new Slot(1), new Slot(2)};
    private volatile boolean hwEnabled;
    private volatile double hwHz = 5;

    private static final class Slot {
        final int n;
        boolean enabled;
        boolean zeroPending;
        GamepadState state;
        long lastMs;

        Slot(int n) {
            this.n = n;
        }
    }

    private static final class Out {
        final WsClient target; // null = all synced clients
        final String json;
        final boolean droppable;
        final int sync; // 0 = message, 1 = initial sync, 2 = re-sync

        Out(WsClient target, String json, boolean droppable, int sync) {
            this.target = target;
            this.json = json;
            this.droppable = droppable;
            this.sync = sync;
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

    public void setAssets(AssetProvider a) {
        this.assets = a;
        this.buildLoaded = false;
        this.sourceAvailable = null;
    }

    public void setLogSink(LogSink s) {
        this.logSink = s;
    }

    public void setRobotLogFile(File f) {
        this.robotLogFile = f;
    }

    /** Registered by the device tester OpMode while it runs (null to unregister). */
    public void setHwSetHandler(HwSetHandler h) {
        this.hwSetHandler = h;
    }

    public HwSetHandler hwSetHandler() {
        return hwSetHandler;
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

    /** Registers a camera; an http(s) URL is proxied at /camera/&lt;lowercase name&gt;. */
    public void camera(String name, String upstreamUrl) {
        String path = cameraPath(name);
        HttpHandler existing = routes.get(path);
        if (existing instanceof MjpegProxy) {
            ((MjpegProxy) existing).setUpstream(upstreamUrl);
        } else {
            routes.put(path, new MjpegProxy(name, upstreamUrl));
        }
        addCameraInfo(name, path);
    }

    /** Registers a camera served by a custom handler (the simulator's fake stream). */
    public void camera(String name, HttpHandler handler) {
        String path = cameraPath(name);
        routes.put(path, handler);
        addCameraInfo(name, path);
    }

    private synchronized void addCameraInfo(String name, String path) {
        for (Map<String, Object> c : cameras) {
            if (name.equals(c.get("name"))) return;
        }
        cameras.add(Json.obj("name", name, "url", path));
    }

    // ------------------------------------------------------------------------------------------------ lifecycle

    /** Starts the server (idempotent). storageDir holds tunables.json and layout.json. */
    public synchronized void start(int port, File storageDir) throws IOException {
        if (running) return;
        if (storageDir != null) {
            if (!storageDir.isDirectory() && !storageDir.mkdirs()) {
                logInternal("warn", "Cannot create the storage folder " + storageDir);
            }
            this.storageDir = storageDir;
            tunables.setStorageDir(storageDir);
        }
        ServerSocket ss = new ServerSocket();
        ss.setReuseAddress(true);
        ss.bind(new InetSocketAddress(port));
        this.serverSocket = ss;
        this.port = ss.getLocalPort();
        running = true;
        startThread("kinetic-accept", new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        });
        startThread("kinetic-broadcast", new Runnable() {
            @Override
            public void run() {
                broadcastLoop();
            }
        });
        startThread("kinetic-gamepad", new Runnable() {
            @Override
            public void run() {
                gamepadLoop();
            }
        });
        startThread("kinetic-hwmon", new Runnable() {
            @Override
            public void run() {
                hwMonitorLoop();
            }
        });
        publishOpModeTopics();
        logInternal("info", "Kinetic " + VERSION + " listening on port " + this.port);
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
    }

    private static void startThread(String name, Runnable r) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
    }

    // ------------------------------------------------------------------------------------------------ logging

    public void log(String level, String src, String msg) {
        try {
            String lv = normalizeLevel(level);
            String s = src == null || src.isEmpty() ? "robot" : src;
            String m = msg == null ? "" : msg;
            String json = Json.write(Json.obj("t", "log", "ts", round3(now()), "level", lv, "src", s, "msg", m));
            boolean transient_ = "notify".equals(s) || "selectTab".equals(s);
            if (!transient_) {
                synchronized (logRing) {
                    logRing.addLast(json);
                    while (logRing.size() > LOG_RING_SIZE) logRing.removeFirst();
                }
            }
            if (running) outbox.add(new Out(null, json, !transient_, 0));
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
        opName = name;
        opState = state;
        opTs = now();
        if (!"RUNNING".equals(state) && !"INIT".equals(state) && hwSetHandler != null && name != null
                && DEVICE_TESTER_OPMODE.equals(name)) {
            hwSetHandler = null;
        }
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

    /** Re-reads the device list from the provider and broadcasts it. */
    public void refreshDevices() {
        DeviceProvider p = deviceProvider;
        if (p == null) return;
        try {
            List<DeviceInfo> l = p.listDevices();
            devices = l == null ? null : new ArrayList<DeviceInfo>(l);
            configName = p.configName();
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
        Map<String, Object> features = Json.obj("opmodeControl", opModeControl != null, "gamepad", gamepadSink != null,
                "hwMonitor", hardwareMonitor != null, "source", isSourceAvailable(), "tunables", true);
        return Json.obj("protocol", PROTOCOL_VERSION, "server", "kinetic-robot/" + VERSION, "ts", round3(now()),
                "robot", robot, "build", buildInfo(), "cameras", new ArrayList<Object>(cameras), "features", features);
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
        return Json.write(Json.obj("t", "tunables", "groups", tunables.groupsJson()));
    }

    public Map<String, Object> buildInfo() {
        if (!buildLoaded) {
            buildLoaded = true;
            AssetProvider a = assets;
            if (a != null) {
                try {
                    byte[] b = a.read("kinetic/build.json");
                    if (b != null) buildInfo = Json.parseObject(new String(b, WsCodec.UTF8));
                } catch (Throwable t) {
                    logInternal("warn", "Cannot read kinetic/build.json: " + t.getMessage());
                }
            }
        }
        return buildInfo;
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

    private void broadcastLoop() {
        long lastTunablePoll = 0, lastPing = 0;
        boolean errorLogged = false;
        while (running) {
            long t0 = System.currentTimeMillis();
            try {
                tick();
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
                    if (c.synced) c.send(o.json, o.droppable);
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
        if (devices == null && deviceProvider != null) refreshDevicesQuiet();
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
            }
            for (String l : logs) c.send(l, true);
        }
        c.synced = true;
    }

    private void refreshDevicesQuiet() {
        try {
            DeviceProvider p = deviceProvider;
            List<DeviceInfo> l = p.listDevices();
            devices = l == null ? null : new ArrayList<DeviceInfo>(l);
            configName = p.configName();
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------------------------------------ connections

    private void acceptLoop() {
        while (running) {
            ServerSocket ss = serverSocket;
            if (ss == null) return;
            final Socket s;
            try {
                s = ss.accept();
            } catch (IOException e) {
                if (running) logInternal("warn", "Accept failed: " + e.getMessage());
                continue;
            }
            startThread("kinetic-conn", new Runnable() {
                @Override
                public void run() {
                    handleConnection(s);
                }
            });
        }
    }

    private void handleConnection(Socket s) {
        boolean ws = false;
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
            handleHttp(req, out);
        } catch (Throwable t) {
            // client went away or bad request
        } finally {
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
        String resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: " + WsCodec.acceptKey(key) + "\r\n\r\n";
        out.write(resp.getBytes(WsCodec.UTF8));
        out.flush();
        s.setSoTimeout(0);
        WsClient c = new WsClient(clientIds.incrementAndGet(), s, this);
        clients.add(c);
        outbox.add(new Out(c, null, false, 1));
        c.startWriter();
        logInternal("info", "Dashboard connected from " + c.remote);
        c.readLoop(in); // blocks until the connection closes
    }

    void onClientClosed(WsClient c) {
        clients.remove(c);
        logInternal("info", "Dashboard disconnected (" + c.remote + ")");
    }

    private void handleHttp(HttpUtil.Request req, OutputStream out) throws IOException {
        if ("OPTIONS".equals(req.method)) {
            HttpUtil.sendPreflight(out);
            return;
        }
        if (!"GET".equals(req.method) && !"HEAD".equals(req.method)) {
            HttpUtil.sendText(out, 405, "Only GET is supported");
            return;
        }
        String p = req.path;
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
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
            HttpUtil.sendJson(out, Json.obj("groups", tunables.groupsJson()));
        } else if (p.equals("/api/topics")) {
            HttpUtil.sendJson(out, Json.obj("topics", store.all(), "values", store.allValues()));
        } else if (p.equals("/api/logs/robot")) {
            sendRobotLog(out);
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
        String[] links = {"/api/info", "/api/build", "/api/topics", "/api/tunables", "/api/logs/robot", "/api/layout",
                "/api/source.zip"};
        for (String l : links) sb.append("<li><a href=\"").append(l).append("\">").append(l).append("</a></li>");
        for (Map<String, Object> c : cameras) {
            String u = String.valueOf(c.get("url"));
            sb.append("<li><a href=\"").append(HttpUtil.htmlEscape(u)).append("\">Camera: ")
                    .append(HttpUtil.htmlEscape(String.valueOf(c.get("name")))).append("</a></li>");
        }
        sb.append("</ul></body></html>");
        return sb.toString();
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
            } else if ("tune".equals(t)) {
                String id = Json.str(m, "id");
                if (id == null) throw new IllegalArgumentException("tune needs an id");
                tunables.set(id, m.get("value"));
                reply(c, req, null, tunables.fieldJson(id));
            } else if ("tuneSave".equals(t)) {
                List<String> ids = stringList(m.get("ids"));
                List<String> done = tunables.save(ids);
                if (!done.isEmpty()) logInternal("info", "Saved tuned values: " + joinList(done));
                reply(c, req, null, Json.obj("ids", done));
            } else if ("tuneRevert".equals(t)) {
                List<String> ids = stringList(m.get("ids"));
                List<String> done = tunables.revert(ids);
                if (!done.isEmpty()) logInternal("info", "Reverted tuned values: " + joinList(done));
                reply(c, req, null, Json.obj("ids", done));
            } else if ("opmode".equals(t)) {
                handleOpMode(m);
                reply(c, req, null, null);
            } else if ("gamepad".equals(t)) {
                handleGamepad(m);
                reply(c, req, null, null);
            } else if ("hwMonitor".equals(t)) {
                handleHwMonitor(m);
                reply(c, req, null, null);
            } else if ("hwSet".equals(t)) {
                String msg = handleHwSet(m);
                reply(c, req, null, msg == null ? null : Json.obj("msg", msg));
            } else if ("layoutPut".equals(t)) {
                handleLayoutPut(m);
                reply(c, req, null, null);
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
        Object v = m.get("value");
        Object conv;
        String type = t.type;
        if (Topic.DOUBLE.equals(type)) {
            if (!(v instanceof Number)) throw new IllegalArgumentException(name + " needs a number");
            conv = ((Number) v).doubleValue();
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
        store.setValue(t, conv, now());
    }

    private void handleOpMode(Map<String, Object> m) throws Exception {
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
            logInternal("info", "Dashboard: INIT " + name);
            ctl.init(name);
        } else if ("start".equals(action)) {
            if (!"INIT".equals(opState)) throw new IllegalStateException("No OpMode is in INIT; press INIT first");
            logInternal("info", "Dashboard: START " + opName);
            ctl.start();
        } else if ("stop".equals(action)) {
            logInternal("info", "Dashboard: STOP " + (opName == null ? "" : opName));
            ctl.stop();
        } else {
            throw new IllegalArgumentException("Unknown OpMode action '" + action + "'");
        }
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
                s.lastMs = System.currentTimeMillis();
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

    private void gamepadLoop() {
        while (running) {
            for (Slot s : slots) {
                GamepadState apply = null;
                boolean zero = false, timedOut = false;
                synchronized (s) {
                    if (s.enabled) {
                        if (System.currentTimeMillis() - s.lastMs > 500) {
                            s.enabled = false;
                            zero = true;
                            timedOut = true;
                        } else {
                            apply = s.state;
                        }
                    } else if (s.zeroPending) {
                        s.zeroPending = false;
                        zero = true;
                    }
                }
                GamepadSink sink = gamepadSink;
                if (sink != null && (apply != null || zero)) {
                    try {
                        sink.apply(s.n, zero ? null : apply);
                    } catch (Throwable t) {
                        // OpMode changing; try again next cycle
                    }
                }
                if (timedOut) {
                    broadcast(gamepadStatusJson(), false);
                    logInternal("warn", "Virtual gamepad " + s.n + " stopped: no update for 500 ms");
                }
            }
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    private void handleHwMonitor(Map<String, Object> m) {
        if (hardwareMonitor == null) throw new IllegalStateException("The hardware monitor is not available");
        boolean en = Json.bool(m, "enabled", false);
        Double hz = Json.num(m, "hz");
        if (hz != null) hwHz = Math.max(1, Math.min(20, hz));
        if (en != hwEnabled) logInternal("info", "Hardware monitor " + (en ? "on at " + hwHz + " Hz" : "off"));
        hwEnabled = en;
    }

    private void hwMonitorLoop() {
        while (running) {
            long sleep = 200;
            if (hwEnabled) {
                HardwareMonitor mon = hardwareMonitor;
                double hz = hwHz;
                if (mon != null) {
                    try {
                        mon.sample(this, hz <= 5);
                    } catch (Throwable t) {
                        // per-device errors are handled by the monitor; ignore the rest
                    }
                }
                sleep = (long) (1000 / hz);
            }
            try {
                Thread.sleep(sleep);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    private String handleHwSet(Map<String, Object> m) throws Exception {
        HwSetHandler h = hwSetHandler;
        boolean active = DEVICE_TESTER_OPMODE.equals(opName) && ("INIT".equals(opState) || "RUNNING".equals(opState));
        if (!active || h == null) {
            throw new IllegalStateException("Device commands are accepted only while the \"" + DEVICE_TESTER_OPMODE
                    + "\" OpMode is in INIT or running; select it on the Driver Station or in Kinetic first");
        }
        String name = Json.str(m, "name");
        String prop = Json.str(m, "prop");
        if (prop == null) throw new IllegalArgumentException("hwSet needs prop: power, position, velocity, or stop");
        if (!"stop".equals(prop) && (name == null || name.isEmpty())) {
            throw new IllegalArgumentException("hwSet needs a device name");
        }
        Double v = Json.num(m, "value");
        if (!"stop".equals(prop) && v == null) throw new IllegalArgumentException("hwSet " + prop + " needs a value");
        return h.handle(name, prop, v == null ? 0 : v);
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
}
