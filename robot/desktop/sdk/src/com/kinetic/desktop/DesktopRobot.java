package com.kinetic.desktop;

import android.app.Activity;
import android.app.Application;

import com.qualcomm.ftccommon.ClassManagerFactory;
import com.qualcomm.ftccommon.FtcEventLoop;
import com.qualcomm.ftccommon.configuration.RobotConfigFile;
import com.qualcomm.ftccommon.configuration.RobotConfigFileManager;
import com.qualcomm.hardware.HardwareFactory;
import com.qualcomm.robotcore.eventloop.EventLoopManager;
import com.qualcomm.robotcore.eventloop.opmode.EventLoopManagerClient;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegister;
import com.qualcomm.robotcore.robot.RobotState;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.WebServer;

import org.firstinspires.ftc.ftccommon.internal.AnnotatedHooksClassFilter;
import org.firstinspires.ftc.robotcore.internal.opmode.OnBotJavaHelper;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.io.File;
import java.io.IOException;
import java.lang.reflect.Method;

/**
 * Starts a simulated Robot Controller the way FIRST's Robot Controller activity does, so that library and team hooks
 * run in the robot's order:
 *
 * <ol>
 *   <li>the class scan over the code path (OpModes, device types, hooks, Blocks), once per JVM;</li>
 *   <li>{@code @OnCreate} hooks;</li>
 *   <li>{@code @OnCreateMenu} hooks, with a {@link DesktopMenu} the host can show;</li>
 *   <li>the active configuration (installed from {@link DesktopEnv#CONFIG} when given) handed to a
 *   {@code HardwareFactory};</li>
 *   <li>a new {@link FtcEventLoop} and its {@code @OnCreateEventLoop} hooks;</li>
 *   <li>an {@link EventLoopManager} and the event loop's init (OpMode registration and the OpMode list);</li>
 *   <li>{@code @WebHandlerRegistrar} hooks, when the host gives a web server.</li>
 * </ol>
 *
 * <p>The host then sets the simulated hardware map on {@link #opModeManager()} and drives OpModes in place of FIRST's
 * event loop thread: {@code opModeManager().runActiveOpMode(...)} with its gamepads, then {@code eventLoop().loop()},
 * once per cycle (on a robot FIRST's {@code loop()} makes the first call itself). {@link #stop()} tears down and runs
 * the {@code @OnDestroy} hooks.</p>
 */
public final class DesktopRobot {
    private static final String TAG = "DesktopRobot";
    private static final Object SCAN_LOCK = new Object();
    private static boolean scanned;
    private static long scanMillis;

    private final Application application;
    private final Activity activity;
    private final DesktopMenu menu = new DesktopMenu();
    private final FtcEventLoop eventLoop;
    private final EventLoopManager eventLoopManager;
    private final WebServer webServer;

    private DesktopRobot(OpModeRegister register, WebServer webServer) throws Exception {
        this.webServer = webServer;
        this.application = AppUtil.getInstance().getApplication();
        this.activity = AppUtil.getInstance().getRootActivity();
        scanClasses();
        AnnotatedHooksClassFilter hooks = AnnotatedHooksClassFilter.getInstance();
        openHooks();
        hooks.callOnCreateMethods(application);
        openHooks();
        hooks.callOnCreateMenuMethods(activity, menu);

        RobotConfigFileManager cfgFileMgr = new RobotConfigFileManager(activity);
        installConfig(cfgFileMgr);
        RobotConfigFile file = cfgFileMgr.getActiveConfig();
        HardwareFactory hardwareFactory = new HardwareFactory(application);
        hardwareFactory.setXmlPullParser(file.getXml());

        eventLoop = new FtcEventLoop(hardwareFactory, register != null ? register : manager -> { }, null, activity);
        openHooks();
        hooks.callOnCreateEventLoopMethods(activity, eventLoop);

        eventLoopManager = new EventLoopManager(application, new Client(), eventLoop);
        openHooks();
        eventLoop.init(eventLoopManager);
        markRunning(eventLoopManager);

        if (webServer != null) {
            openHooks();
            hooks.callWebHandlerRegistrarMethods(activity, webServer.getWebHandlerManager());
        }
    }

    /** Starts a simulated Robot Controller; {@code register} may be null (most teams' register is empty). */
    public static DesktopRobot start(OpModeRegister register) throws Exception {
        return new DesktopRobot(register, null);
    }

