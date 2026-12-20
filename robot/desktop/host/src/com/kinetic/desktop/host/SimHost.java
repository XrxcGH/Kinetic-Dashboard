package com.kinetic.desktop.host;

import com.kinetic.desktop.AppRestart;
import com.kinetic.desktop.DesktopRobot;
import com.kinetic.desktop.SimLog;
import com.kinetic.desktop.SimTime;
import com.kinetic.desktop.drive.DriveSpec;
import com.kinetic.desktop.hardware.MissingDevices;
import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.desktop.physics.HubCallCost;
import com.kinetic.desktop.physics.SimFile;
import com.kinetic.desktop.physics.SimPhysics;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerNotifier;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegister;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.LockSupport;

/**
 * The OpMode host (spec FS2): runs a team's unmodified OpModes on the laptop the way the Robot Controller app runs
 * them, with FIRST's own {@code OpModeManagerImpl} and the desktop SDK.
 *
 * <ul>
 *   <li><b>Discovery</b>: FIRST's class scan over the code path (TeamCode and every library jar) lists the annotated
 *   OpModes, skips {@code @Disabled} ones, and loads classes without running their static initializers; Sinister's
 *   scanners (Sloth, NextFTC, Pedro's tuning OpModes) run from its own hooks when it is in the code.</li>
 *   <li><b>Lifecycle</b>: each cycle runs FIRST's {@code runActiveOpMode} and then the event loop, as the Robot
 *   Controller's event loop thread does; INIT, START, and STOP are applied on that thread.</li>
 *   <li><b>Clock</b>: {@link SimClock}, lockstep or real time; {@code telemetry.update()} is a yield point too.</li>
 *   <li><b>Devices</b>: {@link ConfigBinder} builds the hardware map from the robot configuration.</li>
 *   <li><b>Physics</b> (with a sim file): {@link SimPhysics} drives the motors, mechanisms, servos, switches, and
 *   drivetrain on one battery, stepped each cycle; devices the sim file names that the configuration lacks are created
 *   first, and the hub call cost model ({@link HubCallCost}) paces the OpMode.</li>
 *   <li><b>Kinetic</b>: {@link KineticLink}; the team's own copy when the project has Kinetic installed, else the
 *   bundled library. Either way the core, {@code OpModeControl}, and the telemetry topics come from Kinetic's library
 *   code, never from a second core.</li>
 *   <li><b>Errors</b>: an exception in team code, a global error, and a stuck OpMode go to the {@link Listener}; a
 *   stuck OpMode also ends the run when FIRST's stuck-code monitor would restart the app ({@link AppRestart}), with a
 *   watchdog as the fallback.</li>
 * </ul>
 *
 * Call {@link #start()}, then either {@link #run()} (a loop thread, the normal case) or {@link #step()} from one thread
 * (tests), then {@link #close()}.
 */
public final class SimHost implements AutoCloseable {
    /** What the host reports. Every method has an empty default. */
    public interface Listener {
        default void notice(String text) { }

        default void log(char level, String tag, String message, Throwable error) { }

        /** {@code state} is INIT, RUNNING, or STOPPED. */
        default void opModeState(String opMode, String state) { }

        /** Team code threw: the OpMode is stopped, the simulator keeps running. */
        default void opModeError(String opMode, String message, Throwable error) { }

        /** FIRST's global error (the Driver Station's red line), when it changes. */
        default void globalError(String text) { }

        /** An OpMode did not stop; {@code stack} is its thread's stack. The run ends after this. */
        default void stuck(String opMode, String message, StackTraceElement[] stack) { }

        /** The run ended ({@code reason}: closed, stuck, or error). */
        default void stopped(String reason) { }
    }

    /** A plant stepped with the clock (motors, drivetrain, sensors: FS4 onward). */
    public interface Stepper {
        void step(long simNanos, long dtNanos);
    }

