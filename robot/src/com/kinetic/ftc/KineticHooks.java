package com.kinetic.ftc;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.os.Build;

import com.kinetic.Kinetic;
import com.kinetic.core.AssetProvider;
import com.kinetic.core.LogSink;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PortForwarder;
import com.kinetic.core.Topic;
import com.qualcomm.ftccommon.FtcEventLoop;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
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

/**
 * Robot Controller app hooks: the SDK finds these annotated static methods in TeamCode and calls them. They start the
 * Kinetic server once per process (OnCreate may run again when the activity is recreated) and attach it to each new
 * event loop. Nothing here may ever throw into the SDK.
 */
public final class KineticHooks {
    private KineticHooks() {
    }

    static final String TAG = "Kinetic";
    static final String SDK_VERSION = "12.0";

    private static final Object LOCK = new Object();
    private static volatile boolean started;
    private static volatile Context appContext;
    /** Strong reference: OpModeManagerImpl keeps its listeners in a WeakReferenceSet. */
    private static volatile FtcPlatform platform;
    private static PortForwarder forward5800, forward5801;
    private static volatile String limelightHostInUse;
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
        core.setRobotInfo(deviceName(), SDK_VERSION, rcAppVersion(), Build.MODEL, false);
        core.setAssets(new AssetProvider() {
            @Override
            public byte[] read(String path) {
                return readAsset(path);
            }
        });
        try {
            Context c = appContext;
            if (c != null) core.setRobotLogFile(new File(RobotLog.getLogFilename(c)));
        } catch (Throwable t) {
            core.setRobotLogFile(new File(AppUtil.FIRST_FOLDER, "robotControllerLog.txt"));
        }
        try {
            core.start(KineticCore.DEFAULT_PORT, new File(AppUtil.FIRST_FOLDER, "kinetic"));
        } catch (Throwable t) {
            core.logInternal("error", "Cannot start the Kinetic server on port " + KineticCore.DEFAULT_PORT + ": " + t);
        }
        updateLimelightHost();
        startBatteryThread();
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

    /** (Re)applies Kinetic.limelightHost to the camera proxy and the port forwarders (team code may change it). */
    static void updateLimelightHost() {
        try {
            String host = Kinetic.limelightHost;
            if (host == null || host.isEmpty()) return;
            synchronized (LOCK) {
                if (host.equals(limelightHostInUse)) return;
                limelightHostInUse = host;
                KineticCore core = KineticCore.get();
                core.camera("Limelight", "http://" + host + ":5800/");
                if (forward5800 == null) {
                    forward5800 = new PortForwarder(core, 5800, host, 5800);
                    forward5800.start();
                } else {
                    forward5800.setTargetHost(host);
                }
                if (forward5801 == null) {
                    forward5801 = new PortForwarder(core, 5801, host, 5801);
                    forward5801.start();
                } else {
                    forward5801.setTargetHost(host);
                }
            }
        } catch (Throwable t) {
            RobotLog.ww(TAG, "Kinetic: Limelight forwarding setup failed: " + t);
        }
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
        FtcPlatform p = new FtcPlatform(manager, core);
        platform = p;
        manager.registerListener(p);
        core.setRobotInfo(deviceName(), SDK_VERSION, rcAppVersion(), Build.MODEL, false);
        core.setOpModeControl(p);
        core.setDeviceProvider(p);
        core.setHardwareMonitor(p);
        core.setGamepadSink(p);
        p.refreshOpModesAsync();
        core.refreshDevices();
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
            try {
                FtcPlatform p = platform;
                if (p != null) {
                    double v = p.batteryVolts();
                    if (!Double.isNaN(v)) core.topics().put("Robot/Battery", Topic.DOUBLE, v);
                }
            } catch (Throwable ignored) {
                // hubs not ready yet
            }
            try {
                Thread.sleep(1000);
            } catch (InterruptedException e) {
                return;
            }
        }
    }
}
