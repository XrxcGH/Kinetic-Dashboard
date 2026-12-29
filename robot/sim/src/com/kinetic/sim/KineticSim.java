// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticDrive;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticRoles;
import com.kinetic.KineticTopic;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticClock;
import com.kinetic.auto.KineticCommands;
import com.kinetic.core.AssetProvider;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceProvider;
import com.kinetic.core.GamepadSink;
import com.kinetic.core.GamepadState;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.OpModeControl;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.ServerConfig;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.DemoConstants.Shooter;
import com.kinetic.sim.interop.InteropDemo;
import com.kinetic.sim.physics.DrivePlant;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Random;
import java.util.concurrent.ConcurrentLinkedQueue;

import static com.kinetic.sim.SimMath.clamp;
import static com.kinetic.sim.SimMath.round2;
import static com.kinetic.sim.SimMath.wrap;

/**
 * Laptop simulator of a Kinetic robot: runs the real Kinetic core with fake OpModes, physics, devices, gamepad
 * injection, a Limelight MJPEG stream, and demo tunables, so the desktop app can be developed without a robot.
 * {@link SimOptions} reads the command line (--help lists every option) and builds the simulator; this class runs it:
 * the server, the main loop, the OpModes, and the demo robot's own step.
 *
 * <p>The parts: {@link RouteFollower} drives the demo autonomous routes ({@link SimRoute}) and {@link SimAuto} the Auto
 * Builder autos, {@link SimLimelight} is the camera, {@link SimOdometry} the measured pose, {@link SimTester} the
 * Device Tester, {@link SimHubs} the hubs and the fault toggles, {@link SimDevices} the device list, and
 * {@link SimTelemetry} the Driver Station lines. {@link DriveRig}, {@link MechanismRig}, and {@link TemplateRobot} are
 * the drive, mechanisms, and template profiles, and {@link PhysicsFlywheel} is --physics-flywheel.
 *
 * <p>Every noise source has its own generator, seeded from --seed, so an option that adds one leaves the other values
 * of a seeded run as they were.
 */
public final class KineticSim {
    static final double DT = 0.02;
    /** DT in milliseconds and nanoseconds, for the real-time loop in run(). */
    static final double DT_MS = DT * 1000;
    static final long DT_NS = Math.round(DT * 1e9);
    // BIOBUZZ 2026-27 field, measured from the official field CAD (dimensions only; the CAD is not distributed):
    // 141.348 in square, Pedro frame, origin at the RED audience corner.
    static final double FIELD = 141.348;
    // Aim point of each alliance's UP cell at match start (RED HIVE axis x = 57.924 in).
    static final double RED_GOAL_X = 57.924, RED_GOAL_Y = 54.156;
    static final double BLUE_GOAL_X = 83.424, BLUE_GOAL_Y = 87.192;
    // Center of the AprilTag sticker on each alliance's UP cell at match start (official field CAD, Pedro frame, inches).
    static final double RED_TAG_X = 57.932, RED_TAG_Y = 57.787, BLUE_TAG_X = 83.432, BLUE_TAG_Y = 83.561, TAG_Z = 49.666;
    // RED start: centered on the HIVE axis, facing the audience wall, front 0.25 in off the audience wall (the demo robot
    // is 17.5 in long).
    static final double RED_START_X = 57.924, RED_START_Y = 9.0, RED_START_H = -Math.PI / 2;
    volatile boolean blue;

    double goalX() {
        return blue ? BLUE_GOAL_X : RED_GOAL_X;
    }

    double goalY() {
        return blue ? BLUE_GOAL_Y : RED_GOAL_Y;
    }

    final KineticCore core = KineticCore.get();
    /** A fixed seed, so the sim's sensor noise repeats from run to run. */
    static final long SIM_SEED = 12345L;
    final Random rnd = new Random(SIM_SEED);
    /**
     * Noise of the vision pose ("Field/Limelight") only. Its own generator, so {@link #rnd}
     * draws the same sequence with or without the vision noise.
     */
    final Random visionRnd = new Random(5045);
    /** XOR of the two default seeds: {@link #visionSeed} maps {@link #SIM_SEED} to the vision generator's 5045. */
    static final long VISION_SEED_MASK = SIM_SEED ^ 5045L;
    /**
     * Noise of the robot-health model ({@link SimHubs}: hub input voltage) and the "Sim/Loop delay ms" jitter. Its own
     * generator, so {@link #rnd} and {@link #visionRnd} are not disturbed. Used on the sim thread only.
     */
    final Random diagRnd = new Random(diagSeed(SIM_SEED));
    /** XOR mask from --seed to the robot-health generator's seed. */
    static final long DIAG_SEED_MASK = 0x6B74L;
    /**
     * Noise of the simulated camera ({@link SimCamera}: detections, capture age, the MegaTag 1 pose) and of the
     * odometry drift. Its own generator, so {@link #rnd} and {@link #visionRnd} are not disturbed. Used on the sim
     * thread only.
     */
    final Random simCameraRnd = new Random(simCameraSeed(SIM_SEED));
    /** XOR mask from --seed to the simulated camera's generator seed. */
    static final long SIM_CAMERA_SEED_MASK = 0x5C3AL;
    /** XOR mask from --seed to the odometry error model's own generator seed. */
    static final long ODOMETRY_ERROR_SEED_MASK = 0x0D0EL;
    /** The seed the odometry error model starts from (set by {@link #applySeed}). */
    long odometryErrorSeed = odometryErrorSeed(SIM_SEED);

    /** The odometry error model's generator seed for a --seed value. */
    static long odometryErrorSeed(long seed) {
        return seed ^ ODOMETRY_ERROR_SEED_MASK;
    }

    /** The simulated camera's generator seed for a --seed value. */
    static long simCameraSeed(long seed) {
        return seed ^ SIM_CAMERA_SEED_MASK;
    }

    /** The vision generator's seed for a --seed value (5045 for the default seed, so default output is unchanged). */
    static long visionSeed(long seed) {
        return seed ^ VISION_SEED_MASK;
    }

    /** The robot-health generator's seed for a --seed value. */
    static long diagSeed(long seed) {
        return seed ^ DIAG_SEED_MASK;
    }

    /** Re-seeds every noise source from --seed (setSeed gives the same sequence as a new generator with that seed). */
    void applySeed(long seed) {
        rnd.setSeed(seed);
        visionRnd.setSeed(visionSeed(seed));
        diagRnd.setSeed(diagSeed(seed));
        simCameraRnd.setSeed(simCameraSeed(seed));
        odometryErrorSeed = odometryErrorSeed(seed); // read when SimOdometry.useError makes the model
    }

    final long startMs = System.currentTimeMillis();