    /** How to run. */
    public static final class Options {
        SimClock.Mode mode = SimClock.Mode.REAL_TIME;
        long stepMillis = 1;
        long stallMillis = SimClock.DEFAULT_STALL_MILLIS;
        long stuckGraceMillis = 1000;
        OpModeRegister register;
        ConfigBinder binder;
        File configFile;
        File simFile;
        MotorModel.Catalog catalog;
        File kineticLibrary;
        int webPort = -1;
        boolean verboseLog;
        Listener listener;
        DesktopRobot robot;

        public Options mode(SimClock.Mode m) { mode = m; return this; }

        public Options stepMillis(long ms) { stepMillis = ms; return this; }

        /** How long the OpMode thread may run without a yield point before lockstep keeps real time. */
        public Options stallMillis(long ms) { stallMillis = ms; return this; }

        /**
         * The watchdog's grace: added to the OpMode's longest {@code msStuckDetect*} limit and FIRST's own wait before
         * the host calls it stuck, when FIRST's stuck-code monitor has not reported it first.
         */
        public Options stuckGraceMillis(long ms) { stuckGraceMillis = ms; return this; }

        /** The team's {@code FtcOpModeRegister} (may be null: most teams' register is empty). */
        public Options register(OpModeRegister r) { register = r; return this; }

        /** The robot's devices (default: none configured; every name is created and flagged). */
        public Options binder(ConfigBinder b) { binder = b; return this; }

        /**
         * The robot configuration XML, read when the host starts (after the host's log is in place, since reading it
         * runs FIRST's class scan for the device types). Ignored when {@link #binder} is given.
         */
        public Options configFile(File f) { configFile = f; return this; }

        /**
         * The robot's sim file (kinetic-sim.json): the host binds its physics (motors, mechanisms, servos, switches, the
         * drivetrain, and one battery), creates the devices it names that the configuration lacks, and paces the
         * OpMode by its hub calls. Null (the default): devices hold what the code writes, and nothing moves.
         */
        public Options simFile(File f) { simFile = f; return this; }

        /** Kinetic's motor catalog for the sim file's motors (null: the built-in rows only, with a warning). */
        public Options catalog(MotorModel.Catalog c) { catalog = c; return this; }

        /** Kinetic's library (classes folder or jar) for a project without Kinetic installed; null for none. */
        public Options kineticLibrary(File f) { kineticLibrary = f; return this; }

        /** The Robot Controller web server port when FTC Dashboard is in the code (8080); -1 for none. */
        public Options webPort(int p) { webPort = p; return this; }

        public Options verboseLog(boolean v) { verboseLog = v; return this; }

        public Options listener(Listener l) { listener = l; return this; }

        /** Runs on a robot already started in this JVM (tests) instead of starting one. */
        public Options robot(DesktopRobot r) { robot = r; return this; }
    }

    private static final String TAG = "KineticHost";

    private final Options options;
    private final Listener listener;
    private final SimClock clock;
    private final HostLog hostLog;
    private ConfigBinder binder;
    private final Gamepad gamepad1 = new Gamepad(), gamepad2 = new Gamepad();
    private final Gamepad[] gamepads = {gamepad1, gamepad2};
    private final Queue<Runnable> tasks = new ConcurrentLinkedQueue<Runnable>();
    private final List<Stepper> steppers = new CopyOnWriteArrayList<Stepper>();
    private final Notifications notifications = new Notifications();

    private SimLog.Sink previousSink;
    private SimTime.Driver previousDriver;
    private MissingDevices.Resolver previousResolver;
    private HardwareMap previousMap;
    private DesktopRobot robot;
    private boolean ownsRobot;
    private KineticLink link;
    private DesktopWebServer web;
    private Thread loopThread, watchdog;
    private volatile Thread stepThread;
    private volatile boolean started, running, closed;
    private volatile long cycleStart;
    private volatile String stopReason;
    private volatile String lastOpMode;
    private volatile Throwable lastError;
    private OpModeManagerNotifier.Notifications kineticListener;
    private SimPhysics physics;
    private AppRestart.Handler previousRestart;
    private boolean costInstalled, restartInstalled;
    private final AtomicBoolean stuckReported = new AtomicBoolean();
    private String lastGlobalError;
    private long lastSimNanos;

