// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.os.Build;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.adapt.KineticCoexist;
import com.kinetic.core.ActiveConfigRoute;
import com.kinetic.core.AssetLister;
import com.kinetic.core.AssetProvider;
import com.kinetic.core.LogSink;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LimelightLink;
import com.kinetic.core.ServerConfig;
import com.qualcomm.ftccommon.FtcEventLoop;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.ftccommon.external.OnCreate;
import org.firstinspires.ftc.ftccommon.external.OnCreateEventLoop;
import org.firstinspires.ftc.ftccommon.external.OnDestroy;
import org.firstinspires.ftc.robotcore.internal.network.DeviceNameManagerFactory;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;

/**
 * Robot Controller app hooks: the SDK finds these annotated static methods in TeamCode and calls them. They start the
 * Kinetic server once per process (OnCreate may run again when the activity is recreated) and attach it to each new
 * event loop. Nothing here may ever throw into the SDK.
 */
public final class KineticHooks {
    private KineticHooks() {
    }

    static final String TAG = "Kinetic";

    private static final Object LOCK = new Object();
    private static volatile boolean started;
    private static volatile Context appContext;
    /** Strong reference: OpModeManagerImpl keeps its listeners in a WeakReferenceSet. */
    private static volatile FtcPlatform platform;
    /** Limelight camera proxy and 5800/5801 forwarders: on only while the robot has a Limelight. */
    private static volatile LimelightLink limelight;
    private static volatile String sdkVersion;
    /** System.nanoTime() of the first event-loop attach; 0 until then (see {@link #msSinceAttach()}). */
    private static volatile long firstAttachNs;
    private static volatile boolean attachedOnce;
    /** Tool ids found at start (class probes only), for hello.coexist. */
    private static volatile String[] coexistIds = new String[0];
    /** Guards the Panels Limelight bookkeeping below (updateLimelightHost runs on several threads). */
    private static final Object COEXIST_LOCK = new Object();
    private static int panelsState = -1; // the state last reported in hello.coexist
    private static boolean holdLogged, unknownLogged;
    private static Thread batteryThread;

    @OnCreate
    public static void onCreate(Context context) {
        try {
            start(context);
        } catch (Throwable t) {
            RobotLog.ee(TAG, "Kinetic failed to start: " + t);
        }
    }

    @OnCreateEventLoop
    public static void onCreateEventLoop(Context context, FtcEventLoop eventLoop) {
        try {
            start(context);
            attach(eventLoop);
        } catch (Throwable t) {
            RobotLog.ee(TAG, "Kinetic failed to attach to the event loop: " + t);
        }
    }

