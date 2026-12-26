// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** What the robot says about itself: the hello message, /api/info, and the build snapshot. */
final class HelloInfo {
    private final KineticCore core;
    /** Other dashboards and libraries found in the robot code (hello coexist); null = not reported. */
    volatile List<Map<String, Object>> coexist;
    volatile String robotName = "Robot Controller";
    private volatile String sdk;
    private volatile String rcApp;
    private volatile String device;
    private volatile boolean sim;
    private volatile Map<String, Object> buildInfo;
    volatile boolean buildLoaded;
    volatile Boolean sourceAvailable;
    /** The wall clock may move this far against the monotonic one before the apps are told (the clock message). */
    private static final long CLOCK_MOVED_MS = 1000;
    /** Added to the wall clock (a test seam). */
    volatile long wallShiftMs;
    /** Wall clock minus monotonic clock as the apps know it (broadcaster thread only). */
    private long wallOffsetMs = wallMs() - KineticCore.monoMs();

    HelloInfo(KineticCore core) {
        this.core = core;
    }

    void setRobotInfo(String name, String sdk, String rcApp, String device, boolean sim) {
        if (name != null && !name.isEmpty()) this.robotName = name;
        this.sdk = sdk;
        this.rcApp = rcApp;
        this.device = device;
        this.sim = sim;
    }

    /** See {@link KineticCore#setCoexist}. */
    void setCoexist(List<Map<String, Object>> entries) {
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

    Map<String, Object> helloPayload() {
        Map<String, Object> robot = Json.obj("name", robotName);
        if (sdk != null) robot.put("sdk", sdk);
        if (rcApp != null) robot.put("rcApp", rcApp);
        if (device != null) robot.put("device", device);
        if (sim) robot.put("sim", true);
        robot.put("wallMs", wallMs()); // maps recording times to robot log times
        Map<String, Object> features = Json.obj("opmodeControl", core.opModeControl != null, "gamepad",
                core.gamepadSink != null, "hwMonitor", core.hardwareMonitor != null, "source",
                isSourceAvailable(), "tunables", true);
        features.put("competitionMode", true);
        features.put("liveTuning", core.liveTuning);
        features.put("roles", true);
        features.put("gamepadMonitor", core.gamepadSource != null);
        features.put("controls", true);
        features.put("diag", core.hardwareMonitor instanceof HubMonitor);
        features.put("logsFull", true);
        features.put("tuning", core.tests.tuningKinds());
        features.put("soloRun", Json.obj("version", KineticCore.SOLO_RUN_VERSION, "requireHold",
                core.tests.soloRequireHold));
        features.put("driveFfTurn", true); // FF_CHECK runs params.variant "turn" (DriveFfCheck)
        SimHandler sh = core.simHandler;
        if (sh != null) {
            features.put("simFaults", safeBool(sh, true));
            features.put("simDrag", safeBool(sh, false));
        }
        Map<String, Object> hello = Json.obj("protocol", KineticCore.PROTOCOL_VERSION, "server",
                "kinetic-robot/" + KineticCore.VERSION, "ts", KineticCore.round3(KineticCore.now()), "robot", robot,
                "build", buildInfo(), "cameras", core.cameraRoutes.cameraEntries(), "features", features);
        if (core.running) {
            Map<String, Object> sp = Json.obj("port", core.port, "reason",
                    core.portReason != null ? core.portReason : KineticCore.REASON_CONFIGURED);
            ServerConfig cfg = core.serverConfigInfo;
            if (cfg != null) sp.put("config", cfg.toJson());
            hello.put("serverPort", sp);
        }
        List<Map<String, Object>> co = coexist;
        if (co != null) hello.put("coexist", new ArrayList<Object>(co));
        return hello;
    }

    /** The wall clock, for people and for the robot log's times only: it can jump, so it times nothing. */
    private long wallMs() {
        return System.currentTimeMillis() + wallShiftMs;
    }

    /**
     * The clock message when the wall clock was set since the last call (the Driver Station does it as it connects),
     * else null: the wallMs of an earlier hello no longer gives the robot log's times.
     */
    String clockMovedJson() {
        long wall = wallMs();
        long offset = wall - KineticCore.monoMs();
        if (Math.abs(offset - wallOffsetMs) <= CLOCK_MOVED_MS) return null;
        wallOffsetMs = offset;
        return Json.write(Json.obj("t", "clock", "ts", KineticCore.round3(KineticCore.now()), "wallMs", wall));
    }

    String helloJson() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("t", "hello");
        m.putAll(helloPayload());
        return Json.write(m);
    }

    Map<String, Object> buildInfo() {
        if (!buildLoaded) {
            buildLoaded = true;
            AssetProvider a = core.assets;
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
                    core.logInternal("warn", "Cannot read kinetic/build.json: " + t.getMessage());
                }
            }
        }
        return buildInfo;
    }

    /** See {@link KineticCore#dirtyBuildNotice}. */
    String dirtyBuildNotice() {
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
            AssetProvider a = core.assets;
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

    private static boolean safeBool(SimHandler h, boolean faults) {
        try {
            return faults ? h.faults() : h.drag();
        } catch (Throwable t) {
            return false;
        }
    }
}