    public SimHost(Options options) {
        this.options = options;
        this.listener = options.listener != null ? options.listener : new Listener() { };
        this.clock = new SimClock(options.mode, options.stepMillis, options.stallMillis);
        this.clock.setNotices(this::notice);
        this.hostLog = new HostLog(new HostLog.Listener() {
            @Override
            public void log(char level, String tag, String message, Throwable error) {
                listener.log(level, tag, message, error);
            }

            @Override
            public void opModeError(String message, Throwable error) {
                // FIRST reports an OpMode's exception on each cycle until the OpMode is swapped out: report it once
                if (error != null && error == lastError) return;
                lastError = error;
                listener.opModeError(lastOpMode, message, error);
            }
        }, options.verboseLog);
        this.binder = options.binder;
    }

    public SimClock clock() {
        return clock;
    }

    public ConfigBinder binder() {
        return binder;
    }

    public DesktopRobot robot() {
        return robot;
    }

    public OpModeManagerImpl manager() {
        return robot.opModeManager();
    }

    /** The gamepads the OpModes see (a controller or the app writes into them). */
    public Gamepad gamepad1() {
        return gamepad1;
    }

    public Gamepad gamepad2() {
        return gamepad2;
    }

    public void addStepper(Stepper s) {
        steppers.add(s);
    }

    /** The robot's physics, or null when no sim file was given (or it could not be read). */
    public SimPhysics physics() {
        return physics;
    }

    /** The Kinetic server's port, or -1 when no core runs. */
    public int kineticPort() {
        return link == null ? -1 : link.port();
    }

    /** The Robot Controller web server's port (FTC Dashboard at /dash), or -1. */
    public int webPort() {
        return web == null ? -1 : web.port();
    }

    /** True when the core is the team's own copy of Kinetic (installed in the project). */
    public boolean teamKinetic() {
        return link != null && !link.isBundled();
    }

    public boolean isRunning() {
        return running;
    }

    /** Why the run ended, or null while it runs. */
    public String stopReason() {
        return stopReason;
    }

    // ------------------------------------------------------------------------------------------------ start

    /** Boots the simulated Robot Controller (class scan, hooks, event loop), Kinetic, and the devices. */
    public synchronized SimHost start() throws Exception {
        if (started) throw new IllegalStateException("the host was already started");
        started = true;
        previousSink = SimLog.sink();
        SimLog.install(hostLog);
        TimerHold.hold();
        previousDriver = SimTime.driver();
        SimTime.install(clock);
        previousResolver = MissingDevices.resolver();
        ClassLoader loader = SimHost.class.getClassLoader();
        try {
            if (binder == null) {
                binder = options.configFile != null ? ConfigBinder.fromFile(options.configFile) : ConfigBinder.empty();
            }
            binder.install();
            if (options.simFile != null) bindPhysics(options.simFile);
            previousRestart = AppRestart.handler();
            AppRestart.install(this::restartRequested);
            restartInstalled = true;
            if (options.robot == null && options.webPort >= 0 && dashboardPresent(loader)) {
                web = new DesktopWebServer(options.webPort);
                try {
                    web.start();
                } catch (IllegalStateException e) {
                    notice(e.getMessage() + " FTC Dashboard's page is not served.");
                    web = null;
                }
            }
            if (options.robot != null) {
                robot = options.robot;
            } else {
                robot = DesktopRobot.start(options.register, web);
                ownsRobot = true;
            }
            if (web != null) notice("FTC Dashboard: http://localhost:" + web.port() + "/dash");
            if (KineticLink.installed(loader)) {
                link = KineticLink.team(loader); // the team's hooks ran in FIRST's hook scan
            } else if (options.kineticLibrary != null) {
                link = KineticLink.bundled(options.kineticLibrary, loader);
                link.fireCreateHooks(robot.eventLoop());
            }
            if (link != null) link.markSimulated();
            OpModeManagerImpl m = manager();
            previousMap = m.getHardwareMap();
            m.setHardwareMap(binder.hardwareMap());
            // Kinetic's listener wraps the OpMode's telemetry and holds its lock in update(), so the desktop SDK's
            // SimTelemetry defers that update's yield to the OpMode's next yield point (no park under the lock); the host
            // calls Kinetic's listener itself, before its own reports, so the order is the same on every run
            Object platform = link == null ? null : link.opModeListener();
            if (platform instanceof OpModeManagerNotifier.Notifications) {
                kineticListener = (OpModeManagerNotifier.Notifications) platform;
                m.unregisterListener(kineticListener);
            }
            m.registerListener(notifications);
            clock.setActiveOpMode(m::getActiveOpMode);
            String skipped = hostLog.takeSkippedSummary();
            if (skipped != null) listener.log(SimLog.INFO, TAG, skipped, null);
            drainNotices();
        } catch (Exception | Error e) {
            restore();
            throw e;
        }
        running = true;
        watchdog = new Thread(this::watch, "Kinetic host watchdog");
        watchdog.setDaemon(true);
        watchdog.start();
        return this;
    }