    // pose (pedro frame, inches/radians): read by the camera thread
    volatile double poseX = RED_START_X, poseY = RED_START_Y, heading = RED_START_H;

    // shooter
    double flywheelTps, targetTps, lastShotT;
    int shots;
    boolean feeding, atSpeed, atSpeedNotified;
    /** The demo battery's resting volts: a charged pack, steady while nothing runs. */
    static final double BATTERY_REST_V = 12.9;
    /** --low-battery: the resting volts of a tired pack, below the app's 12.6 V and the sim's 12.4 V low notice. */
    static final double LOW_BATTERY_REST_V = 12.35;
    /** How far the resting level falls per second of full load (load 1), and the lowest it falls to. */
    static final double BATTERY_DRAIN_V_PER_S = 0.001, BATTERY_FLOOR_V = 12.2;
    /** How far the battery sags per unit of load while the motors run (volts). */
    static final double BATTERY_SAG_V = 0.35;
    /** Below this resting level the sim sends its "Low battery" notice once. */
    static final double LOW_BATTERY_NOTICE_V = 12.4;
    /** The battery's resting volts before any drain (--low-battery sets {@link #LOW_BATTERY_REST_V}). */
    double batteryRestV = BATTERY_REST_V;
    /** Volts the resting level has drained so far, from the load the motors drew. */
    double batteryDrainedV;
    double battery = BATTERY_REST_V;
    boolean lowBatteryNotified;
    final List<String> recordedRows = new ArrayList<String>();

    // gamepads (null = released)
    volatile GamepadState gamepad1, gamepad2;
    /** The Driver Station gamepads the gamepad monitor reads (the injected pads, else the demo, else neutral). */
    final SimGamepads simGamepads = new SimGamepads(new SimGamepads.Pads() {
        @Override
        public GamepadState pad(int slot) {
            return slot == 1 ? gamepad1 : slot == 2 ? gamepad2 : null;
        }
    });
    /** --demo-gamepad: the default of the "Sim/Demo gamepad" toggle. */
    boolean demoGamepadDefault;
    static final String DEMO_GAMEPAD = "Sim/Demo gamepad";

    // OpMode state machine (only touched on the sim thread)
    final ConcurrentLinkedQueue<Runnable> commands = new ConcurrentLinkedQueue<Runnable>();
    String active;
    String state = "STOPPED";
    double stateT0;
    double loopMs = 20;
    /** The route step last sent as the progress topic (-1: none runs). */
    int lastStepSent = Integer.MIN_VALUE;

    // devices: name -> {power, positionTicks, velocityTps}
    final Map<String, double[]> motors = new LinkedHashMap<String, double[]>();
    final Map<String, double[]> crServos = new LinkedHashMap<String, double[]>();
    /** Positional servos: name -> {position} (the mechanisms profile's wrist; none on the demo robot). */
    final Map<String, double[]> servos = new LinkedHashMap<String, double[]>();

    // the simulator's parts
    final SimDevices devices = new SimDevices(this);
    final SimTester tester = new SimTester(this);
    final SimLimelight vision = new SimLimelight(this);
    final SimOdometry odometry = new SimOdometry(this);
    final RouteFollower follower = new RouteFollower(this);
    final SimSolo solo = new SimSolo(this);
    /** The hubs, their readings, and the fault toggles (the hardware monitor the core calls); --hubs replaces it. */
    SimHubs simHubs = new SimHubs(this, SimHubs.DEFAULT_HUBS);
    /** --profile drive: the drive plant, its IO, faults, and the Drive Tuning runner (null for the demo). */
    DriveRig driveRig;
    /** --profile mechanisms: the mechanism plants, their devices, faults, and the mechanism runner (null otherwise). */
    MechanismRig mechRig;
    /** --profile template: the starter template's robot on {@link #driveRig}'s plant (null otherwise). */
    TemplateRobot templateRobot;

    /**
     * --headless, or a --speed other than 1: every timer reads simulated time ({@link #t()}), never the laptop's clock.
     */
    boolean simClock;
    /** --speed: times real time the main loop is paced at; {@link #SPEED_MAX} skips the pacing sleep. */
    double speed = 1;
    static final double SPEED_MAX = Double.POSITIVE_INFINITY;
    /** --physics-flywheel: the flywheel's motor plant, game-piece load, and controller (null: the first-order lag). */
    PhysicsFlywheel physicsFlywheel;

    /** Real nanoseconds per sim step at {@code speed}; 0 for {@link #SPEED_MAX} (no pacing sleep). */
    static long frameNanos(double speed) {
        return Double.isInfinite(speed) ? 0 : Math.round(DT_NS / speed);
    }

    /** True when the main loop sleeps to keep pace (any --speed but max). */
    boolean paced() {
        return !Double.isInfinite(speed);
    }

    /** Milliseconds for the demo gamepad: simulated with {@link #simClock}, else the laptop's clock. */
    long clockMs() {
        return simClock ? Math.round(simTime * 1000) : System.currentTimeMillis();
    }

    PrintWriter logFile;

    /** Sim time (s, +DT per step; also the auto runner's clock). */
    volatile double simTime;
    /** Auto Builder autos: the "Kinetic Auto" OpMode. */
    final SimAuto simAuto = new SimAuto(this);
    /**
     * --examples: folder with the example kinetic.project.json, paths/, and autos/ (null = robot/sim/assets/kinetic).
     */
    File examplesDir;
    /** --fallback-port: the port the server uses when the primary port is in use. */
    int fallbackPort = KineticCore.FALLBACK_PORT;
    /**
     * --port-busy: hold the primary port with a stand-in server that answers 404, so the server starts on the fallback.
     */
    boolean portBusy;
    /** --local-only: listen on 127.0.0.1 only ({@link LocalOnly}). */
    boolean localOnly;
    /** --coexist: tool ids reported in hello.coexist (null = not reported). */
    List<String> coexistIds;
    /**
     * --interop-demo: run the interop demo parts ({@link InteropDemo}) through the real {@code com.kinetic.adapt}
     * adapters, and give one demo Autonomous an {@code autoTransition}.
     */
    boolean interopDemo;
    /** --season: the season pack (null: no pack, and no season rules). */
    SeasonPack season;
    /** With --season: Sim/Held and, when the pack's tipThreshold is set, the demo CELL model (null without a pack). */
    SimCellModel cellModel;

    /** The AUTO period's length (s): the pack's AUTO seconds, else the demo's 30 s. */
    double autoSeconds() {
        return season != null ? season.autoSeconds() : DemoConstants.Auto.AUTO_DURATION_SEC;
    }