    /** Starts one that also registers library web handlers (FTC Dashboard's) on the host's web server. */
    public static DesktopRobot start(OpModeRegister register, WebServer webServer) throws Exception {
        return new DesktopRobot(register, webServer);
    }

    /**
     * Runs FIRST's class scan over the code path once: annotated OpModes, device types (the device-tag table),
     * hooks, and Blocks. Later calls return at once.
     */
    public static void scanClasses() {
        synchronized (SCAN_LOCK) {
            if (scanned) return;
            long t = System.nanoTime();
            ClassManagerFactory.registerFilters();
            ClassManagerFactory.processAllClasses();
            scanMillis = (System.nanoTime() - t) / 1_000_000;
            scanned = true;
            RobotLog.ii(TAG, "class scan took %d ms", scanMillis);
        }
    }

    /** How long the class scan took, in milliseconds (0 before it runs). */
    public static long scanMillis() {
        synchronized (SCAN_LOCK) { return scanMillis; }
    }

    /** Copies the host's configuration file into the robot's configuration folder and makes it active. */
    private static void installConfig(RobotConfigFileManager mgr) throws IOException {
        File src = DesktopEnv.config();
        if (src == null) return;
        if (!src.isFile()) throw new IOException("configuration file not found: " + src);
        File dst = RobotConfigFileManager.getFullPath(RobotConfigFileManager.stripFileNameExtension(src.getName()));
        if (!src.getCanonicalFile().equals(dst.getCanonicalFile())) AppUtil.getInstance().copyFile(src, dst);
        mgr.setActiveConfig(new RobotConfigFile(mgr, dst.getName()));
    }

    /**
     * Lets FIRST's filters call every hook and {@code @OpModeRegistrar} method they hold. Android lets reflection call
     * a public static method of a class that is not public (Kotlin {@code object} call sites, which Sinister adds);
     * the desktop JVM refuses unless the method is marked accessible. Run before each round of hook calls, since
     * libraries add hooks while hooks run.
     */
    static void openHooks() {
        openAll(AnnotatedHooksClassFilter.getInstance());
        openAll(org.firstinspires.ftc.robotcore.internal.opmode.AnnotatedOpModeClassFilter.getInstance());
    }

    /** Every collection of methods the filter holds, read field by field (libraries may swap a set for their own). */
    private static void openAll(Object filter) {
        for (java.lang.reflect.Field f : filter.getClass().getDeclaredFields()) {
            if (java.lang.reflect.Modifier.isStatic(f.getModifiers()) || !Iterable.class.isAssignableFrom(f.getType())) continue;
            try {
                f.setAccessible(true);
                open(f.get(filter));
            } catch (ReflectiveOperationException | RuntimeException e) {
                RobotLog.ww(TAG, "could not open %s.%s: %s", filter.getClass().getSimpleName(), f.getName(), e);
            }
        }
    }

    private static void open(Object o) {
        if (o instanceof Method) {
            ((Method) o).setAccessible(true);
        } else if (o instanceof Iterable) {
            synchronized (o) {
                for (Object x : (Iterable<?>) o) open(x);
            }
        }
    }

    /** What FIRST's event loop thread sets once init succeeds; the desktop does not start that thread. */
    private static void markRunning(EventLoopManager m) {
        try {
            Method change = EventLoopManager.class.getDeclaredMethod("changeState", RobotState.class);
            change.setAccessible(true);
            change.invoke(m, RobotState.RUNNING);
        } catch (ReflectiveOperationException | RuntimeException e) {
            RobotLog.ww(TAG, "could not mark the robot running: %s", e);
        }
    }

    public FtcEventLoop eventLoop() { return eventLoop; }

    public EventLoopManager eventLoopManager() { return eventLoopManager; }

    public OpModeManagerImpl opModeManager() { return eventLoop.getOpModeManager(); }

    /** The Robot Controller menu that {@code @OnCreateMenu} hooks filled (FTC Dashboard adds its items here). */
    public DesktopMenu menu() { return menu; }

    /** Stops the active OpMode, tears the event loop down, and runs the {@code @OnDestroy} hooks. */
    public void stop() {
        try {
            eventLoop.teardown();
        } catch (Exception e) {
            RobotLog.ee(TAG, e, "event loop teardown failed");
        } finally {
            openHooks();
            AnnotatedHooksClassFilter.getInstance().callOnDestroyMethods(activity);
        }
    }

    private final class Client implements EventLoopManagerClient {
        @Override public WebServer getWebServer() { return webServer; }

        @Override public OnBotJavaHelper getOnBotJavaHelper() { return null; }
    }
}