    /**
     * The sim file's physics: the devices it names that the configuration lacks are created first (flagged as created
     * devices are), then one binder drives the motors, mechanisms, servos, switches, and drivetrain on one battery,
     * stepped by each host cycle's simulated time; the hub call cost model paces the OpMode thread.
     */
    private void bindPhysics(File simFile) {
        String json;
        SimFile file;
        try {
            json = new String(Files.readAllBytes(simFile.toPath()), StandardCharsets.UTF_8);
            file = SimFile.parse(json);
        } catch (IOException | IllegalArgumentException e) {
            notice("The sim file " + simFile.getName() + " was not used: " + e.getMessage() + " Nothing moves in this run.");
            return;
        }
        MotorModel.Catalog catalog = options.catalog != null ? options.catalog : MotorModel.Catalog.builtInOnly();
        DriveSpec drive = null;
        if (!file.drivetrainMotors().isEmpty()) {
            try {
                drive = DriveSpec.fromSimFile(json, catalog);
            } catch (IllegalArgumentException e) {
                notice("The drivetrain is not simulated: " + e.getMessage());
            }
        }
        binder.addSimDevices(file, drive);
        physics = SimPhysics.bind(binder.hardware(), file, drive, catalog);
        binder.attachSensors(physics);
        for (String w : physics.warnings()) notice(w);
        final HubCallCost cost = new HubCallCost();
        SimHub.setCallListener((hub, what) -> {
            cost.onHubCall(hub, what);
            clock.hubCalled();
        });
        costInstalled = true;
        physics.assignLinks(cost);
        clock.setCost(cost);
        final SimPhysics p = physics;
        addStepper((now, dt) -> p.step(dt / 1e9));
    }