    /** {@link #autoSeconds()} for messages ("30"). */
    String autoSecondsText() {
        return SeasonPack.secondsText(autoSeconds());
    }

    // ---- Kinetic API handles, set up in run() before the server starts. Saved layouts depend on the topic names.
    /**
     * "Shooter/TargetTps", "Shooter/VelocityTps", "Shooter/AtSpeed" (setpoint, measured, atTarget) plus Output and
     * Error.
     */
    KineticMechanism shooterMech;
    /** "Drive/frontLeft/power" ... "Drive/backRight/velocity", "Drive/Chassis", "Drive/Command". */
    KineticDrive drive;
    private KineticTopic shooterRangeTopic, shotsTopic;
    /** Robot size last sent with Kinetic.setRobotSize (re-sent when the Robot tunables change). */
    double sentWidthIn, sentLengthIn;
    /**
     * What the last Kinetic.status line was built from (state, OpMode, low battery): it is rebuilt only on a change.
     */
    String statusState, statusActive;
    boolean statusLow, statusSent;

    double rangeToGoal() {
        return Math.hypot(goalX() - poseX, goalY() - poseY);
    }

    static boolean isKineticAuto(String name) {
        return SimAuto.OPMODE.equals(name);
    }

    /** The demo's driver TeleOp. */
    public static final String TELEOP = "Driver TeleOp";
    /** The demo's autonomous that runs the route picked on the "Auto/Route" chooser. */
    public static final String ROUTE_AUTO = "Route Chooser Auto";
    /** The demo's flywheel tuning OpMode. */
    public static final String TUNER = "Flywheel Tuner";
    /** The demo's camera check OpMode. */
    public static final String VISION_CHECK = "Vision Check";
    /** The demo's Pedro Pathing autonomous that drives 48 in straight off the wall. */
    public static final String PATH_FORWARD = "Forward Path Auto";
    /** The demo's Pedro Pathing autonomous that strafes 48 in along the wall. */
    public static final String PATH_STRAFE = "Strafe Path Auto";

