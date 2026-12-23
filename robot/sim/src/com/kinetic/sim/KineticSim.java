// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticDrive;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticOdometry;
import com.kinetic.KineticPidf;
import com.kinetic.KineticRoles;
import com.kinetic.KineticTopic;
import com.kinetic.KineticVision;
import com.kinetic.RoutePlan;
import com.kinetic.auto.KineticFrames;
import com.kinetic.core.AssetProvider;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceLinks;
import com.kinetic.core.DeviceProvider;
import com.kinetic.core.GamepadSink;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.GamepadState;
import com.kinetic.core.HardwareMonitor;
import com.kinetic.core.HubMonitor;
import com.kinetic.core.HubReader;
import com.kinetic.core.HwSetHandler;
import com.kinetic.core.Json;
import com.kinetic.core.LogSink;
import com.kinetic.core.OpModeControl;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.ServerConfig;
import com.kinetic.core.SimHandler;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LimelightApi; // v1-simll
import com.kinetic.core.TestHandler;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.DemoConstants.Shooter;
import com.kinetic.sim.DemoConstants.Vision;
import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.OdometryErrorModel; // v3-simodo
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.kinetic.tuning.KineticTestRunner;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TargetAccess;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Random;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Laptop simulator of a Kinetic robot: runs the real Kinetic core with fake OpModes, physics, devices, gamepad injection,
 * a Limelight MJPEG stream, and demo tunables, so the desktop app can be developed without a robot.
 *
 * <p>It publishes through the role API ({@link #setUpRoleTopics}: mechanism, vision, odometry, drive, PIDF, status, and
 * battery builders, plus {@code @KineticTunable} on {@link DemoConstants}), so every value carries {@code meta.role},
 * group, and units, while the topic names stay the ones the sim published before roles existed.
 *
 * <p>Usage: java -cp out com.kinetic.sim.KineticSim [--port 5810] [--fallback-port 5812] [--port-busy] [--source DIR]
 * [--storage DIR] [--examples DIR] [--demo-gamepad] [--coexist ID,ID,...] [--profile demo|drive|mechanisms|template]
 * [--motor-catalog FILE] [--seed N] [--hubs N] [--faults all|NAME,NAME,...] [--sim-camera] [--tag-layout FILE]
 * [--no-fake-limelight] [--headless] [--speed max|N] [--physics-flywheel]
 * [--odometry-error off|calibrated|typical|rough] [--local-only] [--exit-with-parent]
 *
 * <p>{@code --local-only} listens on 127.0.0.1 only, and {@code --exit-with-parent} ends the simulator when its
 * standard input closes ({@link LocalOnly}): the Kinetic app passes both when it runs the simulator itself.
 *
 * <p>Simulated camera ({@link SimCamera}, the "Limelight 3A (estimate)" preset): through the Limelight handle it adds
 * {@code Limelight/det/*}, {@code stdDevs}, {@code captureAgeMs}, {@code pipeline}, {@code imageW}, {@code imageH}, and
 * the MegaTag 1 pose "Field/Limelight MT1" (role visionPoseAlt, noisier than "Field/Limelight"), plus the
 * "Sim/odometryDrift" number (default 0) and the true pose "Field/Truth" (no role). It publishes only while the
 * Limelight block reports a valid target. The camera's visibility test (frustum, incidence, every corner in the image,
 * range, and area) decides what the Limelight block reports, with or without --sim-camera (sim-ll: the tags, tx, ty,
 * ta, and the fake Limelight's results all come from the camera's geometry). Its noise has its own generator, so older
 * topics keep their values.
 *
 * <p>Fake Limelight ({@link FakeLimelightApi}): a local REST server on an ephemeral port answers the endpoints
 * Kinetic's Limelight proxy allows, and the proxy at {@code /limelight/api} points at it, so the app's Limelight tools
 * work against the simulator; {@code --no-fake-limelight} turns it off. --tag-layout (with --sim-camera) replaces the
 * demo tags with the posed tags of a tag layout file ({@code app/src/field/tagLayouts/*.json}), and the fake stream
 * draws every tag the camera reports as its projected outline and id.
 *
 * <p>Headless and physics options (plan item 10 S20, {@link PhysicsFlywheel}): --headless makes every timer read
 * simulated time, so a run with the same --seed gives the same output; --speed max skips the pacing sleep (--speed N runs
 * at N times real time); --physics-flywheel puts the flywheel on a motor plant with a game-piece load on the simulated
 * battery, driven by {@code KineticMechanismControl}, with a hood servo and {@code Sim/Shooter/ExitSpeed}.
 *
 * <p>Robot health ({@link SimHubs}): the configured hubs ("Control Hub", "Expansion Hub 2", and with --hubs up to 4 the
 * extra "Expansion Hub 3" and "Expansion Hub 4 (long name for layout checks)") report identity in the devices message
 * and {@code HW/<hub>/*} readings when the app's hardware monitor runs; the {@code Sim/Fault/*} toggles add a brownout,
 * an unresponsive hub, an over-current motor, old firmware, and a hub warning. --faults turns toggles on at start (all,
 * or a comma-separated list of their names), and then the brownout repeats and the hubs after the Control Hub report
 * bulk reads OFF (without it every hub reports AUTO). The OpMode loop calls
 * {@code Kinetic.loop()}; the "Sim/Loop delay ms" number adds jitter. {@code <storage>/FIRST/matchlogs} holds one
 * synthetic match log for the Logs page.
 *
 * <p>Profiles: {@code demo} (the default) is the demo robot, unchanged by the other flags except --seed, which re-seeds
 * its noise (default {@link #SIM_SEED}). {@code drive} and {@code mechanisms} read --motor-catalog (built-in estimates
 * when it is missing) and default --seed to 1. {@code drive} adds the "Kinetic Drive Tuning" OpMode on a generic
 * mecanum drive plant ({@link DriveRig}: Drive Tuning tests end to end, the drive simulator faults, and the fake team
 * classes); the demo's topics stay as they are. {@code mechanisms} adds the "Kinetic Mechanism Tuning" OpMode and
 * physics-backed mechanism devices to the demo robot ({@link MechanismRig}: a two-motor lift with a limit switch, an arm,
 * a positional wrist servo, a launcher flywheel, and a turret on a slip ring; mechanism tests end to end through
 * {@link SimTuneIO}, the mechanism simulator faults, and dragging), and defaults --hubs to 3 so its extra motors have
 * ports; the demo's topics stay as they are. {@code template} ({@link TemplateRobot}) is the Kinetic starter template's
 * robot in place of the demo robot: the drive profile's plant with no game mechanisms, the template's topic names,
 * tunables, and OpModes, and its Auto Builder files as the default --examples.
 *
 * <p>Odometry error ({@link OdometryErrorModel}, K12-23): --odometry-error with a preset other than off makes
 * "Field/Robot" (and the odometry the pose estimator reads) the modeled estimate of a two-pod dead-wheel localizer with
 * an IMU heading: pod scale, offset, scrub, slip, and quantization, plus IMU scale, bias, and noise, so the error grows
 * with distance and turning. Its presets are estimates. The model draws from its own generator (seeded from --seed),
 * so every other value stays the same; off, the default, makes no model and the output is bit-identical.
 *
 * <p>Ports: the server starts on --port, or on --fallback-port when --port is in use (hello serverPort.reason
 * "fallback-busy"). --port-busy first holds --port with a stand-in server that answers every request with 404, like
 * another tool's server, so the fallback and the app's port probe can be tried on a laptop. --coexist reports these
 * tool ids in hello.coexist (each with the note "simulated"), for the app's "Running alongside" card; without it the
 * list is empty (the simulator runs no other tool).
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
     * Noise of the vision pose ("Field/Limelight") only. A second generator with its own fixed seed, so {@link #rnd} draws
     * exactly the same sequence as before and every older topic keeps its values.
     */
    final Random visionRnd = new Random(5045);
    /** XOR of the two default seeds: {@link #visionSeed} maps {@link #SIM_SEED} to the vision generator's 5045. */
    static final long VISION_SEED_MASK = SIM_SEED ^ 5045L;
    /**
     * Noise of the robot-health model ({@link SimHubs}: hub input voltage) and the "Sim/Loop delay ms" jitter. Its own
     * generator, so {@link #rnd} and {@link #visionRnd} draw exactly what they drew before the hub model existed. Used on
     * the sim thread only.
     */
    final Random diagRnd = new Random(diagSeed(SIM_SEED));
    /** XOR mask from --seed to the robot-health generator's seed. */
    static final long DIAG_SEED_MASK = 0x6B74L;
    // --- v1-simcam ---
    /**
     * Noise of the simulated camera ({@link SimCamera}: detections, capture age, the MegaTag 1 pose) and of the odometry
     * drift. A third generator (VISION plan C6), so {@link #rnd} and {@link #visionRnd} draw exactly what they drew
     * before it existed and every older topic keeps its values. Used on the sim thread only.
     */
    final Random simCameraRnd = new Random(simCameraSeed(SIM_SEED));
    /** XOR mask from --seed to the simulated camera's generator seed. */
    static final long SIM_CAMERA_SEED_MASK = 0x5C3AL;
    // --- v3-simodo ---
    /** XOR mask from --seed to the odometry error model's own generator seed. */
    static final long ODOMETRY_ERROR_SEED_MASK = 0x0D0EL;
    /** The seed the odometry error model starts from (set by {@link #applySeed}). */
    long odometryErrorSeed = odometryErrorSeed(SIM_SEED);
    /** --odometry-error: the modeled odometry that "Field/Robot" publishes, or null (off, the default). */
    OdometryErrorModel odometryError;

    /** The odometry error model's generator seed for a --seed value. */
    static long odometryErrorSeed(long seed) {
        return seed ^ ODOMETRY_ERROR_SEED_MASK;
    }

    /** Turns the odometry error model on with this preset (from the seed {@link #applySeed} set), or off. */
    void useOdometryError(OdometryErrorModel.Preset preset) {
        odometryError = preset == null || preset.isOff() ? null : new OdometryErrorModel(preset, odometryErrorSeed);
    }
    // --- end v3-simodo ---

    /** The simulated camera's generator seed for a --seed value. */
    static long simCameraSeed(long seed) {
        return seed ^ SIM_CAMERA_SEED_MASK;
    }
    // --- end v1-simcam ---

    /** --profile values. */
    static final String PROFILE_DEMO = "demo", PROFILE_DRIVE = "drive", PROFILE_MECHANISMS = "mechanisms";
    // --- tpl-sim --- (plan item 9 S18: the starter template's robot)
    static final String PROFILE_TEMPLATE = "template";
    // --- end tpl-sim ---
    static final String[] PROFILES = {PROFILE_DEMO, PROFILE_DRIVE, PROFILE_MECHANISMS, PROFILE_TEMPLATE};

    static boolean isProfile(String p) {
        return Arrays.asList(PROFILES).contains(p);
    }

    /** --seed default: the demo keeps its fixed {@link #SIM_SEED}; every other profile starts from 1 (MECH §5.2). */
    static long defaultSeed(String profile) {
        return PROFILE_DEMO.equals(profile) ? SIM_SEED : 1L;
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
        // --- v1-simcam ---
        simCameraRnd.setSeed(simCameraSeed(seed));
        // --- end v1-simcam ---
        odometryErrorSeed = odometryErrorSeed(seed); // v3-simodo: read when useOdometryError makes the model
    }

    /** --hubs default: the mechanisms profile has more motors than two hubs have ports, so it starts with three. */
    static int defaultHubs(String profile) {
        return PROFILE_MECHANISMS.equals(profile) ? MechanismRig.HUBS : SimHubs.DEFAULT_HUBS;
    }

    /** The noisy vision pose (Pedro frame, then x and y in the FTC frame), reused every tick. */
    final double[] visionPedro = new double[3], visionXy = new double[2];
    final long startMs = System.currentTimeMillis();

    // pose (pedro frame, inches/radians) and Limelight results: read by the camera thread
    volatile double poseX = RED_START_X, poseY = RED_START_Y, heading = RED_START_H;
    volatile double llTx, llTy, llTa, llRange;
    volatile boolean llValid;

    // shooter
    double flywheelTps, targetTps, lastShotT, shotDip;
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

    // autonomous route: the steps the sim robot follows, also published as the route plan "Field/Auto"
    List<SimStep> simRoute;
    int stepIdx, legIdx, shotsAtStep;
    int lastStepSent = Integer.MIN_VALUE;
    double stepT0;
    String planKey;
    // AprilTags in view (IDs of the UP cell's tags): read by the camera thread
    volatile int[] llTagIds = new int[0];

    // devices: name -> {power, positionTicks, velocityTps}
    final Map<String, double[]> motors = new LinkedHashMap<String, double[]>();
    final Map<String, double[]> crServos = new LinkedHashMap<String, double[]>();
    // Device Tester commands: name -> {prop code, value, time}
    final ConcurrentHashMap<String, double[]> testerCmds = new ConcurrentHashMap<String, double[]>();
    // Device Tester guard (DIAGNOSTICS-SPEC §3.4): one PowerGuard per tester run (new at INIT), fed on the sim thread
    // with simHubs as its HubReader; the hub current alert and motor disable are simulated (see applyTesterCommands)
    volatile PowerGuard.Settings testerSettings = new PowerGuard.Settings();
    volatile PowerGuard testerGuard = new PowerGuard(testerSettings);
    /** Set when clearFault is queued, cleared when the sim thread applies it (so the next hold is not refused). */
    volatile boolean testerClearPending;
    /** Motors a tester trip disabled: they stay at power 0 until Clear or the OpMode stops (sim thread). */
    final Set<String> testerDisabled = new LinkedHashSet<String>();
    /** Motors whose current alert the tester set to the limit (sim thread); restored at OpMode stop. */
    final Set<String> testerAlertArmed = new LinkedHashSet<String>();
    // sim thread only
    PowerGuard.Trip testerTripHandled;
    String testerBatteryNote, testerFaultSent;
    boolean testerPowered;
    int testerHoldSteps;
    /** The sign check or pair nudge in progress, or null (started and ended on the sim thread). */
    volatile TesterRun testerRun;
    /** Session clamp per positional servo, {min, max}; replaced, never changed in place. Cleared at the OpMode stop. */
    final Map<String, double[]> testerClamps = new ConcurrentHashMap<String, double[]>();
    /** The PWM range asked for per servo, {low, high} in µs (the handler's validation); replaced, never changed in place. */
    final Map<String, double[]> testerPwmAsked = new ConcurrentHashMap<String, double[]>();
    /** Each servo's simulated PWM state, {low µs, high µs, 1 on or 0 off}: the hardware's, kept across OpModes. */
    final Map<String, double[]> servoPwm = new ConcurrentHashMap<String, double[]>();
    /** The PWM state of each servo before this tester run first changed it (sim thread); put back at the OpMode stop. */
    final Map<String, double[]> testerSavedPwm = new LinkedHashMap<String, double[]>();
    /** The tester's last result or refusal on the sim thread (the robot's "Last" telemetry line), or null. */
    volatile String testerLast;
    // --- dg-robot --- (DIAGNOSTICS-SPEC §4.11 and §5: the Robot Check's sensor watch and the simulated sensors)
    final SimTesterSensors testerSensors = new SimTesterSensors(this);
    // --- end dg-robot ---
    /** The hubs, their readings, and the fault toggles (the hardware monitor the core calls); --hubs replaces it. */
    SimHubs simHubs = new SimHubs(this, SimHubs.DEFAULT_HUBS);
    /** --profile drive: the drive plant, its IO, faults, and the Drive Tuning runner (null for the demo). */
    DriveRig driveRig;
    /** --profile mechanisms: the mechanism plants, their devices, faults, and the mechanism runner (null otherwise). */
    MechanismRig mechRig;
    /** --profile template: the starter template's robot on {@link #driveRig}'s plant (null otherwise). */
    TemplateRobot templateRobot; // --- tpl-sim ---
    /** Positional servos: name -> {position} (the mechanisms profile's wrist; none on the demo robot). */
    final Map<String, double[]> servos = new LinkedHashMap<String, double[]>();

    // --- m2-sim --- (plan item 10 S20: --headless, --speed, --physics-flywheel)
    /** --headless, or a --speed other than 1: every timer reads simulated time ({@link #t()}), never the laptop's clock. */
    boolean simClock;
    /** --speed: times real time the main loop is paced at; {@link #SPEED_MAX} skips the pacing sleep. */
    double speed = 1;
    static final double SPEED_MAX = Double.POSITIVE_INFINITY;
    /** --physics-flywheel: the flywheel's motor plant, game-piece load, and controller (null: the first-order lag). */
    PhysicsFlywheel physicsFlywheel;

    /** --speed's value: "max" ({@link #SPEED_MAX}) or a number from 0.1 to 100; null when it is neither. */
    static Double parseSpeed(String s) {
        if (s == null) return null;
        String t = s.trim();
        if (t.equalsIgnoreCase("max")) return SPEED_MAX;
        try {
            double v = Double.parseDouble(t);
            return v >= 0.1 && v <= 100 ? v : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Real nanoseconds per sim step at {@code speed}; 0 for {@link #SPEED_MAX} (no pacing sleep). */
    static long frameNanos(double speed) {
        return Double.isInfinite(speed) ? 0 : Math.round(DT_NS / speed);
    }

    /** True when the main loop sleeps to keep pace (any --speed but max). */
    boolean paced() {
        return !Double.isInfinite(speed);
    }

    /** A --speed value for messages ("2", "0.5"). */
    static String speedText(double v) {
        return v == Math.rint(v) ? String.valueOf((long) v) : String.valueOf(v);
    }

    /** Milliseconds for the demo gamepad: simulated with {@link #simClock}, else the laptop's clock. */
    long clockMs() {
        return simClock ? Math.round(simTime * 1000) : System.currentTimeMillis();
    }
    // --- end m2-sim ---

    PrintWriter logFile;

    // Auto Builder autos ("Kinetic Auto" OpMode): sim time (s, +DT per step; the auto runner's clock) and the runner glue
    volatile double simTime;
    final SimAuto simAuto = new SimAuto(this);
    /** --examples: folder with the example kinetic.project.json, paths/, and autos/ (null = robot/sim/assets/kinetic). */
    File examplesDir;
    /** --fallback-port: the port the server uses when the primary port is in use. */
    int fallbackPort = KineticCore.FALLBACK_PORT;
    /** --port-busy: hold the primary port with a stand-in server that answers 404, so the server starts on the fallback. */
    boolean portBusy;
    /** --local-only: listen on 127.0.0.1 only ({@link LocalOnly}). */
    boolean localOnly;
    /** --coexist: tool ids reported in hello.coexist (null = not reported). */
    List<String> coexistIds;
    // --- i2-sim ---
    /**
     * --interop-demo: run the interop demo parts ({@link com.kinetic.sim.interop.InteropDemo}) through the real
     * {@code com.kinetic.adapt} adapters, and give one demo Autonomous an {@code autoTransition}. Off: nothing of it
     * loads, so every default topic and the OpMode list stay exactly as they were.
     */
    boolean interopDemo;
    // --- end i2-sim ---
    // --- p2-sim --- (plan item 10 S52: --season, --season-param, and the demo scoring model)
    /** --season: the season pack (null: no pack, and the simulator behaves as it did before season packs). */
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
    // --- end p2-sim ---

    // ---- Kinetic API handles (set up in run() before the server starts). The topic NAMES are the ones the sim published
    // before roles existed (saved layouts depend on them); the builders only add roles, groups, units, and a few
    // new leaves (Shooter/Output, Shooter/Error, Limelight/tagId, ..., Drive/<wheel>/..., Robot/Velocity, Aim/...).
    /** "Shooter/TargetTps", "Shooter/VelocityTps", "Shooter/AtSpeed" (setpoint, measured, atTarget) plus Output and Error. */
    KineticMechanism shooterMech;
    /**
     * "Limelight/valid", "tx", "ty", "ta", "tagCount", "rangeIn" as before, plus tagId, bearingDeg, yawDeg, ageMs, fps,
     * status, and the vision pose "Field/Limelight" (role visionPose, FTC frame; {@link #sendVisionPose}).
     */
    KineticVision limelight;
    /** "Field/Robot" (the pose, as before) and "Robot/Velocity" (field-relative chassis speeds). */
    KineticOdometry odometry;
    /** "Drive/frontLeft/power" ... "Drive/backRight/velocity", "Drive/Chassis", "Drive/Command". */
    KineticDrive drive;
    /** Topics the builders do not own, with their roles: same names and types as before. */
    KineticTopic llTagsTopic, llRangeTopic, headingTopic, shooterRangeTopic, shotsTopic;
    /** Live gains of the route follower's heading controller ("Aim/kP".."Aim/kF"); the defaults reproduce the old law. */
    KineticPidf aimPid;
    /** The heading controller's readouts while a sim route runs ("Aim/Setpoint", "Aim/Measured", ...), in degrees. */
    KineticMechanism aimMech;
    double aimInt, aimPrevErr, aimLastT = Double.NEGATIVE_INFINITY;
    /** Robot size last sent with Kinetic.setRobotSize (re-sent when the Robot tunables change). */
    double sentWidthIn, sentLengthIn;
    /** Pose at the previous tick, for the measured velocity. */
    double prevPoseX = Double.NaN, prevPoseY, prevHeading;
    /** What the last Kinetic.status line was built from (state, OpMode, low battery): it is rebuilt only on a change. */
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

    static final String[] ROUTES = {"shoot_only", "shoot_and_leave", "shoot_and_park", "shoot_pickup_shoot"};
    static final String[] ALLIANCES = {"Red", "Blue"};
    /** The match-wide alliance last copied into the "Auto/Alliance" chooser (static: the chooser is too). */
    private static String allianceMirrored;
    /** The "Auto/Alliance" chooser's dashboard set count seen last (-1 = not read yet). */
    private static long allianceChooserSets = -1;

    /** The "Auto/Route" chooser: which sim route the Route Chooser Auto runs. */
    static String route() {
        return Kinetic.chooser("Auto/Route", ROUTES, ROUTES[0]);
    }

    /**
     * The "Auto/Alliance" chooser (Red or Blue, like KineticAuto's), kept in step with the match-wide
     * {@link Kinetic#alliance()}: a pick on the chooser while no OpMode runs becomes the match-wide alliance, and a new
     * match-wide alliance (the app's alliance chip) is copied into the chooser.
     */
    static String alliance() {
        String v = Kinetic.chooser("Auto/Alliance", ALLIANCES, ALLIANCES[0]);
        String match = Kinetic.alliance();
        Topic t = Kinetic.isCompetitionMode() ? null : KineticCore.get().topics().get("Auto/Alliance");
        if (t == null) return v;
        long sets = t.dashboardSetCount();
        if (allianceChooserSets >= 0 && sets != allianceChooserSets
                && !"RUNNING".equals(KineticCore.get().opModeState())) {
            String picked = isBlue(v) ? "blue" : "red";
            if (!picked.equals(match)) {
                Kinetic.setAlliance(picked);
                match = picked;
            }
        }
        allianceChooserSets = sets;
        if (match != null && !match.equals(allianceMirrored)) {
            allianceMirrored = match;
            String option = "blue".equals(match) ? ALLIANCES[1] : ALLIANCES[0];
            if (!option.equalsIgnoreCase(v)) {
                KineticCore.get().topics().setValue(t, option, KineticCore.now());
                v = option;
            }
        }
        return v;
    }

    /** True for the blue alliance's chooser option (any case). */
    static boolean isBlue(String alliance) {
        return "blue".equalsIgnoreCase(alliance);
    }

    public static void main(String[] args) throws Exception {
        System.setProperty("java.awt.headless", "true");
        int port = KineticCore.DEFAULT_PORT;
        int fallbackPort = KineticCore.FALLBACK_PORT;
        boolean portBusy = false;
        boolean localOnly = false;
        List<String> coexist = new ArrayList<String>(); // hello.coexist: none found, unless --coexist names some
        File source = null;
        File storage = new File("kinetic-sim-data");
        File examples = null;
        boolean demoGamepad = false;
        String profile = PROFILE_DEMO;
        File motorCatalog = null;
        Long seedArg = null;
        Integer hubArg = null;
        List<String> faults = Collections.emptyList();
        // --- v1-simcam ---
        boolean simCameraArg = false;
        // --- end v1-simcam ---
        OdometryErrorModel.Preset odometryErrorArg = OdometryErrorModel.OFF; // v3-simodo
        // --- v1-simll ---
        boolean noFakeLimelight = false;
        String tagLayoutArg = null;
        // --- end v1-simll ---
        // --- m2-sim ---
        boolean headless = false, physicsFly = false;
        Double speedArg = null;
        // --- end m2-sim ---
        boolean lowBattery = false;
        // --- i2-sim ---
        boolean interopDemo = false;
        // --- end i2-sim ---
        // --- p2-sim ---
        String seasonArg = null;
        Map<String, String> seasonParams = new LinkedHashMap<String, String>();
        // --- end p2-sim ---
        for (int i = 0; i < args.length; i++) {
            String a = args[i];
            // --- i2-sim ---
            if (a.equals("--interop-demo")) {
                interopDemo = true;
                continue;
            }
            // --- end i2-sim ---
            if ((a.equals("--port") || a.equals("-p")) && i + 1 < args.length) port = Integer.parseInt(args[++i]);
            else if (a.equals("--fallback-port") && i + 1 < args.length) fallbackPort = Integer.parseInt(args[++i]);
            else if (a.equals("--port-busy")) portBusy = true;
            else if (a.equals("--local-only")) localOnly = true;
            else if (a.equals("--exit-with-parent")) LocalOnly.exitWithParent(System.in);
            else if (a.equals("--coexist") && i + 1 < args.length) coexist = coexistIds(args[++i]);
            else if (a.equals("--source") && i + 1 < args.length) source = new File(args[++i]);
            else if (a.equals("--storage") && i + 1 < args.length) storage = new File(args[++i]);
            else if (a.equals("--examples") && i + 1 < args.length) examples = new File(args[++i]);
            else if (a.equals("--demo-gamepad")) demoGamepad = true;
            else if (a.equals("--profile") && i + 1 < args.length) profile = args[++i];
            else if (a.equals("--motor-catalog") && i + 1 < args.length) motorCatalog = new File(args[++i]);
            // --- v1-simcam ---
            else if (a.equals("--sim-camera")) simCameraArg = true;
            // --- end v1-simcam ---
            // --- v1-simll ---
            else if (a.equals(NO_FAKE_LIMELIGHT)) noFakeLimelight = true;
            else if (a.equals("--tag-layout")) {
                if (i + 1 >= args.length) {
                    System.err.println(TAG_LAYOUT_USAGE);
                    System.exit(2);
                }
                tagLayoutArg = args[++i];
            }
            // --- end v1-simll ---
            // --- m2-sim ---
            else if (a.equals("--headless")) headless = true;
            else if (a.equals("--physics-flywheel")) physicsFly = true;
            else if (a.equals("--speed") && i + 1 < args.length) {
                String s = args[++i];
                speedArg = parseSpeed(s);
                if (speedArg == null) {
                    System.err.println("--speed needs max or a number from 0.1 to 100, got \"" + s + "\".");
                    System.exit(2);
                }
            }
            // --- end m2-sim ---
            else if (a.equals("--low-battery")) lowBattery = true;
            // --- p2-sim ---
            else if (a.equals("--season") && i + 1 < args.length) seasonArg = args[++i];
            else if (a.equals("--season-param") && i + 1 < args.length) {
                String err = SeasonPack.addParam(args[++i], seasonParams);
                if (err != null) {
                    System.err.println(err);
                    System.exit(2);
                }
            }
            // --- end p2-sim ---
            // --- v3-simodo ---
            else if (a.equals("--odometry-error") && i + 1 < args.length) {
                String s = args[++i];
                odometryErrorArg = OdometryErrorModel.preset(s);
                if (odometryErrorArg == null) {
                    System.err.println("--odometry-error needs " + OdometryErrorModel.ids() + ", got \"" + s + "\".");
                    System.exit(2);
                }
            }
            // --- end v3-simodo ---
            else if (a.equals("--seed") && i + 1 < args.length) {
                String s = args[++i];
                try {
                    seedArg = Long.parseLong(s.trim());
                } catch (NumberFormatException e) {
                    System.err.println("--seed needs a whole number, got \"" + s + "\".");
                    System.exit(2);
                }
            } else if (a.equals("--hubs") && i + 1 < args.length) {
                String s = args[++i];
                Integer n = SimHubs.parseHubCount(s);
                if (n == null) {
                    System.err.println("--hubs needs a whole number from 1 to " + SimHubs.MAX_HUBS + ", got \"" + s
                            + "\".");
                    System.exit(2);
                }
                hubArg = n;
            } else if (a.equals("--faults") && i + 1 < args.length) {
                try {
                    faults = SimHubs.parseFaults(args[++i]);
                } catch (IllegalArgumentException e) {
                    System.err.println(e.getMessage());
                    System.exit(2);
                }
            // --- p2-envsim --- (plan item 10 S56: --fault envelope)
            } else if (a.equals("--fault") && i + 1 < args.length) {
                HandLift.readFault(args[++i]);
            // --- end p2-envsim ---
            } else if (a.equals("--help") || a.equals("-h")) {
                System.out.println("Usage: KineticSim [--port 5810] [--fallback-port 5812] [--port-busy] [--source DIR]"
                        + " [--storage DIR] [--examples DIR] [--demo-gamepad] [--coexist IDS]"
                        + " [--profile demo|drive|mechanisms|template] [--motor-catalog FILE] [--seed N] [--hubs N]"
                        + " [--faults F]"
                        // --- v1-simcam ---
                        + " [--sim-camera]"
                        // --- end v1-simcam ---
                        // --- v1-simll ---
                        + " [--tag-layout FILE] [--no-fake-limelight]"
                        // --- end v1-simll ---
                );
                System.out.println("       [--headless] [--speed max|N] [--physics-flywheel]"); // --- m2-sim ---
                System.out.println("       [--low-battery] [--local-only] [--exit-with-parent]");
                System.out.println("       [--season FILE|none] [--season-param NAME=VALUE]"); // --- p2-sim ---
                System.out.println("       [--odometry-error off|calibrated|typical|rough]"); // --- v3-simodo ---
                // --- p2-envsim ---
                System.out.println("       [--fault envelope] (with --profile mechanisms): the lift's upper hard stop"
                        + " moves to " + fmt0(HandLift.ENVELOPE_FAULT_TOP_IN) + " in, past the 29 in expansion height");
                // --- end p2-envsim ---
                usage("--fallback-port N", "the port to use when --port is in use (default "
                        + KineticCore.FALLBACK_PORT + ")");
                usage("--port-busy", "hold --port with a stand-in server that answers 404, so the simulator"
                        + " starts on the fallback port");
                usage("--local-only", "listen on 127.0.0.1 only, so no other computer can connect");
                usage("--exit-with-parent", "stop when standard input closes (for a program that runs the simulator)");
                usage("--coexist IDS", "report these tool ids (comma-separated, for example"
                        + " ftcDashboard,panels,nextFtc) in hello.coexist (default: none)");
                usage("--demo-gamepad", "start with the \"" + DEMO_GAMEPAD + "\" toggle on: the gamepad monitor"
                        + " shows moving demo input (the robot does not move)");
                // --- m2-turret --- (the turret joins the mechanisms list)
                usage("--profile P", "demo (default): the demo robot; drive: adds the \""
                        + KineticCore.DRIVE_TUNING_OPMODE + "\" OpMode on a simulated mecanum drive; mechanisms: adds"
                        + " the \"" + KineticCore.MECHANISM_TUNING_OPMODE + "\" OpMode, a two-motor lift with a limit"
                        + " switch, an arm, a wrist servo, a launcher flywheel, and a turret (default --hubs 3)"
                        + "; template: the Kinetic starter template's robot (its topics, tunables, and OpModes on the"
                        + " drive plant, no game mechanisms; default --examples robot/sim/assets/template/kinetic)");
                // --- end m2-turret ---
                // --- tpl-sim --- (the template profile's low tags and Setup topics)
                usage("", "with --profile template, four generic AprilTags (ids " + TemplateRobot.LOW_FIRST_TAG
                        + " to " + (TemplateRobot.LOW_FIRST_TAG + 3) + ", " + fmt0(TemplateRobot.LOW_TAG_SIZE_IN)
                        + " in) stand on a post at the field's center, " + fmt0(TemplateRobot.LOW_TAG_Z_IN)
                        + " in up, one facing each wall, beside the demo tags, so the template's level camera sees"
                        + " a tag from the start pose; --sim-camera --tag-layout F replaces both. The template's"
                        + " OpModes publish their resolved hardware selection as Setup/<target id> topics at INIT,"
                        + " and \"" + KineticCore.DEVICE_TESTER_OPMODE + "\" drives the four drive motors");
                // --- end tpl-sim ---
                usage("--motor-catalog F", "motor catalog JSON for the physics profiles (the run-sim scripts pass"
                        + " app/shared/motorCatalog.json when it exists)");
                usage("--seed N", "seed of every noise source (default " + SIM_SEED + " for the demo, 1 for the"
                        + " other profiles)");
                usage("--hubs N", "1 to " + SimHubs.MAX_HUBS + " hubs (default " + SimHubs.DEFAULT_HUBS + ", "
                        + MechanismRig.HUBS + " with --profile mechanisms): 1 is the Control Hub only (the flywheel"
                        + " and intake motor then report no hub), 3 adds \"Expansion Hub 3\", and 4 adds a fourth hub"
                        + " with a long name (for layout checks)");
                usage("--faults F", "turn fault toggles on at start: all, or a comma-separated list of "
                        + String.join(", ", SimHubs.FAULTS) + "; the brownout then repeats every "
                        + fmt0(SimHubs.BROWNOUT_REPEAT_SEC) + " s, and every hub after the Control Hub reports bulk"
                        + " reads OFF (for UI audits)");
                // --- v1-simcam ---
                usage("--sim-camera", "adds the second camera below and allows --tag-layout (the Limelight always"
                        + " reports what the simulated camera, " + SimCamera.LIMELIGHT_3A + ", sees: frustum,"
                        + " incidence, every corner in the image, range, and area)"); // sim-ll
                // --- end v1-simcam ---
                // --- v2-simest ---
                usage("", "with --sim-camera, a second camera, \"" + SimColorTarget.CAMERA + "\" (" + SimCamera.WEBCAM_640
                        + "), shows game pieces of three colors and publishes " + SimColorTarget.CAMERA + "/box/* for"
                        + " the ones inside the " + SimColorTarget.GROUP + " thresholds");
                // --- end v2-simest ---
                // --- v1-simll ---
                usage("--tag-layout F", "with --sim-camera: a tag layout file (app/src/field/tagLayouts/*.json) whose"
                        + " posed tags replace the demo tags; tags with no field pose are skipped");
                usage("--no-fake-limelight", "do not start the fake Limelight REST server (the app's Limelight tools"
                        + " then report that the robot has no Limelight proxy)");
                // --- end v1-simll ---
                // --- m2-sim ---
                usage("--headless", "every timer reads simulated time, so a run with the same --seed gives the same"
                        + " output");
                usage("--speed S", "max: no pacing sleep (as fast as the laptop runs), or 0.1 to 100 times real time"
                        + " (default 1); timers read simulated time when S is not 1");
                usage("--physics-flywheel", "the flywheel runs on a motor plant whose game pieces take energy from it,"
                        + " on the simulated battery, held by KineticMechanismControl (gains \"" + PhysicsFlywheel.CONTROL
                        + "\") in RUN_WITHOUT_ENCODER; adds the hood servo and " + PhysicsFlywheel.EXIT_SPEED + "; with"
                        + " --profile mechanisms the launcher gets the same load, so BURST shows speed dips");
                // --- end m2-sim ---
                usage("--low-battery", "the demo battery rests at " + LOW_BATTERY_REST_V + " V instead of "
                        + BATTERY_REST_V + " V, so the low-battery notice and warnings show (it sags further under"
                        + " load)");
                // --- i2-sim ---
                usage("--interop-demo", "add synthetic stand-ins for other FTC libraries, mirrored through Kinetic's"
                        + " adapters: an FTC Dashboard-style packet and field drawing (Dash/* and Field/Dash/Overlay),"
                        + " and \"" + com.kinetic.sim.interop.InteropDemo.THEN_TELEOP + "\" as the TeleOp that \""
                        + com.kinetic.sim.interop.InteropDemo.AUTO + "\" selects when it ends");
                // --- end i2-sim ---
                // --- p2-sim ---
                usage("--season F", "a season pack (" + SeasonPack.FORMAT + ", app/shared/seasons/*.season.json):"
                        + " the AUTO notices and auto-stop use its AUTO seconds, the Kinetic Auto robot holds at most"
                        + " its possession max and starts with its preload, Sim/Held is published, and Shooter/Shots"
                        + " gets the launchCount role; none runs without a pack, as when --season is not given (the"
                        + " run-sim scripts pass the BIOBUZZ pack by default)");
                usage("--season-param P", "NAME=VALUE sets a pack param (repeatable; a later one wins; null clears"
                        + " it): " + SeasonPack.TIP_THRESHOLD + "=N turns on the demo CELL model (Sim/Score/Tips and"
                        + " Sim/Score/CellCount), and " + SeasonPack.FIRST_TIP_LAUNCHES + "=N sets the pieces for the"
                        + " first tip (default: " + SeasonPack.TIP_THRESHOLD + ")");
                // --- end p2-sim ---
                // --- v3-simodo ---
                usage("--odometry-error P", OdometryErrorModel.ids() + " (default off): Field/Robot becomes the"
                        + " modeled estimate of two odometry pods and an IMU (pod scale, offset, scrub, and slip,"
                        + " plus IMU scale, bias, and noise), so it drifts from Field/Truth with distance and turning"
                        + " (the presets are estimates)");
                // --- end v3-simodo ---
                System.out.println("  Fault toggles (Sim/Fault/...) and the \"" + SimHubs.LOOP_DELAY + "\" number can"
                        + " also be changed from the app while the simulator runs.");
                // --- dg-robot ---
                System.out.println("  The Robot Check's sensors: \"" + SimTesterSensors.TOUCH_TOGGLE + "\" presses \""
                        + SimTesterSensors.TOUCH + "\", and \"" + SimTesterSensors.DISTANCE_NUMBER + "\" sets what \""
                        + SimTesterSensors.DISTANCE + "\" reads.");
                // --- end dg-robot ---
                return;
            } else {
                System.err.println("Unknown argument: " + a);
            }
        }
        if (!isProfile(profile)) {
            System.err.println("Unknown --profile \"" + profile + "\": use demo, drive, mechanisms, or template.");
            System.exit(2);
        }
        long seed = seedArg != null ? seedArg : defaultSeed(profile);
        MotorModel.Catalog catalog = null;
        if (!PROFILE_DEMO.equals(profile) || physicsFly) { // --- m2-sim --- (--physics-flywheel reads it too)
            // the physics profiles read the motor catalog; the demo robot does not (its output stays as it was)
            catalog = MotorModel.Catalog.load(motorCatalog);
            for (String w : catalog.warnings()) System.err.println(w);
            System.out.println(catalog.summary() + "; seed " + seed);
        }
        int hubCount = hubArg != null ? hubArg : defaultHubs(profile);
        KineticSim sim = new KineticSim();
        sim.applySeed(seed);
        if (PROFILE_MECHANISMS.equals(profile)) {
            // before the hubs: they map every configured motor (the mechanism ones too) to its hub
            // --- m2-turret --- (the profile's rig with the turret; m2-sim's physicsFly gives the launcher its load)
            sim.mechRig = new MechanismRig(catalog, configuredDevices(), physicsFly, true);
            System.out.println("Mechanisms profile: a two-motor lift (" + MechanismRig.LIFT_LEFT + ", "
                    + MechanismRig.LIFT_RIGHT + " mounted mirrored, so the robot code runs it REVERSE; limit switch "
                    + MechanismRig.LIFT_DOWN + "), an arm (" + MechanismRig.ARM + "), a wrist servo ("
                    + MechanismRig.WRIST + "), a launcher flywheel (" + MechanismRig.LAUNCHER + "), and a turret ("
                    + MechanismRig.TURRET + ", on a slip ring) on " + hubCount + " hubs; select \""
                    + KineticCore.MECHANISM_TUNING_OPMODE + "\" to run tests");
            // --- end m2-turret ---
        }
        // --- p2-envsim --- (plan item 10 S56: --fault envelope raises the lift's upper hard stop; null: no lift)
        HandLift.applyFault(sim.mechRig);
        // --- end p2-envsim ---
        sim.simHubs = new SimHubs(sim, hubCount);
        sim.simHubs.startWith(faults);
        if (PROFILE_DRIVE.equals(profile)) {
            DrivePlant.Truth truth = new DrivePlant.Truth();
            sim.driveRig = new DriveRig(truth, catalog.get(truth.motorId), seed, sim.simHubs, sim.simGamepads);
            System.out.println("Drive profile: generic " + (truth.tank ? "tank" : "mecanum") + " drive, "
                    + truth.localizer + " localizer; select \"" + KineticCore.DRIVE_TUNING_OPMODE + "\" to run tests"
                    + (sim.driveRig.hardwareMap() == null ? " (fake team classes not compiled in)" : ""));
        }
        // --- tpl-sim --- (plan item 9 S18: the template robot on the drive plant; its autos are the default examples)
        if (PROFILE_TEMPLATE.equals(profile)) {
            DrivePlant.Truth truth = new DrivePlant.Truth();
            sim.driveRig = new DriveRig(truth, catalog.get(truth.motorId), seed, sim.simHubs, sim.simGamepads);
            sim.templateRobot = new TemplateRobot(sim, seed, catalog); // the catalog: Setup/<target id> ticks
            if (examples == null) examples = TemplateRobot.findExamples();
            System.out.println(sim.templateRobot.summary());
        }
        // --- end tpl-sim ---
        // --- m2-sim ---
        sim.simClock = headless || speedArg != null && speedArg != 1;
        if (speedArg != null) sim.speed = speedArg;
        if (sim.simClock) {
            System.out.println("Headless: every timer reads simulated time" + (sim.paced() ? ", at " + speedText(sim.speed)
                    + " times real time" : ", as fast as the laptop runs (no pacing sleep)") + "; seed " + seed);
        }
        if (physicsFly) {
            sim.physicsFlywheel = new PhysicsFlywheel(catalog, sim.mechRig);
            System.out.println("Physics flywheel: " + Hardware.FLYWHEEL + " on a motor plant with a game-piece load, held"
                    + " by KineticMechanismControl (gains \"" + PhysicsFlywheel.CONTROL + "\"), a hood servo ("
                    + PhysicsFlywheel.HOOD + "), and " + PhysicsFlywheel.EXIT_SPEED
                    + (sim.mechRig != null ? "; the launcher has the same load, so a BURST shows speed dips" : ""));
        }
        // --- end m2-sim ---
        if (lowBattery) {
            sim.batteryRestV = LOW_BATTERY_REST_V;
            sim.battery = LOW_BATTERY_REST_V;
            System.out.println("Low battery: the demo battery rests at " + LOW_BATTERY_REST_V + " V");
        }
        sim.examplesDir = examples;
        sim.demoGamepadDefault = demoGamepad;
        sim.fallbackPort = fallbackPort;
        sim.portBusy = portBusy;
        sim.localOnly = localOnly;
        sim.coexistIds = coexist;
        // --- v1-simcam ---
        sim.simCameraGate = simCameraArg;
        if (simCameraArg) {
            System.out.println("--sim-camera: the Webcam camera and --tag-layout are on (the Limelight reports what "
                    + SimCamera.limelight3A() + " sees)"); // sim-ll
        }
        // --- end v1-simcam ---
        // --- v1-simll ---
        sim.fakeLimelightOn = !noFakeLimelight;
        if (tagLayoutArg != null) {
            if (!simCameraArg) {
                System.err.println("--tag-layout needs --sim-camera: the simulated camera decides which of the"
                        + " layout's tags are seen.");
                System.err.println(TAG_LAYOUT_USAGE);
                System.exit(2);
            }
            sim.simLayoutTags = loadTagLayout(new File(tagLayoutArg));
        }
        // --- end v1-simll ---
        // --- i2-sim ---
        sim.interopDemo = interopDemo;
        // --- end i2-sim ---
        // --- v3-simodo ---
        sim.useOdometryError(odometryErrorArg);
        if (sim.odometryError != null) {
            System.out.println("Odometry error: Field/Robot is the modeled estimate (" + sim.odometryError.summary()
                    + "); Field/Truth is the true pose; seed " + seed);
        }
        // --- end v3-simodo ---
        // --- p2-sim ---
        if (seasonArg != null && !SeasonPack.NONE.equalsIgnoreCase(seasonArg.trim())) {
            List<String> notes = new ArrayList<String>();
            sim.season = SeasonPack.load(new File(seasonArg), seasonParams, notes);
            for (String n : notes) System.err.println(n);
            if (sim.season != null) {
                sim.simAuto.useSeason(sim.season);
                sim.cellModel = new SimCellModel(sim.season, seed);
                System.out.println(sim.season.summary());
                System.out.println(sim.cellModel.summary());
            }
        } else if (!seasonParams.isEmpty()) {
            System.err.println("--season-param needs a season pack (--season FILE), so it is ignored.");
        }
        // --- end p2-sim ---
        sim.run(port, source, storage);
    }

    /** The ids of --coexist: comma-separated, blanks and repeats skipped. */
    static List<String> coexistIds(String text) {
        List<String> out = new ArrayList<String>();
        for (String id : text.split(",")) {
            String t = id.trim();
            if (!t.isEmpty() && !out.contains(t)) out.add(t);
        }
        return out;
    }

    /** hello.coexist entries for the --coexist ids: {id, note: "simulated"}. */
    static List<Map<String, Object>> coexistEntries(List<String> ids) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        for (String id : ids) out.add(Json.obj("id", id, "note", "simulated"));
        return out;
    }

    /**
     * --port-busy: binds {@code port} (without SO_REUSEADDR, like another program) and answers every request on a daemon
     * thread with "404 Not Found", then closes, the way another tool's server answers /ws: the app sees a failed
     * WebSocket, not a hang. Returns the socket (kept open while the simulator runs).
     */
    static ServerSocket holdPort(int port) throws IOException {
        final ServerSocket ss = new ServerSocket();
        ss.bind(new InetSocketAddress(port));
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                while (!ss.isClosed()) {
                    Socket s = null;
                    try {
                        s = ss.accept();
                        s.setSoTimeout(2000);
                        readRequestHead(s.getInputStream());
                        byte[] body = "Not found (the simulator's --port-busy stand-in)\n".getBytes("UTF-8");
                        String head = "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain; charset=utf-8\r\n"
                                + "Content-Length: " + body.length + "\r\nConnection: close\r\n\r\n";
                        s.getOutputStream().write(head.getBytes("UTF-8"));
                        s.getOutputStream().write(body);
                        s.getOutputStream().flush();
                    } catch (IOException ignored) {
                        // a client that went away
                    } finally {
                        if (s != null) {
                            try {
                                s.close();
                            } catch (IOException ignored) {
                            }
                        }
                    }
                }
            }
        }, "sim-port-busy");
        t.setDaemon(true);
        t.start();
        return ss;
    }

    /** Reads up to the blank line that ends an HTTP request head (at most 16 KiB), so closing never resets the client. */
    private static void readRequestHead(InputStream in) throws IOException {
        int matched = 0, n = 0, b;
        byte[] end = {'\r', '\n', '\r', '\n'};
        while (matched < 4 && n++ < 16384 && (b = in.read()) >= 0) {
            if (b == end[matched]) matched++;
            else matched = b == '\r' ? 1 : 0;
        }
    }

    void run(int port, final File source, File storage) throws Exception {
        if (!storage.isDirectory() && !storage.mkdirs()) throw new IOException("Cannot create " + storage);
        File robotLog = new File(storage, "robotControllerLog.txt");
        logFile = new PrintWriter(new OutputStreamWriter(new FileOutputStream(robotLog, true), "UTF-8"), true);
        final SimpleDateFormat logFmt = new SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US);

        core.setRobotInfo("Kinetic Simulator", "12.0", "sim", "Simulator", true);
        // --- p2-sim --- (the hello names the demo model while it runs)
        if (cellModel != null && cellModel.cellOn) {
            core.setRobotInfo("Kinetic Simulator", "12.0", "sim", "Simulator (demo model)", true);
        }
        // --- end p2-sim ---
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
        core.setMatchLogDir(installMatchLog(storage, new Date()));
        final byte[] buildJson = buildInfo(source);
        core.setAssets(new AssetProvider() {
            @Override
            public byte[] read(String path) {
                if (path.equals("kinetic/build.json")) return buildJson;
                if (path.equals("kinetic/source.zip")) return source == null ? null : zipSource(source, buildJson);
                return null;
            }
        });
        core.setOpModeControl(new SimOpModeControl());
        core.setDeviceProvider(new DeviceProvider() {
            @Override
            public List<DeviceInfo> listDevices() {
                return devices();
            }

            @Override
            public String configName() {
                return templateRobot != null ? "Template robot (sim)" : "Demo robot (sim)"; // --- tpl-sim ---
            }
        });
        core.setHardwareMonitor(simHubs); // devices and hubs (hello features.diag)
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState s) {
                if (slot == 1) gamepad1 = s;
                else gamepad2 = s;
            }
        });
        core.setGamepadSource(simGamepads);
        // --- tpl-sim --- (the template robot: its camera is "Vision", and it has the drive motors only)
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
        // --- end tpl-sim ---
        if (mechRig != null) mechRig.addDevices(motors, servos);
        if (physicsFlywheel != null) physicsFlywheel.addDevices(motors, servos); // --- m2-sim ---

        // team-style registrations before the server starts (saved overrides are applied at start)
        if (templateRobot != null) {
            templateRobot.setUp(); // --- tpl-sim --- (the template's own registrations, none of the demo robot's)
        } else {
            Kinetic.setFieldFrame("pedro"); // like a robot that uses Pedro Pathing: poses are in the Pedro frame
            Kinetic.tunables(DemoConstants.class);
            route();
            alliance();
            Kinetic.button("Shooter/Record row");
            Kinetic.toggle("Drive/Slow mode", false);
            Kinetic.driveMode(); // the Drive mode card: robot-centric until the app picks field-centric
            Kinetic.number("Shooter/Offset tps", 0);
            Kinetic.number("Arm/Target deg", 0, 0, 90, 1); // a ranged number: the Setpoints card shows it as a slider
            simGamepads.setDemo(Kinetic.toggle(DEMO_GAMEPAD, demoGamepadDefault), clockMs()); // --- m2-sim --- (clock)
            declareControls();
            setUpRoleTopics();
            // --- v1-simcam ---
            setUpSimCamera(); // the simulated camera's outputs and the Sim/odometryDrift number
            // --- end v1-simcam ---
            // --- v1-simll ---
            if (simLayoutTags != null) useTagLayout(simLayoutTags);
            if (fakeLimelightOn) startFakeLimelight();
            // --- end v1-simll ---
            // --- v2-simest ---
            setUpSimFusion(); // every profile: the pose estimator in SHADOW ("Field/Fused" and "Fused/...")
            if (simCameraGate) setUpSimColor(); // --sim-camera: the "Webcam" camera and its Sim/Color tunables
            // --- end v2-simest ---
            if (mechRig != null) mechRig.setUpTopics(); // Lift and Arm gains and targets (new names only)
            if (physicsFlywheel != null) physicsFlywheel.setUpTopics(); // --- m2-sim --- (Flywheel gains, Sim/Shooter/*)
        }
        simHubs.readToggles(); // the Sim/Fault/* toggles (on with --faults)
        loopDelayMs();

        // Auto Builder files: <storage>/autos is the SD card folder the robot endpoints serve; the first run gets examples
        int installed = SimAuto.installExamples(storage, SimAuto.findExamples(examplesDir));
        if (installed > 0) {
            System.out.println("Installed " + installed + " example Auto Builder files in "
                    + new File(storage, com.kinetic.core.AutoFiles.SD_SUBDIR).getAbsolutePath());
        }
        com.kinetic.auto.KineticCommands.setClock(new com.kinetic.auto.KineticClock() {
            @Override
            public double nowS() {
                return simTime;
            }
        });

        // --- i2-sim ---
        if (interopDemo) {
            List<String> parts = com.kinetic.sim.interop.InteropDemo.start();
            System.out.println("Interop demo: " + (parts.isEmpty() ? "no parts compiled in"
                    : String.join(", ", parts)) + "; \"" + com.kinetic.sim.interop.InteropDemo.AUTO + "\" then selects \""
                    + com.kinetic.sim.interop.InteropDemo.THEN_TELEOP + "\"");
        }
        // --- end i2-sim ---
        core.setOpModes(opModeList());
        if (driveRig != null) {
            core.setSimHandler(driveRig.simHandler()); // simFault: the drive and power faults (hello features.simFaults)
            driveRig.setAutoPush(Kinetic.toggle(DriveRig.AUTO_PUSH, true));
        }
        if (mechRig != null) core.setSimHandler(mechRig.simHandler()); // simFault (mechanism flags) and simDrag
        if (coexistIds != null) core.setCoexist(coexistEntries(coexistIds));
        if (portBusy) {
            holdPort(port);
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
        // --- m2-sim --- (--speed: the pacing; max skips the sleep)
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
        // --- end m2-sim ---
    }

    // --- m2-sim --- (--headless: sim-time timers and loop time)
    /**
     * One pass of the main loop: the step, then the reported loop time (DT give or take 1 ms, plus the step's own time on
     * the laptop's clock; with {@link #simClock} the laptop's time is left out, so the same seed gives the same output).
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
    // --- end m2-sim ---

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
                    onInit();
                    core.setOpModeState(name, "INIT");
                }
            });
        }

        @Override
        public void start() {
            commands.add(new Runnable() {
                @Override
                public void run() {
                    if (!"INIT".equals(state)) return;
                    state = "RUNNING";
                    stateT0 = t();
                    core.setOpModeState(active, "RUNNING");
                    onStart();
                }
            });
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
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(name)) {
            core.setHwSetHandler(null);
            testerCmds.clear();
            testerRestore();
            testerSensors.clear(); // --- dg-robot --- (every watch ends with the OpMode)
            // the latch ends with this run (the next INIT has a new guard), and Clear is refused once the OpMode stops
            testerFaultSent = "";
            Kinetic.put("Tester/Fault", "");
        }
        if (isKineticAuto(name)) simAuto.stop();
        if (templateRobot != null) templateRobot.onStop(name); // --- tpl-sim ---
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
        soloStop(); // --- solo-c3 ---
        core.setOpModeState(name, "STOPPED");
        if (why != null) core.log("info", "opmode", name + " " + why);
        // the SDK switches to its idle OpMode after a stop
        core.setOpModeState(KineticCore.STOP_OPMODE, "STOPPED");
    }

    void onInit() {
        shots = 0;
        // --- p2-sim --- (the tip count restarts with the shot count; an autonomous starts a new match)
        if (cellModel != null) cellModel.opModeInit(isAuto(active) || isKineticAuto(active));
        // --- end p2-sim ---
        if (physicsFlywheel != null) physicsFlywheel.teamInit(); // --- m2-sim ---
        atSpeedNotified = false;
        simHubs.resetMinimums(); // HW/<hub>/minInputV counts from this INIT, like the FTC glue
        soloInit(); // --- solo-c3 ---
        // --- tpl-sim --- (the template robot's OpModes, Drive Tuning included)
        if (templateRobot != null) {
            templateRobot.onInit(active);
            return;
        }
        // --- end tpl-sim ---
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
            blue = isBlue(alliance());
            simAuto.init(blue);
            simAuto.initLoop(blue);
            return;
        }
        // rebuild the route now (not on the next tick): an INIT and a START can arrive in the same tick
        planKey = null;
        syncRoutePlan(isAuto(active));
        if (driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(active)) {
            // like the robot's OpMode: a fresh runner each INIT, registered while INIT or running; the plant starts
            // where the field shows the robot
            driveRig.plant.place(poseX, poseY, heading);
            driveRig.newRunner();
            core.setTestHandler(driveRig);
        }
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            testerReset();
            core.setHwSetHandler(new HwSetHandler() {
                @Override
                public String handle(String name, String prop, double value) {
                    return testerCommand(name, prop, value);
                }
            });
        }
    }

    void onStart() {
        // --- tpl-sim ---
        if (templateRobot != null) {
            templateRobot.onStart(active);
            return;
        }
        // --- end tpl-sim ---
        // a chooser change that arrived after the last INIT tick still counts: the route locks from here on
        if (isAuto(active)) syncRoutePlan(true);
        stepIdx = 0;
        legIdx = 1;
        stepT0 = t();
        shotsAtStep = shots;
        core.log("info", "telemetry", active + " started");
        if (isKineticAuto(active)) {
            simAuto.start();
            String name = com.kinetic.auto.KineticAuto.loadedAuto();
            // --- p2-sim --- (the pack's AUTO seconds)
            Kinetic.notify("info", "Autonomous started", active + ": " + (name.isEmpty() ? "no auto" : name) + ", "
                    + autoSecondsText() + " s");
            // --- end p2-sim ---
            Kinetic.selectTab("Auto");
        } else if (isAuto(active)) {
            String r = route();
            // --- p2-sim --- (the pack's AUTO seconds)
            Kinetic.notify("info", "Autonomous started", active + ": route " + r + ", " + autoSecondsText() + " s");
            // --- end p2-sim ---
            Kinetic.selectTab("Auto");
        } else {
            Kinetic.notify("info", active + " started", "Hold the right trigger on gamepad 1 to spin up the shooter.");
        }
    }

    /**
     * The action labels of the sim's TeleOp (the driver-controlled branch of {@link #step}): published as
     * "Kinetic/Controls/Default" (Kinetic.controls(), the map for every OpMode without its own, because that branch runs in
     * every non-auto TeleOp) for the app's Controllers page. Keep them in step with that code.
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

    // ------------------------------------------------------------------------------------------------ autonomous routes

    // RED poses the sim routes share (BLUE is the half-turn image). They keep clear of the HIVE frame (x 45.9..95.4,
    // y 51.2..90.1).
    /** Left corridor x and the y at which the robot slides along the audience wall (front edge about 7 in off it). */
    static final double CORRIDOR_X = 28.0, SLIDE_Y = 16.0, CORRIDOR_END_Y = 84.0;
    /** Park in the RED LOADING ZONE (x 0..11.573, y 94.6..117.3): facing +x, about 5 in off the red wall. */
    static final double PARK_X = 14.0, PARK_Y = 106.0, PARK_H = 0.0;
    /** The FLOWER on the RED wall and the stance in front of it (front edge about 6.25 in off the wall, facing it). */
    static final double FLOWER_X = 2.634, FLOWER_Y = 47.281, FLOWER_STANCE_X = 15.0;

    /**
     * One step of a sim route. The same list drives the sim robot ({@link #followRoute}) and is published as the route
     * plan "Field/Auto" ({@link #publishPlan}), so the drawing matches the motion.
     */
    static final class SimStep {
        final String kind; // start, drive, intake, score, wait, park, end (the RouteStepKind names)
        String label;
        String note;
        double[] path;     // drive: [x0, y0, x1, y1, ...]; the first point is where the leg starts
        double x, y, h;    // pose during the step (drive: the pose at the end of the leg)
        double tx, ty;     // intake: where the pieces are; score: the aim point
        int count;         // pieces taken (intake) or launched (score)
        double seconds;    // wait
        double t0, t1;     // planned start and end (s from the start of autonomous)
        boolean error;

        SimStep(String kind, double x, double y, double h) {
            this.kind = kind;
            this.x = x;
            this.y = y;
            this.h = h;
        }
    }

    /** Builds a RED route step by step, tracking the robot pose after each step. */
    static final class RouteBuilder {
        final List<SimStep> steps = new ArrayList<SimStep>();
        double x, y, h;

        private RouteBuilder add(SimStep s) {
            steps.add(s);
            x = s.x;
            y = s.y;
            h = s.h;
            return this;
        }

        RouteBuilder start(double sx, double sy, double sh) {
            return add(new SimStep("start", sx, sy, sh));
        }

        /** Drives through the waypoints (x1, y1, x2, y2, ...) while turning to {@code endH}. */
        RouteBuilder drive(String label, double endH, double... xy) {
            SimStep s = new SimStep("drive", xy[xy.length - 2], xy[xy.length - 1], endH);
            s.label = label;
            s.path = new double[xy.length + 2];
            s.path[0] = x;
            s.path[1] = y;
            System.arraycopy(xy, 0, s.path, 2, xy.length);
            return add(s);
        }

        /** Picks up {@code n} pieces at (px, py) from the current pose. */
        RouteBuilder intake(double px, double py, int n, String label) {
            SimStep s = new SimStep("intake", x, y, h);
            s.tx = px;
            s.ty = py;
            s.count = n;
            s.label = label;
            return add(s);
        }

        /** Launches {@code n} pieces at (ax, ay) from the current spot, the shooter (the back, camera side) toward it. */
        RouteBuilder score(double ax, double ay, int n, String label) {
            double sh = wrap(Math.atan2(ay - y, ax - x) - Math.toRadians(Vision.CAMERA_YAW_DEG));
            SimStep s = new SimStep("score", x, y, sh);
            s.tx = ax;
            s.ty = ay;
            s.count = n;
            s.label = label;
            return add(s);
        }

        RouteBuilder waitHere(double sec) {
            SimStep s = new SimStep("wait", x, y, h);
            s.seconds = sec;
            return add(s);
        }

        RouteBuilder park() {
            return add(new SimStep("park", x, y, h));
        }

        RouteBuilder end() {
            return add(new SimStep("end", x, y, h));
        }

        RouteBuilder note(String n) {
            steps.get(steps.size() - 1).note = n;
            return this;
        }

        RouteBuilder error() {
            steps.get(steps.size() - 1).error = true;
            return this;
        }
    }

    /** Title of each sim route (what the plan's "name" shows). */
    static String routeTitle(String opMode, String routeId) {
        if (PATH_FORWARD.equals(opMode)) return "Pedro: 48 in straight off the wall";
        if (PATH_STRAFE.equals(opMode)) return "Pedro: 48 in strafe along the wall";
        if ("shoot_only".equals(routeId)) return "Shoot 4 from the start, no drive";
        if ("shoot_and_leave".equals(routeId)) return "Shoot 4 and step off the wall";
        if ("shoot_and_park".equals(routeId)) return "Shoot 4, up the corridor, park in the LOADING ZONE";
        return "Wait, shoot 4, take 3 at the FLOWER, shoot 3";
    }

    /**
     * The steps of a sim route for an OpMode (the Route Chooser Auto uses {@code routeId}) and alliance, with planned
     * times. Built for RED, then turned half a turn for BLUE (x' = FIELD - x, y' = FIELD - y, h' = h + PI).
     */
    static List<SimStep> buildRoute(String opMode, String routeId, boolean blueAlliance) {
        RouteBuilder b = new RouteBuilder().start(RED_START_X, RED_START_Y, RED_START_H);
        b.note("Start: front edge near the audience wall, in line with the HIVE, facing the wall.");
        if (PATH_FORWARD.equals(opMode)) {
            b.drive("48 in off the wall", RED_START_H, RED_START_X, RED_START_Y + 48).end();
        } else if (PATH_STRAFE.equals(opMode)) {
            b.drive("48 in along the wall", RED_START_H, RED_START_X + 48, RED_START_Y).end();
        } else if ("shoot_only".equals(routeId)) {
            b.score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell").end()
                    .note("Stays at the start (no drive).");
        } else if ("shoot_and_leave".equals(routeId)) {
            b.score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell")
                    .drive("Off the wall", RED_START_H, CORRIDOR_X, SLIDE_Y)
                    .note("Slides sideways along the audience wall, the front still toward it, to about 7 in off the wall.")
                    .end();
        } else if ("shoot_and_park".equals(routeId)) {
            b.score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell")
                    .drive("Along the wall", RED_START_H, CORRIDOR_X, SLIDE_Y)
                    .drive("Up the corridor", RED_START_H, CORRIDOR_X, CORRIDOR_END_Y)
                    .note("Backward (the shooter end first) up the left corridor, clear of the HIVE.")
                    .drive("Into the LOADING ZONE", PARK_H, PARK_X, PARK_Y)
                    .park().note("In the LOADING ZONE, about 5 in off the alliance wall.");
        } else {
            // shoot_pickup_shoot: waits for a partner, then a volley, a FLOWER pick-up, and a second volley
            b.waitHere(1.5).note("Waits for the partner's volley.")
                    .score(RED_GOAL_X, RED_GOAL_Y, 4, "Shoot 4 at the UP cell")
                    .drive("To the FLOWER on the alliance wall", Math.PI, CORRIDOR_X, 30, FLOWER_STANCE_X, FLOWER_Y)
                    .intake(FLOWER_X, FLOWER_Y, 3, "Intake FLOWER (+3)").error()
                    .note("Demo: this step is marked as an error to show how the Autos page draws a flagged step.")
                    .drive("Back to the shooting spot", RED_START_H, CORRIDOR_X, 30, RED_START_X, RED_START_Y + 4)
                    .score(RED_GOAL_X, RED_GOAL_Y, 3, "Shoot 3 at the UP cell")
                    .end();
        }
        List<SimStep> steps = b.steps;
        planTimes(steps);
        if (blueAlliance) {
            for (SimStep s : steps) {
                s.x = FIELD - s.x;
                s.y = FIELD - s.y;
                s.h = wrap(s.h + Math.PI);
                s.tx = FIELD - s.tx;
                s.ty = FIELD - s.ty;
                if (s.path != null) for (int i = 0; i < s.path.length; i++) s.path[i] = FIELD - s.path[i];
            }
        }
        return steps;
    }

    /** True when the next step after {@code i} that is not a wait is a score (spin the flywheel up early). */
    static boolean scoresNext(List<SimStep> steps, int i) {
        for (int k = i + 1; k < steps.size(); k++) {
            String kind = steps.get(k).kind;
            if ("score".equals(kind)) return true;
            if (!"wait".equals(kind)) return false;
        }
        return false;
    }

    /** Time to turn {@code a} radians with the follower's turn law (3 rad/s cap, gain 3 /s, done at 0.06 rad). */
    static double turnSec(double a) {
        if (a < 0.06) return 0;
        return Math.max(0, a - 1) / 3 + Math.log(Math.min(a, 1) / 0.06) / 3;
    }

    /** Fills t0 and t1 of each step from the sim's speeds: a rough plan, like a real robot's estimate. */
    static void planTimes(List<SimStep> steps) {
        double t = 0, h = 0;
        boolean spun = false;
        for (int i = 0; i < steps.size(); i++) {
            SimStep s = steps.get(i);
            double dur = 0;
            boolean spinning = false;
            if ("drive".equals(s.kind)) {
                double d = 0;
                for (int k = 2; k + 1 < s.path.length; k += 2) {
                    d += Math.hypot(s.path[k] - s.path[k - 2], s.path[k + 1] - s.path[k - 1]);
                }
                dur = Math.max(d / DemoConstants.Auto.CRUISE_SPEED_IN_PER_SEC + 0.5, turnSec(Math.abs(wrap(s.h - h))));
                spinning = scoresNext(steps, i);
            } else if ("intake".equals(s.kind)) {
                dur = s.count * DemoConstants.Auto.INTAKE_SEC_PER_PIECE;
            } else if ("score".equals(s.kind)) {
                // the flywheel needs about 1 s from rest; then one piece every FEED_SECONDS_PER_SHOT
                dur = (spun ? DemoConstants.Auto.SETTLE_SEC : Math.max(DemoConstants.Auto.SETTLE_SEC, 1.0))
                        + Math.max(0, s.count - 1) * Shooter.FEED_SECONDS_PER_SHOT + 0.1;
            } else if ("wait".equals(s.kind)) {
                dur = s.seconds;
                spinning = scoresNext(steps, i);
            } else if ("park".equals(s.kind)) {
                dur = 0.3;
            }
            s.t0 = round2(t);
            t += dur;
            s.t1 = round2(t);
            h = s.h;
            spun = spinning;
        }
    }

    /**
     * Follows the route and alliance choosers, like a picker in init_loop(): when either changes (or {@link #planKey} was
     * cleared), rebuilds the route. With {@code autoLive} (an autonomous in INIT, or at START) the robot is also placed on
     * the start pose; otherwise the plan is only published as a preview. Not called while an autonomous runs, so the route
     * and alliance stay locked then.
     */
    void syncRoutePlan(boolean autoLive) {
        String route = route();
        String alliance = alliance();
        blue = isBlue(alliance);
        String opMode = autoLive ? active : ROUTE_AUTO;
        String key = opMode + "|" + route + "|" + alliance;
        if (key.equals(planKey)) return;
        planKey = key;
        if (autoLive) prepareAuto(opMode, route);
        else publishPlan(opMode, route, buildRoute(opMode, route, blue));
    }

    /** Places the robot on the route's start pose and publishes the route (plan "Field/Auto" and path "Field/Path"). */
    void prepareAuto(String opMode, String routeId) {
        simRoute = buildRoute(opMode, routeId, blue);
        SimStep s0 = simRoute.get(0);
        poseX = s0.x;
        poseY = s0.y;
        heading = s0.h;
        if (odometryError != null) odometryError.reset(); // v3-simodo: the route sets its start pose
        stepIdx = 0;
        legIdx = 1;
        List<double[]> pts = new ArrayList<double[]>();
        for (SimStep s : simRoute) {
            if (s.path == null) continue;
            for (int k = pts.isEmpty() ? 0 : 2; k + 1 < s.path.length; k += 2) pts.add(new double[]{s.path[k], s.path[k + 1]});
        }
        if (pts.isEmpty()) pts.add(new double[]{s0.x, s0.y});
        Kinetic.pathPoints("Path", pts);
        publishPlan(opMode, routeId, simRoute);
    }

    /** Publishes the steps as the route plan "Field/Auto" (shapes on the Field widget, the list on the Autos page). */
    void publishPlan(String opMode, String routeId, List<SimStep> steps) {
        boolean picker = ROUTE_AUTO.equals(opMode);
        RoutePlan p = Kinetic.route("Auto").name(routeTitle(opMode, routeId)).id(picker ? routeId : opMode)
                .alliance(blue ? "blue" : "red")
                .robot(DemoConstants.Robot.WIDTH_IN, DemoConstants.Robot.LENGTH_IN)
                .totalSec(steps.isEmpty() ? 0 : steps.get(steps.size() - 1).t1);
        for (SimStep s : steps) {
            if ("start".equals(s.kind)) p.start(s.x, s.y, s.h);
            else if ("drive".equals(s.kind)) p.drive(s.path, s.label);
            else if ("intake".equals(s.kind)) p.intake(s.x, s.y, s.h, s.tx, s.ty, s.count, s.label);
            else if ("score".equals(s.kind)) p.score(s.x, s.y, s.h, s.tx, s.ty, s.count, s.label);
            else if ("wait".equals(s.kind)) p.waitAt(s.x, s.y, s.h, s.seconds);
            else if ("park".equals(s.kind)) p.park(s.x, s.y, s.h);
            else p.end(s.x, s.y, s.h);
            p.times(s.t0, s.t1);
            if (s.error) p.error();
            if (s.note != null) p.note(s.note);
        }
        p.send();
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
        // --- tpl-sim --- (the template robot steps on its own: none of the demo robot's behavior or topics)
        if (templateRobot != null) {
            templateRobot.step(tick);
            return;
        }
        // --- end tpl-sim ---
        simTime += DT;
        Runnable r;
        while ((r = commands.poll()) != null) r.run();
        // active changes only in the commands above, so this holds for the whole step
        boolean tester = KineticCore.DEVICE_TESTER_OPMODE.equals(active);
        // --profile drive: while "Kinetic Drive Tuning" is in INIT or running, the drive plant moves the robot
        boolean driveTuning = driveTuningActive();
        // --profile mechanisms: while "Kinetic Mechanism Tuning" is in INIT or running, its runner drives the mechanisms
        boolean mechTuning = mechTuningActive();
        GamepadState g1 = gamepad1 != null ? gamepad1 : new GamepadState();
        boolean running = "RUNNING".equals(state);
        boolean active_ = running || "INIT".equals(state);
        double now = t();

        // ---- inputs (exercise the Kinetic API like team code does)
        String route = route();
        String alliance = alliance();
        boolean autoLive = active != null && isAuto(active) && active_;
        boolean kineticAuto = isKineticAuto(active) && active_;
        if (kineticAuto) {
            // init_loop(): the alliance stays open until START, like the sim's own routes
            if (!running) {
                blue = isBlue(alliance);
                simAuto.initLoop(blue);
            }
        } else if (!(autoLive && running)) {
            syncRoutePlan(autoLive);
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
        simGamepads.setDemo(Kinetic.toggle(DEMO_GAMEPAD, demoGamepadDefault), clockMs()); // --- m2-sim --- (clock)
        double offset = Kinetic.number("Shooter/Offset tps", 0);
        if (Kinetic.button("Shooter/Record row")) {
            String row = String.format(Locale.US, "%.1f in, %.0f tps", llRange, targetTps);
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
            // --- p2-sim --- (the pack's AUTO seconds)
            if (now - stateT0 > autoSeconds()) {
                stopOpMode("finished: the " + autoSecondsText() + " s autonomous period ended");
            // --- end p2-sim ---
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
        } else if (running && !isAuto(active) && !isKineticAuto(active) && !tester && !driveTuning && !mechTuning) {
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
        } else if (running && isAuto(active) && simRoute != null) {
            double autoT = now - stateT0;
            // --- p2-sim --- (the pack's AUTO seconds)
            if (autoT > autoSeconds()) {
                stopOpMode("finished: the " + autoSecondsText() + " s autonomous period ended");
            // --- end p2-sim ---
            } else {
                double[] cmd = followRoute(tableTps, now);
                vx = cmd[0];
                vy = cmd[1];
                omega = cmd[2];
                wantSpin = cmd[3] > 0;
                feeding = cmd[4] > 0;
                motors.get(Hardware.INTAKE_MOTOR)[0] = cmd[5] > 0 ? 1.0 : 0;
            }
        } else if (tester && active_) {
            applyTesterCommands(now);
        }
        if (!wantSpin && !tester) targetTps = Shooter.FLYWHEEL_IDLE_TPS;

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
        if (!tester) {
            setMotor("frontLeft", fl);
            setMotor("frontRight", fr);
            setMotor("backLeft", bl);
            setMotor("backRight", br);
        }

        // ---- flywheel physics: first-order lag toward F-scaled target, noise, dips when a ball is fed
        // --- m2-sim --- (--physics-flywheel: the motor plant, its game-piece load, and the controller replace the lag)
        if (physicsFlywheel != null) {
            physicsFlywheelStep(tester, now, range, kineticAuto);
        } else {
            double ffScale = Shooter.FLYWHEEL_APPLY_PIDF ? Shooter.FLYWHEEL_PIDF_F / SIM_F_REF : 0.9;
            double tau = 0.35 * SIM_P_REF / Math.max(1.0, Shooter.FLYWHEEL_PIDF_P);
            double cmdTarget = tester ? motors.get("flywheel")[0] * 2800 : targetTps;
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
        // --- end m2-sim ---
        if (!tester) {
            if (physicsFlywheel == null) motors.get("flywheel")[0] = clamp(flywheelTps / 2800, 0, 1); // --- m2-sim ---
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
            boolean teleOp = running && !isAuto(active) && !isKineticAuto(active) && !tester && !driveTuning
                    && !mechTuning;
            mechanismStep(tester && active_, teleOp, mechTuning);
        }

        // ---- battery: steady at its resting level while nothing runs; under load it sags, and the resting level
        // drains with the load drawn (BATTERY_DRAIN_V_PER_S per second at load 1) down to BATTERY_FLOOR_V
        double load = Math.abs(motors.get("flywheel")[0]) + (Math.abs(fl) + Math.abs(fr) + Math.abs(bl) + Math.abs(br)) / 4;
        batteryDrainedV += BATTERY_DRAIN_V_PER_S * load * DT;
        double trend = restingBatteryVolts();
        double batteryNoise = rnd.nextGaussian() * 0.01; // drawn every step, so later seeded values do not shift
        battery = trend - BATTERY_SAG_V * load + (load > 0 ? batteryNoise : 0);
        if (driveTuning) battery = driveRig.plant.batteryVolts(); // the plant's battery, sagging with its motors
        if (mechRig != null) battery = mechRig.batteryVolts(); // the mechanism plants' battery, sagging with their motors
        // --- m2-sim --- (--physics-flywheel on the demo robot: the flywheel's battery, sagging with its motor)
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

        // ---- Limelight
        // --- sim-ll ---
        // The Limelight block reports what the simulated camera sees (SimCamera geometry; the camera mount from the
        // vision constants): the alliance's UP-cell tags where the app's 3D field puts them (or --tag-layout's tags).
        // It is valid while a tag is in view (in front, inside the image, within range, facing the lens, and large
        // enough); the nearest tag in view is the target (its tx and ty, ta as the share of the image it covers, range,
        // bearing, and yaw), and every tag in view is reported, nearest first. Only tx and ty get noise (from rnd, as
        // before).
        double camCos = Math.cos(heading), camSin = Math.sin(heading);
        double camX = poseX + Vision.CAMERA_FORWARD_IN * camCos - Vision.CAMERA_LEFT_IN * camSin;
        double camY = poseY + Vision.CAMERA_FORWARD_IN * camSin + Vision.CAMERA_LEFT_IN * camCos;
        double camH = heading + Math.toRadians(Vision.CAMERA_YAW_DEG);
        observeSimTags(camX, camY, camH); // geometry only: no random draws
        SimCamera.Obs primary = simVisibleCount > 0 ? simObs[simVisible[0]] : null;
        boolean seen = primary != null;
        llValid = seen;
        double bearing = seen ? primary.fieldBearingRad : camH, lookN = seen ? primary.range : 0;
        llTx = seen ? primary.limelightTxDeg + rnd.nextGaussian() * 0.15 : 0;
        llTy = seen ? primary.limelightTyDeg + rnd.nextGaussian() * 0.1 : 0;
        SimCamera llCam = limelightCamera();
        llTa = seen ? clamp(100 * primary.areaPx / ((double) llCam.widthPx * llCam.heightPx), 0.01, 100) : 0;
        llRange = range;
        int tagCount = simVisibleCount;
        int[] ids = new int[tagCount];
        String[] idNames = new String[tagCount];
        for (int i = 0; i < tagCount; i++) {
            ids[i] = simObs[simVisible[i]].id;
            idNames[i] = String.valueOf(ids[i]);
        }
        llTagIds = ids;
        // --- end sim-ll ---

        // ---- topics (same names and types as before the role API; the builders add roles, groups, and units)
        shooterMech.setpoint(targetTps).measured(flywheelTps).atTarget(atSpeed)
                .output(motors.get("flywheel")[0]).send();
        shooterRangeTopic.put(range);
        shotsTopic.put(shots);
        if (cellModel != null) cellModel.step(this, kineticAuto); // --- p2-sim --- (Sim/Held and the CELL model)
        // bearing (+ = left, FTC SDK) and yaw of the nearest tag, from the true geometry (before the 180-degree roll flip)
        double bearingDeg = Math.toDegrees(wrap(bearing - camH));
        double tagYawDeg = primary != null ? primary.yawDeg : 0; // sim-ll: the camera's view of the target tag
        limelight.valid(llValid).target(llTx, llTy, llTa).tagCount(tagCount).status("OK").fps(Math.round(1.0 / DT))
                .latencyMs(Math.round((20 + 4 * Math.sin(simTime * 1.3)) * 10) / 10.0);
        if (llValid) {
            limelight.tag(ids[0], lookN, bearingDeg, tagYawDeg); // sim-ll: the range from the camera to the target tag
            sendVisionPose(lookN, bearing, tagCount);
        }
        // --- v1-simcam ---
        if (simCamera != null) stageSimCamera(llValid, ids, tagCount, lookN, bearing);
        // --- end v1-simcam ---
        limelight.send();
        if (!llValid) llRangeTopic.put(0.0); // as before: rangeIn reads 0 without a target (tagId, bearing, yaw keep the last)
        llTagsTopic.put(idNames);
        // --- v1-simll ---
        llView = limelightSnapshot(ids); // for the fake Limelight and the fake stream (sim-ll: with or without a flag)
        // --- end v1-simll ---
        // --- v2-simest ---
        if (simColor != null) simColor.step(simTime); // --sim-camera: the Webcam's color blobs (no random draws)
        // --- end v2-simest ---
        headingTopic.put(Math.toDegrees(heading));
        // "Field/Robot": 4th element = AprilTags the pose is checked against now (0 = odometry only)
        // --- v1-simcam ---
        double odoX = poseX, odoY = poseY;
        // --- v3-simodo --- (--odometry-error: the modeled estimate; off, the odometry is the true pose as before)
        double odoH = heading;
        if (odometryError != null) {
            odometryError.step(poseX, poseY, heading, DT);
            odoX = odometryError.x();
            odoY = odometryError.y();
            odoH = odometryError.heading();
        }
        // --- end v3-simodo ---
        if (simCamera != null) {
            stepOdometryDrift(odometryDrift());
            if (driftX != 0 || driftY != 0) {
                odoX += driftX;
                odoY += driftY;
            }
            Kinetic.pose("Truth", poseX, poseY, heading, "pedro"); // the true pose (sim only, no role)
        }
        // --- end v1-simcam ---
        odometry.pose(odoX, odoY, odoH).tagsInView(tagCount); // v3-simodo: odoH
        if (!Double.isNaN(prevPoseX)) {
            odometry.velocity((poseX - prevPoseX) / DT, (poseY - prevPoseY) / DT, wrap(heading - prevHeading) / DT);
        }
        odometry.send();
        // --- v2-simest ---
        if (simFusion != null) simFusion.step(simTime, odoX, odoY, odoH); // after the odometry and vision updates
        // --- end v2-simest ---
        prevPoseX = poseX;
        prevPoseY = poseY;
        prevHeading = heading;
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
        int routeIdx = autoLive && simRoute != null && "RUNNING".equals(state) ? stepIdx : -1;
        // while "Kinetic Auto" is active, KineticAuto publishes the progress topic (Field/AutoStep)
        if (!kineticAuto && routeIdx != lastStepSent) {
            lastStepSent = routeIdx;
            Kinetic.routeStep("Auto", routeIdx);
        }
        if (tick % 10 == 0) {
            // Only what changes: the field itself is drawn by the app (its built-in BIOBUZZ 2026-27 drawing).
            Kinetic.field("Overlay")
                    .circle(goalX(), goalY(), 2.0, blue ? "#4a78b5" : "#c8553d")
                    .line(new double[]{poseX, poseY, goalX(), goalY()}, llValid ? "#7cc69a" : "#7a756c")
                    .send();
        }
        if (tick % 50 == 0) Kinetic.battery(round2(battery)); // "Robot/Battery" (role batteryVolts, units V)
        if (!isAuto(active) || !active_) {
            if (tick % 5 == 0) trail();
        }

        // --- i2-sim ---
        if (interopDemo) com.kinetic.sim.interop.InteropDemo.loop(simTime);
        // --- end i2-sim ---
        // --- dg-robot --- (the Robot Check's sim sensors: inputs every step, watched sensors while the tester runs)
        testerSensors.step(tester && active_ && !core.off(), heading, clockMs());
        // --- end dg-robot ---

        // ---- telemetry (like telemetry.update() in the OpMode loop)
        if (active_) publishTelemetry(g1, range, route, alliance);

        // ---- loop time: "Sim/Loop delay ms" pauses the loop (0.5 to 1.5 times the value), then Kinetic.loop() once
        double delay = loopDelayMs();
        if (active_) {
            if (delay > 0) {
                double ms = delay * (0.5 + diagRnd.nextDouble());
                if (paced()) pauseMs(ms); // --- m2-sim --- (--speed max: the same draw, no sleep)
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

    /**
     * Runs the current route step: returns {vx, vy, omega (robot frame), spin, feed, intake}. Drive legs are holonomic:
     * the robot turns toward the leg's end heading while it translates. Steps end on what the robot did (arrived, shots
     * fired, pieces taken, time waited), so the progress topic follows the real motion.
     */
    double[] followRoute(double tableTps, double now) {
        double[] out = new double[6];
        if (simRoute == null || simRoute.isEmpty()) return out;
        if (stepIdx >= simRoute.size()) stepIdx = simRoute.size() - 1;
        SimStep s = simRoute.get(stepIdx);
        double el = now - stepT0;
        boolean spinNext = scoresNext(simRoute, stepIdx);
        if ("start".equals(s.kind)) {
            advance(now);
        } else if ("drive".equals(s.kind)) {
            int n = s.path.length / 2;
            if (legIdx < 1) legIdx = 1;
            if (n < 2 || legIdx > n - 1) {
                advance(now);
                return out;
            }
            double px = s.path[2 * legIdx], py = s.path[2 * legIdx + 1];
            double d = Math.hypot(px - poseX, py - poseY);
            while (legIdx < n - 1 && d < 3) {
                // pass through intermediate waypoints without stopping
                legIdx++;
                px = s.path[2 * legIdx];
                py = s.path[2 * legIdx + 1];
                d = Math.hypot(px - poseX, py - poseY);
            }
            boolean lastPt = legIdx >= n - 1;
            if (lastPt && d < 1.0 && Math.abs(wrap(s.h - heading)) < 0.06) {
                advance(now);
            } else {
                double v = lastPt ? Math.min(DemoConstants.Auto.CRUISE_SPEED_IN_PER_SEC, d * 3)
                        : DemoConstants.Auto.CRUISE_SPEED_IN_PER_SEC;
                double fx = d > 1e-6 ? (px - poseX) / d * v : 0, fy = d > 1e-6 ? (py - poseY) / d * v : 0;
                toRobotFrame(out, fx, fy);
                out[2] = turnToward(s.h);
            }
            out[3] = spinNext ? 1 : 0;
        } else if ("intake".equals(s.kind)) {
            hold(out, s.x, s.y, s.h);
            out[5] = 1;
            if (el >= s.count * DemoConstants.Auto.INTAKE_SEC_PER_PIECE) advance(now);
        } else if ("score".equals(s.kind)) {
            // turn the shooter (back of the robot, camera side) toward the aim point, settle, feed while at speed
            double want = wrap(Math.atan2(s.ty - poseY, s.tx - poseX) - Math.toRadians(Vision.CAMERA_YAW_DEG));
            hold(out, s.x, s.y, want);
            out[3] = 1;
            boolean aimed = Math.abs(wrap(want - heading)) < 0.05;
            out[4] = el >= DemoConstants.Auto.SETTLE_SEC && aimed && atSpeed ? 1 : 0;
            if (shots - shotsAtStep >= s.count) {
                advance(now);
                out[4] = 0;
            } else if (el > s.t1 - s.t0 + 4) {
                core.log("warn", "auto", "Score step " + (stepIdx + 1) + " timed out after " + (shots - shotsAtStep)
                        + " of " + s.count + " shots");
                advance(now);
                out[4] = 0;
            }
        } else if ("wait".equals(s.kind)) {
            hold(out, s.x, s.y, s.h);
            out[3] = spinNext ? 1 : 0;
            if (el >= s.seconds) advance(now);
        } else if ("park".equals(s.kind)) {
            hold(out, s.x, s.y, s.h);
            if (el >= 0.3) advance(now);
        } else {
            hold(out, s.x, s.y, s.h); // end: hold the final pose
        }
        if (out[3] > 0) targetTps = tableTps;
        return out;
    }

    /** Next step; the last step stays current (the robot holds its final pose until the period ends). */
    void advance(double now) {
        if (stepIdx >= simRoute.size() - 1) return;
        stepIdx++;
        stepT0 = now;
        legIdx = 1;
        shotsAtStep = shots;
    }

    /** Field-frame velocity (in/s) into robot-frame commands out[0] (forward) and out[1] (left). */
    void toRobotFrame(double[] out, double fx, double fy) {
        double c = Math.cos(heading), s = Math.sin(heading);
        out[0] = fx * c + fy * s;
        out[1] = -fx * s + fy * c;
    }

    /**
     * Turn rate (rad/s, capped at 3) toward heading {@code h}: a PIDF on the heading error with the live "Aim" gains
     * (kP 3, kI 0, kD 0, kF 0 by default, which is the old fixed law {@code clamp(3 * error, -3, 3)}). kF is a static
     * push in the error's direction. The integral and derivative restart when the controller was idle for a few ticks.
     * Publishes the "Aim" readouts (degrees) so the app's PID tuner can show the response to a gain change.
     */
    double turnToward(double h) {
        double err = wrap(h - heading);
        double kP = 3, kI = 0, kD = 0, kF = 0;
        if (aimPid != null) {
            kP = aimPid.p();
            kI = aimPid.i();
            kD = aimPid.d();
            kF = aimPid.f();
        }
        if (simTime - aimLastT > 2.5 * DT) {
            aimInt = 0;
            aimPrevErr = err;
        }
        aimLastT = simTime;
        aimInt = clamp(aimInt + err * DT, -1, 1);
        double deriv = wrap(err - aimPrevErr) / DT;
        aimPrevErr = err;
        double w = clamp(kP * err + kI * aimInt + kD * deriv + kF * Math.signum(err), -3, 3);
        if (aimMech != null) {
            aimMech.setpoint(Math.toDegrees(wrap(h))).measured(Math.toDegrees(heading)).error(Math.toDegrees(err))
                    .output(w / 3).atTarget(Math.abs(err) < 0.06).send();
        }
        return w;
    }

    // ------------------------------------------------------------------------------------------------ roles and meta

    /**
     * Creates the role-carrying handles (before the server starts, like a team's init code). Topic names are unchanged
     * from the sim's plain {@code Kinetic.put} days; only meta (role, group, units) and a few new leaves are added.
     */
    void setUpRoleTopics() {
        sendRobotSize();
        shooterMech = Kinetic.mechanism("Shooter").names("TargetTps", "VelocityTps", "AtSpeed").units("ticks/s")
                .publishError(true);
        limelight = Kinetic.vision("Limelight").leaf(KineticRoles.LATENCY_MS, "ageMs") // the demo robot's name for it
                .frame("ftc"); // "Field/Limelight" is in the FTC frame, like a real Limelight's botpose
        // the same handles the vision builder uses for these leaves (cached per name), so the meta matches
        llRangeTopic = Kinetic.topic("Limelight/rangeIn").role(KineticRoles.TARGET_RANGE).group("Limelight").units("in");
        // tag ids stay a string[] (as before, and as older robot code publishes them); the vision builder would send numbers
        llTagsTopic = Kinetic.topic("Limelight/tags").role(KineticRoles.TAG_IDS).group("Limelight");
        // "Robot/HeadingDeg" (role heading) from the odometry builder, matching Field/Robot; the older name,
        // Drive/HeadingDeg, is still published (the true heading) for saved layouts, with no role
        odometry = Kinetic.odometry("Robot").publishHeading(true);
        headingTopic = Kinetic.topic("Drive/HeadingDeg").group("Robot").units("deg");
        drive = Kinetic.drive("Drive").velocityUnits("ticks/s");
        shooterRangeTopic = Kinetic.topic("Shooter/RangeIn").role(KineticRoles.TARGET_RANGE).group("Shooter").units("in");
        shotsTopic = Kinetic.topic("Shooter/Shots").group("Shooter");
        // --- p2-sim --- (with a season pack only: the shot count is the launch count, and the demo model's topics)
        if (season != null) {
            shotsTopic.role(KineticRoles.LAUNCH_COUNT);
            if (season.preloadElement != null) shotsTopic.meta(KineticRoles.META_ELEMENT, season.preloadElement);
        }
        if (cellModel != null) cellModel.setUpTopics();
        // --- end p2-sim ---
        aimPid = Kinetic.pidf("Aim", 3, 0, 0, 0).range(0, 20).step(0.05)
                .description("Heading controller of the sim's autonomous routes (turn rate capped at 3 rad/s).");
        aimMech = Kinetic.mechanism("Aim").units("deg");
    }

    /** Sends the Robot tunables' footprint as meta.robot on every pose topic. */
    void sendRobotSize() {
        sentWidthIn = DemoConstants.Robot.WIDTH_IN;
        sentLengthIn = DemoConstants.Robot.LENGTH_IN;
        Kinetic.setRobotSize(sentWidthIn, sentLengthIn);
    }

    /** "Robot/Status" and "Robot/StatusLevel": rebuilt only when the OpMode, its state, or the battery warning changes. */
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

    /** Holds (x, y) and turns to h. */
    void hold(double[] out, double x, double y, double h) {
        toRobotFrame(out, clamp((x - poseX) * 4, -12, 12), clamp((y - poseY) * 4, -12, 12));
        out[2] = turnToward(h);
    }

    /**
     * Range error (1 sigma) as a fraction of the camera-to-tag distance at 60 in. The fraction grows with the distance
     * (VISION-TOOLS-SPEC §10: a 1 px tag-size error is about 3% at 60 in and 5% at 100 in); this is half a pixel, so
     * 1.5% (0.9 in) at 60 in and 2.5% (2.5 in) at 100 in.
     */
    static final double VISION_RANGE_SIGMA = 0.015;
    /** Bearing error (1 sigma), deg: about 1.3 in sideways at 100 in (1 deg is about 1.75 in there). */
    static final double VISION_BEARING_SIGMA_DEG = 0.75;
    /** Heading error (1 sigma), deg: this much up close plus 1 deg per 100 in. */
    static final double VISION_HEADING_SIGMA_DEG = 0.5;
    /** Frames the pipeline drops while a tag is in view: this many up close, up to 10% at 130 in and beyond. */
    static final double VISION_DROPOUT = 0.02;

    /**
     * Stages the vision pose for "Field/Limelight" while the Limelight block reports a valid target. This is the sim
     * robot's truth plus noise, not a PnP solve: the error grows with the distance to the tag (along the line of sight
     * for range, with the square of the distance; across it for bearing, in proportion) and shrinks with more tags in
     * view, and a few frames drop out, more at long range. Only the pose drops out (as when the solve fails on a frame);
     * "Limelight/valid" and the other leaves are unchanged.
     * Every draw comes from {@link #visionRnd}, never {@link #rnd}.
     */
    void sendVisionPose(double tagDistIn, double bearingRad, int tagCount) {
        double[] p = visionPedro;
        if (!visionPose(poseX, poseY, heading, tagDistIn, bearingRad, tagCount, visionRnd, p)) return; // dropped frame
        KineticFrames.fromPedroInto(KineticFrames.FTC, FIELD, p[0], p[1], visionXy, 0);
        limelight.robotPose(visionXy[0], visionXy[1], wrap(p[2] + Math.PI / 2)); // FTC heading = Pedro heading + 90 deg
        // --- v2-simest ---
        // the estimator gets the pose exactly as published (FTC frame) and converts it itself
        if (simFusion != null) {
            simFusion.vision(visionXy[0], visionXy[1], wrap(p[2] + Math.PI / 2), tagCount, tagDistIn, llTa);
        }
        // --- end v2-simest ---
    }

    /**
     * The noisy pose (Pedro frame, inches and radians) a camera would report for the true pose (x, y, h), seeing
     * {@code tagCount} tags {@code tagDistIn} inches away along the field bearing {@code bearingRad}. Writes {x, y, h}
     * into {@code out} and returns true, or returns false (and leaves {@code out}) for a dropped frame. Draws from
     * {@code r} only, always the same number of times.
     */
    static boolean visionPose(double x, double y, double h, double tagDistIn, double bearingRad, int tagCount, Random r,
                              double[] out) {
        double far = clamp((tagDistIn - 60) / 70, 0, 1);
        boolean dropped = r.nextDouble() < VISION_DROPOUT + 0.08 * far;
        double k = 1 / Math.sqrt(Math.max(1, tagCount)); // more tags, less noise
        double along = r.nextGaussian() * VISION_RANGE_SIGMA * (tagDistIn / 60) * tagDistIn * k;
        double across = r.nextGaussian() * Math.toRadians(VISION_BEARING_SIGMA_DEG) * tagDistIn * k;
        double dh = r.nextGaussian() * Math.toRadians(VISION_HEADING_SIGMA_DEG + tagDistIn / 100) * k;
        if (dropped) return false;
        double c = Math.cos(bearingRad), s = Math.sin(bearingRad);
        out[0] = x + along * c - across * s;
        out[1] = y + along * s + across * c;
        out[2] = wrap(h + dh);
        return true;
    }

    // --- v1-simcam ---
    /**
     * The simulated camera: null until {@link #setUpSimCamera} (run() calls it), so a sim without it publishes nothing
     * new.
     */
    SimCamera simCamera;
    /** --sim-camera: adds the Webcam camera and allows --tag-layout (sim-ll: the camera decides the Limelight). */
    boolean simCameraGate;
    /**
     * Demo tag geometry: four tags in a row along each alliance's sticker ({@code RED/BLUE_TAG_*}, {@code TAG_Z}, with
     * the sticker normals from the field CAD dimensions), this size in inches, at {@link #STICKER_TAG_OFFSETS_IN}
     * (sim-ll).
     */
    static final double SIM_TAG_SIZE_IN = 3.25;
    SimCamera.Tag[] simTagsRed = demoStickerTags(false), simTagsBlue = demoStickerTags(true); // sim-ll: from the start
    /** What the camera saw of each tag of the alliance's cell this loop (reused). */
    SimCamera.Obs[] simObs = {new SimCamera.Obs(), new SimCamera.Obs(), new SimCamera.Obs(), new SimCamera.Obs()};
    /** Indexes into {@link #simObs} of the tags the camera sees, nearest first, and how many. */
    int[] simVisible = new int[4]; // v1-simll: both resized by useTagLayout
    int simVisibleCount;
    final double[] simMeas = new double[7], simPose = new double[3], simXy = new double[2];
    /** The MegaTag 1 pose is this many times noisier than the main pose, plus this much heading noise (1 sigma). */
    static final double MT1_NOISE_SCALE = 2, MT1_HEADING_SIGMA_DEG = 3;
    static final String ODOMETRY_DRIFT = "Sim/odometryDrift";
    /** How fast the drift direction wanders (1 sigma per loop, radians). */
    static final double DRIFT_TURN_SIGMA_RAD = 0.05;
    /** The odometry drift so far (Pedro frame, inches) and its direction (radians). */
    double driftX, driftY, driftDir;

    /** Creates the simulated camera, its demo tags, and the "Sim/odometryDrift" number (before the server starts). */
    void setUpSimCamera() {
        simCamera = SimCamera.limelight3A();
        odometryDrift();
    }

    /** Places the camera on the robot and looks at the alliance's four tags (geometry only: no random draws). */
    void observeSimTags(double camX, double camY, double camH) {
        SimCamera.Tag[] tags = blue ? simTagsBlue : simTagsRed;
        SimCamera cam = limelightCamera(); // sim-ll: the same geometry before setUpSimCamera
        cam.setPose(camX, camY, Vision.CAMERA_HEIGHT_IN, camH, Math.toRadians(Vision.CAMERA_PITCH_UP_DEG),
                Vision.CAMERA_RESULTS_ROLLED_180);
        int n = 0;
        for (int i = 0; i < tags.length; i++) {
            if (!cam.observe(tags[i], simObs[i])) continue;
            int j = n++;
            while (j > 0 && simObs[simVisible[j - 1]].range > simObs[i].range) {
                simVisible[j] = simVisible[j - 1];
                j--;
            }
            simVisible[j] = i;
        }
        simVisibleCount = n;
    }

    /** This loop's observation of tag {@code id}, or null when it is not one of the alliance's tags. */
    SimCamera.Obs simObsFor(int id) {
        for (SimCamera.Obs o : simObs) {
            if (o.id == id) return o;
        }
        return null;
    }

    /**
     * Stages the simulated camera's outputs on the Limelight handle: the pipeline and image size every loop, and, on
     * each new frame while the target is valid, one detection per tag in {@code ids} (camera frame, with the pose that
     * tag gives on its own), the std devs of the main pose, the capture age, and the MegaTag 1 pose
     * ("Field/Limelight MT1", noisier than "Field/Limelight"). Every draw comes from {@link #simCameraRnd}.
     */
    void stageSimCamera(boolean valid, int[] ids, int tagCount, double tagDistIn, double bearingRad) {
        SimCamera cam = simCamera;
        limelight.pipeline(simPipeline()).imageSize(cam.widthPx, cam.heightPx); // v1-simll: the fake's pipeline
        if (!valid || tagCount <= 0 || !cam.newFrame(simTime)) return;
        Random r = simCameraRnd;
        double[] m = simMeas;
        for (int i = 0; i < tagCount; i++) {
            SimCamera.Obs o = simObsFor(ids[i]);
            if (o == null) continue;
            cam.measure(o, r, m);
            limelight.detection(o.id, m[0], m[1], m[2], m[3], m[4], m[5], m[6]);
            if (visionPose(poseX, poseY, heading, o.range, o.fieldBearingRad, 1, r, simPose)) {
                KineticFrames.fromPedroInto(KineticFrames.FTC, FIELD, simPose[0], simPose[1], simXy, 0);
                limelight.detectionRobotPose(simXy[0], simXy[1], Math.toDegrees(wrap(simPose[2] + Math.PI / 2)));
            }
        }
        visionStdDevs(tagDistIn, bearingRad, tagCount, m);
        limelight.stdDevs(m[0], m[1], m[2]);
        limelight.captureAgeMs(Math.round(cam.captureAgeMs(r) * 10) / 10.0);
        if (megaTag1Pose(poseX, poseY, heading, tagDistIn, bearingRad, tagCount, r, simPose)) {
            KineticFrames.fromPedroInto(KineticFrames.FTC, FIELD, simPose[0], simPose[1], simXy, 0);
            limelight.robotPoseAlt(simXy[0], simXy[1], wrap(simPose[2] + Math.PI / 2));
        }
    }

    /**
     * Std devs of the main vision pose in the FTC frame, from the sim's error model ({@link #visionPose}): out = {x, y}
     * (inches) and the heading (radians). FTC x runs along Pedro -y and FTC y along Pedro x.
     */
    static void visionStdDevs(double tagDistIn, double bearingRad, int tagCount, double[] out) {
        double k = 1 / Math.sqrt(Math.max(1, tagCount));
        double along = VISION_RANGE_SIGMA * (tagDistIn / 60) * tagDistIn * k;
        double across = Math.toRadians(VISION_BEARING_SIGMA_DEG) * tagDistIn * k;
        double c = Math.cos(bearingRad), s = Math.sin(bearingRad);
        double pedroX = Math.sqrt(along * along * c * c + across * across * s * s);
        double pedroY = Math.sqrt(along * along * s * s + across * across * c * c);
        out[0] = pedroY;
        out[1] = pedroX;
        out[2] = Math.toRadians(VISION_HEADING_SIGMA_DEG + tagDistIn / 100) * k;
    }

    /**
     * The MegaTag 1 pose (Pedro frame): like {@link #visionPose}, {@link #MT1_NOISE_SCALE} times noisier and with
     * {@link #MT1_HEADING_SIGMA_DEG} more heading noise, since MegaTag 1 solves the heading from the tags alone. Returns
     * false for a dropped frame. Always draws 5 values from {@code r}.
     */
    static boolean megaTag1Pose(double x, double y, double h, double tagDistIn, double bearingRad, int tagCount,
            Random r, double[] out) {
        boolean ok = visionPose(x, y, h, tagDistIn, bearingRad, tagCount, r, out);
        double dh = r.nextGaussian() * Math.toRadians(MT1_HEADING_SIGMA_DEG);
        if (!ok) return false;
        out[0] = x + MT1_NOISE_SCALE * (out[0] - x);
        out[1] = y + MT1_NOISE_SCALE * (out[1] - y);
        out[2] = wrap(h + MT1_NOISE_SCALE * wrap(out[2] - h) + dh);
        return true;
    }

    /** "Sim/odometryDrift": how fast the published odometry drifts away from the true pose (0 = none). */
    static double odometryDrift() {
        return Kinetic.topic(ODOMETRY_DRIFT).description("Makes the demo robot's odometry (Field/Robot) drift away from"
                + " its true pose (Field/Truth) by about this much per minute, so a pose estimator has something to"
                + " correct. 0 turns it off and clears the drift.").units("in/min").min(0).max(60).step(0.5).number(0);
    }

    /**
     * One loop of odometry drift at {@code inPerMin}: the drift grows along a slowly wandering direction; 0 (or less)
     * clears it. Always draws 1 value from {@link #simCameraRnd}, whatever the setting.
     */
    void stepOdometryDrift(double inPerMin) {
        double turn = simCameraRnd.nextGaussian();
        if (!(inPerMin > 0)) {
            driftX = 0;
            driftY = 0;
            return;
        }
        driftDir = wrap(driftDir + turn * DRIFT_TURN_SIGMA_RAD);
        double stepIn = inPerMin / 60 * DT;
        driftX += stepIn * Math.cos(driftDir);
        driftY += stepIn * Math.sin(driftDir);
    }
    // --- end v1-simcam ---

    // --- v1-simll ---
    static final String TAG_LAYOUT_USAGE = "Usage: KineticSim --sim-camera --tag-layout FILE (a tag layout JSON file,"
            + " such as app/src/field/tagLayouts/decode.json)";
    static final String NO_FAKE_LIMELIGHT = "--no-fake-limelight";
    /** False with {@link #NO_FAKE_LIMELIGHT}. */
    boolean fakeLimelightOn = true;
    /** The fake Limelight REST server, or null (off, not started yet, or in tests). */
    FakeLimelightApi fakeLimelight;
    /** --tag-layout: the layout's posed tags (Pedro frame) that replace the demo tags, or null. */
    SimCamera.Tag[] simLayoutTags;
    /** What the Limelight reported on the last loop (made on the sim thread, read by the fake server and stream). */
    volatile FakeLimelightApi.Snapshot llView;

    /**
     * The tags of a --tag-layout file, or null when none has a field pose (one line says so, and the demo tags stay).
     * Stops the simulator with a clear message when the file cannot be read.
     */
    static SimCamera.Tag[] loadTagLayout(File f) {
        SimCamera.Layout layout;
        try {
            layout = SimCamera.loadLayout(f, FIELD);
        } catch (IOException | IllegalArgumentException e) {
            System.err.println("--tag-layout: cannot use " + f.getPath() + ": " + e.getMessage() + ".");
            System.err.println(TAG_LAYOUT_USAGE);
            System.exit(2);
            return null;
        }
        if (layout.tags.length == 0) {
            System.out.println("--tag-layout: " + layout.name + " has no tag with a field pose, so the simulated camera"
                    + " keeps the demo tags.");
            return null;
        }
        StringBuilder ids = new StringBuilder();
        for (SimCamera.Tag t : layout.tags) ids.append(ids.length() == 0 ? "" : ", ").append(t.id);
        System.out.println("--tag-layout: the simulated camera uses " + layout.tags.length
                + (layout.tags.length == 1 ? " tag" : " tags") + " from " + layout.name + " (" + ids + ") instead of"
                + " the demo tags"
                + (layout.skipped > 0 ? "; " + layout.skipped + " with no field pose skipped" : "")
                + (layout.turned ? "; turned 180 degrees into Kinetic's FTC frame (the DECODE frame)" : ""));
        return layout.tags;
    }

    /** Replaces the demo tags of both alliances with a layout's tags (after {@link #setUpSimCamera}). */
    void useTagLayout(SimCamera.Tag[] tags) {
        simLayoutTags = tags;
        simTagsRed = tags;
        simTagsBlue = tags;
        SimCamera.Obs[] obs = new SimCamera.Obs[tags.length];
        for (int i = 0; i < obs.length; i++) obs[i] = new SimCamera.Obs();
        simObs = obs;
        simVisible = new int[tags.length];
        simVisibleCount = 0;
    }

    /**
     * Starts the fake Limelight REST server and points a Limelight proxy at it ({@code /limelight/api} on Kinetic's
     * port). The sim keeps running without it when no port can be bound.
     */
    void startFakeLimelight() {
        try {
            fakeLimelight = new FakeLimelightApi(new FakeLimelightApi.Source() {
                @Override
                public FakeLimelightApi.Snapshot snapshot() {
                    return llView;
                }
            });
        } catch (IOException e) {
            System.err.println("The fake Limelight REST server did not start (" + e.getMessage() + "), so"
                    + " /limelight/api answers that the robot has no Limelight proxy.");
            return;
        }
        LimelightApi api = new LimelightApi(core, fakeLimelight.port());
        api.setHost("127.0.0.1");
        api.register();
        System.out.println("Fake Limelight REST server on 127.0.0.1:" + fakeLimelight.port() + ", forwarded at "
                + LimelightApi.ROUTE + " (turn it off with " + NO_FAKE_LIMELIGHT + ")");
    }

    /** The pipeline the Limelight publishes: the fake Limelight's (one volatile read), or 0 without it. */
    int simPipeline() {
        FakeLimelightApi f = fakeLimelight;
        return f != null ? f.pipeline() : 0;
    }

    /**
     * What the Limelight reported this loop, for the fake REST server and the fake stream: the target, the reported
     * tags ({@code ids}, the same as the published detections) with what the camera measured of each (true geometry,
     * no random draws; sim-ll: tx and ty are the Limelight angles, moved by the same noise as the target's), and the
     * last vision pose. A new object every loop, never changed afterward.
     */
    FakeLimelightApi.Snapshot limelightSnapshot(int[] ids) {
        boolean valid = llValid;
        // sim-ll: the target's noise moves every tag's angles alike (as a shaking camera would)
        SimCamera.Obs first = valid && ids.length > 0 ? simObsFor(ids[0]) : null;
        double jitterTx = first != null ? llTx - first.limelightTxDeg : 0;
        double jitterTy = first != null ? llTy - first.limelightTyDeg : 0;
        double[][] rows = new double[ids.length][];
        for (int i = 0; i < ids.length; i++) {
            SimCamera.Obs o = simObsFor(ids[i]);
            if (o == null || !o.inFront) continue;
            double[] r = new double[FakeLimelightApi.ROW_LENGTH];
            r[FakeLimelightApi.ROW_TX] = o.limelightTxDeg + jitterTx; // sim-ll
            r[FakeLimelightApi.ROW_TY] = o.limelightTyDeg + jitterTy; // sim-ll
            r[FakeLimelightApi.ROW_AREA_PX] = o.areaPx;
            r[FakeLimelightApi.ROW_X] = o.x;
            r[FakeLimelightApi.ROW_Y] = o.y;
            r[FakeLimelightApi.ROW_Z] = o.z;
            r[FakeLimelightApi.ROW_YAW] = o.yawDeg;
            r[FakeLimelightApi.ROW_PITCH] = o.pitchDeg;
            r[FakeLimelightApi.ROW_ROLL] = o.rollDeg;
            System.arraycopy(o.corners, 0, r, FakeLimelightApi.ROW_CORNERS, 8);
            r[FakeLimelightApi.ROW_RANGE] = o.range; // sim-ll
            System.arraycopy(o.center, 0, r, FakeLimelightApi.ROW_FIELD_X, 3); // sim-ll
            rows[i] = r;
        }
        // no pose until the first vision frame that was not dropped (visionPedro starts at 0, 0, 0)
        boolean posed = visionPedro[0] != 0 || visionPedro[1] != 0 || visionPedro[2] != 0;
        double[] pose = valid && posed
                ? new double[]{visionXy[0], visionXy[1], Math.toDegrees(wrap(visionPedro[2] + Math.PI / 2))} : null;
        double latency = Math.round((20 + 4 * Math.sin(simTime * 1.3)) * 10) / 10.0;
        SimCamera cam = limelightCamera(); // sim-ll
        return new FakeLimelightApi.Snapshot(Math.round(simTime * 1000), valid, llTx, llTy, llTa, latency,
                cam.widthPx, cam.heightPx, ids.clone(), rows, pose, FIELD);
    }
    // --- end v1-simll ---

    // --- sim-ll ---
    /**
     * Where each tag of a cell sits along its sticker, inches from the sticker center along the sticker's right axis
     * (tag 34 or 42 first): the SDK offsets the app's 3D field uses ({@code app/src/field/presets/biobuzz2026.3d.ts}
     * {@code tags.offsetsIn}), so the sim's tags and the Camera check's tags are the same tags.
     */
    static final double[] STICKER_TAG_OFFSETS_IN = {-6.5, -2.75, 2.75, 6.5};
    /** The first tag id of each alliance's UP cell at match start (manual 9.9): RED audience cell 34, BLUE far 42. */
    static final int RED_FIRST_TAG = 34, BLUE_FIRST_TAG = 42;
    /** The camera geometry the Limelight block uses before {@link #setUpSimCamera} (tests): nothing published. */
    private SimCamera llGeometry;

    /** The four tags of an alliance's UP cell, in a row along its sticker as the app's 3D field places them. */
    static SimCamera.Tag[] demoStickerTags(boolean blue) {
        return blue
                ? SimCamera.Tag.row(BLUE_FIRST_TAG, BLUE_TAG_X, BLUE_TAG_Y, TAG_Z, 0, 0.5, -0.866, SIM_TAG_SIZE_IN,
                        STICKER_TAG_OFFSETS_IN)
                : SimCamera.Tag.row(RED_FIRST_TAG, RED_TAG_X, RED_TAG_Y, TAG_Z, 0, -0.5, -0.866, SIM_TAG_SIZE_IN,
                        STICKER_TAG_OFFSETS_IN);
    }

    /**
     * The camera whose geometry the Limelight block reports: the simulated camera once {@link #setUpSimCamera} made it
     * (run() always does), else the same preset kept for geometry only, so the Limelight block is the same either way.
     */
    SimCamera limelightCamera() {
        if (simCamera != null) return simCamera;
        if (llGeometry == null) llGeometry = SimCamera.limelight3A();
        return llGeometry;
    }
    // --- end sim-ll ---

    // --- v2-simest ---
    /** The pose estimator in SHADOW ({@link SimFusion}): null until {@link #setUpSimFusion} (run() calls it). */
    SimFusion simFusion;
    /** --sim-camera: the "Webcam" camera's color target ({@link SimColorTarget}), or null. */
    SimColorTarget simColor;

    /**
     * Creates the pose estimator (every profile): from the next loop it is fed the published odometry and vision poses
     * and publishes "Field/Fused" and "Fused/...". It draws no random numbers and applies nothing (SHADOW).
     */
    void setUpSimFusion() {
        simFusion = new SimFusion(FIELD);
    }

    /**
     * Creates the color target, registers its Sim/Color tunables, and adds the "Webcam" camera stream (before the
     * server starts, so hello and /api/info list it).
     */
    void setUpSimColor() {
        simColor = new SimColorTarget();
        simColor.registerTunables();
        core.camera(SimColorTarget.CAMERA, new FakeCamera(this, simColor));
    }
    // --- end v2-simest ---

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

    void publishTelemetry(GamepadState g1, double range, String route, String alliance) {
        List<String[]> items = new ArrayList<String[]>();
        List<Object[]> caps = new ArrayList<Object[]>();
        boolean init = "INIT".equals(state);
        // the built-in OpModes and Kinetic autos write their own lines, as on a robot (no generic status line)
        boolean builtIn = isKineticAuto(active) || KineticCore.DEVICE_TESTER_OPMODE.equals(active)
                || (mechRig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(active))
                || (driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(active));
        if (init && !builtIn) {
            add(items, caps, "Status", "Initialized; press START", null);
            if (isAuto(active)) {
                add(items, caps, "Route", route, null);
                add(items, caps, "Alliance", alliance, null);
            }
        }
        if (isKineticAuto(active)) simAuto.telemetry(items, caps, init);
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            // the robot's lines (KineticDeviceTester.showTelemetry), in its order
            items.add(new String[]{null, "Kinetic Device Tester (" + (init ? "INIT" : "running") + ")"});
            items.add(new String[]{null, "Use the Device Tester on the Hardware page in Kinetic to drive one motor or"
                    + " servo at a time."});
            items.add(new String[]{null, "Motors and continuous servos stop when no command arrives for 1 second."});
            items.add(new String[]{null, com.kinetic.tuning.TuneLimits.outputCapLine()}); // --- solo-c3 ---
            PowerGuard.Trip trip = testerGuard.tripped();
            if (trip != null) add(items, caps, "Fault", trip.message, null);
            if (testerBatteryNote != null) add(items, caps, "Battery", testerBatteryNote, null);
            PowerGuard.Settings ts = testerSettings;
            add(items, caps, "Current limit", ts.currentCheck ? String.format(Locale.US, "%.1f A", ts.motorAmps) : "off",
                    null);
            add(items, caps, "Last", testerLast != null ? testerLast : "Waiting for commands", null);
            int devices = 0;
            for (Map.Entry<String, double[]> e : testerCmds.entrySet()) {
                double[] c = e.getValue();
                add(items, caps, e.getKey(), c[0] == P_POWER ? "power " + format3(c[1])
                        : "velocity " + String.format(Locale.US, "%.0f", c[1]) + " ticks/s", null);
                devices++;
            }
            TesterRun run = testerRun;
            if (run != null) {
                String what = (run.b == null ? "sign check" : "pair nudge") + " at power " + format3(run.power);
                add(items, caps, run.a, what, null);
                if (run.b != null) add(items, caps, run.b, what, null);
                devices++;
            }
            if (devices == 0) items.add(new String[]{null, "No device is active."});
            for (Map.Entry<String, double[]> e : testerClamps.entrySet()) {
                add(items, caps, e.getKey() + " range", format3(e.getValue()[0]) + " to " + format3(e.getValue()[1]),
                        null);
            }
        } else if (mechRig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(active)) {
            items.add(new String[]{null, mechRig.telemetryLine(!init)});
            soloLines(items, mechRig.soloPrompt); // --- solo-c3 ---
        } else if (driveRig != null && KineticCore.DRIVE_TUNING_OPMODE.equals(active)) {
            items.add(new String[]{null, driveRig.telemetryLine(!init)});
            soloLines(items, driveRig.soloPrompt); // --- solo-c3 ---
        } else {
            add(items, caps, "Flywheel", String.format(Locale.US, "%.0f / %.0f tps%s", flywheelTps, targetTps,
                    atSpeed ? " (at speed)" : ""), null);
            add(items, caps, "Target speed (tps)", fmt0(targetTps), targetTps);
            add(items, caps, "Flywheel (tps)", fmt0(flywheelTps), flywheelTps);
            add(items, caps, "IMU yaw / pitch / roll (deg)", String.format(Locale.US, "%.1f / %.1f / %.1f",
                    Math.toDegrees(heading), rnd.nextGaussian() * 0.2, rnd.nextGaussian() * 0.2), null);
            int[] ids = llTagIds;
            int lo = Integer.MAX_VALUE, hi = Integer.MIN_VALUE; // sim-ll: the ids come nearest first, not in order
            for (int id : ids) {
                lo = Math.min(lo, id);
                hi = Math.max(hi, id);
            }
            String tagIds = ids.length == 0 ? "" : ids.length == 1 ? "tag " + ids[0]
                    : ids.length + " tags (" + lo + "-" + hi + ")";
            add(items, caps, "Limelight", ids.length > 0 ? String.format(Locale.US, "%s, tx %.1f, goal %.1f in",
                    tagIds, llTx, range) : "no tag (odometry only)", null);
            add(items, caps, "Frame", alliance, null);
            add(items, caps, "Pose", String.format(Locale.US, "(%.1f, %.1f, %.0f deg)", poseX, poseY,
                    Math.toDegrees(heading)), null);
            add(items, caps, "Shots", String.valueOf(shots), shots);
            add(items, caps, "Battery", String.format(Locale.US, "%.2f V", battery), round2(battery));
            add(items, caps, "Loop (ms)", String.format(Locale.US, "%.1f", loopMs), loopMs);
            // a multi-item line, like telemetry.addLine().addData(...).addData(...)
            items.add(new String[]{null, String.format(Locale.US, "Gamepad LT : %.2f | RT : %.2f | A : %s",
                    g1.left_trigger, g1.right_trigger, g1.a)});
            caps.add(new Object[]{"LT", (double) g1.left_trigger});
            caps.add(new Object[]{"RT", (double) g1.right_trigger});
            caps.add(new Object[]{"A", g1.a});
            if ("RUNNING".equals(state) && isAuto(active)) {
                add(items, caps, "Auto time", String.format(Locale.US, "%.1f s", t() - stateT0), t() - stateT0);
                if (simRoute != null && stepIdx < simRoute.size()) {
                    SimStep st = simRoute.get(stepIdx);
                    add(items, caps, "Route step", String.format(Locale.US, "%d/%d %s%s", stepIdx + 1, simRoute.size(),
                            st.kind, st.label != null ? ": " + st.label : ""), null);
                }
            }
        }
        core.publishTelemetry(active, items, caps);
    }

    static void add(List<String[]> items, List<Object[]> caps, String k, String v, Object raw) {
        items.add(new String[]{k, v});
        caps.add(new Object[]{k, raw != null ? raw : v});
    }

    // ------------------------------------------------------------------------------------------------ devices

    /**
     * The active configuration: {@link #configuredDevices()} with {@code hubName} on every motor and servo (from its
     * connection text; null when that hub is not configured, as with --hubs 1), then one entry per configured hub with its
     * {@code hub} identity map, then the Control Hub's voltage sensor.
     */
    List<DeviceInfo> devices() {
        SimHubs h = simHubs;
        List<DeviceInfo> l = profileDevices();
        for (DeviceInfo d : l) {
            if (SimHubs.isActuator(d)) {
                d.hubName = h.hubOfConnection(d.connection);
            } else if (d.connection != null) {
                // as the library does: an I2C device's hub and bus, a network or USB device's link
                d.hubName = h.hubOfConnection(d.connection);
                if (d.hubName != null) d.bus = DeviceLinks.i2cBus(d.connection);
                else d.link = DeviceLinks.link(d.connection);
            }
        }
        l.addAll(h.hubDevices());
        l.add(new DeviceInfo("Control Hub voltage", "VoltageSensor", "com.qualcomm.hardware.lynx.LynxVoltageSensor",
                "Embedded; module 173", null));
        return l;
    }

    /**
     * The profile's configured devices: {@link #configuredDevices()}, then the mechanisms profile's
     * ({@link MechanismRig#configuredDevices()}, and its turret's).
     */
    List<DeviceInfo> profileDevices() {
        if (templateRobot != null) return TemplateRobot.configuredDevices(); // --- tpl-sim ---
        List<DeviceInfo> l = configuredDevices();
        if (mechRig != null) l.addAll(MechanismRig.configuredDevices());
        if (mechRig != null) l.addAll(mechRig.turretDevices()); // --- m2-turret --- (empty without the turret)
        if (physicsFlywheel != null) l.add(PhysicsFlywheel.hoodDevice()); // --- m2-sim ---
        return l;
    }

    /** Every configured device of the demo robot except the hubs and the voltage sensor (the same for any --hubs). */
    static List<DeviceInfo> configuredDevices() {
        String motor = "com.qualcomm.robotcore.hardware.DcMotorImplEx";
        String crServo = "com.qualcomm.robotcore.hardware.CRServoImplEx";
        List<DeviceInfo> l = new ArrayList<DeviceInfo>();
        l.add(new DeviceInfo(Hardware.FRONT_LEFT_MOTOR, "DcMotor", motor, "Control Hub, port 0", 0));
        l.add(new DeviceInfo(Hardware.BACK_LEFT_MOTOR, "DcMotor", motor, "Control Hub, port 1", 1));
        l.add(new DeviceInfo(Hardware.FRONT_RIGHT_MOTOR, "DcMotor", motor, "Control Hub, port 2", 2));
        l.add(new DeviceInfo(Hardware.BACK_RIGHT_MOTOR, "DcMotor", motor, "Control Hub, port 3", 3));
        l.add(new DeviceInfo(Hardware.FLYWHEEL, "DcMotor", motor, "Expansion Hub 2, port 0", 0));
        l.add(new DeviceInfo(Hardware.INTAKE_MOTOR, "DcMotor", motor, "Expansion Hub 2, port 1", 1));
        l.add(new DeviceInfo(Hardware.FEEDER, "CRServo", crServo, "Control Hub, servo port 0", 0));
        l.add(new DeviceInfo(Hardware.LEFT_INTAKE_SERVO, "CRServo", crServo, "Control Hub, servo port 1", 1));
        l.add(new DeviceInfo(Hardware.RIGHT_INTAKE_SERVO, "CRServo", crServo, "Control Hub, servo port 2", 2));
        l.add(new DeviceInfo(Hardware.PINPOINT, "Pinpoint", "com.qualcomm.hardware.gobilda.GoBildaPinpointDriver",
                "Control Hub, I2C bus 1, address 0x31", null));
        l.add(new DeviceInfo(Hardware.LIMELIGHT, "Limelight", "com.qualcomm.hardware.limelightvision.Limelight3A",
                "Ethernet over USB, 172.29.0.1", null));
        l.add(new DeviceInfo(Hardware.IMU, "IMU", "com.qualcomm.hardware.rev.RevHubImuImpl",
                "Control Hub, I2C bus 0, address 0x28", null));
        // --- dg-robot --- (the Robot Check's touch and distance sensors, after every other device)
        l.addAll(SimTesterSensors.devices());
        // --- end dg-robot ---
        return l;
    }

    void setMotor(String name, double power) {
        motors.get(name)[0] = clamp(power, -1, 1);
    }

    void sampleHardware(KineticCore c, boolean includeCurrent) {
        for (Map.Entry<String, double[]> e : motors.entrySet()) {
            String n = "HW/" + e.getKey();
            double[] m = e.getValue();
            c.putHardware(n + "/power", round3(m[0]));
            c.putHardware(n + "/position", Math.round(m[1]));
            c.putHardware(n + "/velocity", round2(m[2]));
            if (includeCurrent && m.length > MechanismRig.AMPS) {
                // a plant-backed motor (mechanisms profile): the plant's current, no noise draw
                c.putHardware(n + "/current", round3(m[MechanismRig.AMPS]));
            } else if (includeCurrent) {
                double amps = Math.abs(m[0]) * 4.2 + 0.05 + rnd.nextDouble() * 0.05;
                // Sim/Fault/overCurrent: the intake motor reads 12 A (the same draw from rnd, so the noise stays in step)
                if (simHubs.overCurrentOn(e.getKey())) amps = SimHubs.OVER_CURRENT_AMPS + amps * 0.01;
                c.putHardware(n + "/current", round3(amps));
            }
        }
        for (Map.Entry<String, double[]> e : crServos.entrySet()) {
            c.putHardware("HW/" + e.getKey() + "/power", round3(e.getValue()[0]));
        }
        for (Map.Entry<String, double[]> e : servos.entrySet()) {
            c.putHardware("HW/" + e.getKey() + "/position", round3(e.getValue()[0]));
        }
    }

    // ------------------------------------------------------------------------------------------------ robot health

    /**
     * The simulated hubs (DIAGNOSTICS-SPEC §5, synthetic data only): the hardware monitor the core calls, per device
     * ({@link #sample}, the sim's motors and servos) and per hub ({@link #sampleHubs}, {@code HW/<hub>/*} with the same
     * names, units, groups, and pass rules as the FTC glue), the hub entries of the devices message, and the
     * {@code Sim/Fault/*} toggles.
     *
     * <p>Model, recomputed every sim step by {@link #tick} on the sim thread: a hub's current is the sum of its motors'
     * currents ({@link #motorAmps}); its input is the battery model minus {@link #HUB_WIRE_OHMS} times that current; the
     * 5 V rail reads 5.0 V; the temperature rises slowly toward ambient plus a share of the current; bulk caching is
     * {@code AUTO} on every hub, or with --faults {@code OFF} on every hub after the Control Hub ({@link #bulkOff}, so
     * the app's hint shows). The monitor thread only reads the snapshot {@link #readings}, and the running minimum input
     * since INIT is kept from the published readings, as on a robot.
     *
     * <p>Fault toggles (read on the sim thread every step): {@code brownout} drops the fault hub's input to
     * {@link #BROWNOUT_V} for {@link #BROWNOUT_SEC} (once per switch-on; with --faults it repeats every
     * {@link #BROWNOUT_REPEAT_SEC}); {@code hubUnresponsive} makes the last hub report {@code notResponding} and stop its
     * readings; {@code overCurrent} makes the intake motor read {@link #OVER_CURRENT_AMPS} with its current-alert flag
     * set; {@code oldFirmware} makes the fault hub report {@link #OLD_HUB_FIRMWARE} (the devices message is re-sent);
     * {@code hubWarning} adds {@link #warningText()} to {@code Robot/HubWarnings}. The fault hub is "Expansion Hub 2"
     * (the Control Hub with --hubs 1).
     *
     * <p>It is also the {@link HubReader} the Device Tester's {@link PowerGuard} reads ({@link #hubNames},
     * {@link #inputVolts}, {@link #notResponding}, {@link #motorAmps}, {@link #warnings}); {@link #overCurrentOn} is the
     * fault's current-alert flag.
     */
    static final class SimHubs implements HardwareMonitor, HubMonitor, HubReader {
        static final int DEFAULT_HUBS = 2, MAX_HUBS = 4;
        static final String CONTROL_HUB = "Control Hub", EXPANSION_HUB = "Expansion Hub 2";
        static final String HUB_CLASS = "com.qualcomm.hardware.lynx.LynxModule";
        /** Hub names in configuration order; --hubs N uses the first N. The 4th is long on purpose (layout checks). */
        static final String[] HUB_NAMES = {CONTROL_HUB, EXPANSION_HUB, "Expansion Hub 3",
                "Expansion Hub 4 (long name for layout checks)"};
        static final int[] HUB_ADDRESSES = {173, 2, 3, 4};
        /**
         * Hub serials as the SDK reports them: the Control Hub's built-in module says "(embedded)", like a real Control
         * Hub, so the app shows "Built into the Control Hub"; a child on RS485 reports a serial the library drops.
         */
        static final String[] HUB_SERIALS = {"(embedded)", "SIM-EH-0002", "SIM-EH-0003", "SIM-EH-0004"};
        static final String HUB_FIRMWARE = "1.8.2", OLD_HUB_FIRMWARE = "1.8.0";
        /** Resistance of a hub's power wiring in the model, ohms. */
        static final double HUB_WIRE_OHMS = 0.02;
        static final double AUX_V = 5.0, AMBIENT_C = 28, C_PER_AMP = 2.5, THERMAL_SEC = 120;
        /** Bus currents (A): the Control Hub's I2C bus feeds the IMU and the Pinpoint; nothing uses the GPIO pins. */
        static final double CONTROL_HUB_I2C_A = 0.045, GPIO_A = 0;
        static final double BROWNOUT_V = 8.5, BROWNOUT_SEC = 1.5, BROWNOUT_REPEAT_SEC = 6, OVER_CURRENT_AMPS = 12;
        static final String OVER_CURRENT_MOTOR = Hardware.INTAKE_MOTOR;

        static final String FAULT_PREFIX = "Sim/Fault/";
        static final String BROWNOUT = "brownout", HUB_UNRESPONSIVE = "hubUnresponsive", OVER_CURRENT = "overCurrent",
                OLD_FIRMWARE = "oldFirmware", HUB_WARNING = "hubWarning";
        /** The fault toggles, in the order the app lists them. */
        static final String[] FAULTS = {BROWNOUT, HUB_UNRESPONSIVE, OVER_CURRENT, OLD_FIRMWARE, HUB_WARNING};
        static final String LOOP_DELAY = "Sim/Loop delay ms";

        // readings snapshot columns
        static final int IN_V = 0, CUR_A = 1, AUX = 2, GPIO = 3, I2C = 4, TEMP = 5, COLS = 6;

        /** Configured hub names (the first N of {@link #HUB_NAMES}). */
        final List<String> names;
        /** The hub the brownout and old-firmware faults hit, and the hub that stops responding. */
        final String faultHub, unresponsiveHub;
        /** Motor name to the configured hub it is plugged into (absent when that hub is not configured). */
        final Map<String, String> motorHub = new LinkedHashMap<String, String>();
        /** Fault names on at start (--faults); the brownout then repeats. Set before the server starts. */
        List<String> startOn = Collections.emptyList();
        boolean repeatBrownout;
        private final String[] descriptions = new String[FAULTS.length];

        // fault state: written on the sim thread, read by the monitor and server threads
        volatile boolean brownout, unresponsive, overCurrent, oldFirmware, warning;
        // brownout timing (sim thread only)
        private boolean brownoutWas;
        private double brownoutUntil = Double.NEGATIVE_INFINITY, brownoutNext;
        /** Per hub {inputV, currentA, auxV, gpioA, i2cA, tempC}, replaced whole by every {@link #tick}; null before. */
        volatile double[][] readings;
        private final double[] temps;
        /** Lowest published input per hub since the last INIT (monitor thread writes, sim thread clears). */
        private final ConcurrentHashMap<String, Double> minInputV = new ConcurrentHashMap<String, Double>();
        /** notResponding last published per hub (monitor thread only; null = never). */
        private final Boolean[] sentNotResponding;
        private final ConcurrentHashMap<String, Map<String, Object>> metas =
                new ConcurrentHashMap<String, Map<String, Object>>();

        /** The simulator whose motors, battery, and core this reads. */
        final KineticSim sim;

        SimHubs(KineticSim sim, int count) {
            this.sim = sim;
            if (count < 1 || count > MAX_HUBS) throw new IllegalArgumentException("hub count " + count);
            names = Collections.unmodifiableList(new ArrayList<String>(Arrays.asList(HUB_NAMES).subList(0, count)));
            faultHub = count > 1 ? EXPANSION_HUB : CONTROL_HUB;
            unresponsiveHub = names.get(count - 1);
            temps = new double[count];
            Arrays.fill(temps, AMBIENT_C);
            sentNotResponding = new Boolean[count];
            for (DeviceInfo d : sim.profileDevices()) {
                if (!"DcMotor".equals(d.type)) continue;
                String h = hubOfConnection(d.connection);
                if (h != null) motorHub.put(d.name, h);
            }
            descriptions[0] = brownoutDescription();
            descriptions[1] = unresponsiveHub + " stops answering: it reports notResponding and its readings stop.";
            descriptions[2] = OVER_CURRENT_MOTOR + " reads " + fmt0(OVER_CURRENT_AMPS)
                    + " A and its current-alert flag is set.";
            descriptions[3] = faultHub + " reports firmware " + OLD_HUB_FIRMWARE + ", below the " + HUB_FIRMWARE
                    + " floor.";
            descriptions[4] = "Adds a made-up hub warning to Robot/HubWarnings.";
        }

        /** With --faults, every hub after the Control Hub reports bulk caching {@code OFF} (else all are AUTO). */
        boolean bulkOff() {
            return !startOn.isEmpty();
        }

        /** --faults: these toggles start on, the brownout repeats, and the later hubs report bulk reads OFF. */
        void startWith(List<String> faults) {
            startOn = Collections.unmodifiableList(new ArrayList<String>(faults));
            repeatBrownout = !faults.isEmpty();
            descriptions[0] = brownoutDescription();
        }

        /** The brownout toggle's description: one dip per switch-on, or a dip every few seconds with --faults. */
        String brownoutDescription() {
            String dip = "Drops the " + faultHub + " input to " + BROWNOUT_V + " V for " + BROWNOUT_SEC + " s";
            return repeatBrownout ? dip + ", again every " + fmt0(BROWNOUT_REPEAT_SEC) + " s while it is on (--faults)."
                    : dip + ". Turn it off and on again for another dip.";
        }

        /** --hubs value, or null when it is not a whole number from 1 to {@link #MAX_HUBS}. */
        static Integer parseHubCount(String s) {
            try {
                int n = Integer.parseInt(s.trim());
                return n >= 1 && n <= MAX_HUBS ? n : null;
            } catch (NumberFormatException e) {
                return null;
            }
        }

        /** --faults value: "all" or a comma-separated list of {@link #FAULTS} names (blanks and repeats skipped). */
        static List<String> parseFaults(String s) {
            List<String> out = new ArrayList<String>();
            if ("all".equalsIgnoreCase(s.trim())) {
                out.addAll(Arrays.asList(FAULTS));
                return out;
            }
            for (String part : s.split(",")) {
                String f = part.trim();
                if (f.isEmpty() || out.contains(f)) continue;
                if (!Arrays.asList(FAULTS).contains(f)) {
                    throw new IllegalArgumentException("Unknown fault \"" + f + "\" in --faults: use all, or any of "
                            + String.join(", ", FAULTS) + ".");
                }
                out.add(f);
            }
            if (out.isEmpty()) {
                throw new IllegalArgumentException("--faults needs all, or any of " + String.join(", ", FAULTS) + ".");
            }
            return out;
        }

        static boolean isActuator(DeviceInfo d) {
            return "DcMotor".equals(d.type) || "CRServo".equals(d.type) || "Servo".equals(d.type);
        }

        /** The configured hub a connection text ("Expansion Hub 2, port 0") names, or null. */
        String hubOfConnection(String connection) {
            if (connection == null) return null;
            for (String h : names) {
                if (connection.equals(h) || connection.startsWith(h + ",")) return h;
            }
            return null;
        }

        /** One LynxModule entry per configured hub, with its identity map (address, parent, firmware, serial). */
        List<DeviceInfo> hubDevices() {
            List<DeviceInfo> l = new ArrayList<DeviceInfo>();
            for (int i = 0; i < names.size(); i++) {
                String name = names.get(i);
                boolean parent = i == 0;
                DeviceInfo d = new DeviceInfo(name, "LynxModule", HUB_CLASS,
                        (parent ? "Embedded; module " : "RS485; module ") + HUB_ADDRESSES[i], null);
                Map<String, Object> id = new LinkedHashMap<String, Object>();
                id.put("address", HUB_ADDRESSES[i]);
                id.put("parent", parent);
                id.put("firmware", firmware(name));
                id.put("serial", HUB_SERIALS[i]);
                // as the library does: a child on RS485 names its parent hub instead of a serial
                d.hub = DeviceLinks.hubIdentity(id, parent ? null : names.get(0));
                l.add(d);
            }
            return l;
        }

        String firmware(String hub) {
            return oldFirmware && faultHub.equals(hub) ? OLD_HUB_FIRMWARE : HUB_FIRMWARE;
        }

        /**
         * Reads the {@code Sim/Fault/*} toggles (sim thread; also registers them). When old firmware switches, the devices
         * message is sent again so the app sees the new version.
         */
        void readToggles() {
            brownout = toggle(0);
            unresponsive = toggle(1);
            overCurrent = toggle(2);
            boolean old = toggle(3);
            warning = toggle(4);
            if (old != oldFirmware) {
                oldFirmware = old;
                sim.core.refreshDevices();
            }
        }

        private boolean toggle(int i) {
            String f = FAULTS[i];
            return Kinetic.topic(FAULT_PREFIX + f).description(descriptions[i]).toggle(startOn.contains(f));
        }

        /**
         * One model step at sim time {@code simT} (s) with the battery model at {@code batteryV}: brownout timing, hub
         * currents, inputs, and temperatures, published to the monitor as a new {@link #readings} snapshot.
         */
        void tick(double simT, double batteryV) {
            if (brownout && (!brownoutWas || (repeatBrownout && simT >= brownoutNext))) {
                brownoutUntil = simT + BROWNOUT_SEC;
                brownoutNext = simT + BROWNOUT_REPEAT_SEC;
            }
            brownoutWas = brownout;
            boolean dip = brownout && simT < brownoutUntil;
            double[][] r = new double[names.size()][];
            for (int i = 0; i < r.length; i++) {
                String hub = names.get(i);
                double amps = 0;
                for (Map.Entry<String, String> e : motorHub.entrySet()) {
                    if (!hub.equals(e.getValue())) continue;
                    double a = motorAmps(e.getKey());
                    if (!Double.isNaN(a)) amps += a;
                }
                double in = dip && hub.equals(faultHub) ? BROWNOUT_V : batteryV - HUB_WIRE_OHMS * amps;
                in += sim.diagRnd.nextGaussian() * 0.004;
                temps[i] += (AMBIENT_C + C_PER_AMP * amps - temps[i]) * Math.min(1, DT / THERMAL_SEC);
                double[] row = new double[COLS];
                row[IN_V] = round3(in);
                row[CUR_A] = round3(amps);
                row[AUX] = round3(AUX_V - 0.002 * amps);
                row[GPIO] = GPIO_A;
                row[I2C] = i == 0 ? CONTROL_HUB_I2C_A : 0;
                row[TEMP] = Math.round(temps[i] * 10) / 10.0;
                r[i] = row;
            }
            readings = r;
        }

        /** True while the brownout dip holds the fault hub's input down (tests). */
        boolean inBrownout(double simT) {
            return brownout && simT < brownoutUntil;
        }

        // ---- HardwareMonitor / HubMonitor (monitor thread)

        @Override
        public void sample(KineticCore c, boolean includeCurrent) {
            sim.sampleHardware(c, includeCurrent);
        }

        /**
         * {@code HW/<hub>/inputV}, {@code minInputV}, and {@code currentA} every pass; on slow passes also {@code auxV},
         * {@code gpioA}, {@code i2cA}, {@code tempC}, {@code notResponding}, and {@code bulkMode}. An unresponsive hub
         * publishes only {@code notResponding} (true), on every pass; the flag is also re-sent on any pass where it changed.
         */
        @Override
        public void sampleHubs(KineticCore c, boolean slow) {
            double[][] r = readings;
            if (r == null) return;
            for (int i = 0; i < r.length && i < names.size(); i++) {
                String hub = names.get(i);
                String p = "HW/" + hub + "/";
                boolean nr = notResponding(hub);
                if (nr || slow || !Boolean.valueOf(nr).equals(sentNotResponding[i])) {
                    c.putHardware(p + "notResponding", Topic.BOOLEAN, nr, meta(hub, ""));
                    sentNotResponding[i] = nr;
                }
                if (nr) continue;
                double[] row = r[i];
                double v = row[IN_V];
                put(c, hub, p + "inputV", v, "V");
                if (v > 0.5) {
                    Double min = minInputV.get(hub);
                    if (min == null || v < min) {
                        min = v;
                        minInputV.put(hub, min);
                    }
                    put(c, hub, p + "minInputV", min, "V");
                }
                put(c, hub, p + "currentA", row[CUR_A], "A");
                if (!slow) continue;
                put(c, hub, p + "auxV", row[AUX], "V");
                put(c, hub, p + "gpioA", row[GPIO], "A");
                put(c, hub, p + "i2cA", row[I2C], "A");
                put(c, hub, p + "tempC", row[TEMP], "°C");
                c.putHardware(p + "bulkMode", Topic.STRING, i == 0 || !bulkOff() ? "AUTO" : "OFF", meta(hub, ""));
            }
        }

        private void put(KineticCore c, String hub, String name, double v, String units) {
            c.putHardware(name, Topic.DOUBLE, v, meta(hub, units));
        }

        /** Same meta as the FTC glue: units (when any) and group = the hub name. */
        private Map<String, Object> meta(String hub, String units) {
            String key = hub + '\n' + units;
            Map<String, Object> m = metas.get(key);
            if (m == null) {
                m = units.isEmpty() ? Json.obj("group", hub) : Json.obj("units", units, "group", hub);
                m = Collections.unmodifiableMap(m);
                metas.put(key, m);
            }
            return m;
        }

        /** Clears the running minimum inputs (every OpMode INIT). */
        void resetMinimums() {
            minInputV.clear();
        }

        // ---- HubReader (the Device Tester's guard; any thread: reads the snapshot and the volatile fault flags)

        @Override
        public List<String> hubNames() {
            return names;
        }

        /** The hub's input (V), or NaN for an unknown or unresponsive hub, or before the first step. */
        @Override
        public double inputVolts(String hub) {
            double[][] r = readings;
            int i = names.indexOf(hub);
            if (r == null || i < 0 || notResponding(hub)) return Double.NaN;
            return r[i][IN_V];
        }

        @Override
        public boolean notResponding(String hub) {
            return unresponsive && unresponsiveHub.equals(hub);
        }

        /**
         * The motor's current (A) in the model: 4.2 A at full power plus 0.05 A (the plant's current for the mechanisms
         * profile's plant-backed motors), or 12 A for the over-current fault.
         */
        @Override
        public double motorAmps(String motor) {
            if (overCurrentOn(motor)) return OVER_CURRENT_AMPS;
            double[] m = sim.motors.get(motor);
            if (m != null && m.length > MechanismRig.AMPS) return m[MechanismRig.AMPS]; // a plant-backed motor
            return m == null ? Double.NaN : Math.abs(m[0]) * 4.2 + 0.05;
        }

        /** The motor's current-alert flag (isOverCurrent): set for the intake motor by the over-current fault. */
        boolean overCurrentOn(String motor) {
            return overCurrent && OVER_CURRENT_MOTOR.equals(motor);
        }

        /** The hub warnings: the made-up one while {@code Sim/Fault/hubWarning} is on, else none (never unknown). */
        @Override
        public List<String> warnings() {
            List<String> out = new ArrayList<String>(1);
            if (warning) out.add(warningText());
            return out;
        }

        String warningText() {
            return "Simulated hub warning: " + faultHub + " saw low battery voltage (Sim/Fault/hubWarning)";
        }
    }

    // ------------------------------------------------------------------------------------------------ match logs

    static final String MATCH_LOG_NAME = "sim-match-1.txt";

    /**
     * Creates {@code <storage>/FIRST/matchlogs} (FTC's match-log folder) and, when it holds no file yet, one synthetic
     * match log in the simulator's log format, for a made-up run that ended just before {@code when}. Returns the folder
     * (also when it could not be created: the core then lists no match logs).
     */
    static File installMatchLog(File storage, Date when) {
        File dir = new File(new File(storage, "FIRST"), "matchlogs");
        if (!dir.isDirectory() && !dir.mkdirs()) return dir;
        File[] existing = dir.listFiles();
        if (existing != null && existing.length > 0) return dir;
        SimpleDateFormat fmt = new SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US);
        long t0 = when.getTime() - 125000; // the made-up run ends just before the simulator starts
        String[][] lines = {
                {"0", "I/opmode", TELEOP + ": INIT"},
                {"350", "I/telemetry", "Simulated match log: made up by the Kinetic simulator, not from a robot"},
                {"2100", "I/opmode", TELEOP + ": RUNNING"},
                {"2100", "I/telemetry", TELEOP + " started"},
                {"47800", "W/notify", "Low battery: 12.38 V (simulated)"},
                {"122100", "I/opmode", TELEOP + ": STOPPED"},
                {"122100", "I/opmode", KineticCore.STOP_OPMODE + ": STOPPED"}};
        try {
            PrintWriter w = new PrintWriter(new OutputStreamWriter(new FileOutputStream(new File(dir, MATCH_LOG_NAME)),
                    "UTF-8"));
            try {
                for (String[] l : lines) {
                    w.print(fmt.format(new Date(t0 + Long.parseLong(l[0]))) + " " + l[1] + ": " + l[2] + "\n");
                }
            } finally {
                w.close();
            }
        } catch (IOException e) {
            System.err.println("Cannot write the synthetic match log in " + dir + ": " + e);
        }
        return dir;
    }

    static final int P_POWER = 1, P_VELOCITY = 2;

    // ---- Device Tester checks and servo setup: the same limits, texts, and topics as KineticDeviceTester (plan item 7a
    // L5 and S4; DEVICE_TESTER_CHECKS, SIGN_CHECK_RESULTS, and TESTER_PAIR_RESULT_TOPIC in app/shared/protocol.ts)

    /** Sign check: the power range, the run time, and the mean current that, with no motion, means a jam. */
    static final double SIGN_MIN_POWER = 0.15, SIGN_MAX_POWER = 0.25, STALL_AMPS = 1.0;
    static final long SIGN_MS = 300;
    /** Encoder ticks that count as motion (sign check and pair nudge). */
    static final int MIN_TICKS = 5;
    /** Pair nudge: the power range (either sign), the run time, and the divergence that stops it. */
    static final double PAIR_MIN_POWER = 0.05, PAIR_MAX_POWER = 0.4, PAIR_FRACTION = 0.05;
    static final long PAIR_MS = 300;
    static final int PAIR_TICKS = 20;
    /** The PWM range a servo accepts, and the SDK default every simulated servo starts with, in µs. */
    static final double PWM_MIN_US = 500, PWM_MAX_US = 2500, PWM_DEFAULT_LOW_US = 600, PWM_DEFAULT_HIGH_US = 2400;
    static final String SIGN_OK = "ok", SIGN_REVERSED = "reversed", NO_CHANGE = "no encoder change",
            SIGN_STALLED = "current with no motion";
    static final String PAIR_OK = "ok", PAIR_DIVERGED = "diverged", PAIR_OPPOSITE = "opposite";
    static final String PAIR_TOPIC = "Tester/Pair/Result";
    /** The tester's last line after competition mode stopped what was running (the robot's text). */
    static final String TESTER_COMPETITION = "Competition mode is on: the Device Tester sends no device commands (R704)";
    /** Every hwSet prop the Device Tester takes, for the unknown-prop error. */
    static final String TESTER_PROPS = "power, position, velocity, stop, currentLimit, clearFault, signCheck, pairNudge,"
            + " servoMin, servoMax, pwmLow, pwmHigh, pwmEnable, watch, or snapshot"; // --- dg-robot ---
    /** The props that name a device. */
    static final Set<String> TESTER_DEVICE_PROPS = new HashSet<String>(Arrays.asList("power", "position", "velocity",
            "signCheck", "pairNudge", "servoMin", "servoMax", "pwmLow", "pwmHigh", "pwmEnable", "watch")); // --- dg-robot ---

    /** A sign check ({@code b} null) or a pair nudge in progress: its motors, power, and start (sim thread). */
    static final class TesterRun {
        final String a, b;
        final long startA, startB;
        final double power, startSim;

        TesterRun(String a, long startA, String b, long startB, double power, double startSim) {
            this.a = a;
            this.startA = startA;
            this.b = b;
            this.startB = startB;
            this.power = power;
            this.startSim = startSim;
        }

        boolean has(String name) {
            return name != null && (name.equals(a) || name.equals(b));
        }
    }

    /**
     * The sim Device Tester's hwSet handler (server thread): validates and queues, with the robot's texts
     * ({@code KineticDeviceTester}). {@code stop}, {@code clearFault}, and {@code currentLimit} need no device and are
     * applied on the sim thread; power and velocity go to {@link #testerCmds} (the dead-man re-send map); a position, a
     * check, and a PWM change are queued for the sim thread. While a trip is latched, nonzero power and velocity,
     * {@code signCheck}, {@code pairNudge}, {@code pwmLow}, {@code pwmHigh}, and {@code pwmEnable} 1 are refused with the
     * trip message ({@code position}, {@code servoMin}, {@code servoMax}, and {@code pwmEnable} 0 never are).
     */
    String testerCommand(String name, String prop, double value) {
        if ("stop".equals(prop)) {
            testerCmds.clear();
            commands.add(new Runnable() {
                @Override
                public void run() {
                    if (core.off()) return; // competition mode drops queued device commands (R704)
                    testerRun = null; // interrupted: its result topic stays empty
                    for (double[] m : motors.values()) m[0] = 0;
                    for (double[] s : crServos.values()) s[0] = 0;
                    testerLast = "Stopped everything";
                }
            });
            return "Stopping all motors and continuous servos";
        }
        if ("clearFault".equals(prop)) {
            boolean tripped = testerGuard.tripped() != null;
            testerClearPending = true;
            commands.add(new Runnable() {
                @Override
                public void run() {
                    if (core.off()) return; // competition mode drops queued device commands (R704)
                    testerClearFault();
                }
            });
            return tripped ? "Clearing the fault" : "No fault to clear";
        }
        if ("currentLimit".equals(prop)) {
            PowerGuard.checkCurrentLimit(value);
            final double limit = value;
            commands.add(new Runnable() {
                @Override
                public void run() {
                    if (core.off()) return; // competition mode drops queued device commands (R704)
                    testerSetLimit(limit);
                }
            });
            return value == 0 ? "Current checks off for this session"
                    : String.format(Locale.US, "Current limit %.1f A", value);
        }
        // --- m3-snap --- (snapshot: reads a device's settings, drives nothing)
        if (SimTesterSnapshot.handles(prop)) return SimTesterSnapshot.command(this, name);
        // --- end m3-snap ---
        if (!TESTER_DEVICE_PROPS.contains(prop)) {
            throw new IllegalArgumentException("Unknown property '" + prop + "' (use " + TESTER_PROPS + ")");
        }
        if (Double.isNaN(value) || Double.isInfinite(value)) throw new IllegalArgumentException("Value must be finite");
        // --- dg-robot --- (watch: reads a sensor, drives nothing)
        if ("watch".equals(prop)) return testerSensors.watchCommand(name, value, clockMs());
        // --- end dg-robot ---
        if ("signCheck".equals(prop)) return testerSignCheckCommand(name, value);
        if ("pairNudge".equals(prop)) return testerPairNudgeCommand(name, value);
        if ("servoMin".equals(prop) || "servoMax".equals(prop)) return testerClampCommand(name, prop, value);
        if ("pwmLow".equals(prop) || "pwmHigh".equals(prop)) return testerPwmRangeCommand(name, prop, value);
        if ("pwmEnable".equals(prop)) return testerPwmEnableCommand(name, value);
        boolean isMotor = motors.containsKey(name), isCr = crServos.containsKey(name), isServo = servos.containsKey(name);
        if (!isMotor && !isCr && !isServo) {
            for (DeviceInfo d : devices()) {
                if (d.name.equals(name)) {
                    throw new IllegalArgumentException("'" + name + "' (" + d.type + ") is not a motor, servo, or"
                            + " continuous servo; the Device Tester drives only those");
                }
            }
            throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                    + "' in the active configuration");
        }
        if ("power".equals(prop) && isServo) {
            throw new IllegalArgumentException("'" + name + "' is a servo; set its position instead");
        }
        if ("position".equals(prop) && !isServo) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; set its power instead");
        }
        if ("velocity".equals(prop) && !isMotor) {
            throw new IllegalArgumentException("'" + name + "' does not support velocity control");
        }
        if ("position".equals(prop)) return testerPositionCommand(name, value);
        if (value != 0) testerRefuseWhileTripped();
        if ("power".equals(prop)) {
            double v = soloTesterPower(value); // --- solo-c3 --- (within the output cap, as the robot's tester)
            testerCmds.put(name, new double[]{P_POWER, v, t()});
            testerLast = name + ": power " + format3(v); // the robot's Last line
            if (v != clamp(value, -1, 1)) return name + " power = " + format3(v) + ", limited by the output cap"; // --- solo-c3 ---
            return name + " power = " + format3(value);
        }
        testerCmds.put(name, new double[]{P_VELOCITY, value, t()});
        testerLast = name + ": velocity " + String.format(Locale.US, "%.0f", value) + " ticks/s";
        return name + " velocity = " + format3(value);
    }

    /** While a trip is latched (and no Clear is on its way), a command that can move something is refused. */
    void testerRefuseWhileTripped() {
        PowerGuard.Trip t = testerGuard.tripped();
        if (t != null && !testerClearPending) throw new IllegalStateException(t.message);
    }

    /**
     * True while a motor or continuous servo has a nonzero command (in the last second: the dead-man) or a check runs.
     * Any thread.
     */
    boolean testerBusy() {
        if (testerRun != null) return true;
        double now = t();
        for (double[] c : testerCmds.values()) {
            if (c[1] != 0 && now - c[2] <= 1.0) return true;
        }
        return false;
    }

    private void testerRefuseWhileBusy(String what) {
        if (testerBusy()) {
            throw new IllegalStateException("Stop the other motors first: the " + what + " runs only while nothing"
                    + " else moves");
        }
    }

    /** The motor named, for a check that reads its encoder (refused with the robot's text otherwise). */
    private void testerCheckMotor(String name, String what) {
        if (motors.containsKey(name)) return;
        if (crServos.containsKey(name) || servos.containsKey(name)) {
            throw new IllegalArgumentException("'" + name + "' is not a motor; the " + what + " needs a motor and its"
                    + " encoder");
        }
        throw new IllegalArgumentException("No motor named '" + name + "' in the active configuration");
    }

    private String testerSignCheckCommand(String name, double value) {
        if (value < SIGN_MIN_POWER || value > SIGN_MAX_POWER) {
            throw new IllegalArgumentException("The sign check power must be " + SIGN_MIN_POWER + " to "
                    + SIGN_MAX_POWER + " (got " + format3(value) + ")");
        }
        testerCheckMotor(name, "sign check");
        testerRefuseWhileTripped();
        testerRefuseWhileBusy("sign check");
        testerQueueRun("signCheck", name, value);
        return "Sign check on " + name + " at power " + format3(value);
    }

    /** The two names of a pair nudge (joined by a line break); refused unless they are two different motors. */
    static String[] pairNames(String name) {
        int i = name == null ? -1 : name.indexOf('\n');
        if (i < 0 || name.indexOf('\n', i + 1) >= 0) {
            throw new IllegalArgumentException("The pair nudge needs two motor names joined by a line break");
        }
        String a = name.substring(0, i), b = name.substring(i + 1);
        if (a.isEmpty() || b.isEmpty()) {
            throw new IllegalArgumentException("The pair nudge needs two motor names joined by a line break");
        }
        if (a.equals(b)) throw new IllegalArgumentException("Pick two different motors for the pair nudge");
        return new String[]{a, b};
    }

    private String testerPairNudgeCommand(String name, double value) {
        double mag = Math.abs(value);
        if (mag < PAIR_MIN_POWER || mag > PAIR_MAX_POWER) {
            throw new IllegalArgumentException("The pair nudge power must be " + PAIR_MIN_POWER + " to "
                    + PAIR_MAX_POWER + ", forward or reverse (got " + format3(value) + ")");
        }
        String[] ab = pairNames(name);
        testerCheckMotor(ab[0], "pair nudge");
        testerCheckMotor(ab[1], "pair nudge");
        testerRefuseWhileTripped();
        testerRefuseWhileBusy("pair nudge");
        testerQueueRun("pairNudge", name, value);
        return "Pair nudge on " + ab[0] + " and " + ab[1] + " at power " + format3(value);
    }

    private void testerQueueRun(final String prop, final String name, final double power) {
        commands.add(new Runnable() {
            @Override
            public void run() {
                if (core.off()) return; // competition mode drops queued device commands (R704)
                testerStartRun(prop, name, power);
            }
        });
    }

    /** The positional servo named (refused with the robot's text otherwise). */
    private void testerPositionalServo(String name, String what) {
        if (servos.containsKey(name)) return;
        if (motors.containsKey(name) || crServos.containsKey(name)) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; " + what + " applies to servos only");
        }
        throw new IllegalArgumentException("No servo named '" + name + "' in the active configuration");
    }

    /** servoMin and servoMax take effect at once (no hardware call): later position commands are clamped. */
    private String testerClampCommand(String name, String prop, double value) {
        if (value < 0 || value > 1) {
            throw new IllegalArgumentException(prop + " must be 0 to 1 (got " + format3(value) + ")");
        }
        testerPositionalServo(name, "a range");
        double[] c = testerClamps.get(name);
        double lo = c == null ? 0 : c[0], hi = c == null ? 1 : c[1];
        if ("servoMin".equals(prop)) lo = value;
        else hi = value;
        if (lo >= hi) {
            throw new IllegalArgumentException("The servo minimum must be below its maximum (min " + format3(lo)
                    + ", max " + format3(hi) + ")");
        }
        testerClamps.put(name, new double[]{lo, hi});
        return name + " range " + format3(lo) + " to " + format3(hi);
    }

    /** A position inside 0 to 1 and the servo's session clamp. */
    double testerClampPosition(String name, double value) {
        double p = clamp(value, 0, 1);
        double[] c = name == null ? null : testerClamps.get(name);
        return c == null ? p : clamp(p, c[0], c[1]);
    }

    /** A positional servo's position: clamped, queued for the sim thread (never refused while a trip is latched). */
    private String testerPositionCommand(final String name, double value) {
        final double p = testerClampPosition(name, value);
        commands.add(new Runnable() {
            @Override
            public void run() {
                if (core.off()) return; // competition mode drops queued device commands (R704)
                setServoPosition(name, p);
                testerLast = name + ": position " + format3(p);
            }
        });
        double[] c = testerClamps.get(name);
        if (c != null && p != clamp(value, 0, 1)) {
            return name + " position = " + format3(p) + " (clamped to the marked range " + format3(c[0]) + " to "
                    + format3(c[1]) + ")";
        }
        return name + " position = " + format3(value);
    }

    /** Sets a positional servo (the mechanisms profile's wrist keeps it in the rig, which writes it back each step). */
    void setServoPosition(String name, double p) {
        double[] s = servos.get(name);
        if (s != null) s[0] = p;
        MechanismRig r = mechRig;
        if (r != null && MechanismRig.WRIST.equals(name)) r.wristPosition = p;
    }

    /** True for a servo whose class has PWM control (ServoImplEx, CRServoImplEx: every servo on a REV hub). */
    boolean testerPwmCapable(String name) {
        for (DeviceInfo d : profileDevices()) {
            if (d.name.equals(name)) return d.className != null && d.className.endsWith("ImplEx");
        }
        return false;
    }

    /** The servo named, for a PWM change (refused with the robot's text otherwise). */
    private void testerPwmServo(String name, String what) {
        boolean servo = servos.containsKey(name) || crServos.containsKey(name);
        if (!servo && !motors.containsKey(name)) {
            throw new IllegalArgumentException("No servo named '" + name + "' in the active configuration");
        }
        if (!servo) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; " + what + " applies to servos only");
        }
        if (!testerPwmCapable(name)) {
            throw new IllegalArgumentException("'" + name + "' does not support " + what + " (a servo port on a REV"
                    + " hub does)");
        }
    }

    /** A servo's simulated PWM state, {low, high, on}: the SDK default (600 to 2,400 µs, on) until changed. */
    double[] pwmOf(String name) {
        double[] p = servoPwm.get(name);
        return p != null ? p : new double[]{PWM_DEFAULT_LOW_US, PWM_DEFAULT_HIGH_US, 1};
    }

    private String testerPwmRangeCommand(String name, String prop, double value) {
        if (value < PWM_MIN_US || value > PWM_MAX_US) {
            throw new IllegalArgumentException(prop + " must be " + us(PWM_MIN_US) + " to " + us(PWM_MAX_US)
                    + " µs (got " + us(value) + ")");
        }
        testerPwmServo(name, "a PWM range");
        double[] r = testerPwmAsked.get(name);
        if (r == null) r = pwmOf(name);
        double lo = "pwmLow".equals(prop) ? value : r[0], hi = "pwmHigh".equals(prop) ? value : r[1];
        if (lo >= hi) {
            throw new IllegalArgumentException("The PWM low must be below the PWM high (low " + us(lo) + " µs,"
                    + " high " + us(hi) + " µs)");
        }
        testerRefuseWhileTripped();
        testerPwmAsked.put(name, new double[]{lo, hi});
        testerQueuePwm(name, prop, value);
        return name + " PWM range " + us(lo) + " to " + us(hi) + " µs";
    }

    private String testerPwmEnableCommand(String name, double value) {
        if (value != 0 && value != 1) {
            throw new IllegalArgumentException("pwmEnable needs 1 (on) or 0 (off) (got " + format3(value) + ")");
        }
        testerPwmServo(name, "turning PWM on or off");
        if (value == 1) testerRefuseWhileTripped(); // off is the safe state: never refused
        testerQueuePwm(name, "pwmEnable", value);
        return value == 1 ? name + " PWM on" : name + " PWM off (the servo goes limp)";
    }

    private void testerQueuePwm(final String name, final String prop, final double value) {
        commands.add(new Runnable() {
            @Override
            public void run() {
                if (core.off()) return; // competition mode drops queued device commands (R704)
                testerApplyPwm(name, prop, value);
            }
        });
    }

    /** pwmLow, pwmHigh, and pwmEnable on the sim thread; the state before the first change is kept for the stop. */
    void testerApplyPwm(String name, String prop, double value) {
        PowerGuard.Trip t = testerGuard.tripped();
        double[] cur = pwmOf(name);
        if ("pwmEnable".equals(prop)) {
            if (value == 1 && t != null) {
                testerLast = "Refused " + name + ": " + t.message;
                return;
            }
            if (!testerSavedPwm.containsKey(name)) testerSavedPwm.put(name, cur.clone());
            servoPwm.put(name, new double[]{cur[0], cur[1], value == 1 ? 1 : 0});
            testerLast = name + ": PWM " + (value == 1 ? "on" : "off");
            return;
        }
        if (t != null) {
            testerPwmAsked.remove(name); // not applied: the next pwmLow or pwmHigh starts from the servo's range
            testerLast = "Refused " + name + ": " + t.message;
            return;
        }
        double lo = "pwmLow".equals(prop) ? value : cur[0], hi = "pwmHigh".equals(prop) ? value : cur[1];
        if (lo >= hi) {
            testerPwmAsked.remove(name);
            testerLast = "Refused " + name + ": the PWM low must be below the PWM high";
            return;
        }
        if (!testerSavedPwm.containsKey(name)) testerSavedPwm.put(name, cur.clone());
        servoPwm.put(name, new double[]{lo, hi, cur[2]});
        testerLast = name + ": PWM range " + us(lo) + " to " + us(hi) + " µs";
    }

    static String format3(double v) {
        return String.format(Locale.US, "%.3f", v);
    }

    static String us(double v) {
        return String.format(Locale.US, "%,.0f", v);
    }

    static String signTopic(String motor) {
        return "Tester/" + motor + "/SignCheck";
    }

    /** A motor's encoder count (the simulated position, rounded as the hub reports it). */
    long ticksOf(String motor) {
        double[] m = motors.get(motor);
        return m == null ? 0 : Math.round(m[1]);
    }

    /**
     * Starts a sign check or a pair nudge (sim thread): alone, through the hold's guard, at power, from the encoders'
     * counts. Its result topic is empty until it finishes (and stays empty when it is interrupted).
     */
    void testerStartRun(String prop, String name, double power) {
        boolean pair = "pairNudge".equals(prop);
        String what = pair ? "pair nudge" : "sign check";
        String[] names;
        try {
            names = pair ? pairNames(name) : new String[]{name};
        } catch (IllegalArgumentException e) {
            testerLast = "Refused the " + what + ": " + e.getMessage();
            return;
        }
        if (testerBusy()) {
            testerLast = "Refused the " + what + ": stop the other motors first";
            return;
        }
        PowerGuard.Trip t = testerGuard.tripped();
        if (t != null) {
            testerLast = "Refused the " + what + ": " + t.message;
            return;
        }
        for (String n : names) {
            if (!motors.containsKey(n)) {
                testerLast = "Refused the " + what + ": '" + n + "' is not a motor";
                return;
            }
        }
        // empty until this one finishes, so the app waits for a new value
        Kinetic.put(pair ? PAIR_TOPIC : signTopic(names[0]), "");
        if (testerStartHold() != null) return;
        long[] start = new long[names.length];
        for (int i = 0; i < names.length; i++) {
            testerCmds.remove(names[i]); // a later power or velocity command for it interrupts the check
            if (testerSettings.currentCheck) testerAlertArmed.add(names[i]);
            start[i] = ticksOf(names[i]);
        }
        testerRun = pair ? new TesterRun(names[0], start[0], names[1], start[1], power, simTime)
                : new TesterRun(names[0], start[0], null, 0, power, simTime);
        testerLast = pair ? "Pair nudge: " + names[0] + " and " + names[1] : "Sign check: " + names[0];
    }

    /**
     * True when the running check must stop for a command: any power or velocity command to one of its motors, or a
     * nonzero one (in the last second) to any other device.
     */
    boolean testerInterrupts(TesterRun r, double now) {
        for (Map.Entry<String, double[]> e : testerCmds.entrySet()) {
            double[] c = e.getValue();
            if (r.has(e.getKey()) || (c[1] != 0 && now - c[2] <= 1.0)) return true;
        }
        return false;
    }

    /** Interrupts the running check, if any: its motors at 0, its result topic left empty. */
    void testerCancelRun() {
        TesterRun r = testerRun;
        if (r == null) return;
        testerRun = null;
        testerPowered = false; // the next nonzero command starts a new hold, as on the robot
        for (String n : new String[]{r.a, r.b}) {
            double[] m = n == null ? null : motors.get(n);
            if (m != null) m[0] = 0;
        }
        testerLast = (r.b == null ? "Sign check " + r.a : "Pair nudge " + r.a + " and " + r.b) + " interrupted";
    }

    /**
     * One sim step of the running check: ends a sign check after {@link #SIGN_MS} and a pair nudge after
     * {@link #PAIR_MS} or as soon as the encoders diverge, and publishes its result. Returns true when it ended (its
     * motors then stay at 0 this step).
     */
    boolean testerStepRun(TesterRun r) {
        long ms = Math.round((simTime - r.startSim) * 1000);
        try {
            int da = (int) (ticksOf(r.a) - r.startA);
            if (r.b == null) {
                if (ms < SIGN_MS) return false;
                testerRun = null;
                String result = signResult(da, testerSettings.currentCheck, testerGuard.meanAmps(r.a));
                Kinetic.put(signTopic(r.a), result);
                testerLast = "Sign check " + r.a + ": " + result + " (" + da + " ticks)";
                return true;
            }
            int db = (int) (ticksOf(r.b) - r.startB);
            boolean diverged = pairDiverged(da, db);
            if (!diverged && ms < PAIR_MS) return false;
            testerRun = null;
            String result = pairResult(r.a, da, r.b, db, diverged, ms);
            Kinetic.put(PAIR_TOPIC, result);
            testerLast = "Pair nudge " + result;
            return true;
        } catch (RuntimeException e) {
            testerCancelRun();
            testerLast = "Error during the check: " + e.getMessage();
            return true;
        }
    }

    /**
     * The sign check's text: {@code ok} when the encoder counted up at least {@link #MIN_TICKS}, {@code reversed} when it
     * counted down as far, otherwise {@code current with no motion} when the current checks are on and the mean current
     * reached {@link #STALL_AMPS}, or {@code no encoder change}. An unknown mean (NaN) is never a stall.
     */
    static String signResult(int delta, boolean currentCheck, double meanAmps) {
        if (delta >= MIN_TICKS) return SIGN_OK;
        if (delta <= -MIN_TICKS) return SIGN_REVERSED;
        if (currentCheck && !Double.isNaN(meanAmps) && meanAmps >= STALL_AMPS) return SIGN_STALLED;
        return NO_CHANGE;
    }

    /** True when the two moves differ by more than the larger of {@link #PAIR_TICKS} and 5% of the larger move. */
    static boolean pairDiverged(int da, int db) {
        double move = Math.max(Math.abs((double) da), Math.abs((double) db));
        return Math.abs((double) da - db) > Math.max(PAIR_TICKS, PAIR_FRACTION * move);
    }

    /**
     * The pair nudge's {@code <status>: <sentence>} text. Opposite directions (both moved at least {@link #MIN_TICKS})
     * are {@code opposite} whether or not the moves diverged past the threshold: a small opposite move is never ok.
     */
    static String pairResult(String a, int da, String b, int db, boolean diverged, long ms) {
        String moves = a + " moved " + da + " and " + b + " " + db + " ticks";
        String after = String.format(Locale.US, "%.2f", ms / 1000.0);
        boolean opposite = Math.abs(da) >= MIN_TICKS && Math.abs(db) >= MIN_TICKS && (da > 0) != (db > 0);
        if (opposite) {
            return PAIR_OPPOSITE + ": " + moves + ", in opposite directions" + (diverged ? " (stopped after " + after
                    + " s)" : "") + "; reverse one of them in your code or check the encoder wiring";
        }
        if (diverged) return PAIR_DIVERGED + ": " + moves + "; stopped after " + after + " s";
        if (Math.abs(da) < MIN_TICKS && Math.abs(db) < MIN_TICKS) return NO_CHANGE + ": " + moves;
        return PAIR_OK + ": " + moves + " together";
    }

    /**
     * One sim step of the Device Tester (sim thread): the dead-man, the commands, the running check, and the guard. The
     * first nonzero command of a hold (or a check's start) runs {@code preRun}; while anything is powered, every 5th step
     * (about 10 Hz) feeds the commanded motors' current and current-alert flag and their hubs' input, and about once a
     * second the warnings. The simulated alert flag is set while a motor reads above the limit (or by
     * {@code Sim/Fault/overCurrent}); a motor trip disables that motor (power 0 until Clear), any other trip stops
     * everything; either interrupts a check. A check also stops for a power or velocity command to one of its motors, or
     * a nonzero one to any other device. Competition mode stops every hold and check at once
     * ({@link #testerCompetitionStop}, as the robot does), not at the dead-man. A continuous servo whose PWM is off stays
     * at 0.
     *
     * <p>The mechanism faults ({@link SimFaults}, mechanisms profile) act in the plants that drive the profile's own
     * motors (lift, arm, launcher), so a sign check there reads them: a reversed motor or encoder gives {@code reversed},
     * a dead encoder {@code no encoder change}.
     */
    void applyTesterCommands(double now) {
        for (double[] m : motors.values()) m[0] = 0;
        for (double[] s : crServos.values()) s[0] = 0;
        PowerGuard g = testerGuard;
        PowerGuard.Trip latched = g.tripped();
        // after a stop-all trip nothing powered runs; after a motor trip only that motor is out (the others run until the
        // dead-man, because their re-sends are refused while the trip is latched, as on a robot)
        boolean stopAllTrip = latched != null && !isMotorTrip(latched);
        if (core.off()) {
            testerCompetitionStop();
            testerPublishFault();
            return;
        }
        TesterRun run = testerRun;
        if (run != null && testerInterrupts(run, now)) testerCancelRun();
        boolean powered = false;
        List<String> deadman = new ArrayList<String>();
        for (Map.Entry<String, double[]> e : testerCmds.entrySet()) {
            String name = e.getKey();
            double[] cmd = e.getValue();
            if (now - cmd[2] > 1.0) {
                testerCmds.remove(name);
                core.log("info", "telemetry", name + " stopped (no command for 1 s)");
                if (cmd[1] != 0) deadman.add(name);
                continue;
            }
            boolean nonzero = cmd[1] != 0;
            if (nonzero && (stopAllTrip || testerDisabled.contains(name))) {
                testerCmds.remove(name); // accepted just before the trip latched
                continue;
            }
            if (nonzero && !powered && !testerPowered && latched == null && testerStartHold() != null) break;
            double[] m = motors.get(name);
            if (m != null) m[0] = cmd[0] == P_POWER ? cmd[1] : clamp(cmd[1] / 2800, -1, 1);
            double[] s = crServos.get(name);
            if (s != null) s[0] = cmd[1];
            if (nonzero) {
                powered = true;
                if (m != null && testerSettings.currentCheck) testerAlertArmed.add(name);
            }
        }
        if (!deadman.isEmpty()) testerLast = "Dead-man stop: " + deadman; // the robot's text
        run = testerRun;
        if (run != null && !testerStepRun(run)) {
            motors.get(run.a)[0] = run.power;
            if (run.b != null) motors.get(run.b)[0] = run.power;
            powered = true;
        }
        for (Map.Entry<String, double[]> e : crServos.entrySet()) {
            if (pwmOf(e.getKey())[2] == 0) e.getValue()[0] = 0; // PWM off: the servo is limp
        }
        testerPowered = powered;
        if (powered) {
            testerHoldSteps++;
            if (testerHoldSteps % 5 == 0) testerSample(testerHoldSteps % 50 == 5);
        } else {
            testerHoldSteps = 0;
        }
        testerPublishFault();
    }

    /**
     * Competition mode (R704), as the robot's {@code KineticDeviceTester.competitionStop}: at once, every hold and any
     * check stop (the motors and continuous servos are already at 0 this step), a queued Clear is dropped (the latch
     * stays), and when something was running the last line says why. Queued device commands are dropped where they run.
     */
    void testerCompetitionStop() {
        testerClearPending = false;
        boolean wasActive = testerRun != null || testerPowered;
        for (double[] c : testerCmds.values()) if (c[1] != 0) wasActive = true;
        testerCmds.clear();
        testerRun = null; // interrupted: its result topic stays empty
        testerPowered = false;
        testerHoldSteps = 0;
        if (wasActive) testerLast = TESTER_COMPETITION;
    }

    /** A new tester run (INIT): a new guard and settings, nothing disabled or armed, {@code Tester/Fault} empty. */
    void testerReset() {
        testerSettings = new PowerGuard.Settings();
        testerGuard = new PowerGuard(testerSettings);
        testerClearPending = false;
        testerRestore();
        testerTripHandled = null;
        testerBatteryNote = null;
        testerFaultSent = null;
        testerLast = null;
        testerPublishFault();
    }

    /**
     * OpMode stop: a running check interrupted (its result topic stays empty), disabled motors enabled again, every armed
     * alert back to its own value (nothing to send here), every changed PWM range put back, PWM that was off before this
     * run turned off again (never turned on), and the session clamps dropped.
     */
    void testerRestore() {
        testerRun = null;
        testerDisabled.clear();
        testerAlertArmed.clear();
        testerPowered = false;
        testerHoldSteps = 0;
        for (Map.Entry<String, double[]> e : testerSavedPwm.entrySet()) {
            double[] before = e.getValue(), now = pwmOf(e.getKey());
            servoPwm.put(e.getKey(), new double[]{before[0], before[1], before[2] == 0 ? 0 : now[2]});
        }
        testerSavedPwm.clear();
        testerPwmAsked.clear();
        testerClamps.clear();
    }

    /** The first nonzero command of a hold: new statistics and the pre-run check. Returns the refusing trip, or null. */
    PowerGuard.Trip testerStartHold() {
        PowerGuard g = testerGuard;
        g.start(simNanos());
        testerHoldSteps = 0;
        PowerGuard.Trip t = g.preRun(simHubs);
        testerBatteryNote = PowerGuard.lowBatteryWarning(g.preRunVolts());
        if (t != null) testerOnTrip(t);
        return t;
    }

    /** The simulated hub current-alert flag (isOverCurrent) of an armed motor. */
    boolean testerAlert(String motor) {
        PowerGuard.Settings ts = testerSettings;
        return simHubs.overCurrentOn(motor) || (ts.currentCheck && simHubs.motorAmps(motor) > ts.motorAmps);
    }

    /** One guard pass (sim thread). */
    void testerSample(boolean withWarnings) {
        PowerGuard g = testerGuard;
        long nanos = simNanos();
        Set<String> hubs = new LinkedHashSet<String>();
        List<String> names = new ArrayList<String>();
        for (Map.Entry<String, double[]> e : testerCmds.entrySet()) {
            if (e.getValue()[1] != 0) names.add(e.getKey());
        }
        TesterRun run = testerRun;
        if (run != null) {
            names.add(run.a);
            if (run.b != null) names.add(run.b);
        }
        for (String name : names) {
            if (motors.containsKey(name)) {
                g.motor(name, simHubs.motorAmps(name), nanos);
                if (testerAlertArmed.contains(name)) g.alert(name, testerAlert(name), nanos);
            }
            String hub = hubOfDevice(name);
            if (hub != null) hubs.add(hub);
        }
        if (hubs.isEmpty()) hubs.addAll(simHubs.hubNames());
        for (String hub : hubs) g.hub(hub, simHubs.inputVolts(hub), simHubs.notResponding(hub), nanos);
        if (withWarnings) g.warnings(simHubs.warnings());
        for (String name : motors.keySet()) {
            double peak = g.peakAmps(name), mean = g.meanAmps(name);
            if (!Double.isNaN(peak)) Kinetic.put("Tester/" + name + "/peakA", round3(peak), "A");
            if (!Double.isNaN(mean)) Kinetic.put("Tester/" + name + "/meanA", round3(mean), "A");
        }
        double v = g.minVolts();
        if (!Double.isNaN(v)) Kinetic.put("Tester/MinV", round3(v), "V");
        PowerGuard.Trip t = g.tripped();
        if (t != null && t != testerTripHandled) testerOnTrip(t);
    }

    /** A new trip: a motor trip stops and disables that motor; any other trip stops everything; either ends a check. */
    void testerOnTrip(PowerGuard.Trip t) {
        testerTripHandled = t;
        testerCancelRun(); // both motors of a pair stop, not only the one that tripped
        double[] m = isMotorTrip(t) ? motors.get(t.what) : null;
        if (m != null) {
            testerCmds.remove(t.what);
            m[0] = 0;
            testerDisabled.add(t.what);
        } else {
            testerCmds.clear();
            for (double[] mm : motors.values()) mm[0] = 0;
            for (double[] cr : crServos.values()) cr[0] = 0;
        }
        core.log("warn", "telemetry", "Device Tester: " + t.message);
        testerPublishFault();
    }

    /** Over-current and stall stop one motor; every other trip stops everything. */
    static boolean isMotorTrip(PowerGuard.Trip t) {
        return PowerGuard.Trip.OVER_CURRENT.equals(t.kind) || PowerGuard.Trip.STALL.equals(t.kind);
    }

    /** clearFault (sim thread): drops the latch and enables the disabled motors again. */
    void testerClearFault() {
        testerGuard.clear();
        testerTripHandled = null;
        testerClearPending = false;
        testerDisabled.clear();
        testerPublishFault();
    }

    /** currentLimit (sim thread): the guard's limit; with the checks off no motor's alert stays armed. */
    void testerSetLimit(double limit) {
        try {
            testerSettings.currentLimit(limit);
        } catch (IllegalArgumentException e) {
            return; // validated by testerCommand already
        }
        if (!testerSettings.currentCheck) testerAlertArmed.clear();
    }

    void testerPublishFault() {
        PowerGuard.Trip t = testerGuard.tripped();
        String f = t == null ? "" : t.message;
        if (f.equals(testerFaultSent)) return;
        testerFaultSent = f;
        Kinetic.put("Tester/Fault", f);
    }

    /** The configured hub a motor or servo is plugged into (from its connection text), or null. */
    String hubOfDevice(String name) {
        String hub = simHubs.motorHub.get(name);
        if (hub != null) return hub;
        for (DeviceInfo d : profileDevices()) {
            if (d.name.equals(name)) return simHubs.hubOfConnection(d.connection);
        }
        return null;
    }

    /** The sim clock in nanoseconds (the guard's timers). */
    long simNanos() {
        return (long) (simTime * 1e9);
    }

    // ------------------------------------------------------------------------------------------------ assets

    byte[] buildInfo(File source) {
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        iso.setTimeZone(TimeZone.getTimeZone("UTC"));
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        File gitDir = source != null ? source : new File(".");
        String commit = git(gitDir, "rev-parse", "HEAD");
        m.put("commit", commit != null ? commit : "0000000000000000000000000000000000000000");
        String branch = git(gitDir, "rev-parse", "--abbrev-ref", "HEAD");
        m.put("branch", branch != null ? branch : "sim");
        String status = git(gitDir, "status", "--porcelain");
        m.put("dirty", status != null && !status.isEmpty());
        m.put("time", iso.format(new Date()));
        m.put("user", System.getProperty("user.name"));
        try {
            m.put("host", InetAddress.getLocalHost().getHostName());
        } catch (Exception e) {
            m.put("host", "localhost");
        }
        String msg = git(gitDir, "log", "-1", "--pretty=%s");
        m.put("message", msg != null ? msg : "Simulator build");
        m.put("project", source != null ? projectName(source) : "KineticSim");
        return Json.write(m).getBytes(com.kinetic.core.WsCodec.UTF8);
    }

    static String projectName(File source) {
        File f = source.getAbsoluteFile();
        // walk up from TeamCode/src/main to the project folder when possible
        for (File p = f; p != null; p = p.getParentFile()) {
            if (new File(p, "settings.gradle").isFile() || new File(p, "settings.gradle.kts").isFile()) return p.getName();
        }
        return f.getName();
    }

    static String git(File dir, String... args) {
        try {
            List<String> cmd = new ArrayList<String>();
            cmd.add("git");
            cmd.add("-C");
            cmd.add(dir.getAbsolutePath());
            cmd.addAll(Arrays.asList(args));
            Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
            BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(line);
            }
            return p.waitFor() == 0 ? sb.toString().trim() : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** Zips the source folder like kinetic.gradle: build.json at the root plus the sources under their module path. */
    static byte[] zipSource(File source, byte[] buildJson) {
        try {
            File dir = source.getAbsoluteFile();
            String prefix;
            if (new File(dir, "src/main").isDirectory()) {
                prefix = dir.getName() + "/src/main/";
                dir = new File(dir, "src/main");
            } else if (dir.getName().equals("main") && dir.getParentFile() != null
                    && dir.getParentFile().getName().equals("src") && dir.getParentFile().getParentFile() != null) {
                prefix = dir.getParentFile().getParentFile().getName() + "/src/main/";
            } else {
                prefix = dir.getName() + "/";
            }
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            ZipOutputStream zos = new ZipOutputStream(bo);
            zos.putNextEntry(new ZipEntry("build.json"));
            zos.write(buildJson);
            zos.closeEntry();
            addDir(zos, dir, prefix);
            zos.close();
            return bo.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    static void addDir(ZipOutputStream zos, File dir, String prefix) throws IOException {
        File[] children = dir.listFiles();
        if (children == null) return;
        Arrays.sort(children);
        for (File f : children) {
            String n = f.getName();
            if (f.isDirectory()) {
                if (n.equals("build") || n.startsWith(".") || n.equals("node_modules") || n.equals("generated")) continue;
                addDir(zos, f, prefix + n + "/");
            } else if (f.isFile() && f.length() <= 4L * 1024 * 1024) {
                ZipEntry e = new ZipEntry(prefix + n);
                e.setTime(f.lastModified());
                zos.putNextEntry(e);
                InputStream in = new FileInputStream(f);
                try {
                    byte[] buf = new byte[16384];
                    int k;
                    while ((k = in.read(buf)) > 0) zos.write(buf, 0, k);
                } finally {
                    in.close();
                }
                zos.closeEntry();
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ drive profile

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
        if (templateRobot != null) return templateRobot.opModes(); // --- tpl-sim --- (the template's, not the demo's)
        List<OpModeInfo> l = new ArrayList<OpModeInfo>(Arrays.asList(OPMODES));
        if (driveRig != null) l.add(new OpModeInfo(KineticCore.DRIVE_TUNING_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"));
        if (mechRig != null) {
            l.add(new OpModeInfo(KineticCore.MECHANISM_TUNING_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"));
        }
        // --- i2-sim ---
        if (interopDemo) return com.kinetic.sim.interop.InteropDemo.withAutoTransition(l);
        // --- end i2-sim ---
        return l;
    }

    /**
     * The drive profile's part of one sim step (drive test wiring): the {@code brownout} simulator fault (simFault,
     * through the drive {@code SimHandler}) joins the {@code Sim/Fault/brownout} toggle that {@link SimHubs} read this
     * step, so the hub input dips and the drive test's power guard trips (DIAGNOSTICS-SPEC T14); then the drive plant
     * advances one step, and the runner steps while "Kinetic Drive Tuning" is in INIT or running.
     */
    void driveStep(boolean tuning) {
        if (driveRig.brownout()) simHubs.brownout = true;
        driveRig.step(DT, tuning);
    }

    /**
     * {@code --profile drive} (DRIVE-TUNING-SPEC §6, plan item 7 S9): a generic mecanum robot on {@link DrivePlant}
     * (known true values, no team names) behind {@link SimDriveIO}, the Drive Tuning engine
     * ({@code KineticTestRunner.forDrive}, the same as the robot's "Kinetic Drive Tuning" OpMode), the drive and power
     * {@link SimFaults} (the {@code simFault} command), and the compiled fake team classes for {@code testRebuild}
     * ({@code com.kinetic.sim.fakes}, when the run-sim scripts compiled them).
     *
     * <p>It is the {@link TestHandler} the simulator registers while "Kinetic Drive Tuning" is in INIT or running (one
     * fresh runner per INIT, as on a robot), with the simulated hubs as the power guard's {@link HubReader}. Hand tests
     * (PUSH_FORWARD, PUSH_LATERAL, a hand SPIN_OFFSETS, and the OTOS hand runs) need someone to move the robot: gamepad
     * 1's sticks push it (left stick moves, right stick turns), and with {@link #AUTO_PUSH} on (the default) a scripted
     * push does it when the sticks are idle. Thread use: {@link #handle} on the server thread, {@link #step} on the sim
     * thread (the runner locks itself).
     */
    public static final class DriveRig implements TestHandler {
        /** Toggle (drive profile only): scripted hand pushes for the hand tests when gamepad 1 is idle. */
        public static final String AUTO_PUSH = "Sim/Drive/Auto push";
        /** The fake HardwareMap the fake team factories take (compiled from robot/sim/test by the run-sim scripts). */
        static final String FAKE_HARDWARE_MAP = "com.kinetic.sim.fakes.HardwareMap";
        /** Hand speeds from gamepad 1 at full stick (in/s and rad/s). */
        static final double HAND_IN_PER_S = 30, HAND_RAD_PER_S = 3;

        public final DrivePlant plant;
        public final SimDriveIO io;
        public final SimFaults faults;
        private final HubReader hubs;
        private final GamepadSource pad;
        private final Object hardwareMap;
        private volatile KineticTestRunner runner;
        private volatile Sink sink;
        /** The runner's last prompt, for the Driver Station line (solo-c3). */
        final SimSoloPads.Prompt soloPrompt = new SimSoloPads.Prompt(); // --- solo-c3 ---
        private volatile String startedTest;
        private volatile Map<String, Object> startedParams;
        private volatile boolean autoPush = true;
        // hand script (sim thread only)
        private String scriptTest;
        private double scriptT0;
        private boolean padTookOver;
        private final double[] padBuf = new double[GamepadSnapshot.LENGTH];

        /** A rig over {@code truth}; {@code motor} (null: the catalog fallback), {@code hubs} and {@code pad} may be null. */
        public DriveRig(DrivePlant.Truth truth, MotorModel motor, long seed, HubReader hubs, GamepadSource pad) {
            faults = new SimFaults();
            plant = new DrivePlant(truth, motor, faults, seed);
            io = new SimDriveIO(plant);
            this.hubs = hubs;
            this.pad = pad;
            hardwareMap = fakeHardwareMap();
            newRunner();
        }

        /** An instance of the fake HardwareMap when the fakes were compiled in, else null (factories then get null). */
        static Object fakeHardwareMap() {
            try {
                return Class.forName(FAKE_HARDWARE_MAP).getDeclaredConstructor().newInstance();
            } catch (Throwable e) {
                return null;
            }
        }

        public Object hardwareMap() {
            return hardwareMap;
        }

        /** A fresh runner (each INIT of "Kinetic Drive Tuning"), attached to the current sink. */
        public KineticTestRunner newRunner() {
            KineticTestRunner old = runner;
            if (old != null) old.stopNow("The Kinetic Drive Tuning OpMode started again.");
            KineticTestRunner r = KineticTestRunner.forDrive(io, pad, KineticCore.DRIVE_TUNING_OPMODE, hubs, hardwareMap);
            r.attach(sink);
            runner = r;
            return r;
        }

        public KineticTestRunner runner() {
            return runner;
        }

        /** The Driver Station line of "Kinetic Drive Tuning", like the robot's OpMode (KineticDriveTuning.showLine). */
        String telemetryLine(boolean started) {
            KineticTestRunner r = runner;
            String test = r == null ? null : r.runningTest();
            PowerGuard.Trip fault = r == null ? null : r.fault();
            if (test != null) return "Running " + test + ". STOP on the Driver Station or in Kinetic stops it.";
            if (fault != null) return "Stopped by a fault: " + fault.message;
            return "Ready (" + (started ? "running" : "INIT") + "): start a test on Kinetic's Drive Tuning page ("
                    + io.motorCount() + (plant.truth().tank ? " tank" : " mecanum") + " motors, localizer "
                    + plant.localizerKind() + ", IMU)."; // the simulated drive always has an IMU
        }

        /** The {@code simFault} handler: drive and power flags (and the mechanism ones, which the drive ignores). */
        public SimHandler simHandler() {
            return faults.handler();
        }

        /** True while the {@code brownout} simulator fault is on. */
        public boolean brownout() {
            return faults.isOn(SimFaults.BROWNOUT);
        }

        public void setAutoPush(boolean on) {
            autoPush = on;
        }

        /** One sim step: the hands, the plant ({@code dt} s), then the runner when {@code tuning}. Never throws. */
        public void step(double dt, boolean tuning) {
            try {
                hands();
                plant.advance(dt);
                KineticTestRunner r = runner;
                if (tuning && r != null) r.step();
            } catch (Throwable e) {
                // a broken step must not stop the simulator; the runner zeroes its outputs on its own errors
            }
        }

        // ---- TestHandler (delegates to the current runner)

        @Override
        public String targetKind() {
            return KIND_DRIVE;
        }

        @Override
        public String opModeName() {
            return KineticCore.DRIVE_TUNING_OPMODE;
        }

        @Override
        public HubReader hubReader() {
            return hubs;
        }

        @Override
        public boolean running() {
            KineticTestRunner r = runner;
            return r != null && r.running();
        }

        @Override
        public void attach(Sink s) {
            sink = soloPrompt.wrap(s); // --- solo-c3 --- (the prompt line reads what the runner sends)
            KineticTestRunner r = runner;
            if (r != null) r.attach(sink);
        }

        @Override
        public Object handle(String type, Map<String, Object> msg) throws Exception {
            KineticTestRunner r = runner;
            if (r == null) throw new IllegalStateException("The drive tests are not ready yet.");
            if ("testRebuild".equals(type)) TargetAccess.clearCache(); // the fakes' fields are read again
            Object out = r.handle(type, msg);
            // --- d2-follow --- After testRebuild, binds the static link of each compiled fake follower (the Pedro 2.x
            // fake Follower.link and DriveLink.io, which the Pedro 3 path follower and the rr1 drive read) to this rig's
            // drive IO through java.lang.reflect.Proxy: the Link interfaces live in robot/sim/test, so the simulator
            // reaches them only by name, and nothing happens when the fakes are not compiled in. The fake HardwareMap
            // has no motors, so without this the fake followers would read no pose and drive nothing (item 10 S45).
            if ("testRebuild".equals(type)) {
                final SimDriveIO drive = io;
                String[][] links = {{"com.kinetic.sim.fakes.pedro2.Follower", "link"}, {"com.kinetic.sim.fakes.DriveLink", "io"}};
                for (String[] link : links) {
                    try {
                        java.lang.reflect.Field f = Class.forName(link[0]).getField(link[1]);
                        Class<?> iface = f.getType();
                        if (!iface.isInterface()) continue;
                        f.set(null, java.lang.reflect.Proxy.newProxyInstance(iface.getClassLoader(), new Class<?>[]{iface},
                                new java.lang.reflect.InvocationHandler() {
                                    @Override
                                    public Object invoke(Object proxy, java.lang.reflect.Method m, Object[] a)
                                            throws Throwable {
                                        if (m.getDeclaringClass() == Object.class) {
                                            if ("equals".equals(m.getName())) return proxy == a[0];
                                            if ("hashCode".equals(m.getName())) return System.identityHashCode(proxy);
                                            return "simulated drive link";
                                        }
                                        try {
                                            return SimDriveIO.class.getMethod(m.getName(), m.getParameterTypes()).invoke(drive, a);
                                        } catch (java.lang.reflect.InvocationTargetException e) {
                                            throw e.getCause() == null ? e : e.getCause();
                                        }
                                    }
                                }));
                    } catch (Throwable e) {
                        // the fakes are not compiled in, or have no such link: nothing to bind
                    }
                }
            }
            // --- end d2-follow ---
            if ("testStart".equals(type) && msg != null) {
                Object p = msg.get("params");
                @SuppressWarnings("unchecked")
                Map<String, Object> params = p instanceof Map ? (Map<String, Object>) p : null;
                startedParams = params;
                startedTest = Json.str(msg, "test");
            }
            return out;
        }

        @Override
        public void stopNow(String reason) {
            KineticTestRunner r = runner;
            if (r != null) r.stopNow(reason);
            plant.releaseHand();
        }

        // ---- hands

        /** True for a test whose motors stay at zero while someone moves the robot. */
        static boolean handTest(String test, Map<String, Object> params) {
            if ("PUSH_FORWARD".equals(test) || "PUSH_LATERAL".equals(test)) return true;
            boolean hand = params != null && Boolean.TRUE.equals(params.get("hand"));
            if ("SPIN_OFFSETS".equals(test)) return hand;
            if ("OTOS".equals(test)) {
                Object mode = params == null ? null : params.get("mode");
                boolean angular = mode == null || "angular".equals(mode);
                return !angular || params == null || !Boolean.FALSE.equals(params.get("hand"));
            }
            return false;
        }

        /**
         * The scripted push for a hand test {@code s} seconds after it started: robot-frame {forward, left, omega}.
         * PUSH_FORWARD 24 in ahead and PUSH_LATERAL 24 in left over 2 s; SPIN_OFFSETS half a turn counter-clockwise
         * over 3 s; OTOS angular {@code turns} turns (default 10) at 1.2 s each, the other OTOS modes 48 in ahead over
         * 3 s. Each starts after 0.3 s and is a smooth bump (zero speed at both ends); then the robot is held still.
         */
        static void script(String test, Map<String, Object> params, double s, double[] out) {
            out[0] = out[1] = out[2] = 0;
            double t = s - 0.3;
            int axis = 0;
            double dist = 24, dur = 2;
            if ("PUSH_LATERAL".equals(test)) {
                axis = 1;
            } else if ("SPIN_OFFSETS".equals(test)) {
                axis = 2;
                dist = Math.PI;
                dur = 3;
            } else if ("OTOS".equals(test)) {
                Object mode = params == null ? null : params.get("mode");
                if (mode == null || "angular".equals(mode)) {
                    Object n = params == null ? null : params.get("turns");
                    double turns = n instanceof Number ? ((Number) n).doubleValue() : 10;
                    axis = 2;
                    dist = turns * 2 * Math.PI;
                    dur = turns * 1.2;
                } else {
                    dist = 48;
                    dur = 3;
                }
            }
            if (t <= 0 || t >= dur) return;
            out[axis] = dist / dur * (1 - Math.cos(2 * Math.PI * t / dur));
        }

        private final double[] handV = new double[3];

        private void hands() {
            KineticTestRunner r = runner;
            String test = r == null ? null : r.runningTest();
            Map<String, Object> params = startedParams;
            if (test == null || !test.equals(startedTest) || !handTest(test, params)) {
                scriptTest = null;
                plant.releaseHand();
                return;
            }
            if (!test.equals(scriptTest)) {
                scriptTest = test;
                scriptT0 = plant.time();
                padTookOver = false;
            }
            if (padSticks(handV)) padTookOver = true;
            else if (padTookOver || !autoPush) handV[0] = handV[1] = handV[2] = 0;
            else script(test, params, plant.time() - scriptT0, handV);
            plant.setHand(handV[0], handV[1], handV[2]);
        }

        /** Gamepad 1's sticks as hand speeds; false when there is no gamepad or the sticks are centered. */
        private boolean padSticks(double[] out) {
            if (pad == null) return false;
            try {
                if (pad.sample(1, padBuf) == null) return false;
            } catch (Throwable e) {
                return false;
            }
            double f = -padBuf[GamepadSnapshot.LEFT_STICK_Y], l = -padBuf[GamepadSnapshot.LEFT_STICK_X];
            double w = -padBuf[GamepadSnapshot.RIGHT_STICK_X];
            if (Math.abs(f) < 0.05 && Math.abs(l) < 0.05 && Math.abs(w) < 0.05) return false;
            out[0] = f * HAND_IN_PER_S;
            out[1] = l * HAND_IN_PER_S;
            out[2] = w * HAND_RAD_PER_S;
            return true;
        }
    }

    // --- m2-sim --- (plan item 10 S20: --physics-flywheel)
    /** True when {@code tps} is inside the demo's at-speed band around {@code targetTps} (never for a target of 0). */
    static boolean atSpeed(double tps, double targetTps) {
        return targetTps > 0 && tps >= targetTps * (1 - Shooter.AT_SPEED_BELOW_FRAC) - Shooter.AT_SPEED_FLOOR_TPS
                && tps <= targetTps * (1 + Shooter.AT_SPEED_ABOVE_FRAC) + Shooter.AT_SPEED_FLOOR_TPS;
    }

    /**
     * The flywheel part of one sim step with --physics-flywheel: the robot code aims the hood from the range, a ball goes
     * in when the demo feeds (at speed, one per "Time per shot", as before), the controller (or the Device Tester's power)
     * drives the motor, the plant advances on the battery, and every ball that left publishes its exit speed and counts
     * as a hit or a miss ({@link PhysicsFlywheel#hit}).
     */
    void physicsFlywheelStep(boolean tester, double now, double range, boolean kineticAuto) {
        PhysicsFlywheel pf = physicsFlywheel;
        double[] fly = motors.get(Hardware.FLYWHEEL);
        double[] hood = servos.get(PhysicsFlywheel.HOOD);
        if (!tester && hood != null) hood[0] = PhysicsFlywheel.hoodTable(range); // the robot code aims the hood
        double otherA;
        if (mechRig != null) {
            otherA = pf.otherLoadA(); // everything else on the mechanisms profile's battery, from its last solve
        } else {
            otherA = MechanismRig.OTHER_LOAD_A;
            for (Map.Entry<String, double[]> e : motors.entrySet()) {
                if (!Hardware.FLYWHEEL.equals(e.getKey())) otherA += Math.abs(e.getValue()[0]) * 4.2 + 0.05;
            }
        }
        double power = pf.step(DT, tester, fly[0], targetTps, otherA);
        if (!tester) fly[0] = power;
        if (fly.length > MechanismRig.AMPS) fly[MechanismRig.AMPS] = pf.currentA();
        flywheelTps = pf.velocityTps();
        atSpeed = atSpeed(flywheelTps, targetTps);
        boolean gated = Shooter.FEED_MODE == Shooter.FeedMode.CONTINUOUS || atSpeed;
        if (feeding && gated && now - lastShotT >= Shooter.FEED_SECONDS_PER_SHOT) {
            lastShotT = now;
            shots++;
            pf.feed(); // it touches the wheel on the next step
            if (kineticAuto) simAuto.onShot();
        }
        FlywheelLoad.Shot s;
        while ((s = pf.poll()) != null) {
            if (pf.hit(s, range, hood == null ? PhysicsFlywheel.HOOD_REST : hood[0])) pf.hits++;
            pf.publish(s);
        }
    }

    /**
     * {@code --physics-flywheel} (MECHANISM-TOOLS-SPEC §5.1 and §5.3, plan item 10 S20): the demo's {@code flywheel} on
     * a {@link FlywheelLoad.Plant} (a {@link SimpleMotorPlant} whose game pieces take energy and momentum from it) on a
     * {@link BatteryModel} (the mechanisms profile's battery when it runs, so the plants sag each other), held at the
     * demo's targets by {@code KineticMechanismControl} with the live gains {@code Kinetic.gains("Flywheel")} (defaults
     * from the plant's truth). RUN_WITHOUT_ENCODER only: the simulator has no hub velocity loop (D11), so the motor
     * refuses power in any other mode and stays stopped.
     *
     * <p>A hood servo ({@link #HOOD}) is the second output of the demo's shot table: the robot code sets it from the
     * range ({@link #hoodTable}), the Device Tester can move it. Each ball that leaves publishes
     * {@link #EXIT_SPEED} (m/s) and is a hit when the wheel was within {@link #HIT_BAND_FRAC} of the shot table's speed
     * for the range and the hood within {@link #HOOD_TOLERANCE} of the hood table ({@link #HITS} counts hits since
     * INIT). Synthetic values only (no team's robot). Sim thread only, except under the physics lock.
     */
    static final class PhysicsFlywheel {
        /** The catalog motor; a bare 6000 RPM estimate stands in when the catalog lacks it. */
        static final String MOTOR_ID = "gobilda-5203-6000";
        static final String HOOD = "hood", CONTROL = "Flywheel", EXIT_SPEED = "Sim/Shooter/ExitSpeed",
                HITS = "Sim/Shooter/Hits";
        /** The hood's position at rest, at the shot table's nearest and farthest rows, and the hit tolerance. */
        static final double HOOD_REST = 0.5, HOOD_NEAR = 0.35, HOOD_FAR = 0.65, HOOD_TOLERANCE = 0.05;
        /** A ball hits when the wheel speed it met is within this fraction of the shot table's speed. */
        static final double HIT_BAND_FRAC = 0.08;
        /** The default proportional gain (volts per tick/s of error). */
        static final double DEFAULT_KP = 0.03;

        final Object lock;
        final BatteryModel battery;
        final SimMotor motor;
        final FlywheelLoad.Plant plant;
        final KineticMechanismControl control;
        final double ticksPerRad;
        int hits;
        private double lastPower;
        private KineticTopic exitTopic, hitsTopic;

        /** The flywheel with motors from {@code catalog} (null: built-in), on {@code rig}'s battery (null: its own). */
        PhysicsFlywheel(MotorModel.Catalog catalog, MechanismRig rig) {
            MotorModel.Catalog c = catalog == null ? MotorModel.Catalog.builtInOnly() : catalog;
            MotorModel m = c.find(MOTOR_ID);
            if (m == null) {
                m = new MotorModel(MOTOR_ID, "goBILDA", "5203 series bare motor (6000 RPM)", 6000,
                        1.47 * MotorModel.NM_PER_KG_CM, 9.2, 0.25, 12, 28, "", MotorModel.ESTIMATE, 1, 1);
            }
            motor = new SimMotor(Hardware.FLYWHEEL, m);
            plant = new FlywheelLoad.Plant(MechanismRig.LAUNCHER_INERTIA, new FlywheelLoad(), motor);
            plant.viscous(MechanismRig.LAUNCHER_VISCOUS);
            if (rig != null) plant.faults(rig.faults);
            lock = rig != null ? rig.lock : new Object();
            battery = rig != null ? rig.battery : new BatteryModel();
            ticksPerRad = plant.countsPerUnit(0);
            control = new KineticMechanismControl(CONTROL, KineticMechanismControl.Type.FLYWHEEL).units("ticks")
                    .maxPower(1).atSpeedBand(Shooter.AT_SPEED_BELOW_FRAC, Shooter.AT_SPEED_ABOVE_FRAC,
                            Shooter.AT_SPEED_FLOOR_TPS);
            teamInit();
        }

        /** The hood servo's configuration entry (a positional servo on the Control Hub). */
        static DeviceInfo hoodDevice() {
            return new DeviceInfo(HOOD, "Servo", "com.qualcomm.robotcore.hardware.ServoImplEx", "Control Hub, servo port 4",
                    4);
        }

        /**
         * The hood position the robot code sets for {@code rangeIn}: a straight line across the shot table's rows, held
         * at its ends.
         */
        static double hoodTable(double rangeIn) {
            double[][] t = Shooter.SHOT_TABLE;
            double near = t.length > 0 ? t[0][0] : 24, far = t.length > 1 ? t[t.length - 1][0] : near + 24;
            double f = clamp((rangeIn - near) / Math.max(1e-6, far - near), 0, 1);
            return HOOD_NEAR + f * (HOOD_FAR - HOOD_NEAR);
        }

        /** The flywheel as a plant-backed motor ({power, position, velocity, amps}) and the hood servo. */
        void addDevices(Map<String, double[]> motors, Map<String, double[]> servos) {
            motors.put(Hardware.FLYWHEEL, new double[MechanismRig.AMPS + 1]);
            servos.put(HOOD, new double[]{HOOD_REST});
        }

        /** The live gains (defaults from the plant: volts per tick/s) and the shot topics. */
        void setUpTopics() {
            double radPerTick = 1 / ticksPerRad;
            MotorModel m = motor.motor();
            double emf = m.count * m.gearing * m.ktNmPerAmp * (m.currentPerMotorA(0, 0) - m.currentPerMotorA(0, 1));
            double kV = plant.voltsForTorque(emf + MechanismRig.LAUNCHER_VISCOUS) * radPerTick;
            double kA = plant.voltsForTorque(plant.inertia()) * radPerTick;
            KineticGains g = new KineticGains().pid(DEFAULT_KP, 0, 0)
                    .feedforward(round3(plant.staticFrictionVolts()), round5(kV), round5(kA), 0);
            control.useGains(Kinetic.gains(CONTROL, g));
            exitTopic = Kinetic.topic(EXIT_SPEED).group("Shooter").units("m/s")
                    .description("Exit speed of the last game piece the simulated flywheel launched.");
            hitsTopic = Kinetic.topic(HITS).group("Shooter")
                    .description("Game pieces since INIT that left at the shot table's speed with the hood set right.");
        }

        static double round5(double v) {
            return Math.round(v * 1e5) / 1e5;
        }

        /**
         * The robot code's init(): RUN_WITHOUT_ENCODER, power 0, FLOAT (a flywheel coasts), the controller reset, balls left
         * from the last run forgotten, and hits 0 (published once the topics exist).
         */
        void teamInit() {
            synchronized (lock) {
                try {
                    motor.setMode(SimMotor.RunMode.RUN_WITHOUT_ENCODER);
                    motor.setPower(0);
                    motor.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
                } catch (RuntimeException ignored) {
                    // a refused setting keeps its value
                }
                plant.load().clear();
            }
            control.stop();
            hits = 0;
            if (hitsTopic != null) hitsTopic.put(0);
        }

        /**
         * Drives the motor for one step of {@code dt} seconds (the Device Tester's {@code testerPower} while it runs,
         * else the controller toward {@code targetTps}, or power 0 for a target of 0, so the wheel coasts), then advances
         * the plant with {@code otherA} amps of other load on the battery. Returns the power sent.
         */
        double step(double dt, boolean tester, double testerPower, double targetTps, double otherA) {
            double power;
            if (tester) {
                power = clamp(testerPower, -1, 1);
            } else {
                double pos, vel, volts;
                synchronized (lock) {
                    pos = motor.getCurrentPosition();
                    vel = motor.getVelocity();
                    volts = battery.volts();
                }
                if (targetTps > 0) control.velocity(targetTps);
                else control.stop();
                power = control.update(pos, vel, volts, dt); // outside the lock: it publishes its topics
            }
            synchronized (lock) {
                try {
                    motor.setPower(power);
                } catch (RuntimeException e) {
                    power = 0; // a mode the simulator does not drive: the motor stays stopped
                }
                lastPower = power;
                SimpleMotorPlant.advanceAll(dt, battery, otherA, plant);
            }
            return power;
        }

        /** One ball goes in (false when it jams). */
        boolean feed() {
            synchronized (lock) {
                return plant.load().feed();
            }
        }

        /** The oldest launched ball not published yet, or null. */
        FlywheelLoad.Shot poll() {
            synchronized (lock) {
                return plant.load().poll();
            }
        }

        /**
         * The demo's shot model: a hit when the wheel speed the ball met is within {@link #HIT_BAND_FRAC} of the shot
         * table's speed for {@code rangeIn} and the {@code hood} position within {@link #HOOD_TOLERANCE} of
         * {@link #hoodTable}.
         */
        boolean hit(FlywheelLoad.Shot s, double rangeIn, double hood) {
            double want = shotTable(rangeIn);
            double met = Math.abs(s.entryRadS) * ticksPerRad;
            return want > 0 && Math.abs(met - want) <= HIT_BAND_FRAC * want
                    && Math.abs(hood - hoodTable(rangeIn)) <= HOOD_TOLERANCE;
        }

        /** Publishes one ball's exit speed and the hit count (after {@link #setUpTopics}). */
        void publish(FlywheelLoad.Shot s) {
            if (exitTopic != null) exitTopic.put(round3(s.exitSpeedMps));
            if (hitsTopic != null) hitsTopic.put(hits);
        }

        /** The encoder's velocity (ticks/s, hub-style). */
        double velocityTps() {
            synchronized (lock) {
                return motor.getVelocity();
            }
        }

        /** The motor's current (A). */
        double currentA() {
            synchronized (lock) {
                return motor.getCurrent();
            }
        }

        /** What the flywheel draws from the battery (A): the power times the motor current (the H-bridge duty). */
        double batteryA() {
            synchronized (lock) {
                return Math.abs(lastPower * motor.getCurrent());
            }
        }

        /** Everything else the shared battery fed at its last solve (A, zero or more). */
        double otherLoadA() {
            synchronized (lock) {
                return Math.max(0, battery.loadA() - Math.abs(lastPower * motor.getCurrent()));
            }
        }

        /** The battery's terminal volts. */
        double batteryVolts() {
            synchronized (lock) {
                return battery.volts();
            }
        }
    }
    // --- end m2-sim ---

    // ------------------------------------------------------------------------------------------------ mechanisms profile

    /** True when the mechanisms profile's "Kinetic Mechanism Tuning" OpMode is the active one (INIT or running). */
    boolean mechTuningActive() {
        return mechRig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(active)
                && ("INIT".equals(state) || "RUNNING".equals(state));
    }

    /**
     * The mechanisms profile's part of one sim step (after the demo's motor values): who drives the mechanism motors
     * (the Device Tester's commands, the robot's TeleOp through {@code KineticMechanismControl}, the mechanism runner, or
     * nobody: power 0), the plants advance on their battery (the demo's other motors add their current), the runner
     * steps while "Kinetic Mechanism Tuning" is in INIT or running, and the plant-backed motors report their readings
     * into {@link #motors} (and the wrist into {@link #servos}). The {@code brownout} simulator fault joins the
     * {@code Sim/Fault/brownout} toggle.
     */
    void mechanismStep(boolean tester, boolean teleOp, boolean tuning) {
        MechanismRig r = mechRig;
        double liftTarget = teleOp ? MechanismRig.liftTarget() : Double.NaN;
        double armTarget = teleOp ? MechanismRig.armTarget() : Double.NaN;
        // --- m2-turret --- (read only when the rig has the turret, so a rig without one adds no topic)
        double turretTarget = teleOp && r.hasTurret() ? MechanismRig.turretTarget() : Double.NaN;
        // --- end m2-turret ---
        double otherA = MechanismRig.OTHER_LOAD_A;
        for (Map.Entry<String, double[]> e : motors.entrySet()) {
            // a motor a plant drives draws its own current in the solve: counted once
            if (r.plantDriven(e.getKey(), tuning)) continue;
            // --- m2-sim --- (--physics-flywheel: the flywheel plant's own battery current)
            if (physicsFlywheel != null && Hardware.FLYWHEEL.equals(e.getKey())) {
                otherA += physicsFlywheel.batteryA();
                continue;
            }
            // --- end m2-sim ---
            otherA += Math.abs(e.getValue()[0]) * 4.2 + 0.05;
        }
        r.step(DT, tester ? motors : null, teleOp, tuning, liftTarget, armTarget, turretTarget, otherA); // --- m2-turret ---
        if (r.brownout()) simHubs.brownout = true;
        r.writeBack(motors, servos, tuning);
    }

    /**
     * {@code --profile mechanisms} (MECHANISM-TOOLS-SPEC §5.2 and §5.3, plan item 7a S2): the demo robot plus generic,
     * physics-backed mechanism devices, so one simulator serves every page and the whole UI audit. Synthetic values only
     * (no team's robot):
     * <ul>
     * <li>a lift: {@link #LIFT_LEFT} and {@link #LIFT_RIGHT} on one spool ({@link ElevatorPlant}: constant gravity, hard
     * stops, slide friction); {@link #LIFT_RIGHT} is mounted mirrored, so the robot code runs it REVERSE (the Check
     * step's follower direction finds a wrong one); the digital limit switch {@link #LIFT_DOWN} reads pressed within
     * {@link #SWITCH_M} of the bottom stop;</li>
     * <li>an arm: {@link #ARM} on a 2:1 chain ({@link ArmPlant}: cosine gravity), resting on its lower stop at
     * {@link #ARM_REST_DEG} degrees from horizontal-forward;</li>
     * <li>a positional servo {@link #WRIST} (it holds 0.5 until the Device Tester sets its {@code position}); and</li>
     * <li>a launcher flywheel {@link #LAUNCHER} ({@link SimpleMotorPlant}); the demo's {@code flywheel} is unchanged;
     * and</li>
     * <li>with {@code --profile mechanisms}, a turret {@link #TURRET} on a slip ring
     * ({@link HandTurret}: no stops, no gravity) that the robot's TeleOp holds at {@link #TURRET_TARGET} with
     * {@code KineticMechanismControl.continuous(360)} and the live {@code Kinetic.gains("Turret")}, taking the shortest
     * way around. Aim is not this turret: it stays the heading PIDF of the routes.</li>
     * </ul>
     * Any other configured motor gets a default {@link SimpleMotorPlant} (a roller) the first time a mechanism test names
     * it, so a roller Check works on every demo motor; its readings replace the demo's only while "Kinetic Mechanism
     * Tuning" is active.
     *
     * <p>It is the {@link TestHandler} the simulator registers while "Kinetic Mechanism Tuning" is in INIT or running
     * (one fresh runner per INIT: {@code KineticTestRunner.forMechanism} over {@link SimTuneIO.Devices}, the same engine
     * as the robot's OpMode), with the simulated hubs as the power guard's {@link HubReader}. Its {@link #simHandler()}
     * answers {@code simFault} (every {@link SimFaults} flag; the mechanism ones act in the plants) and {@code simDrag}
     * (a hand holds the lift or arm where the student drags it). The robot's TeleOp (any other TeleOp, while running)
     * holds the lift at {@link #LIFT_TARGET} and the arm at {@link #ARM_TARGET} with {@code KineticMechanismControl} and
     * the live {@code Kinetic.gains("Lift")} and {@code Kinetic.gains("Arm")}, whose defaults come from the plants' truth.
     *
     * <p>Threads: the physics lock {@link #lock} guards every {@link SimMotor}, plant, and the battery; {@link #handle}
     * runs on the server thread and {@link #step} on the sim thread; the runner and the controllers run outside the lock
     * (the runner locks itself, then {@link SimTuneIO} takes the physics lock). Java 8, no lambdas.
     */
    public static final class MechanismRig implements TestHandler, SimTuneIO.Resolver,
            SimTuneIO.Loads { // --- m2-sim --- (Loads: the launcher's game-piece load with --physics-flywheel)
        public static final String LIFT_LEFT = "liftLeft", LIFT_RIGHT = "liftRight", LIFT_DOWN = "liftDown",
                ARM = "arm", WRIST = "wrist", LAUNCHER = "launcher";
        /** Catalog motors (the built-in fallback stands in for any the catalog lacks). */
        static final String LIFT_MOTOR = "gobilda-5203-312", ARM_MOTOR = "gobilda-5203-117",
                LAUNCHER_MOTOR = "gobilda-5203-6000";
        /** --hubs default of this profile: the arm and launcher are on "Expansion Hub 3". */
        static final int HUBS = 3;
        /** Index of a plant-backed motor's current (A) in its {@link KineticSim#motors} entry. */
        static final int AMPS = 3;
        /**
         * The lift's truth: moving mass, spool radius, travel (m), slide friction, and where the limit switch closes. The
         * slide and gearbox friction together just beat gravity, so the lift holds where it stops in BRAKE (as many
         * spool lifts do) and the Check step's nudges read their direction after settling.
         */
        static final double LIFT_MASS_KG = 2.0, SPOOL_RADIUS_M = 0.019, LIFT_TRAVEL_M = 0.70, LIFT_DRY_N = 15,
                LIFT_VISCOUS_NS_PER_M = 4, SWITCH_M = 0.006;
        /** The arm's truth: mass, pivot to center of mass, chain, stops (degrees from horizontal-forward), friction. */
        static final double ARM_MASS_KG = 1.2, ARM_COM_M = 0.18, ARM_CHAIN = 2, ARM_REST_DEG = -45, ARM_TOP_DEG = 80,
                ARM_DRY_NM = 0.1, ARM_VISCOUS = 0.02;
        /** The launcher's truth, and the default plant of any other motor (a roller). */
        static final double LAUNCHER_INERTIA = 2.5e-4, LAUNCHER_VISCOUS = 1e-5, ROLLER_INERTIA = 2e-4,
                ROLLER_VISCOUS = 1e-4;
        /** Current (A) the hubs and sensors draw besides the motors. */
        static final double OTHER_LOAD_A = 0.5;
        /** The dragging hand: natural frequency (rad/s), and the most it pushes (N on the lift, N·m on the arm). */
        static final double HAND_WN = 100, LIFT_HAND_N = 80, ARM_HAND_NM = 15;
        /** The team TeleOp's targets: the lift in inches above the bottom, the arm in degrees above its rest. */
        public static final String LIFT_TARGET = "Lift/Target in", ARM_TARGET = "Arm/Target deg";
        static final double LIFT_MAX_IN = 26, ARM_MAX_DEG = 90;
        static final double IN = 0.0254;
        // --- m2-turret ---
        /** The turret's motor (plan item 10 S33): a catalog motor through {@link #TURRET_GEAR}. */
        public static final String TURRET = "turret";
        static final String TURRET_MOTOR = "gobilda-5203-312";
        /**
         * The turret's truth: a ring-gear reduction, the inertia of the turntable and what rides on it (kg·m²), and
         * its friction (N·m, N·m·s/rad). It sits on a slip ring, so it has no stops and turns freely past one turn.
         */
        static final double TURRET_GEAR = 4, TURRET_INERTIA = 0.03, TURRET_DRY_NM = 0.3, TURRET_VISCOUS = 0.05;
        /** The most the dragging hand pushes on the turret (N·m). */
        static final double TURRET_HAND_NM = 10;
        /** The team TeleOp's turret target, in degrees from facing forward (any angle; it takes the shortest way). */
        public static final String TURRET_TARGET = "Turret/Target deg";
        static final double TURRET_PERIOD_DEG = 360;
        // --- end m2-turret ---

        /** The physics lock: every SimMotor, plant, and the battery. */
        final Object lock = new Object();
        public final SimFaults faults = new SimFaults();
        public final BatteryModel battery = new BatteryModel();
        final MotorModel.Catalog catalog;
        public final SimMotor liftLeft, liftRight, arm, launcher;
        public final HandLift lift;
        public final HandArm armPlant;
        public final SimpleMotorPlant launcherPlant;
        public final SimTuneIO.Devices devices;
        private final SimMotor[] dedicated;
        /** Every port by name: the dedicated ones, then default plants made on demand. */
        private final Map<String, SimMotor> ports = new LinkedHashMap<String, SimMotor>();
        private final List<SimpleMotorPlant> plants = new ArrayList<SimpleMotorPlant>();
        private SimpleMotorPlant[] plantArray = new SimpleMotorPlant[0];
        /** The other configured devices by name (type), for default plants and plain refusals. */
        private final Map<String, String> otherDevices = new HashMap<String, String>();
        private final SimTuneIO.Switch liftSwitch;
        private long nanos;
        private volatile KineticTestRunner runner;
        private volatile Sink sink;
        /** The runner's last prompt, for the Driver Station line (solo-c3). */
        final SimSoloPads.Prompt soloPrompt = new SimSoloPads.Prompt(); // --- solo-c3 ---
        private volatile HubReader hubs;
        private volatile Map<String, Object> startedParams;
        /** The wrist servo's position (0 to 1). */
        volatile double wristPosition = 0.5;
        /** The robot's TeleOp controllers (sim thread only). */
        final KineticMechanismControl liftCtl, armCtl;
        private final double liftTicksPerIn, armTicksPerDeg;
        private final double[] sense = new double[5];
        // --- m2-turret ---
        /** The turret's port, plant, and TeleOp controller (all null in a rig built without the turret). */
        public final SimMotor turret;
        public final HandTurret turretPlant;
        final KineticMechanismControl turretCtl;
        private final double turretTicksPerDeg;
        /** The turret's position and velocity in ticks (sim thread only). */
        private final double[] turretSense = new double[2];
        // --- end m2-turret ---
        // --- m3-wrist ---
        /**
         * The wrist demo (MECHANISM-TOOLS-SPEC §1.6, item 11 S46): with the {@link #WRIST_ON_ARM} toggle on, the
         * {@link #WRIST} servo rides on the arm, and the profile publishes its absolute angle ({@link #WRIST_ANGLE}: the
         * arm's angle plus the servo's, from horizontal-forward) and the arm's angle ({@link #WRIST_PARENT}: the gravity
         * offset a wrist's code passes to {@code KineticGains.gravityAngleOffset}, in degrees). Off by default: neither
         * topic is published, and the servo holds 0.5 as before.
         */
        public static final String WRIST_ON_ARM = "Sim/Wrist on arm", WRIST_ANGLE = "Sim/Wrist/Angle deg",
                WRIST_PARENT = "Sim/Wrist/Arm deg";
        /** Degrees the wrist servo turns over its whole range (0 to 1); at 0.5 it is in line with the arm. */
        static final double WRIST_RANGE_DEG = 180;
        /** True once {@link #setUpTopics()} registered the toggle (a rig without topics never reads it). */
        private volatile boolean wristTopics;
        // --- end m3-wrist ---

        /**
         * A rig with motors from {@code catalog} (null: the built-in fallback) on a robot whose other configured devices
         * are {@code others} (the demo's: its motors get default plants on demand).
         */
        public MechanismRig(MotorModel.Catalog catalog, List<DeviceInfo> others) {
            this(catalog, others, false);
        }

        // --- m2-sim ---
        /**
         * The same, and with {@code physicsFlywheel} (--physics-flywheel) the launcher carries a {@link FlywheelLoad}, so
         * BURST's feeder motor puts game pieces into it ({@link SimTuneIO.Loads}) and the speed dips.
         */
        public MechanismRig(MotorModel.Catalog catalog, List<DeviceInfo> others, boolean physicsFlywheel) {
            this(catalog, others, physicsFlywheel, false); // --- m2-turret --- (no turret)
        }
        // --- end m2-sim ---

        // --- m2-turret ---
        /**
         * The same, and with {@code withTurret} a {@link #TURRET} motor on a slip-ring turret ({@link HandTurret}),
         * held by the robot's TeleOp with {@code KineticMechanismControl.continuous} and draggable with simDrag.
         * {@code --profile mechanisms} builds the rig with the turret; the shorter constructors build it without one, so
         * the topics and devices they pin stay as they are.
         */
        public MechanismRig(MotorModel.Catalog catalog, List<DeviceInfo> others, boolean physicsFlywheel,
                boolean withTurret) {
        // --- end m2-turret ---
            this.catalog = catalog == null ? MotorModel.Catalog.builtInOnly() : catalog;
            if (others != null) for (DeviceInfo d : others) otherDevices.put(d.name, d.type);
            liftLeft = new SimMotor(LIFT_LEFT, this.catalog.get(LIFT_MOTOR));
            liftRight = new SimMotor(LIFT_RIGHT, this.catalog.get(LIFT_MOTOR));
            arm = new SimMotor(ARM, this.catalog.get(ARM_MOTOR).withGearing(ARM_CHAIN));
            launcher = new SimMotor(LAUNCHER, this.catalog.get(LAUNCHER_MOTOR));
            // --- m2-turret ---
            turret = withTurret ? new SimMotor(TURRET, this.catalog.get(TURRET_MOTOR).withGearing(TURRET_GEAR)) : null;
            dedicated = turret == null ? new SimMotor[]{liftLeft, liftRight, arm, launcher}
                    : new SimMotor[]{liftLeft, liftRight, arm, launcher, turret};
            // --- end m2-turret ---
            lift = new HandLift(liftLeft, liftRight);
            lift.mount(1, -1);
            lift.friction(LIFT_DRY_N, LIFT_VISCOUS_NS_PER_M);
            lift.faults(faults);
            lift.hand.tune(lift.inertia(), LIFT_HAND_N * SPOOL_RADIUS_M);
            armPlant = new HandArm(arm);
            armPlant.coulomb(ARM_DRY_NM);
            armPlant.viscous(ARM_VISCOUS);
            armPlant.faults(faults);
            armPlant.hand.tune(armPlant.inertia(), ARM_HAND_NM);
            // --- m2-sim --- (--physics-flywheel: the launcher with a game-piece load)
            launcherPlant = (physicsFlywheel ? new FlywheelLoad.Plant(LAUNCHER_INERTIA, new FlywheelLoad(), launcher)
                    : new SimpleMotorPlant(LAUNCHER_INERTIA, launcher)).viscous(LAUNCHER_VISCOUS).faults(faults);
            // --- end m2-sim ---
            for (SimMotor m : dedicated) ports.put(m.name(), m);
            addPlant(lift);
            addPlant(armPlant);
            addPlant(launcherPlant);
            // --- m2-turret ---
            if (turret != null) {
                turretPlant = new HandTurret(turret);
                turretPlant.coulomb(TURRET_DRY_NM);
                turretPlant.viscous(TURRET_VISCOUS);
                turretPlant.faults(faults);
                turretPlant.hand.tune(turretPlant.inertia(), TURRET_HAND_NM);
                addPlant(turretPlant);
                turretTicksPerDeg = turretPlant.countsPerUnit(0) * Math.PI / 180;
                turretCtl = new KineticMechanismControl("Turret", KineticMechanismControl.Type.TURRET).units("deg")
                        .ticksPerUnit(turretTicksPerDeg).continuous(TURRET_PERIOD_DEG).maxPower(0.8).tolerance(2)
                        .profile(300, 900);
            } else {
                turretPlant = null;
                turretTicksPerDeg = Double.NaN;
                turretCtl = null;
            }
            // --- end m2-turret ---
            liftSwitch = new SimTuneIO.Switch() {
                @Override
                public boolean pressed() {
                    return lift.heightM() <= lift.lowerStop() * SPOOL_RADIUS_M + SWITCH_M;
                }
            };
            devices = new SimTuneIO.Devices(lock, this, battery, faults, new SimTuneIO.Clock() {
                @Override
                public long nanoTime() {
                    return simNanos();
                }
            });
            liftTicksPerIn = lift.countsPerUnit(0) * IN / SPOOL_RADIUS_M; // counts per spool radian, to per inch
            armTicksPerDeg = armPlant.countsPerUnit(0) * Math.PI / 180;
            liftCtl = new KineticMechanismControl("Lift", KineticMechanismControl.Type.LIFT).units("in")
                    .ticksPerUnit(liftTicksPerIn).softLimits(0, LIFT_MAX_IN).maxPower(0.9).tolerance(0.5)
                    .profile(15, 50);
            armCtl = new KineticMechanismControl("Arm", KineticMechanismControl.Type.ARM).units("deg")
                    .ticksPerUnit(armTicksPerDeg).softLimits(0, ARM_TOP_DEG - ARM_REST_DEG - 5).maxPower(0.8)
                    .tolerance(2).profile(120, 300);
            newRunner(null);
        }

        private void addPlant(SimpleMotorPlant p) {
            plants.add(p);
            plantArray = plants.toArray(new SimpleMotorPlant[0]);
        }

        /** The simulated time of the mechanism physics (ns): the clock every mechanism test reads. */
        long simNanos() {
            synchronized (lock) {
                return nanos;
            }
        }

        /** Ticks per inch of lift travel on liftLeft's encoder (correct wiring). */
        public double liftTicksPerIn() {
            return liftTicksPerIn;
        }

        // --- m2-turret ---
        /** True when the rig has the turret ({@code --profile mechanisms}). */
        public boolean hasTurret() {
            return turret != null;
        }

        /** Ticks per degree of turret rotation on the turret motor's encoder (NaN without the turret). */
        public double turretTicksPerDeg() {
            return turretTicksPerDeg;
        }

        /** The turret's configured motor (empty without the turret), added to the profile's devices. */
        List<DeviceInfo> turretDevices() {
            List<DeviceInfo> l = new ArrayList<DeviceInfo>();
            if (turret != null) {
                l.add(new DeviceInfo(TURRET, "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx",
                        "Expansion Hub 3, port 2", 2));
            }
            return l;
        }

        static double turretTarget() {
            return Kinetic.number(TURRET_TARGET, 0, 0, TURRET_PERIOD_DEG, 5);
        }
        // --- end m2-turret ---

        /** True for the profile's own motors (liftLeft, liftRight, arm, launcher, and the turret when it has one). */
        boolean isMechanismMotor(String name) {
            for (SimMotor m : dedicated) if (m.name().equals(name)) return true;
            return false;
        }

        /**
         * True when a plant drives {@code name} this step: the profile's own motors, and while {@code tuning} the demo
         * motors a test borrowed (their default plants).
         */
        boolean plantDriven(String name, boolean tuning) {
            if (isMechanismMotor(name)) return true;
            if (!tuning) return false;
            synchronized (lock) {
                return ports.containsKey(name);
            }
        }

        /** The profile's devices, each with a hub and port (the demo's are {@link KineticSim#configuredDevices()}). */
        static List<DeviceInfo> configuredDevices() {
            String motor = "com.qualcomm.robotcore.hardware.DcMotorImplEx";
            List<DeviceInfo> l = new ArrayList<DeviceInfo>();
            l.add(new DeviceInfo(LIFT_LEFT, "DcMotor", motor, "Expansion Hub 2, port 2", 2));
            l.add(new DeviceInfo(LIFT_RIGHT, "DcMotor", motor, "Expansion Hub 2, port 3", 3));
            l.add(new DeviceInfo(ARM, "DcMotor", motor, "Expansion Hub 3, port 0", 0));
            l.add(new DeviceInfo(LAUNCHER, "DcMotor", motor, "Expansion Hub 3, port 1", 1));
            l.add(new DeviceInfo(WRIST, "Servo", "com.qualcomm.robotcore.hardware.ServoImplEx", "Control Hub, servo port 3",
                    3));
            l.add(new DeviceInfo(LIFT_DOWN, "DigitalChannel", "com.qualcomm.robotcore.hardware.DigitalChannelImpl",
                    "Control Hub, digital port 0", 0));
            return l;
        }

        /** Adds the plant-backed motors ({power, position, velocity, amps}) and the wrist servo ({position}). */
        void addDevices(Map<String, double[]> motors, Map<String, double[]> servos) {
            for (SimMotor m : dedicated) motors.put(m.name(), new double[AMPS + 1]);
            servos.put(WRIST, new double[]{wristPosition});
        }

        /** The TeleOp's live gains and targets (new topic names only; "Arm/Target deg" is the demo's own number). */
        void setUpTopics() {
            double inPerRad = SPOOL_RADIUS_M / IN;
            double liftKv = liftLeft.motor().gearing / liftLeft.motor().kvRadPerSecPerVolt / inPerRad;
            KineticGains lg = new KineticGains().gravity(KineticGains.Gravity.STATIC).pid(2.0, 0, 0.05)
                    .feedforward(round3(lift.staticFrictionVolts() / 2), round3(liftKv),
                            round3(lift.voltsForTorque(lift.inertia()) / inPerRad), round3(lift.gravityHoldVolts()));
            liftCtl.useGains(Kinetic.gains("Lift", lg));
            double degPerRad = 180 / Math.PI;
            double armKv = arm.motor().gearing / arm.motor().kvRadPerSecPerVolt / degPerRad;
            KineticGains ag = new KineticGains().gravity(KineticGains.Gravity.COSINE)
                    .cosineZero(-ARM_REST_DEG, degPerRad).pid(0.3, 0, 0.006)
                    .feedforward(round3(armPlant.staticFrictionVolts() / 2), round3(armKv),
                            round3(armPlant.voltsForTorque(armPlant.inertia()) / degPerRad),
                            round3(armPlant.gravityHoldVolts()));
            armCtl.useGains(Kinetic.gains("Arm", ag));
            liftTarget();
            armTarget();
            // --- m2-turret --- (no gravity; feedforward from the plant's truth, like the lift and arm)
            if (turretCtl != null) {
                double turretKv = turret.motor().gearing / turret.motor().kvRadPerSecPerVolt / degPerRad;
                KineticGains tg = new KineticGains().gravity(KineticGains.Gravity.NONE).pid(0.5, 0, 0.01)
                        .feedforward(round3(turretPlant.staticFrictionVolts() / 2), round3(turretKv),
                                round3(turretPlant.voltsForTorque(turretPlant.inertia()) / degPerRad), 0);
                turretCtl.useGains(Kinetic.gains("Turret", tg));
                turretTarget();
            }
            // --- end m2-turret ---
            // --- m3-wrist --- (off by default, so the profile publishes what it did before)
            Kinetic.toggle(WRIST_ON_ARM, false);
            wristTopics = true;
            // --- end m3-wrist ---
        }

        static double liftTarget() {
            return Kinetic.number(LIFT_TARGET, 0, 0, LIFT_MAX_IN, 0.5);
        }

        static double armTarget() {
            return Kinetic.number(ARM_TARGET, 0, 0, ARM_MAX_DEG, 1);
        }

        /** The battery's terminal volts (the robot's battery in this profile). */
        public double batteryVolts() {
            synchronized (lock) {
                return battery.volts();
            }
        }

        /** True while the {@code brownout} simulator fault is on. */
        public boolean brownout() {
            return faults.isOn(SimFaults.BROWNOUT);
        }

        // ---- the robot code

        /**
         * The robot code's {@code init()} (every OpMode INIT except "Kinetic Mechanism Tuning"): every mechanism motor to
         * RUN_WITHOUT_ENCODER and power 0, the directions the mounting needs (liftRight REVERSE), BRAKE (the launcher
         * FLOAT), and the controllers reset.
         */
        public void teamInit() {
            synchronized (lock) {
                for (SimMotor m : dedicated) {
                    try {
                        m.setMode(SimMotor.RunMode.RUN_WITHOUT_ENCODER);
                        m.setPower(0);
                        m.setDirection(m == liftRight ? SimMotor.Direction.REVERSE : SimMotor.Direction.FORWARD);
                        m.setZeroPowerBehavior(m == launcher ? SimMotor.ZeroPowerBehavior.FLOAT
                                : SimMotor.ZeroPowerBehavior.BRAKE);
                    } catch (RuntimeException ignored) {
                        // a refused setting keeps its value
                    }
                }
            }
            liftCtl.stop();
            armCtl.stop();
            if (turretCtl != null) turretCtl.stop(); // --- m2-turret ---
        }

        /** An OpMode stopped: every mechanism motor to power 0 (the SDK stops the motors when an OpMode ends). */
        public void opModeStopped() {
            synchronized (lock) {
                for (SimMotor m : ports.values()) setPower(m, 0);
            }
        }

        private static void setPower(SimMotor m, double p) {
            try {
                m.setPower(p);
            } catch (RuntimeException e) {
                // RUN_USING_ENCODER or RUN_TO_POSITION: the simulator does not drive it, so it stays stopped
            }
        }

        /**
         * One sim step of {@code dt} seconds. The motors are driven by {@code testerPowers} (the Device Tester's
         * {@link KineticSim#motors}, when it runs), the robot's TeleOp ({@code teleOp}: lift and arm to their targets),
         * the runner ({@code tuning}), or nobody (power 0); the demo motors a test borrowed stop when tuning ends. Then
         * every plant advances with {@code otherA} amps of other load, and the runner steps while {@code tuning}. Never
         * throws.
         */
        public void step(double dt, Map<String, double[]> testerPowers, boolean teleOp, boolean tuning,
                double liftTarget, double armTarget, double otherA) {
            step(dt, testerPowers, teleOp, tuning, liftTarget, armTarget, Double.NaN, otherA); // --- m2-turret ---
        }

        // --- m2-turret ---
        /**
         * The same, and the robot's TeleOp also turns the turret (when the rig has one) to {@code turretTarget} degrees
         * the shortest way around (NaN keeps its last target, or leaves it unpowered before the first).
         */
        public void step(double dt, Map<String, double[]> testerPowers, boolean teleOp, boolean tuning,
                double liftTarget, double armTarget, double turretTarget, double otherA) {
        // --- end m2-turret ---
            try {
                double liftPower = 0, armPower = 0;
                double turretPower = 0; // --- m2-turret ---
                if (teleOp) {
                    boolean down;
                    synchronized (lock) {
                        sense[0] = liftLeft.getCurrentPosition();
                        sense[1] = liftLeft.getVelocity();
                        sense[2] = arm.getCurrentPosition();
                        sense[3] = arm.getVelocity();
                        sense[4] = battery.volts();
                        down = liftSwitch.pressed();
                        // --- m2-turret ---
                        if (turret != null) {
                            turretSense[0] = turret.getCurrentPosition();
                            turretSense[1] = turret.getVelocity();
                        }
                        // --- end m2-turret ---
                    }
                    // outside the lock: the controllers publish their topics
                    liftPower = liftCtl.limitReverse(down).goTo(liftTarget).update(sense[0], sense[1], sense[4], dt);
                    armPower = armCtl.goTo(armTarget).update(sense[2], sense[3], sense[4], dt);
                    // --- m2-turret ---
                    if (turretCtl != null) {
                        turretPower = turretCtl.goTo(turretTarget).update(turretSense[0], turretSense[1], sense[4], dt);
                    }
                    // --- end m2-turret ---
                }
                synchronized (lock) {
                    if (testerPowers != null) {
                        for (SimMotor m : dedicated) {
                            double[] v = testerPowers.get(m.name());
                            setPower(m, v == null ? 0 : v[0]);
                        }
                    } else if (teleOp) {
                        setPower(liftLeft, liftPower);
                        setPower(liftRight, liftPower);
                        setPower(arm, armPower);
                        setPower(launcher, 0);
                        if (turret != null) setPower(turret, turretPower); // --- m2-turret ---
                    } else if (!tuning) {
                        for (SimMotor m : dedicated) setPower(m, 0);
                    }
                    if (!tuning) {
                        for (SimMotor m : ports.values()) if (!isMechanismMotor(m.name())) setPower(m, 0);
                    }
                    SimpleMotorPlant.advanceAll(dt, battery, otherA, plantArray);
                    nanos += Math.round(dt * 1e9);
                }
                KineticTestRunner r = runner;
                if (tuning && r != null) r.step();
            } catch (Throwable e) {
                // a broken step must not stop the simulator; the runner zeroes its outputs on its own errors
            }
        }

        /** True while the lift is at the bottom (the limit switch). */
        public boolean liftDown() {
            synchronized (lock) {
                return liftSwitch.pressed();
            }
        }

        /**
         * Copies the readings into the simulator's device maps: {power, position, velocity, amps} of every mechanism
         * motor, and of the demo motors a test borrowed while {@code tuning}; the wrist's position.
         */
        void writeBack(Map<String, double[]> motors, Map<String, double[]> servos, boolean tuning) {
            synchronized (lock) {
                for (SimMotor p : ports.values()) {
                    if (!tuning && !isMechanismMotor(p.name())) continue;
                    double[] m = motors.get(p.name());
                    if (m == null) continue;
                    m[0] = p.power();
                    m[1] = p.getCurrentPosition();
                    m[2] = p.getVelocity();
                    if (m.length > AMPS) m[AMPS] = p.getCurrent();
                }
            }
            double[] w = servos.get(WRIST);
            if (w != null) w[0] = wristPosition;
            // --- m3-wrist --- (the wrist demo: its absolute angle follows the arm while the toggle is on)
            if (wristTopics && Kinetic.toggle(WRIST_ON_ARM, false)) publishWrist();
            // --- end m3-wrist ---
        }

        // --- m3-wrist ---
        /** The wrist's absolute angle (degrees from horizontal-forward): the arm's angle plus the servo's from center. */
        static double wristAbsoluteDeg(double armDeg, double servoPosition) {
            return armDeg + (servoPosition - 0.5) * WRIST_RANGE_DEG;
        }

        /** Publishes the wrist demo's two angles (sim thread; only while the {@link #WRIST_ON_ARM} toggle is on). */
        void publishWrist() {
            double armDeg;
            synchronized (lock) {
                armDeg = armPlant.angleDeg();
            }
            Kinetic.put(WRIST_PARENT, armDeg);
            Kinetic.put(WRIST_ANGLE, wristAbsoluteDeg(armDeg, wristPosition));
        }
        // --- end m3-wrist ---

        // ---- SimTuneIO.Resolver (called under the physics lock)

        @Override
        public SimMotor motor(String name) {
            SimMotor m = ports.get(name);
            if (m != null) return m;
            String type = otherDevices.get(name);
            if ("DcMotor".equals(type)) {
                // any other configured motor: a default plant (a roller), made once
                m = SimMotor.fromCatalog(name, catalog, MotorModel.FALLBACK_ID);
                addPlant(new SimpleMotorPlant(ROLLER_INERTIA, m).viscous(ROLLER_VISCOUS).faults(faults));
                ports.put(name, m);
                return m;
            }
            if (LIFT_DOWN.equals(name)) {
                throw new IllegalArgumentException(name + " is a digital channel (a limit switch), not a motor.");
            }
            if (WRIST.equals(name)) throw new IllegalArgumentException(name + " is a servo, not a motor.");
            if (type != null) throw new IllegalArgumentException(name + " is a " + type + ", not a motor.");
            throw new IllegalArgumentException("No motor named " + name + " in the configuration.");
        }

        // --- m3-snap --- (plan item 11 S47: the Device Tester's settings snapshot reads a port, never makes one)
        /** The simulated motor on {@code name}'s port, or null when none was made. */
        SimMotor snapshotPort(String name) {
            synchronized (lock) {
                return ports.get(name);
            }
        }
        // --- end m3-snap ---

        @Override
        public SimTuneIO.Switch digital(String name) {
            if (LIFT_DOWN.equals(name)) return liftSwitch;
            if (ports.containsKey(name) || "DcMotor".equals(otherDevices.get(name))) {
                throw new IllegalArgumentException(name + " is a motor, not a digital channel or touch sensor.");
            }
            throw new IllegalArgumentException("No digital channel or touch sensor named " + name
                    + " in the configuration.");
        }

        // --- m2-sim ---
        /** The launcher's game-piece load with --physics-flywheel; null for every other motor, or without the flag. */
        @Override
        public FlywheelLoad flywheelLoad(SimMotor wheel) {
            return wheel == launcher && launcherPlant instanceof FlywheelLoad.Plant
                    ? ((FlywheelLoad.Plant) launcherPlant).load() : null;
        }
        // --- end m2-sim ---

        // ---- runner

        /** A fresh runner (each INIT of "Kinetic Mechanism Tuning") over {@code hubs}, attached to the current sink. */
        public KineticTestRunner newRunner(HubReader hubs) {
            this.hubs = hubs;
            KineticTestRunner old = runner;
            if (old != null) old.stopNow("The " + KineticCore.MECHANISM_TUNING_OPMODE + " OpMode started again.");
            KineticTestRunner r = KineticTestRunner.forMechanism(devices, KineticCore.MECHANISM_TUNING_OPMODE, hubs);
            r.attach(sink);
            runner = r;
            return r;
        }

        public KineticTestRunner runner() {
            return runner;
        }

        /** The Driver Station line of "Kinetic Mechanism Tuning", like the robot's OpMode. */
        String telemetryLine(boolean started) {
            KineticTestRunner r = runner;
            String test = r == null ? null : r.runningTest();
            PowerGuard.Trip fault = r == null ? null : r.fault();
            if (test != null) {
                SimTuneIO io = devices.last();
                String what = io == null ? "" : io.summary();
                return "Running " + test + (what.isEmpty() ? "" : " on " + what)
                        + ". STOP on the Driver Station or in Kinetic stops it.";
            }
            if (fault != null) return "Stopped by a fault: " + fault.message;
            return "Ready (" + (started ? "running" : "INIT") + "): start a test on Kinetic's Mechanisms page.";
        }

        /**
         * --- solo-c3 --- A motor's rated top speed (ticks/s): the mechanism shaft's free speed times its encoder counts
         * per turn; NaN when unknown.
         */
        double ratedTicksPerSecond(String motor) {
            SimMotor m = motor == null ? null : ports.get(motor);
            if (m == null || m.motor() == null) return Double.NaN;
            double gearing = m.motor().gearing > 0 ? m.motor().gearing : 1;
            double v = m.motor().freeRpm / gearing * m.countsPerRev() / 60.0;
            return v > 0 && !Double.isInfinite(v) ? v : Double.NaN;
        }

        // ---- TestHandler (delegates to the current runner)

        @Override
        public String targetKind() {
            return KIND_MECHANISM;
        }

        @Override
        public String opModeName() {
            return KineticCore.MECHANISM_TUNING_OPMODE;
        }

        @Override
        public HubReader hubReader() {
            return hubs;
        }

        @Override
        public boolean running() {
            KineticTestRunner r = runner;
            return r != null && r.running();
        }

        @Override
        public void attach(Sink s) {
            sink = soloPrompt.wrap(s); // --- solo-c3 --- (the prompt line reads what the runner sends)
            KineticTestRunner r = runner;
            if (r != null) r.attach(sink);
        }

        @Override
        public Object handle(String type, Map<String, Object> msg) throws Exception {
            KineticTestRunner r = runner;
            if (r == null) throw new IllegalStateException("The mechanism tests are not ready yet.");
            Object out = r.handle(type, msg);
            if ("testStart".equals(type) && msg != null) {
                Object p = msg.get("params");
                @SuppressWarnings("unchecked")
                Map<String, Object> params = p instanceof Map ? (Map<String, Object>) p : null;
                startedParams = params;
            }
            return out;
        }

        @Override
        public void stopNow(String reason) {
            KineticTestRunner r = runner;
            if (r != null) r.stopNow(reason);
            devices.restoreLast(); // a backstop: the test's own restore already ran unless something failed
            synchronized (lock) {
                lift.hand.release();
                armPlant.hand.release();
                if (turretPlant != null) turretPlant.hand.release(); // --- m2-turret ---
            }
        }

        // ---- simFault and simDrag

        /** The {@code simFault} (every flag) and {@code simDrag} (lift, arm, and the turret when it has one) handler. */
        public SimHandler simHandler() {
            return new SimHandler() {
                @Override
                public boolean faults() {
                    return true;
                }

                @Override
                public boolean drag() {
                    return true;
                }

                @Override
                public Object simFault(String flag, boolean on, double value) {
                    faults.set(flag, on, value);
                    return faults.snapshot();
                }

                @Override
                public Object simDrag(String group, double value, boolean done) {
                    return MechanismRig.this.drag(group, value, done);
                }
            };
        }

        /**
         * Holds the lift or arm that {@code group} names at {@code value} while the student drags it ({@code done}: let
         * go). The group is the mechanism the last started test named ({@code params.name}: the value is in its units,
         * from Zero when it has a calibration, else relative to where the drag began), or any name with "lift" or "arm"
         * in it (inches above the lift's bottom, degrees above the arm's rest), or "turret" when the rig has one (degrees
         * from facing forward, reached the shortest way around). Throws with a readable message.
         */
        public Map<String, Object> drag(String group, double value, boolean done) {
            if (group == null || group.trim().isEmpty()) throw new IllegalArgumentException("simDrag needs a group.");
            if (Double.isNaN(value) || Double.isInfinite(value)) {
                throw new IllegalArgumentException("simDrag needs a number to hold the mechanism at.");
            }
            synchronized (lock) {
                Map<String, Object> params = paramsFor(group);
                SimpleMotorPlant plant = params != null ? plantOf(params) : null;
                if (plant == null) plant = plantByName(group);
                if (plant == null) {
                    // --- m2-turret --- (the turret joins the list when the rig has one)
                    throw new IllegalArgumentException("No simulated mechanism named " + group + " to drag: the"
                            + " mechanisms profile has a lift (" + LIFT_LEFT + ", " + LIFT_RIGHT + ")"
                            + (turretPlant == null ? " and an arm (" + ARM + ")."
                            : ", an arm (" + ARM + "), and a turret (" + TURRET + ")."));
                    // --- end m2-turret ---
                }
                Hand hand = plant == lift ? lift.hand : plant == turretPlant ? turretPlant.hand // --- m2-turret ---
                        : armPlant.hand;
                if (done) {
                    hand.release();
                    return Json.obj("group", group, "held", false);
                }
                double target = params != null ? targetFromParams(plant, params, hand, value) : Double.NaN;
                if (Double.isNaN(target)) {
                    // --- m2-turret --- (the turret: the copy of the angle nearest where it points now)
                    if (plant == turretPlant) {
                        double period = 2 * Math.PI, want = Math.toRadians(value);
                        target = want - period * Math.floor((want - plant.position()) / period + 0.5);
                    } else {
                        target = plant == lift ? lift.lowerStop() + value * IN / SPOOL_RADIUS_M
                                : Math.toRadians(ARM_REST_DEG + value);
                    }
                    // --- end m2-turret ---
                }
                double lo = plant.lowerStop(), hi = plant.upperStop();
                if (!Double.isNaN(lo)) target = Math.max(lo, target);
                if (!Double.isNaN(hi)) target = Math.min(hi, target);
                hand.hold(target);
                return Json.obj("group", group, "held", true, "value", value);
            }
        }

        /** The started test's params when they name {@code group}, else null. */
        private Map<String, Object> paramsFor(String group) {
            Map<String, Object> p = startedParams;
            if (p == null) return null;
            Object n = p.get("name");
            return n instanceof String && ((String) n).trim().equalsIgnoreCase(group.trim()) ? p : null;
        }

        /** The lift, arm, or turret plant the params' motors drive, or null. */
        private SimpleMotorPlant plantOf(Map<String, Object> params) {
            List<String> names = new ArrayList<String>();
            MechanismTests.motorNames(params, names);
            for (String n : names) {
                SimMotor m = ports.get(n);
                if (m == null) continue;
                for (int i = 0; i < lift.motorCount(); i++) if (lift.motor(i) == m) return lift;
                if (armPlant.motor(0) == m) return armPlant;
                if (turretPlant != null && turretPlant.motor(0) == m) return turretPlant; // --- m2-turret ---
            }
            return null;
        }

        private SimpleMotorPlant plantByName(String group) {
            String g = group.toLowerCase(Locale.ROOT);
            if (g.contains("lift") || g.contains("elevator") || g.contains("slide")) return lift;
            if (g.contains("arm")) return armPlant;
            if (turretPlant != null && g.contains("turret")) return turretPlant; // --- m2-turret ---
            return null;
        }

        /**
         * The plant position for {@code value} in the params' units, through the encoder motor's ticks (Zero and the
         * encoder sign from the calibration, else relative to where this drag began), or NaN when the params give no
         * ticks per unit.
         */
        private double targetFromParams(SimpleMotorPlant plant, Map<String, Object> params, Hand hand, double value) {
            MechanismTests.Channels ch;
            try {
                ch = MechanismTests.channels(params);
            } catch (RuntimeException e) {
                return Double.NaN;
            }
            if (ch.motorCount() == 0) return Double.NaN;
            SimMotor enc = ports.get(ch.motor(ch.encoderChannel()));
            int k = -1;
            for (int i = 0; i < plant.motorCount(); i++) if (plant.motor(i) == enc) k = i;
            if (k < 0) return Double.NaN;
            Object u = params.get("units");
            String units = u instanceof String ? ((String) u).trim() : "";
            double tpu = units.isEmpty() || "ticks".equals(units) ? 1 : num(params.get("ticksPerUnit"));
            if (!(tpu > 0) || Double.isInfinite(tpu)) return Double.NaN;
            Object cal = params.get("calibration");
            Map<?, ?> c = cal instanceof Map ? (Map<?, ?>) cal : Collections.emptyMap();
            double zero = num(c.get("zeroTicks")), top = num(c.get("topTicks")), es = num(c.get("encoderSign"));
            double sign = !Double.isNaN(es) && es != 0 ? Math.signum(es)
                    : !Double.isNaN(zero) && !Double.isNaN(top) && top < zero ? -1 : 1;
            double rawNow = enc.getCurrentPosition();
            double perNative = plant.countsPerUnit(k) * plant.mount(k) * enc.directionSign();
            if (perNative == 0) return Double.NaN;
            double rawTarget;
            if (!Double.isNaN(zero)) {
                rawTarget = zero + sign * value * tpu;
            } else {
                if (!hand.holding()) hand.anchor(rawNow, value);
                rawTarget = hand.anchorRaw + sign * (value - hand.anchorValue) * tpu;
            }
            return plant.position() + (rawTarget - rawNow) / perNative;
        }

        private static double num(Object o) {
            return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
        }
    }

    /**
     * A hand on a simulated mechanism (simDrag): while it holds, it carries the load and pulls the mechanism to its
     * target with a stiff, well-damped spring (natural frequency {@link MechanismRig#HAND_WN}), never harder than its
     * limit, so the motors (braked or floating) still resist as they would a person's hand.
     */
    static final class Hand {
        double target = Double.NaN, k, d, max;
        double anchorRaw, anchorValue;

        /** Spring and damping for a mechanism of {@code inertia} (native units), at most {@code maxTorque}. */
        void tune(double inertia, double maxTorque) {
            double wn = MechanismRig.HAND_WN;
            k = inertia * wn * wn;
            d = 2 * inertia * wn;
            max = maxTorque;
        }

        boolean holding() {
            return !Double.isNaN(target);
        }

        void hold(double t) {
            target = t;
        }

        void anchor(double raw, double value) {
            anchorRaw = raw;
            anchorValue = value;
        }

        void release() {
            target = Double.NaN;
        }

        /** The external torque: {@code load} when not holding, else the hand's pull (it carries the load). */
        double torque(double load, double position, double velocity) {
            if (Double.isNaN(target)) return load;
            return clamp(k * (target - position) - d * velocity, -max, max);
        }
    }

    /** The mechanisms profile's lift, with a {@link Hand} for simDrag. */
    public static final class HandLift extends ElevatorPlant {
        final Hand hand = new Hand();

        HandLift(SimMotor... motors) {
            super(MechanismRig.LIFT_MASS_KG, MechanismRig.SPOOL_RADIUS_M, 0, MechanismRig.LIFT_TRAVEL_M, motors);
        }

        @Override
        protected double externalTorque(double position, double velocity) {
            return hand.torque(super.externalTorque(position, velocity), position, velocity);
        }

        // --- p2-envsim --- (plan item 10 S56: --fault envelope, PRACTICE-MATCH-SPEC §4.14)
        /** The one name --fault knows: the lift's upper hard stop moves past the 29 in expansion height. */
        public static final String FAULT_ENVELOPE = "envelope";
        /** The lift's upper hard stop with --fault envelope, in inches above the bottom (normally LIFT_TRAVEL_M). */
        public static final double ENVELOPE_FAULT_TOP_IN = 32;
        /** True after --fault envelope (main() reads its arguments before it builds the rig). */
        static volatile boolean envelopeFault;

        /**
         * Reads one --fault NAME: {@link #FAULT_ENVELOPE} turns {@link #envelopeFault} on and returns true; any other name
         * prints one line and is ignored (returns false).
         */
        static boolean readFault(String name) {
            String n = name == null ? "" : name.trim();
            if (FAULT_ENVELOPE.equalsIgnoreCase(n)) {
                envelopeFault = true;
                return true;
            }
            System.err.println("Unknown --fault \"" + n + "\" (the simulator knows " + FAULT_ENVELOPE + "), so it is"
                    + " ignored.");
            return false;
        }

        /** Moves the upper hard stop to {@link #ENVELOPE_FAULT_TOP_IN} inches above the bottom (the lower one stays). */
        public HandLift breakEnvelope() {
            limits(lowerStop(), ENVELOPE_FAULT_TOP_IN * MechanismRig.IN / MechanismRig.SPOOL_RADIUS_M);
            return this;
        }

        /** The upper hard stop in inches above the bottom. */
        public double upperStopIn() {
            return upperStop() * MechanismRig.SPOOL_RADIUS_M / MechanismRig.IN;
        }

        /**
         * main()'s step after the rig is built: with --fault envelope, breaks the envelope of {@code rig}'s lift and
         * says so in one line; with no rig (a profile other than mechanisms), says the fault needs that profile. Returns
         * true when the stop moved.
         */
        static boolean applyFault(MechanismRig rig) {
            if (!envelopeFault) return false;
            if (rig == null) {
                System.err.println("--fault envelope needs --profile mechanisms (the demo lift is in that profile), so it"
                        + " is ignored.");
                return false;
            }
            synchronized (rig.lock) {
                rig.lift.breakEnvelope();
            }
            System.out.println("Fault envelope: the lift's upper hard stop is " + fmt0(rig.lift.upperStopIn())
                    + " in above the bottom (normally " + fmt0(MechanismRig.LIFT_TRAVEL_M / MechanismRig.IN)
                    + " in), so the lift can reach past the 29 in expansion height.");
            return true;
        }
        // --- end p2-envsim ---
    }

    /** The mechanisms profile's arm, with a {@link Hand} for simDrag. */
    public static final class HandArm extends ArmPlant {
        final Hand hand = new Hand();

        HandArm(SimMotor motor) {
            super(MechanismRig.ARM_MASS_KG, MechanismRig.ARM_COM_M, Math.toRadians(MechanismRig.ARM_REST_DEG),
                    Math.toRadians(MechanismRig.ARM_TOP_DEG), Math.toRadians(MechanismRig.ARM_REST_DEG), motor);
        }

        @Override
        protected double externalTorque(double position, double velocity) {
            return hand.torque(super.externalTorque(position, velocity), position, velocity);
        }
    }

    // --- m2-turret ---
    /**
     * The mechanisms profile's turret (plan item 10 S33), with a {@link Hand} for simDrag: a {@link SimpleMotorPlant}
     * on a slip ring (no stops, no gravity), position in radians of the turntable from facing forward.
     */
    public static final class HandTurret extends SimpleMotorPlant {
        final Hand hand = new Hand();

        HandTurret(SimMotor motor) {
            super(MechanismRig.TURRET_INERTIA, motor);
        }

        /** The turret's angle in degrees from facing forward (counting past one turn). */
        public double angleDeg() {
            return Math.toDegrees(position());
        }

        @Override
        protected double externalTorque(double position, double velocity) {
            return hand.torque(super.externalTorque(position, velocity), position, velocity);
        }
    }
    // --- end m2-turret ---

    // ------------------------------------------------------------------------------------------------ math

    static double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a < -Math.PI) a += 2 * Math.PI;
        return a;
    }

    static double round2(double v) {
        return Math.round(v * 100) / 100.0;
    }

    static double round3(double v) {
        return Math.round(v * 1000) / 1000.0;
    }

    static String fmt0(double v) {
        return String.format(Locale.US, "%.0f", v);
    }

    // --- solo-c3 ---
    // The robot library's solo rules in the simulator (SOLO-TESTING-SPEC §5 Phase C). The tests read gamepads through
    // GamepadFeedback's platform: here the gamepads a Kinetic virtual gamepad injects (never the demo pad), with every
    // cue kept as a topic. The mechanism tests' stall rule needs each motor's top speed, which a robot reads from its
    // configuration's motor type (KineticMechanismTuning); here from the simulated motor (free speed times counts).
    // The tuning OpModes' Driver Station lines add the output cap and, while the robot waits for a gamepad answer, its
    // prompt; the Device Tester's power stays within the output cap with the robot's reply.

    private SimSoloPads soloPads;
    private boolean soloShutdownHook;

    /** Each INIT: the gamepad platform, the rated speeds (mechanism tuning), and the shutdown hook once. */
    void soloInit() {
        if (soloPads == null) {
            soloPads = new SimSoloPads(new SimSoloPads.Pads() {
                @Override
                public GamepadState pad(int slot) {
                    return slot == 1 ? gamepad1 : slot == 2 ? gamepad2 : null;
                }
            }, new SimSoloPads.Clock() {
                @Override
                public double t() {
                    return KineticSim.this.t();
                }
            });
        }
        soloPads.register();
        if (!soloShutdownHook) {
            soloShutdownHook = true;
            try {
                Runtime.getRuntime().addShutdownHook(new Thread(new Runnable() {
                    @Override
                    public void run() {
                        soloStop();
                    }
                }, "kinetic-sim-solo-pads"));
            } catch (Throwable ignored) {
                // a JVM already shutting down
            }
        }
        final MechanismRig rig = mechRig;
        if (rig != null && KineticCore.MECHANISM_TUNING_OPMODE.equals(active)) {
            MechanismTests.ratedSpeeds(new MechanismTests.RatedSpeeds() {
                @Override
                public double ratedTicksPerSecond(String motor) {
                    return rig.ratedTicksPerSecond(motor);
                }
            });
        } else {
            MechanismTests.ratedSpeeds(null);
        }
    }

    /** OpMode stop and simulator shutdown: the platform and the rated speeds go. */
    void soloStop() {
        SimSoloPads p = soloPads;
        if (p != null) p.unregister();
        MechanismTests.ratedSpeeds(null);
    }

    /** The output cap line (not in competition mode, as the robot's OpModes) and the robot's prompt while it waits. */
    void soloLines(List<String[]> items, SimSoloPads.Prompt prompt) {
        if (core.off()) return;
        items.add(new String[]{null, com.kinetic.tuning.TuneLimits.outputCapLine()});
        String line = prompt == null ? null : prompt.line();
        if (line != null) items.add(new String[]{null, "Gamepad: " + line});
    }

    /** A Device Tester power within the output cap (TuneLimits.clampPower, as KineticDeviceTester). */
    static double soloTesterPower(double value) {
        return com.kinetic.tuning.TuneLimits.clampPower(value, 1.0);
    }
    // --- end solo-c3 ---

    /** One option line of --help: the option, padded to a column, then what it does. */
    private static void usage(String option, String text) {
        System.out.println(String.format(Locale.US, "  %-18s %s", option, text));
    }
}