    @OnDestroy
    public static void onDestroy(Context context) {
        try {
            RobotLog.ii(TAG, "Robot Controller activity destroyed; the Kinetic server keeps running");
            FtcPlatform p = platform;
            platform = null;
            if (p != null) {
                try {
                    p.manager().unregisterListener(p);
                } catch (Throwable ignored) {
                }
            }
            KineticCore core = KineticCore.get();
            core.setOpModeControl(null);
            core.setGamepadSink(null);
            core.setGamepadSource(null);
            core.setHardwareMonitor(null);
            core.setDeviceProvider(null);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------------------------------------ start

    private static void start(Context context) {
        synchronized (LOCK) {
            if (context != null && appContext == null) {
                Context app = context.getApplicationContext();
                appContext = app != null ? app : context;
            }
            if (started) return;
            started = true;
        }
        final KineticCore core = KineticCore.get();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                if ("selectTab".equals(src)) return;
                String line = "[" + src + "] " + msg;
                if ("error".equals(level)) RobotLog.ee(TAG, line);
                else if ("warn".equals(level)) RobotLog.ww(TAG, line);
                else if ("debug".equals(level)) RobotLog.dd(TAG, line);
                else RobotLog.ii(TAG, line);
            }
        });
        sdkVersion = readSdkVersion();
        core.setRobotInfo(deviceName(), sdkVersion, rcAppVersion(), Build.MODEL, false);
        core.setAssets(new ApkAssets());
        try {
            Context c = appContext;
            if (c != null) {
                PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
                core.autoFiles().setApkTime(pi.lastUpdateTime);
            }
        } catch (Throwable ignored) {
            // unknown APK time: SD card copies of Auto Builder files always win
        }
        try {
            Context c = appContext;
            if (c != null) core.setRobotLogFile(new File(RobotLog.getLogFilename(c)));
        } catch (Throwable t) {
            core.setRobotLogFile(new File(AppUtil.FIRST_FOLDER, "robotControllerLog.txt"));
        }
        core.setMatchLogDir(new File(AppUtil.FIRST_FOLDER, "matchlogs")); // the FTC match logs (/api/logs/list)
        core.route(ActiveConfigRoute.PATH, new ActiveConfigRoute(core, FtcPlatform.activeConfigSource()));
        try {
            // the other dashboards and libraries in the robot code (class probes only: nothing of theirs starts here),
            // set before the server starts so every hello has them; Panels' Limelight state is read after the attach
            String[] ids = KineticCoexist.detect();
            coexistIds = ids;
            boolean proxy = KineticCoexist.present(KineticCoexist.PANELS_LIMELIGHT);
            int state = proxy ? KineticCoexist.UNKNOWN : KineticCoexist.OFF;
            synchronized (COEXIST_LOCK) {
                panelsState = state;
            }
            core.setCoexist(KineticCoexist.helloEntries(ids, state));
        } catch (Throwable t) {
            core.logInternal("warn", "Kinetic could not list the other tools in the robot code: " + t);
        }
        try {
            // competition mode: while this file exists the server never opens its port (checked again every second)
            core.setCompetitionFlagFile(new File(AppUtil.FIRST_FOLDER, KineticCore.COMPETITION_FILE_NAME));
            // the port from /sdcard/FIRST/kinetic/server.json (5810, fallback 5812); with NextFTC's telemetry server in
            // the code and the "yield" policy, Kinetic starts on the fallback and leaves 5810 to NextFTC
            File dir = new File(AppUtil.FIRST_FOLDER, "kinetic");
            ServerConfig cfg = ServerConfig.read(dir, core);
            boolean nextFtc = KineticCoexist.present(KineticCoexist.NEXT_FTC);
            core.setServerConfigInfo(cfg);
            int p = core.startOnFirstFree(cfg.portOrder(nextFtc), cfg.firstReason(nextFtc), dir);
            if (p < 0 && !core.off()) {
                core.logInternal("info", "To use other ports, edit " + new File(dir, ServerConfig.FILE_NAME)
                        + " and restart the Robot Controller app.");
            }
        } catch (Throwable t) {
            core.logInternal("error", "Cannot start the Kinetic server: " + t);
        }
        limelight = new LimelightLink(core);
        updateLimelightHost();
        startBatteryThread();
    }

    /**
     * The FTC SDK version ("12.0", or "12.0.1" for a point release), read at run time from the SDK's own BuildConfig
     * so it is the version the app was really built with. Null if this SDK does not say.
     */
    static String readSdkVersion() {
        try {
            Class<?> c = Class.forName("com.qualcomm.robotcore.BuildConfig");
            int major = c.getField("SDK_MAJOR_VERSION").getInt(null);
            int minor = c.getField("SDK_MINOR_VERSION").getInt(null);
            int point = 0;
            try {
                point = c.getField("SDK_POINT_VERSION").getInt(null);
            } catch (Throwable ignored) {
            }
            return point > 0 ? major + "." + minor + "." + point : major + "." + minor;
        } catch (Throwable t) {
            return null;
        }
    }

    private static String deviceName() {
        try {
            String n = DeviceNameManagerFactory.getInstance().getDeviceName();
            if (n != null && !n.trim().isEmpty()) return n.trim();
        } catch (Throwable ignored) {
        }
        return "Robot Controller";
    }

    private static String rcAppVersion() {
        try {
            Context c = appContext;
            if (c == null) return null;
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return pi.versionName;
        } catch (Throwable t) {
            return null;
        }
    }

    /** The APK's assets: reads files and lists folders (Auto Builder files under kinetic/paths and kinetic/autos). */
    private static final class ApkAssets implements AssetProvider, AssetLister {
        @Override
        public byte[] read(String path) {
            return readAsset(path);
        }

        @Override
        public String[] list(String dir) {
            Context c = appContext;
            if (c == null) return null;
            try {
                return c.getAssets().list(dir);
            } catch (Throwable t) {
                return null;
            }
        }
    }

    static byte[] readAsset(String path) {
        Context c = appContext;
        if (c == null) return null;
        InputStream in = null;
        try {
            AssetManager am = c.getAssets();
            in = am.open(path);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        } catch (IOException e) {
            return null;
        } catch (Throwable t) {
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

    /**
     * Turns the Limelight camera proxy and the 5800/5801 port forwarders on or off: on when the active hardware
     * configuration has a Limelight 3A or team code set Kinetic.limelightHost to another address, off when the
     * configuration has none or Kinetic.limelightHost is null. Called at start-up, on attach, every second from the
     * battery thread (that is what catches the configuration loading after boot), and at every OpMode INIT.
     *
     * <p>With Panels' Limelight proxy in the robot code, the forwarders stay closed while that plugin is enabled (it
     * binds 5800 and 5801 itself, and a lost bind breaks Panels' plugin loading); the camera proxy stays on. Its state
     * is read only after the event loop attached (reading Panels' object initializes it), and Kinetic waits up to
     * {@link KineticCoexist#PANELS_HOLD_MS} after that attach while the state is still unknown.
     */
    static void updateLimelightHost() {
        FtcPlatform p = platform;
        updateLimelightHost(p == null ? null : p.devices());
    }

    static void updateLimelightHost(List<HardwareDevice> devices) {
        try {
            LimelightLink l = limelight;
            if (l == null) return;
            KineticCore core = KineticCore.get();
            if (core.off()) {
                l.update(null, false); // competition mode: no Limelight forwarders or camera proxy
            } else {
                Boolean configured = FtcPlatform.limelightConfigured(devices);
                String requested = Kinetic.limelightHost;
                boolean skip = panelsOwnsLimelightPorts(core,
                        LimelightLink.targetHost(requested, configured, l.host()) != null);
                l.update(requested, configured, skip);
            }
        } catch (Throwable t) {
            RobotLog.ww(TAG, "Kinetic: Limelight forwarding setup failed: " + t);
        }
    }

    /** Milliseconds since the first event-loop attach, or -1 before it. */
    private static long msSinceAttach() {
        if (!attachedOnce) return -1;
        return (System.nanoTime() - firstAttachNs) / 1_000_000L;
    }

    /**
     * Whether Panels' Limelight proxy owns 5800 and 5801 right now ({@link KineticCoexist#limelightSkip}); refreshes
     * hello.coexist when its state changes and logs the wait and the unknown-state advice once each (only while a
     * Limelight is in use). Never throws.
     */
    private static boolean panelsOwnsLimelightPorts(KineticCore core, boolean limelightInUse) {
        try {
            boolean proxy = KineticCoexist.present(KineticCoexist.PANELS_LIMELIGHT);
            if (!proxy) return false;
            long since = msSinceAttach();
            int state = since < 0 ? KineticCoexist.UNKNOWN : KineticCoexist.panelsLimelightState();
            boolean skip = KineticCoexist.limelightSkip(state, true, since);
            String log = null;
            String level = "info";
            synchronized (COEXIST_LOCK) {
                // refreshed under the lock so two threads cannot leave an older state's note in hello.coexist
                if (state != panelsState) core.setCoexist(KineticCoexist.helloEntries(coexistIds, state));
                panelsState = state;
                if (limelightInUse && state == KineticCoexist.UNKNOWN) {
                    if (skip && !holdLogged) {
                        holdLogged = true;
                        log = "Limelight: waiting for Panels to start before forwarding ports 5800 and 5801";
                    } else if (!skip && !unknownLogged) {
                        unknownLogged = true;
                        level = "warn";
                        log = "Panels' Limelight proxy may also use 5800 and 5801. If Panels' plugins fail to load, turn"
                                + " one of them off.";
                    }
                }
            }
            if (log != null) core.logInternal(level, log);
            return skip;
        } catch (Throwable t) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ hubs

    /**
     * The current event loop's hub reader ({@link FtcHubs}, a {@link com.kinetic.core.HubReader}), or null before the
     * first event loop attaches or after the activity is destroyed. FTC-side code in this package (the Device Tester
     * and the drive and mechanism test IO) hands it to {@link com.kinetic.core.PowerGuard}; callers must accept null
     * ({@code PowerGuard.preRun(null)} reads nothing and never trips). In competition mode the reader sends no hub
     * command and reports unknown.
     */
    static FtcHubs hubs() {
        FtcPlatform p = platform;
        return p == null ? null : p.hubs();
    }

    // ------------------------------------------------------------------------------------------------ event loop

    private static void attach(FtcEventLoop eventLoop) {
        if (eventLoop == null) return;
        KineticCore core = KineticCore.get();
        OpModeManagerImpl manager = eventLoop.getOpModeManager();
        if (manager == null) return;
        FtcPlatform old = platform;
        if (old != null && old.manager() == manager) return;
        if (old != null) {
            try {
                old.manager().unregisterListener(old);
            } catch (Throwable ignored) {
            }
        }
        if (!attachedOnce) {
            firstAttachNs = System.nanoTime();
            attachedOnce = true; // starts the wait for Panels' Limelight proxy (see updateLimelightHost)
        }
        FtcPlatform p = new FtcPlatform(manager, core);
        platform = p;
        manager.registerListener(p);
        core.setRobotInfo(deviceName(), sdkVersion, rcAppVersion(), Build.MODEL, false);
        core.setOpModeControl(p);
        core.setDeviceProvider(p);
        core.setHardwareMonitor(p);
        core.setGamepadSource(p);
        core.setGamepadSink(p);
        p.refreshOpModesAsync();
        core.refreshDevices();
        updateLimelightHost();
        core.logInternal("info", "Attached to the Robot Controller event loop");
    }

    private static void startBatteryThread() {
        synchronized (LOCK) {
            if (batteryThread != null) return;
            batteryThread = new Thread(new Runnable() {
                @Override
                public void run() {
                    batteryLoop();
                }
            }, "kinetic-battery");
            batteryThread.setDaemon(true);
            batteryThread.start();
        }
    }

    private static void batteryLoop() {
        KineticCore core = KineticCore.get();
        while (true) {
            core.checkCompetitionFlagFile(); // one File.exists: adb push / adb shell rm of the flag act within a second
            try {
                FtcPlatform p = platform;
                List<HardwareDevice> devices = p == null ? null : p.devices();
                // the SDK loads the active configuration after attach() and again on every change or restart: re-read
                // the device list when the hardware map or its size changed (two compares when nothing changed)
                if (p != null && devices != null) core.refreshDevicesIfChanged(p.hardwareMap(), devices.size());
                if (devices != null) {
                    double v = FtcPlatform.batteryVolts(devices);
                    // robot code that calls Kinetic.battery() wins for 3 s; Kinetic.topic is a no-op in competition mode
                    if (!Double.isNaN(v) && !core.batteryFromCodeWithin(3000)) {
                        Kinetic.topic("Robot/Battery").role(KineticRoles.BATTERY_VOLTS).units("V").put(v);
                    }
                }
                updateLimelightHost(devices);
            } catch (Throwable ignored) {
                // hubs not ready yet
            }
            try {
                // hub warnings and JVM heap, once a second, only while the server runs, competition mode is off, and an
                // app is connected: otherwise no hub is read here
                if (core.diagPollAllowed()) {
                    FtcPlatform p = platform;
                    if (p != null) core.publishHubWarnings(p.hubs().warnings());
                    core.publishHeap();
                }
            } catch (Throwable ignored) {
                // never stop the battery thread
            }
            try {
                Thread.sleep(1000);
            } catch (InterruptedException e) {
                return;
            }
        }
    }
}