    static final OpModeInfo[] OPMODES = {
            new OpModeInfo(TELEOP, "Competition", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Hardware Check", "Tests", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Odometry Live", "Tests", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Shooter TeleOp", "Shooter", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo(VISION_CHECK, "Shooter", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo(TUNER, "Shooter", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo(KineticCore.DEVICE_TESTER_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo(ROUTE_AUTO, "Autonomous", "AUTONOMOUS", "ANDROID_STUDIO"),
            new OpModeInfo(SimAuto.OPMODE, "Autonomous", "AUTONOMOUS", "ANDROID_STUDIO"),
            new OpModeInfo(PATH_FORWARD, "Autonomous", "AUTONOMOUS", "ANDROID_STUDIO"),
            new OpModeInfo(PATH_STRAFE, "Autonomous", "AUTONOMOUS", "ANDROID_STUDIO")};

    public static void main(String[] args) throws Exception {
        System.setProperty("java.awt.headless", "true");
        SimOptions o = SimOptions.parse(args);
        if (o != null) o.build().run(o.port, o.source, o.storage);
    }

    void run(int port, final File source, File storage) throws Exception {
        if (!storage.isDirectory() && !storage.mkdirs()) throw new IOException("Cannot create " + storage);
        File robotLog = new File(storage, "robotControllerLog.txt");
        logFile = new PrintWriter(new OutputStreamWriter(new FileOutputStream(robotLog, true), "UTF-8"), true);
        final SimpleDateFormat logFmt = new SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US);

        core.setRobotInfo("Kinetic Simulator", "12.0", "sim", "Simulator", true);
        if (cellModel != null && cellModel.cellOn) {
            core.setRobotInfo("Kinetic Simulator", "12.0", "sim", "Simulator (demo model)", true);
        }
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                String line = logFmt.format(new Date()) + " " + level.toUpperCase(Locale.ROOT).charAt(0) + "/"
                        + src + ": " + msg;
                System.out.println(line);
                synchronized (KineticSim.this) {
                    logFile.println(line);
                }
            }
        });
        core.setRobotLogFile(robotLog);
        // FTC's FIRST/matchlogs, inside the storage folder, with one synthetic match log (/api/logs/list and /file)
        core.setMatchLogDir(SimFiles.installMatchLog(storage, new Date()));
        final byte[] buildJson = SimFiles.buildInfo(source);
        core.setAssets(new AssetProvider() {
            @Override
            public byte[] read(String path) {
                if (path.equals("kinetic/build.json")) return buildJson;
                if (path.equals("kinetic/source.zip")) {
                    return source == null ? null : SimFiles.zipSource(source, buildJson);
                }
                return null;
            }
        });
        core.setOpModeControl(new SimOpModeControl());
        core.setDeviceProvider(new DeviceProvider() {
            @Override
            public List<DeviceInfo> listDevices() {
                return devices.list();
            }

            @Override
            public String configName() {
                return templateRobot != null ? "Template robot (sim)" : "Demo robot (sim)";
            }
        });
        core.setHardwareMonitor(simHubs);
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState s) {
                if (slot == 1) gamepad1 = s;
                else gamepad2 = s;
            }
        });
        core.setGamepadSource(simGamepads);
        core.camera(templateRobot != null ? TemplateRobot.VISION : "Limelight", new FakeCamera(this));
        for (String m : templateRobot != null ? TemplateRobot.MOTORS : new String[]{Hardware.FRONT_LEFT_MOTOR,
                Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR, Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL,
                Hardware.INTAKE_MOTOR}) {
            motors.put(m, new double[3]);
        }
        for (String s : templateRobot != null ? new String[0] : new String[]{Hardware.FEEDER,
                Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            crServos.put(s, new double[3]);
        }
        if (mechRig != null) mechRig.addDevices(motors, servos);
        if (physicsFlywheel != null) physicsFlywheel.addDevices(motors, servos);

        // team-style registrations before the server starts (saved overrides are applied at start)
        if (templateRobot != null) {
            templateRobot.setUp();
        } else {
            Kinetic.setFieldFrame("pedro"); // like a robot that uses Pedro Pathing: poses are in the Pedro frame
            Kinetic.tunables(DemoConstants.class);
            SimRoute.route();
            SimRoute.alliance();
            Kinetic.button("Shooter/Record row");
            Kinetic.toggle("Drive/Slow mode", false);
            Kinetic.driveMode(); // the Drive mode card: robot-centric until the app picks field-centric
            Kinetic.number("Shooter/Offset tps", 0);
            Kinetic.number("Arm/Target deg", 0, 0, 90, 1); // a ranged number: the Setpoints card shows it as a slider
            simGamepads.setDemo(Kinetic.toggle(DEMO_GAMEPAD, demoGamepadDefault), clockMs());
            declareControls();
            setUpRoleTopics();
            vision.setUpSimCamera();
            if (vision.simLayoutTags != null) vision.useTagLayout(vision.simLayoutTags);
            if (vision.fakeLimelightOn) vision.startFakeLimelight();
            odometry.setUpFusion();
            if (vision.simCameraGate) vision.setUpSimColor();
            if (mechRig != null) mechRig.setUpTopics();
            if (physicsFlywheel != null) physicsFlywheel.setUpTopics();
        }
        simHubs.readToggles();
        loopDelayMs();

        // Auto Builder files: <storage>/autos is the SD card folder the robot endpoints serve; the first run gets examples
        int installed = SimAuto.installExamples(storage, SimAuto.findExamples(examplesDir));
        if (installed > 0) {
            System.out.println("Installed " + installed + " example Auto Builder files in "
                    + new File(storage, AutoFiles.SD_SUBDIR).getAbsolutePath());
        }
        KineticCommands.setClock(new KineticClock() {
            @Override
            public double nowS() {
                return simTime;
            }
        });

        if (interopDemo) {
            List<String> parts = InteropDemo.start();
            System.out.println("Interop demo: " + (parts.isEmpty() ? "no parts compiled in"
                    : String.join(", ", parts)) + "; \"" + InteropDemo.AUTO + "\" then selects \""
                    + InteropDemo.THEN_TELEOP + "\"");
        }
        core.setOpModes(opModeList());
        if (driveRig != null) {
            core.setSimHandler(driveRig.simHandler());
            driveRig.setAutoPush(Kinetic.toggle(DriveRig.AUTO_PUSH, true));
        }
        if (mechRig != null) core.setSimHandler(mechRig.simHandler());
        if (coexistIds != null) core.setCoexist(SimOptions.coexistEntries(coexistIds));
        if (portBusy) {
            PortHolder.hold(port);
            System.out.println("--port-busy: a stand-in server that answers 404 holds port " + port);
        }
        core.setServerConfigInfo(new ServerConfig(port, fallbackPort, ServerConfig.NEXTFTC_YIELD));
        int[] ports = {port, fallbackPort};
        int bound = localOnly ? LocalOnly.start(core, ports, storage)
                : core.startOnFirstFree(ports, KineticCore.REASON_CONFIGURED, storage);
        if (bound < 0) {
            throw new IOException("Cannot start the simulator: " + (port == fallbackPort ? "port " + port + " is"
                    : "ports " + port + " and " + fallbackPort + " are") + " not free");
        }
        core.refreshDevices();
        System.out.println();
        System.out.println("Kinetic simulator running: http://localhost:" + core.port() + "/ (WebSocket ws://localhost:"
                + core.port() + "/ws), port reason: " + core.portReason());
        System.out.println("Storage: " + storage.getAbsolutePath());
        if (source != null) System.out.println("Source: " + source);
        System.out.println("Hubs: " + String.join(", ", simHubs.hubNames()));
        if (!simHubs.startOn.isEmpty()) System.out.println("Faults on at start: " + String.join(", ", simHubs.startOn));
        System.out.println("Press Ctrl+C to stop.");
        System.out.println();

        long next = System.nanoTime();
        int tick = 0;
        long frame = frameNanos(speed);
        while (true) {
            loopOnce(tick++);
            if (frame <= 0) {
                if ((tick & 0xFF) == 0) Thread.yield(); // let the server threads in now and then
                continue;
            }
            next += frame;
            long sleep = (next - System.nanoTime()) / 1_000_000L;
            if (sleep > 0) Thread.sleep(sleep);
            else next = System.nanoTime();
        }
    }

    /**
     * One pass of the main loop: the step, then the reported loop time (DT give or take 1 ms, plus the step's own time
     * on the laptop's clock; with {@link #simClock} the laptop's time is left out, so the same seed gives the same
     * output).
     */
    void loopOnce(int tick) {
        long t0 = System.nanoTime();
        try {
            step(tick);
        } catch (Throwable t) {
            core.logInternal("error", "Simulator step failed: " + t);
            t.printStackTrace();
        }
        double own = simClock ? 0 : (System.nanoTime() - t0) / 1e6;
        loopMs = own + (DT_MS - 1) + rnd.nextDouble() * 2;
    }

    /** Seconds since start: simulated time with {@link #simClock} (--headless), else the laptop's clock. */
    double t() {
        if (simClock) return simTime;
        return (System.currentTimeMillis() - startMs) / 1000.0;
    }

    // ------------------------------------------------------------------------------------------------ OpModes

    final class SimOpModeControl implements OpModeControl {
        @Override
        public List<OpModeInfo> listOpModes() {
            return opModeList();
        }

        @Override
        public void init(final String name) {
            commands.add(new Runnable() {
                @Override
                public void run() {
                    if (active != null && !"STOPPED".equals(state)) stopOpMode("stopped by INIT of " + name);
                    active = name;
                    state = "INIT";
                    stateT0 = t();
                    core.setOpModeState(name, "INIT"); // before the OpMode's init(), as on a robot
                    onInit();
                }
            });
        }

        @Override
        public String start(final String name) {
            commands.add(new Runnable() {
                @Override
                public void run() {
                    if (!"INIT".equals(state)) return;
                    if (!name.equals(active)) {
                        core.logInternal("warn", "START of " + name + " ignored: " + active + " is in INIT");
                        return;
                    }
                    state = "RUNNING";
                    stateT0 = t();
                    core.setOpModeState(active, "RUNNING");
                    onStart();
                }
            });
            return null;
        }

        @Override
        public String nextOpMode() {
            return null; // not needed: every INIT here is reported, in the order of the commands
        }

        @Override
        public void stop() {
            commands.add(new Runnable() {
                @Override
                public void run() {
                    stopOpMode(null);
                }
            });
        }
    }

    void stopOpMode(String why) {
        if (active == null || "STOPPED".equals(state)) return;
        String name = active;
        state = "STOPPED";
        stateT0 = t();
        feeding = false;
        targetTps = 0;
        for (double[] m : motors.values()) m[0] = 0;
        for (double[] s : crServos.values()) s[0] = 0;
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(name)) tester.end();
        if (isKineticAuto(name)) simAuto.stop();
        if (templateRobot != null) templateRobot.onStop(name);
        if (driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(name)) {
            driveRig.stopNow("The " + name + " OpMode stopped.");
            core.removeTestHandler(driveRig);
        }
        if (mechRig != null) {
            if (KineticCore.MECHANISM_TUNING_OPMODE.equals(name)) {
                // as the robot's OpMode does in its finally block: the test stops, then its devices are put back
                core.removeTestHandler(mechRig);
                mechRig.stopNow("The " + name + " OpMode stopped.");
            }
            mechRig.opModeStopped();
        }
        solo.stop();
        core.setOpModeState(name, "STOPPED");
        if (why != null) core.log("info", "opmode", name + " " + why);
        // the SDK switches to its idle OpMode after a stop
        core.setOpModeState(KineticCore.STOP_OPMODE, "STOPPED");
    }

    void onInit() {
        shots = 0;
        if (cellModel != null) cellModel.opModeInit(isAuto(active) || isKineticAuto(active));
        if (physicsFlywheel != null) physicsFlywheel.teamInit();
        atSpeedNotified = false;
        simHubs.resetMinimums(); // HW/<hub>/minInputV counts from this INIT, like the FTC glue
        solo.init();
        if (templateRobot != null) {
            templateRobot.onInit(active);
            return;
        }
        if (mechRig != null) {
            if (KineticCore.MECHANISM_TUNING_OPMODE.equals(active)) {
                // like the robot's OpMode: a fresh runner each INIT, registered while INIT or running; the motors keep
                // whatever mode, direction, and zero-power the last OpMode left (the Run mode check reports it)
                mechRig.newRunner(simHubs);
                core.setTestHandler(mechRig);
            } else {
                mechRig.teamInit(); // the robot code's init(): RUN_WITHOUT_ENCODER, directions, BRAKE
            }
        }
        if (isKineticAuto(active)) {
            // KineticAuto publishes the route ("Field/Auto") of the chosen Auto Builder auto; the sim's own routes stay out
            blue = SimRoute.isBlue(SimRoute.alliance());
            simAuto.init(blue);
            simAuto.initLoop(blue);
            return;
        }
        follower.init(isAuto(active));
        if (driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(active)) {
            // like the robot's OpMode: a fresh runner each INIT, registered while INIT or running; the plant starts
            // where the field shows the robot
            driveRig.plant.place(poseX, poseY, heading);
            driveRig.newRunner();
            core.setTestHandler(driveRig);
        }
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(active)) tester.begin();
    }

    void onStart() {
        if (templateRobot != null) {
            templateRobot.onStart(active);
            return;
        }
        // a chooser change that arrived after the last INIT tick still counts: the route locks from here on
        if (isAuto(active)) follower.sync(true);
        follower.start();
        core.log("info", "telemetry", active + " started");
        if (isKineticAuto(active)) {
            simAuto.start();
            String name = KineticAuto.loadedAuto();
            if (!name.isEmpty()) { // without an auto, KineticAuto says so itself
                Kinetic.notify("info", "Autonomous started", active + ": " + name + ", " + autoSecondsText() + " s");
            }
            Kinetic.selectTab("Auto");
        } else if (isAuto(active)) {
            String r = SimRoute.route();
            Kinetic.notify("info", "Autonomous started", active + ": route " + r + ", " + autoSecondsText() + " s");
            Kinetic.selectTab("Auto");
        } else if (!KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            Kinetic.notify("info", active + " started", "Hold the right trigger on gamepad 1 to spin up the shooter.");
        }
    }

    /**
     * The action labels of the sim's TeleOp (the driver-controlled branch of {@link #step}): published as
     * "Kinetic/Controls/Default" (Kinetic.controls(), the map for every OpMode without its own, because that branch
     * runs in every non-auto TeleOp) for the app's Controllers page. Keep them in step with that code.
     */
    static void declareControls() {
        Kinetic.controls()
                .driver("left_stick", "Drive")
                .driver("right_stick_x", "Turn")
                .driver("right_trigger", "Spin up flywheel").hold()
                .driver("a", "Shoot (when up to speed)").hold()
                .driver("right_bumper", "Intake").hold()
                .driver("left_bumper", "Reverse intake").hold()
                .driver("back", "Reset heading");
    }

    /** An autonomous that follows one of the sim's own routes (not "Kinetic Auto", which runs Auto Builder autos). */
    static boolean isAuto(String name) {
        if (isKineticAuto(name)) return false;
        for (OpModeInfo o : OPMODES) if (o.name.equals(name)) return "AUTONOMOUS".equals(o.flavor);
        return false;
    }

    // ------------------------------------------------------------------------------------------------ simulation step

    /**
     * The simple flywheel model's reference gains: kF = SIM_F_REF holds the target with no steady-state error, and the
     * time constant scales with SIM_P_REF / kP. They equal the DemoConstants defaults.
     */
    static final double SIM_F_REF = 14.0, SIM_P_REF = 30.0;
    /** Below this speed (ticks/s) an uncommanded flywheel has coasted to a stop and reads 0. */
    static final double FLYWHEEL_STOPPED_TPS = 0.5;

    /** The demo battery's resting volts now: its resting level less what the load drained, never below the floor. */
    double restingBatteryVolts() {
        return Math.max(BATTERY_FLOOR_V, batteryRestV - batteryDrainedV);
    }

    void step(int tick) {
        if (templateRobot != null) {
            templateRobot.step(tick);
            return;
        }
        simTime += DT;
        Runnable r;
        while ((r = commands.poll()) != null) r.run();
        // active changes only in the commands above, so this holds for the whole step
        boolean testing = KineticCore.DEVICE_TESTER_OPMODE.equals(active);
        boolean driveTuning = driveTuningActive();
        boolean mechTuning = mechTuningActive();
        GamepadState g1 = gamepad1 != null ? gamepad1 : new GamepadState();
        boolean running = "RUNNING".equals(state);
        boolean active_ = running || "INIT".equals(state);
        double now = t();

        // ---- inputs (exercise the Kinetic API like team code does)
        String route = SimRoute.route();
        String alliance = SimRoute.alliance();
        boolean autoLive = active != null && isAuto(active) && active_;
        boolean kineticAuto = isKineticAuto(active) && active_;
        if (kineticAuto) {
            // init_loop(): the alliance stays open until START, like the sim's own routes
            if (!running) {
                blue = SimRoute.isBlue(alliance);
                simAuto.initLoop(blue);
            }
        } else if (!(autoLive && running)) {
            follower.sync(autoLive);
        }
        simHubs.readToggles();
        if (driveRig != null) {
            if (driveTuning) driveRig.setAutoPush(Kinetic.toggle(DriveRig.AUTO_PUSH, true));
            driveStep(driveTuning); // after the toggles: the brownout fault joins Sim/Fault/brownout
        }
        boolean slow = Kinetic.toggle("Drive/Slow mode", false);
        // field-centric like a team TeleOp: the heading relative to "forward" (away from the alliance wall, or the heading
        // at the last Reset heading: the app's button or gamepad 1's Back button), and the mode the app picked
        if (running && g1.back) Kinetic.resetHeading();
        double driveH = Kinetic.driveHeading(heading);
        boolean fieldCentric = Kinetic.driveMode() == Kinetic.DriveMode.FIELD;
        // the demo only feeds the gamepad monitor's snapshot, never g1 above, so the robot does not move
        simGamepads.setDemo(Kinetic.toggle(DEMO_GAMEPAD, demoGamepadDefault), clockMs());
        double offset = Kinetic.number("Shooter/Offset tps", 0);
        if (Kinetic.button("Shooter/Record row")) {
            String row = String.format(Locale.US, "%.1f in, %.0f tps", vision.llRange, targetTps);
            recordedRows.add(row);
            Kinetic.put("Shooter/Rows", recordedRows.toArray(new String[0]));
            Kinetic.log("info", "shooter", "Recorded row: " + row);
            Kinetic.notify("info", "Row recorded", row);
        }

        // ---- behavior
        double vx = 0, vy = 0, omega = 0; // robot frame: forward, left, ccw
        double maxV = DemoConstants.Robot.MAX_SPEED_IN_PER_SEC * (slow ? 0.4 : 1.0);
        double maxW = Math.toRadians(DemoConstants.Robot.MAX_TURN_DEG_PER_SEC) * (slow ? 0.5 : 1.0);
        double range = rangeToGoal();
        boolean wantSpin = false;
        feeding = false;
        double tableTps = shotTable(range) + offset;
        if (running && kineticAuto) {
            if (now - stateT0 > autoSeconds()) {
                stopOpMode("finished: the " + autoSecondsText() + " s autonomous period ended");
            } else {
                // loop(): KineticAuto.update() drives SimDrivetrain; the physics below integrates what it reaches
                simAuto.update(DT);
                double[] cmd = simAuto.drivetrain.step(DT);
                vx = cmd[0];
                vy = cmd[1];
                omega = cmd[2];
                wantSpin = simAuto.spinning();
                feeding = simAuto.feeding();
                motors.get(Hardware.INTAKE_MOTOR)[0] = simAuto.intakeOn ? 1.0 : 0;
                if (wantSpin) targetTps = tableTps;
            }
        } else if (running && !isAuto(active) && !isKineticAuto(active) && !testing && !driveTuning && !mechTuning) {
            vx = -g1.left_stick_y * maxV;
            vy = -g1.left_stick_x * maxV;
            omega = -g1.right_stick_x * maxW;
            if (fieldCentric) {
                // the stick is relative to the driver: turn it into the robot frame
                double c = Math.cos(-driveH), sn = Math.sin(-driveH);
                double fx = vx * c - vy * sn;
                vy = vx * sn + vy * c;
                vx = fx;
            }
            if (TUNER.equals(active)) {
                wantSpin = true;
                targetTps = tableTps;
            } else if (g1.right_trigger > 0.2) {
                wantSpin = true;
                targetTps = Shooter.MANUAL_TARGET_TPS + offset;
            }
            feeding = wantSpin && g1.a && flywheelTps >= Shooter.MANUAL_MIN_TPS;
            motors.get(Hardware.INTAKE_MOTOR)[0] = g1.right_bumper ? 1.0 : g1.left_bumper ? -0.5 : 0;
        } else if (running && isAuto(active) && follower.steps != null) {
            double autoT = now - stateT0;
            if (autoT > autoSeconds()) {
                stopOpMode("finished: the " + autoSecondsText() + " s autonomous period ended");
            } else {
                double[] cmd = follower.follow(tableTps, now);
                vx = cmd[0];
                vy = cmd[1];
                omega = cmd[2];
                wantSpin = cmd[3] > 0;
                feeding = cmd[4] > 0;
                motors.get(Hardware.INTAKE_MOTOR)[0] = cmd[5] > 0 ? 1.0 : 0;
            }
        } else if (testing && active_) {
            tester.step(now);
        }
        if (!wantSpin && !testing) targetTps = Shooter.FLYWHEEL_IDLE_TPS;

        // ---- drive kinematics (field frame)
        double fl, fr, bl, br;
        if (driveTuning) {
            // the drive plant (stepped above) is the robot: its true pose on the field, its powers on the drive motors
            DrivePlant p = driveRig.plant;
            vx = p.velocity(DrivePlant.X);
            vy = p.velocity(DrivePlant.Y);
            omega = p.velocity(DrivePlant.W);
            poseX = clamp(p.x(), 9, FIELD - 9);
            poseY = clamp(p.y(), 9, FIELD - 9);
            heading = wrap(p.heading());
            fl = p.power(DrivePlant.FL);
            fr = p.power(DrivePlant.FR);
            bl = p.power(DrivePlant.BL);
            br = p.power(DrivePlant.BR);
        } else {
            double c = Math.cos(heading), s = Math.sin(heading);
            poseX = clamp(poseX + (vx * c - vy * s) * DT, 9, FIELD - 9);
            poseY = clamp(poseY + (vx * s + vy * c) * DT, 9, FIELD - 9);
            heading = wrap(heading + omega * DT);
            fl = (vx - vy - omega * 10) / Math.max(1, maxV);
            fr = (vx + vy + omega * 10) / Math.max(1, maxV);
            bl = (vx + vy - omega * 10) / Math.max(1, maxV);
            br = (vx - vy + omega * 10) / Math.max(1, maxV);
        }
        if (!testing) {
            setMotor("frontLeft", fl);
            setMotor("frontRight", fr);
            setMotor("backLeft", bl);
            setMotor("backRight", br);
        }

        // ---- flywheel physics: first-order lag toward F-scaled target, noise, dips when a ball is fed
        if (physicsFlywheel != null) {
            physicsFlywheel.robotStep(this, testing, now, range, kineticAuto);
        } else {
            double ffScale = Shooter.FLYWHEEL_APPLY_PIDF ? Shooter.FLYWHEEL_PIDF_F / SIM_F_REF : 0.9;
            double tau = 0.35 * SIM_P_REF / Math.max(1.0, Shooter.FLYWHEEL_PIDF_P);
            double cmdTarget = testing ? motors.get("flywheel")[0] * 2800 : targetTps;
            double ss = cmdTarget * ffScale;
            if (cmdTarget <= 1) tau = 1.2; // coasting down
            // noise only while the wheel is commanded; drawn every step, so a seeded run's later values do not shift
            double flywheelNoise = rnd.nextGaussian();
            flywheelTps += (ss - flywheelTps) * Math.min(1, DT / tau) + (cmdTarget > 0 ? flywheelNoise * 6 : 0);
            flywheelTps = Math.max(0, flywheelTps);
            if (cmdTarget <= 0 && flywheelTps < FLYWHEEL_STOPPED_TPS) flywheelTps = 0; // coasted to a stop: reads 0
            atSpeed = atSpeed(flywheelTps, targetTps);
            boolean gated = Shooter.FEED_MODE == Shooter.FeedMode.CONTINUOUS || atSpeed;
            if (feeding && gated && now - lastShotT >= Shooter.FEED_SECONDS_PER_SHOT) {
                lastShotT = now;
                shots++;
                flywheelTps -= targetTps * Shooter.SHOT_DIP_FRAC * 2.5;
                if (kineticAuto) simAuto.onShot();
            }
        }
        if (!testing) {
            if (physicsFlywheel == null) motors.get("flywheel")[0] = clamp(flywheelTps / 2800, 0, 1);
            crServos.get(Hardware.FEEDER)[0] = feeding ? Shooter.FEEDER_FORWARD_POWER : 0;
            double intake = motors.get(Hardware.INTAKE_MOTOR)[0];
            crServos.get(Hardware.LEFT_INTAKE_SERVO)[0] = intake;
            crServos.get(Hardware.RIGHT_INTAKE_SERVO)[0] = -intake;
        }
        motors.get("flywheel")[2] = flywheelTps;
        if (running && atSpeed && !atSpeedNotified) {
            atSpeedNotified = true;
            Kinetic.notify("info", "Shooter at speed", String.format(Locale.US, "Flywheel %.0f tps (target %.0f)",
                    flywheelTps, targetTps));
        }
        for (Map.Entry<String, double[]> e : motors.entrySet()) {
            double[] m = e.getValue();
            if (!e.getKey().equals("flywheel")) m[2] = m[0] * 2200;
            m[1] += m[2] * DT;
        }
        if (mechRig != null) {
            // the robot's TeleOp drives the lift and arm with KineticMechanismControl; then the plants advance, the
            // mechanism runner steps, and the plant-backed motors report their readings (after the demo values above)
            boolean teleOp = running && !isAuto(active) && !isKineticAuto(active) && !testing && !driveTuning
                    && !mechTuning;
            mechRig.robotStep(this, testing && active_, teleOp, mechTuning);
        }

        // ---- battery: steady at its resting level while nothing runs; under load it sags, and the resting level
        // drains with the load drawn (BATTERY_DRAIN_V_PER_S per second at load 1) down to BATTERY_FLOOR_V
        double load = Math.abs(motors.get("flywheel")[0]) + (Math.abs(fl) + Math.abs(fr) + Math.abs(bl) + Math.abs(br)) / 4;
        batteryDrainedV += BATTERY_DRAIN_V_PER_S * load * DT;
        double trend = restingBatteryVolts();
        double batteryNoise = rnd.nextGaussian() * 0.01; // drawn every step, so later seeded values do not shift
        battery = trend - BATTERY_SAG_V * load + (load > 0 ? batteryNoise : 0);
        if (driveTuning) battery = driveRig.plant.batteryVolts();
        if (mechRig != null) battery = mechRig.batteryVolts();
        if (physicsFlywheel != null && mechRig == null && !driveTuning) battery = physicsFlywheel.batteryVolts();
        // the mechanisms profile's battery does not drain: no low-battery warning there
        if (trend < LOW_BATTERY_NOTICE_V && mechRig == null && !lowBatteryNotified) {
            lowBatteryNotified = true;
            Kinetic.notify("warn", "Low battery", String.format(Locale.US, "%.2f V: swap the battery before the next match",
                    battery));
        }
        // ---- hubs: input voltage, current, and temperature from the battery and the motors (and the fault toggles)
        simHubs.tick(simTime, battery);
        if (tick % 50 == 25) {
            // the 1 Hz diagnostics poll KineticHooks runs on a robot (no-ops unless an app is connected)
            core.publishHubWarnings(simHubs.warnings());
            core.publishHeap();
        }

        vision.look(range);

        // ---- topics
        shooterMech.setpoint(targetTps).measured(flywheelTps).atTarget(atSpeed)
                .output(motors.get("flywheel")[0]).send();
        shooterRangeTopic.put(range);
        shotsTopic.put(shots);
        if (cellModel != null) cellModel.step(this, kineticAuto);
        vision.publish();
        odometry.step(vision.llTagIds.length);
        drive.wheels(motors.get("frontLeft")[0], motors.get("frontRight")[0], motors.get("backLeft")[0],
                        motors.get("backRight")[0])
                .wheelVelocities(motors.get("frontLeft")[2], motors.get("frontRight")[2], motors.get("backLeft")[2],
                        motors.get("backRight")[2])
                .chassis(vx, vy, omega)
                .command(clamp(vx / Math.max(1, maxV), -1, 1), clamp(vy / Math.max(1, maxV), -1, 1),
                        clamp(omega / Math.max(1e-6, maxW), -1, 1))
                .send();
        if (DemoConstants.Robot.WIDTH_IN != sentWidthIn || DemoConstants.Robot.LENGTH_IN != sentLengthIn) {
            sendRobotSize(); // the Robot tunables changed: every pose topic gets the new footprint
        }
        publishStatus();
        // state, not running: the autonomous period can end (stopOpMode) during this step
        int routeIdx = autoLive && follower.steps != null && "RUNNING".equals(state) ? follower.stepIdx : -1;
        // while "Kinetic Auto" is active, KineticAuto publishes the progress topic (Field/AutoStep)
        if (!kineticAuto && routeIdx != lastStepSent) {
            lastStepSent = routeIdx;
            Kinetic.routeStep("Auto", routeIdx);
        }
        if (tick % 10 == 0) {
            // only what changes: the app draws the field itself
            Kinetic.field("Overlay")
                    .circle(goalX(), goalY(), 2.0, blue ? "#4a78b5" : "#c8553d")
                    .line(new double[]{poseX, poseY, goalX(), goalY()}, vision.llValid ? "#7cc69a" : "#7a756c")
                    .send();
        }
        if (tick % 50 == 0) Kinetic.battery(round2(battery));
        if (!isAuto(active) || !active_) {
            if (tick % 5 == 0) trail();
        }

        if (interopDemo) InteropDemo.loop(simTime);
        tester.sensors.step(testing && active_ && !core.off(), heading, clockMs());

        // ---- telemetry (like telemetry.update() in the OpMode loop)
        if (active_) SimTelemetry.publish(this, g1, range, route, alliance);

        // ---- loop time: "Sim/Loop delay ms" pauses the loop (0.5 to 1.5 times the value), then Kinetic.loop() once
        double delay = loopDelayMs();
        if (active_) {
            if (delay > 0) {
                double ms = delay * (0.5 + diagRnd.nextDouble());
                if (paced()) pauseMs(ms); // --speed max: the same draw, no sleep
            }
            Kinetic.loop();
        }
    }

    /** "Sim/Loop delay ms": extra time each OpMode loop takes (0 = none), for the Loop card's jitter. */
    static double loopDelayMs() {
        return Kinetic.topic(SimHubs.LOOP_DELAY).description("Slows each OpMode loop of the simulator by about this"
                + " much (a random 0.5 to 1.5 times it), to try the loop-time readouts.").units("ms")
                .min(0).max(100).step(1).number(0);
    }

    static void pauseMs(double ms) {
        try {
            Thread.sleep((long) ms, (int) ((ms - Math.floor(ms)) * 1e6));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    final List<double[]> trailPts = new ArrayList<double[]>();

    void trail() {
        if (!trailPts.isEmpty()) {
            double[] last = trailPts.get(trailPts.size() - 1);
            if (Math.hypot(last[0] - poseX, last[1] - poseY) < 1) return;
        }
        trailPts.add(new double[]{poseX, poseY});
        while (trailPts.size() > 150) trailPts.remove(0);
        Kinetic.pathPoints("Trail", trailPts);
    }

    // ------------------------------------------------------------------------------------------------ roles and meta

    /** Creates the role-carrying handles (before the server starts, like a team's init code). */
    void setUpRoleTopics() {
        sendRobotSize();
        shooterMech = Kinetic.mechanism("Shooter").names("TargetTps", "VelocityTps", "AtSpeed").units("ticks/s")
                .publishError(true);
        vision.setUpTopics();
        odometry.setUpTopics();
        drive = Kinetic.drive("Drive").type(KineticDrive.Type.MECANUM).velocityUnits("ticks/s");
        shooterRangeTopic = Kinetic.topic("Shooter/RangeIn").role(KineticRoles.TARGET_RANGE).group("Shooter").units("in");
        shotsTopic = Kinetic.topic("Shooter/Shots").group("Shooter");
        if (season != null) {
            shotsTopic.role(KineticRoles.LAUNCH_COUNT);
            if (season.preloadElement != null) shotsTopic.meta(KineticRoles.META_ELEMENT, season.preloadElement);
        }
        if (cellModel != null) cellModel.setUpTopics();
        follower.setUpTopics();
    }

    /** Sends the Robot tunables' footprint as meta.robot on every pose topic. */
    void sendRobotSize() {
        sentWidthIn = DemoConstants.Robot.WIDTH_IN;
        sentLengthIn = DemoConstants.Robot.LENGTH_IN;
        Kinetic.setRobotSize(sentWidthIn, sentLengthIn);
    }

    /**
     * "Robot/Status" and "Robot/StatusLevel": rebuilt only when the OpMode, its state, or the battery warning changes.
     */
    void publishStatus() {
        boolean low = lowBatteryNotified;
        if (statusSent && state.equals(statusState) && Objects.equals(active, statusActive) && low == statusLow) {
            return;
        }
        statusSent = true;
        statusState = state;
        statusActive = active;
        statusLow = low;
        if (active == null || "STOPPED".equals(state)) {
            Kinetic.status(low ? "warn" : "info",
                    low ? "Battery low: swap it before the next match" : "Simulator ready: pick an OpMode");
        } else if ("INIT".equals(state)) {
            Kinetic.status(low ? "warn" : "info", active + ": initialized, press START");
        } else {
            Kinetic.status(low ? "warn" : "ok", active + ": running" + (low ? " (battery low)" : ""));
        }
    }

    void setMotor(String name, double power) {
        motors.get(name)[0] = clamp(power, -1, 1);
    }

    static double shotTable(double range) {
        double[][] t = Shooter.SHOT_TABLE;
        if (t.length == 0) return Shooter.MANUAL_TARGET_TPS;
        if (range <= t[0][0]) return t[0][1];
        for (int i = 1; i < t.length; i++) {
            if (range <= t[i][0]) {
                double f = (range - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
                return t[i - 1][1] + f * (t[i][1] - t[i - 1][1]);
            }
        }
        double[] a = t[t.length - 1];
        double[] b = t.length > 1 ? t[t.length - 2] : new double[]{a[0] - 1, a[1]};
        return a[1] + (range - a[0]) * (a[1] - b[1]) / Math.max(1e-6, a[0] - b[0]);
    }

    /** True when {@code tps} is inside the demo's at-speed band around {@code targetTps} (never for a target of 0). */
    static boolean atSpeed(double tps, double targetTps) {
        return targetTps > 0 && tps >= targetTps * (1 - Shooter.AT_SPEED_BELOW_FRAC) - Shooter.AT_SPEED_FLOOR_TPS
                && tps <= targetTps * (1 + Shooter.AT_SPEED_ABOVE_FRAC) + Shooter.AT_SPEED_FLOOR_TPS;
    }

    // ------------------------------------------------------------------------------------------------ profiles

    /** True when the drive profile's "Kinetic Drive Tuning" OpMode is the active one (INIT or running). */
    boolean driveTuningActive() {
        return driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(active)
                && ("INIT".equals(state) || "RUNNING".equals(state));
    }

    /**
     * The OpModes the Driver Station lists: the demo's, plus "Kinetic Drive Tuning" with --profile drive and "Kinetic
     * Mechanism Tuning" with --profile mechanisms.
     */
    List<OpModeInfo> opModeList() {
        if (templateRobot != null) return templateRobot.opModes(); // the template's, not the demo's
        List<OpModeInfo> l = new ArrayList<OpModeInfo>(Arrays.asList(OPMODES));
        if (driveRig != null) l.add(new OpModeInfo(KineticCore.DRIVE_TUNING_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"));
        if (mechRig != null) {
            l.add(new OpModeInfo(KineticCore.MECHANISM_TUNING_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"));
        }
        if (interopDemo) return InteropDemo.withAutoTransition(l);
        return l;
    }

    /**
     * The drive profile's part of one sim step: the {@code brownout} simulator fault (simFault, through the drive
     * {@code SimHandler}) joins the {@code Sim/Fault/brownout} toggle that {@link SimHubs} read this step, so the hub
     * input dips and the drive test's power guard trips; then the drive plant advances one step, and the runner steps
     * while "Kinetic Drive Tuning" is in INIT or running.
     */
    void driveStep(boolean tuning) {
        if (driveRig.brownout()) simHubs.brownout = true;
        driveRig.step(DT, tuning);
    }

    /** True when the mechanisms profile's "Kinetic Mechanism Tuning" OpMode is the active one (INIT or running). */
    boolean mechTuningActive() {
        return mechRig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(active)
                && ("INIT".equals(state) || "RUNNING".equals(state));
    }
}