    private static boolean dashboardPresent(ClassLoader loader) {
        try {
            Class.forName("com.acmerobotics.dashboard.FtcDashboard", false, loader);
            return true;
        } catch (ClassNotFoundException | LinkageError e) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ OpModes

    /** The OpModes the Driver Station would list (name order), without the stop placeholder. */
    public List<OpModeMeta> opModes() {
        List<OpModeMeta> out = new ArrayList<OpModeMeta>();
        for (OpModeMeta m : RegisteredOpModes.getInstance().getOpModes()) {
            if (m.name.startsWith("$")) continue; // FIRST's placeholders ($Stop$Robot$, $Manual$Control$)
            out.add(m);
        }
        out.sort((a, b) -> a.name.compareTo(b.name));
        return out;
    }

    /** INIT (applied on the loop thread at the next cycle, as the Driver Station's command is). */
    public void init(String name) {
        tasks.add(() -> manager().initOpMode(name));
    }

    /** START of the OpMode in INIT. */
    public void startOpMode() {
        tasks.add(() -> manager().startActiveOpMode());
    }

    /** STOP, as the Driver Station's button does (FIRST stops the OpMode and returns to the stop placeholder). */
    public void stopOpMode() {
        tasks.add(() -> manager().initOpMode(OpModeManagerImpl.DEFAULT_OP_MODE_NAME));
    }

    /** The active OpMode's name, or null when none (the stop placeholder) is active. */
    public String activeOpMode() {
        String n = manager().getActiveOpModeName();
        return OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(n) ? null : n;
    }

    /** The link to Kinetic's library and its OpModeControl, what the app drives (null when no library runs). */
    KineticLink kinetic() {
        return link;
    }

    // ------------------------------------------------------------------------------------------------ the loop

    /**
     * One cycle of the Robot Controller's event loop thread: queued commands, FIRST's {@code runActiveOpMode}, the
     * event loop, then the clock and the plants. Lockstep: the OpMode thread runs to its next yield point at the end.
     */
    public void step() throws InterruptedException {
        if (!running) return;
        stepThread = Thread.currentThread();
        try {
            cycleStart = System.nanoTime();
            try {
                // a command runs on this thread, as the Driver Station's do (FIRST's STOP waits for the OpMode here)
                for (Runnable r; (r = tasks.poll()) != null; ) r.run();
                if (Thread.interrupted() && !running) return; // the watchdog ended a stuck stop
                manager().runActiveOpMode(gamepads, gamepad1, gamepad2);
                if (Thread.interrupted() && !running) return;
                clock.awaitOpMode();
                robot.eventLoop().loop();
            } finally {
                cycleStart = 0;
            }
            afterCycle();
            long before = clock.nanoTime();
            clock.advance();
            long now = clock.nanoTime();
            long dt = lastSimNanos == 0 ? now - before : now - lastSimNanos;
            lastSimNanos = now;
            for (Stepper s : steppers) s.step(now, dt);
            clock.resumeOpMode();
        } catch (InterruptedException e) {
            if (running) throw e;
        } catch (RuntimeException e) {
            // FIRST's manager handles team code's exceptions itself; this is the simulator's own failure
            listener.log(SimLog.ERROR, TAG, "The simulator's event loop failed: " + e, e);
            end("error");
        } finally {
            stepThread = null;
        }
    }

    /** Runs the loop on its own thread until {@link #close()} or a stuck OpMode. */
    public synchronized void run() {
        if (loopThread != null) return;
        loopThread = new Thread(() -> {
            long period = clock.stepNanos();
            long next = System.nanoTime();
            while (running) {
                try {
                    step();
                } catch (InterruptedException e) {
                    break;
                }
                if (clock.mode() == SimClock.Mode.REAL_TIME) {
                    next += period;
                    long wait = next - System.nanoTime();
                    if (wait > 0) LockSupport.parkNanos(wait);
                    else if (wait < -50 * period) next = System.nanoTime(); // far behind: do not try to catch up
                }
            }
        }, "Kinetic event loop");
        loopThread.start();
    }

    /** Waits for the loop thread to end (a stuck OpMode or {@link #close()}). */
    public void join(long millis) throws InterruptedException {
        Thread t = loopThread;
        if (t != null) t.join(millis);
    }

    private void afterCycle() {
        if (RobotLog.hasGlobalErrorMsg()) {
            String g = RobotLog.getGlobalErrorMsg();
            if (!g.equals(lastGlobalError)) {
                lastGlobalError = g;
                listener.globalError(g);
            }
        } else {
            lastGlobalError = null;
        }
        drainNotices();
    }

    private void drainNotices() {
        if (binder != null) for (String n : binder.takeNotices()) notice(n);
        String skipped = hostLog.takeSkippedSummary();
        if (skipped != null) listener.log(SimLog.INFO, TAG, skipped, null);
    }

    private void notice(String text) {
        listener.notice(text);
    }

    // ------------------------------------------------------------------------------------------------ stuck OpModes

    /**
     * FIRST's stuck-code monitor gives an OpMode its {@code msStuckDetect*} limit, tries to stop it, sets the global
     * error, waits a second, and restarts the app ({@link AppRestart}): the host reports the OpMode with its thread's
     * stack and ends the run there. Called on the monitor's thread.
     */
    private void restartRequested(int exitCode) {
        if (!running) return;
        reportStuck("FIRST's stuck-code check gave up on it");
    }

    /**
     * The fallback when FIRST's monitor does not fire: the loop thread stayed in one cycle longer than the OpMode's
     * longest {@code msStuckDetect*} limit, the monitor's own wait, and a grace period.
     */
    private void watch() {
        while (running) {
            try {
                Thread.sleep(50);
            } catch (InterruptedException e) {
                return;
            }
            long cs = cycleStart;
            if (cs == 0) continue;
            long limitMs = stuckLimitMillis();
            if (System.nanoTime() - cs < TimeUnit.MILLISECONDS.toNanos(limitMs)) continue;
            if (cycleStart != cs) continue;
            reportStuck("it did not finish within " + limitMs + " ms");
            return;
        }
    }

    /** Reports the stuck OpMode once (FIRST's monitor or the watchdog, whichever is first) and ends the run. */
    private void reportStuck(String why) {
        if (!stuckReported.compareAndSet(false, true)) return;
        String name = lastOpMode != null ? lastOpMode : String.valueOf(manager().getActiveOpModeName());
        StackTraceElement[] stack = opModeThreadStack();
        String g = RobotLog.hasGlobalErrorMsg() ? RobotLog.getGlobalErrorMsg() : null;
        String message = "The OpMode \"" + name + "\" is stuck: " + why + ". Its code is still running"
                + " (a loop that does not check opModeIsActive() or isStopRequested(), or a call that does not"
                + " return). On a robot the Robot Controller app restarts; the simulator ended the run."
                + (g != null ? " " + g : "");
        listener.stuck(name, message, stack);
        end("stuck");
        Thread t = stepThread;
        if (t != null) t.interrupt(); // FIRST's stop wait ends on an interrupt
    }

    /** What FIRST's monitor adds to a stuck limit before it restarts the app: its 100 ms stop try and 1 s wait. */
    static final long FIRST_GIVE_UP_MILLIS = 1100;

    /**
     * How long one cycle may last before the watchdog calls the active OpMode stuck: its longest stuck limit, FIRST's
     * wait before the restart, and the grace (so FIRST's monitor reports first).
     */
    private long stuckLimitMillis() {
        OpMode a = activeOrNull();
        long limit = 900;
        if (a != null) {
            limit = Math.max(Math.max(a.msStuckDetectInit, a.msStuckDetectInitLoop),
                    Math.max(Math.max(a.msStuckDetectStart, a.msStuckDetectLoop), a.msStuckDetectStop));
        }
        return limit + FIRST_GIVE_UP_MILLIS + options.stuckGraceMillis;
    }

    private OpMode activeOrNull() {
        try {
            return manager().getActiveOpMode();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static StackTraceElement[] opModeThreadStack() {
        StackTraceElement[] best = new StackTraceElement[0];
        for (Map.Entry<Thread, StackTraceElement[]> e : Thread.getAllStackTraces().entrySet()) {
            Thread t = e.getKey();
            if (!SimClock.OP_MODE_THREAD.equals(t.getName()) || !t.isAlive()) continue;
            best = e.getValue();
            if (t.getState() == Thread.State.RUNNABLE) break;
        }
        return best;
    }

    private void end(String reason) {
        if (stopReason == null) stopReason = reason;
        running = false;
        clock.release();
    }

    // ------------------------------------------------------------------------------------------------ close

    /** Stops the active OpMode, ends the loop, and restores what the host installed. Safe to call twice. */
    @Override
    public synchronized void close() {
        if (closed || !started) return;
        closed = true;
        boolean wasRunning = running;
        Thread t = loopThread;
        if (wasRunning && robot != null) {
            stopOpMode();
            // wait past the stuck limit, so the watchdog (still running) reports an OpMode that ignores STOP
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(stuckLimitMillis() + 500);
            if (t == null) {
                // stepped by the caller: finish the stop here
                try {
                    while (running && activeOpMode() != null && System.nanoTime() < end) step();
                    step();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            } else {
                while (activeOpMode() != null && running && System.nanoTime() < end) {
                    LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(5));
                }
            }
        }
        end(stopReason != null ? stopReason : "closed");
        if (t != null && t != Thread.currentThread()) {
            try {
                t.join(3000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            if (t.isAlive() && !"stuck".equals(stopReason)) {
                // still in FIRST's stop wait: shutting the Robot Controller down would wait for the OpMode forever
                listener.log(SimLog.WARN, TAG, "The event loop did not end: an OpMode is still running.", null);
                stopReason = "stuck";
                t.interrupt();
            }
        }
        if (watchdog != null) watchdog.interrupt();
        restore();
        listener.stopped(stopReason);
    }

    private void restore() {
        clock.release();
        if (restartInstalled) {
            AppRestart.install(previousRestart);
            restartInstalled = false;
        }
        if (costInstalled) {
            HubCallCost.uninstall();
            clock.setCost(null);
            costInstalled = false;
        }
        if (robot != null) {
            try {
                manager().unregisterListener(notifications);
                if (kineticListener != null) manager().registerListener(kineticListener);
                if (!ownsRobot) {
                    manager().setHardwareMap(previousMap);
                    // leave no OpMode thread behind on a robot this host did not start (another test's clock would see it)
                    OpMode a = manager().getActiveOpMode();
                    if (a != null && OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(manager().getActiveOpModeName())) {
                        KineticOpModeAccess.stop(a);
                    }
                }
            } catch (RuntimeException ignored) {
                // the robot is going away
            }
            if (ownsRobot && "stuck".equals(stopReason)) {
                // FIRST's teardown would wait for the stuck OpMode thread forever; the process ends instead
                listener.log(SimLog.WARN, TAG, "The Robot Controller was not shut down: an OpMode is still running.", null);
            } else if (ownsRobot) {
                try {
                    robot.stop();
                } catch (RuntimeException e) {
                    listener.log(SimLog.WARN, TAG, "The Robot Controller did not shut down cleanly: " + e, e);
                }
            }
        }
        if (link != null) {
            link.fireDestroyHook();
            if (ownsRobot) link.stopCore();
            link.close();
        }
        if (web != null) web.stop();
        MissingDevices.install(previousResolver);
        SimTime.install(previousDriver);
        SimLog.install(previousSink);
    }

    /** The host's view of FIRST's OpMode events: wraps telemetry and reports states. */
    private final class Notifications implements OpModeManagerNotifier.Notifications {
        private volatile OpMode current;

        @Override
        public void onOpModePreInit(OpMode opMode) {
            forward(k -> k.onOpModePreInit(opMode));
            String name = name();
            if (name == null || opMode == null) return;
            binder.resetOffMapForOpMode(); // FIRST resets the hardware map's devices at INIT; these are not in it
            lastOpMode = name;
            current = opMode;
            // a linear OpMode's telemetry.update() is a yield point through the desktop SDK's SimTelemetry, which stays
            // the OpMode's real TelemetryImpl; an iterative OpMode yields only at its loop boundary
            listener.opModeState(name, "INIT");
        }

        @Override
        public void onOpModePreStart(OpMode opMode) {
            forward(k -> k.onOpModePreStart(opMode));
            String name = name();
            if (name != null) listener.opModeState(name, "RUNNING");
        }

        @Override
        public void onOpModePostStop(OpMode opMode) {
            forward(k -> k.onOpModePostStop(opMode));
            if (opMode == null || opMode != current) return;
            current = null;
            listener.opModeState(lastOpMode, "STOPPED");
        }

        private void forward(java.util.function.Consumer<OpModeManagerNotifier.Notifications> call) {
            OpModeManagerNotifier.Notifications k = kineticListener;
            if (k == null) return;
            try {
                call.accept(k);
            } catch (RuntimeException e) {
                listener.log(SimLog.WARN, TAG, "Kinetic's OpMode listener failed: " + e, e);
            }
        }

        private String name() {
            String n = manager().getActiveOpModeName();
            return n == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(n) ? null : n;
        }
    }
}
