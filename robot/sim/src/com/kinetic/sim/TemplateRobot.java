// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticDrive;
import com.kinetic.KineticOdometry;
import com.kinetic.KineticVision;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticAutoPlan;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticFrames;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.auto.KineticProject;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.GamepadState;
import com.kinetic.core.HwSetHandler;
import com.kinetic.core.KineticCore;
import com.kinetic.core.OpModeInfo;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.MotorModel;

import java.io.File;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeSet;

/**
 * {@code --profile template}: the Kinetic starter template's robot in the simulator. A
 * generic mecanum drive on the drive profile's plant ({@link DriveRig}: {@link DrivePlant} behind
 * {@link SimDriveIO}) with no game mechanisms, so the app sees what a freshly made template project sends:
 * <ul>
 *   <li>Topics under the template's own names: the drive's {@code Drive/*} ({@code Kinetic.drive("Drive")}: wheel
 *   powers and velocities, chassis speeds, and the TeleOp command), the localizer's {@code Field/Robot},
 *   {@code Robot/Velocity}, and {@code Robot/HeadingDeg} ({@code Kinetic.odometry("Robot")}), the camera's
 *   {@code Vision/*} and {@code Field/Vision} ({@code Kinetic.vision("Vision")}, FTC frame), and the loop time from
 *   {@code Kinetic.loop()} once per OpMode loop.</li>
 *   <li>Tunables from the template's own {@code RobotConstants}: the run-sim scripts compile the
 *   fixture copy {@code app/tests/fixtures/template/RobotConstants.java} against {@code robot/sdkstubs} for this
 *   profile, and it is read by name, so the simulator also builds without it. The simulated robot has a camera, so
 *   {@code Vision.ENABLED} starts true here.</li>
 *   <li>The template's OpModes: "TeleOp" (field-centric or robot-centric driving with the template's speed caps and
 *   buttons), "Auto" (the template's Auto Builder autos, installed like the demo's examples by {@link SimAuto} and run
 *   by {@link KineticAuto} on the plant through the project's mecanum math; named commands log and finish at once),
 *   and "Vision check" (nothing moves; the camera's lines, with {@link FakeCamera} as the stream), plus
 *   "Kinetic Drive Tuning" exactly as in {@code --profile drive} and "Kinetic Device Tester" (the simulator's tester
 *   on the four drive motors, which move the plant).</li>
 *   <li>The resolved hardware selection, as the template's {@code SetupTopics}
 *   publishes it at INIT of its own OpModes: {@code Setup/<target id>} for the four selectors (the resolved id, never
 *   {@code auto}: {@code auto} resolves against this robot's configured devices) and the seven ticks fields where 0
 *   means derive (a typed non-zero value, else the value derived from the motor catalog or the SDK's pod
 *   resolution).</li>
 *   <li>The template's INIT check on this robot's configured devices: a drive motor, localizer
 *   device, encoder port, or hub IMU that the selection needs and the configuration lacks stops INIT, with the
 *   template's error logged under "Setup" ({@link #initError()}).</li>
 *   <li>A generic low tag set ({@link #lowTags()}) beside the demo tags, so the template's level camera sees a tag
 *   from the start pose; --tag-layout's tags replace both.</li>
 * </ul>
 * Everything here runs on the simulator thread ({@link KineticSim#step}). Java 8.
 */
final class TemplateRobot {
    /** The template's constants class, compiled in by the run-sim scripts for this profile. */
    static final String CONSTANTS_CLASS = "org.firstinspires.ftc.teamcode.RobotConstants";
    /** The template's OpModes (their {@code @TeleOp} and {@code @Autonomous} names). */
    static final String TELEOP = "TeleOp", AUTO = "Auto", VISION_CHECK = "Vision check";
    /** The template's topic groups: the drive, the localizer's odometry, and the camera. */
    static final String DRIVE = "Drive", ODOMETRY = "Robot", VISION = "Vision";
    /** The template's drive motor names ({@code RobotConstants.Hardware}), in the drive's order fl, fr, bl, br. */
    static final String[] MOTORS = {"frontLeft", "frontRight", "backLeft", "backRight"};
    /** The Superstructure's named commands; the project file may list more, and every one is registered. */
    static final String[] NAMED_COMMANDS = {"intake", "score", "stow", "eject"};
    /** Where the template's Auto Builder files are kept in this repository. */
    static final String EXAMPLES = "assets" + File.separator + "template" + File.separator + "kinetic";
    /** Where the robot starts (Pedro frame, inches and radians): the template's example autos start here. */
    static final double START_X = 60, START_Y = 12, START_H = Math.PI / 2;
    /** Half the robot's 18 in footprint: the closest its center gets to a field wall. */
    static final double HALF_SIZE_IN = 9;
    /** The Vision check's pointer to the rest of the robot's checks (the template's own line). */
    static final String ROBOT_CHECK = "To check the rest of the robot, open Hardware > Robot health in the Kinetic "
            + "app, and test each device with the Device Tester.";

    // ---- the resolved selection (the template's hardware/SetupTopics.java)
    /** Every topic's name starts with this, then the target id ({@code SETUP_TOPIC_PREFIX} in templateSetup.ts). */
    static final String SETUP_PREFIX = "Setup/";
    /** The selectors the template publishes, in its order (target ids). */
    static final String DRIVE_MOTOR = "Setup.DRIVE_MOTOR", ODOMETRY_POD = "Setup.ODOMETRY_POD",
            LOCALIZER = "Localizer.TYPE", VISION_BACKEND = "Vision.BACKEND";
    static final String[] SETUP_SELECTORS = {DRIVE_MOTOR, ODOMETRY_POD, LOCALIZER, VISION_BACKEND};
    /** The seven ticks fields where 0 means derive, in the template's order ({@code DERIVED_TICKS} in the app). */
    static final String[] SETUP_TICKS = {"Drive.TICKS_PER_REV", "Localizer.PINPOINT_POD_TICKS_PER_MM",
            "Localizer.DEAD_WHEEL_TICKS_PER_IN", "Mechanisms.Lift.TICKS_PER_IN", "Mechanisms.Arm.TICKS_PER_DEG",
            "Mechanisms.Turret.TICKS_PER_DEG", "Mechanisms.Flywheel.TICKS_PER_REV"};
    /** The selector value that leaves the choice to the robot's configuration. */
    static final String SELECT_AUTO = "auto";
    /** Motor selector values that are not catalog rows: the configured SDK motor type, or typed ticks. */
    static final String MOTOR_SDK = "sdk", MOTOR_CUSTOM = "custom";
    /** {@code Localizer.TYPE} ids, in the template's detection order for {@code auto} (driveEncoders last). */
    static final String[] LOCALIZERS = {"pinpoint", "otos", "deadWheels3", "deadWheels2", "driveEncoders"};
    /** {@code Vision.BACKEND} ids. */
    static final String WEBCAM = "webcam", LIMELIGHT = "limelight";
    /** The SDK's goBILDA pods ({@code GoBildaOdometryPods}): ids, and ticks per mm as the SDK holds them (float). */
    static final String POD_4BAR = "gobilda-4bar", POD_SWINGARM = "gobilda-swingarm";
    static final float POD_4BAR_TICKS_PER_MM = 19.89436789f, POD_SWINGARM_TICKS_PER_MM = 13.26291192f;
    static final double MM_PER_IN = 25.4;
    /**
     * The mechanism motor ids the template's {@code HardwareSelection.Inputs} uses while {@code RobotConstants} has no
     * {@code Mechanisms.<Name>.MOTOR} constant (its {@code DEFAULT_<NAME>_MOTOR}): a mechanism ticks field of 0 derives
     * from these, as on the robot. A {@code MOTOR} constant, once the template has one, wins.
     */
    static final String[][] MECHANISM_MOTOR_DEFAULTS = {{"Mechanisms.Lift.MOTOR", "gobilda-5203-312"},
            {"Mechanisms.Arm.MOTOR", "gobilda-5203-117"}, {"Mechanisms.Turret.MOTOR", "gobilda-5203-117"},
            {"Mechanisms.Flywheel.MOTOR", "gobilda-5203-6000"}};
    /** The ticks fields' topic names, built once. */
    static final String[] SETUP_TICK_TOPICS = new String[SETUP_TICKS.length];
    /** The log source of the template's setup report and its INIT error ({@code SetupReport.LOG_SOURCE}). */
    static final String SETUP_LOG_SOURCE = "Setup";

    static {
        for (int i = 0; i < SETUP_TICKS.length; i++) SETUP_TICK_TOPICS[i] = SETUP_PREFIX + SETUP_TICKS[i];
    }

    // ---- the low tag set (no game or team data: a plain post of tags for the level camera)
    /** The low tags' ids: 101 to 104, clear of every FTC season's field tags so far. */
    static final int LOW_FIRST_TAG = 101;
    /** The low tags' center height and side, inches: a level camera at the template's 8 in sees them. */
    static final double LOW_TAG_Z_IN = 6, LOW_TAG_SIZE_IN = 4;
    /** Half the post's width, inches: each tag sits this far from the field's center, facing out. */
    static final double LOW_POST_HALF_IN = 2;

    final KineticSim sim;
    final DriveRig rig;
    /** The compiled RobotConstants, or null when the run-sim scripts did not compile it in. */
    final Class<?> constants;
    /** The motor catalog (--motor-catalog; the run-sim scripts pass app/shared/motorCatalog.json). */
    final MotorModel.Catalog catalog;
    /** Tests only: the Auto Builder files the "Auto" OpMode reads (null: the robot server's, under --storage). */
    AutoFiles autoFiles;

    private final Map<String, Field> fieldCache = new HashMap<String, Field>();
    private final Random visionRnd;
    private final PlantDrivetrain drivetrain = new PlantDrivetrain();
    private KineticMecanum mecanum;
    private KineticOdometry odometry;
    private KineticDrive drive;
    private KineticVision vision;
    private SimCamera camera;
    private String cameraBackend;
    private SimCamera.Obs[] obs = new SimCamera.Obs[0];
    private final Map<String, Boolean> heldBefore = new HashMap<String, Boolean>();

    // this loop's readings (sim thread)
    private final double[] est = new double[3], vel = new double[3], wheelV = new double[4], wheelP = new double[4];
    private double cmdForward, cmdLeft, cmdTurn;
    private boolean hasCommand;
    private int tagsSeen;
    private final int[] tagIds = new int[16];
    private boolean visionPose;
    private final double[] visionFtc = new double[3];
    private String placedKey, lastStatus;
    private boolean autoEnded;
    /** Steps on which a field wall stopped the robot (tests: a template auto never reaches one). */
    int wallStops;
    /** The ticks fields' derived values at the last INIT ({@code NaN}: none), and what each topic last sent. */
    private final double[] setupDerived = new double[SETUP_TICKS.length], setupSent = new double[SETUP_TICKS.length];
    /** True while a template OpMode that built the robot (TeleOp, Auto, or Vision check) is in INIT or running. */
    private boolean setupLive;
    private SimCamera.Tag[] tagsRed, tagsBlue, tagsAll;
    /** The devices INIT validation and {@code auto} read: the configured devices (tests take one away). */
    List<DeviceInfo> devices = DEVICES;
    /** The INIT error of the template OpMode just put in INIT, which stops it on this step (null: none). */
    private String initError;

    TemplateRobot(KineticSim sim, long seed) {
        this(sim, seed, null);
    }

    /** The template robot; a null catalog means the simulator's built-in rows only. */
    TemplateRobot(KineticSim sim, long seed, MotorModel.Catalog catalog) {
        if (sim == null || sim.driveRig == null) {
            throw new IllegalArgumentException("The template robot needs the drive rig");
        }
        this.sim = sim;
        this.rig = sim.driveRig;
        this.constants = loadConstants();
        this.catalog = catalog != null ? catalog : MotorModel.Catalog.builtInOnly();
        this.visionRnd = new Random(seed ^ 0x7E3A1L);
        rig.plant.place(START_X, START_Y, START_H);
        sim.poseX = START_X;
        sim.poseY = START_Y;
        sim.heading = START_H;
    }

    /** The compiled RobotConstants class, or null. */
    static Class<?> loadConstants() {
        try {
            return Class.forName(CONSTANTS_CLASS);
        } catch (Throwable e) {
            return null;
        }
    }

    /**
     * The template's Auto Builder files ({@code robot/sim/assets/template/kinetic}) next to the compiled classes or
     * below the working directory; null when they are not found.
     */
    static File findExamples() {
        List<File> c = new ArrayList<File>();
        try {
            File code = new File(TemplateRobot.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            for (File p = code; p != null; p = p.getParentFile()) {
                c.add(new File(p, EXAMPLES));
                c.add(new File(p, "robot" + File.separator + "sim" + File.separator + EXAMPLES));
            }
        } catch (Throwable ignored) {
        }
        File cwd = new File(".").getAbsoluteFile();
        c.add(new File(cwd, "robot" + File.separator + "sim" + File.separator + EXAMPLES));
        c.add(new File(cwd, "sim" + File.separator + EXAMPLES));
        c.add(new File(cwd, EXAMPLES));
        for (File f : c) {
            if (new File(f, AutoFiles.PROJECT_FILE).isFile()) return f;
        }
        return null;
    }

    /** The startup line for the console. */
    String summary() {
        return "Template profile: the Kinetic starter template's robot (generic mecanum drive, "
                + rig.plant.localizerKind() + " localizer, no game mechanisms); OpModes \"" + TELEOP + "\", \"" + AUTO
                + "\", \"" + VISION_CHECK + "\", \"" + KineticCore.DRIVE_TUNING_OPMODE + "\", and \""
                + KineticCore.DEVICE_TESTER_OPMODE + "\""
                + "; low tags " + LOW_FIRST_TAG + " to " + (LOW_FIRST_TAG + 3) + " at the field's center (--tag-layout"
                + " replaces them)"
                + (constants == null ? " (RobotConstants not compiled in, so no template tunables or Setup topics)"
                : "");
    }

    /** The configured devices: the four drive motors, the Pinpoint, the IMU, and the Limelight. */
    static List<DeviceInfo> configuredDevices() {
        String motor = "com.qualcomm.robotcore.hardware.DcMotorImplEx";
        List<DeviceInfo> l = new ArrayList<DeviceInfo>();
        l.add(new DeviceInfo(MOTORS[0], "DcMotor", motor, "Control Hub, port 0", 0));
        l.add(new DeviceInfo(MOTORS[2], "DcMotor", motor, "Control Hub, port 1", 1));
        l.add(new DeviceInfo(MOTORS[1], "DcMotor", motor, "Control Hub, port 2", 2));
        l.add(new DeviceInfo(MOTORS[3], "DcMotor", motor, "Control Hub, port 3", 3));
        l.add(new DeviceInfo("pinpoint", "Pinpoint", "com.qualcomm.hardware.gobilda.GoBildaPinpointDriver",
                "Control Hub, I2C bus 1, address 0x31", null));
        l.add(new DeviceInfo("imu", "IMU", "com.qualcomm.hardware.rev.RevHubImuImpl",
                "Control Hub, I2C bus 0, address 0x28", null));
        l.add(new DeviceInfo("limelight", "Limelight", "com.qualcomm.hardware.limelightvision.Limelight3A",
                "Ethernet over USB, 172.29.0.1", null));
        return l;
    }

    /** The configured devices, read by {@code auto}'s detection (they never change). */
    private static final List<DeviceInfo> DEVICES = configuredDevices();

    /** The OpModes the Driver Station lists. */
    List<OpModeInfo> opModes() {
        List<OpModeInfo> l = new ArrayList<OpModeInfo>();
        l.add(new OpModeInfo(TELEOP, "", "TELEOP", "ANDROID_STUDIO"));
        l.add(new OpModeInfo(VISION_CHECK, "Diagnostics", "TELEOP", "ANDROID_STUDIO"));
        l.add(new OpModeInfo(AUTO, "", "AUTONOMOUS", "ANDROID_STUDIO"));
        l.add(new OpModeInfo(KineticCore.DRIVE_TUNING_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"));
        l.add(new OpModeInfo(KineticCore.DEVICE_TESTER_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"));
        return l;
    }

    // ------------------------------------------------------------------------------------------------ setup

    /** The template robot's registrations before the server starts (in place of the demo robot's). */
    void setUp() {
        Kinetic.setFieldFrame(KineticFrames.PEDRO);
        if (constants != null) {
            set("Vision.ENABLED", Boolean.TRUE); // the simulated robot has a camera
            Kinetic.tunables(constants); // the template's Robot.create does the same once
        }
        odometry = Kinetic.odometry(ODOMETRY).publishHeading(true);
        drive = Kinetic.drive(DRIVE).type(KineticDrive.Type.MECANUM).velocityUnits("ticks/s");
        vision = Kinetic.vision(VISION).inInches().poseDegrees(false).frame(KineticFrames.FTC);
        Kinetic.driveMode(defaultMode());
        if (sim.vision.simLayoutTags != null) sim.vision.useTagLayout(sim.vision.simLayoutTags);
    }

    // ------------------------------------------------------------------------------------------------ OpMode hooks

    /** INIT of {@code name} (after the simulator's common INIT work). */
    void onInit(String name) {
        heldBefore.clear();
        hasCommand = false;
        setupLive = false;
        initError = null;
        rig.io.setPowers(new double[DrivePlant.MOTORS]);
        if (KineticCore.DRIVE_TUNING_OPMODE.equals(name)) {
            // as in the drive profile: a fresh runner each INIT, registered while INIT or running
            rig.newRunner();
            sim.core.setTestHandler(rig);
            return;
        }
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(name)) {
            // as the demo robot's tester: a new guard each INIT, and the app's device commands while INIT or running
            sim.tester.reset();
            sim.core.setHwSetHandler(new HwSetHandler() {
                @Override
                public String handle(String device, String prop, double value) {
                    return sim.tester.command(device, prop, value);
                }
            });
            return;
        }
        // the template's Robot (built in the INIT of TeleOp, Auto, and Vision check) publishes its resolved selection
        publishSetup();
        // then its validation: a drive or localizer device the configuration lacks stops INIT, as on the robot
        initError = initError();
        if (initError != null) {
            Kinetic.log("error", SETUP_LOG_SOURCE, initError);
            return;
        }
        mecanum = KineticMecanum.fromProject(KineticAuto.project());
        if (AUTO.equals(name)) autoInit();
        else Kinetic.driveMode(defaultMode());
    }

    /** START of {@code name}. */
    void onStart(String name) {
        if (initError != null) return; // a START in INIT's step: the OpMode stops before it runs
        sim.core.log("info", "telemetry", name + " started");
        if (AUTO.equals(name)) {
            autoEnded = false;
            KineticAuto.start();
            logStatus();
            String auto = KineticAuto.loadedAuto();
            if (!auto.isEmpty()) { // without an auto, KineticAuto says so itself
                Kinetic.notify("info", "Autonomous started", name + ": " + auto + ", " + sim.autoSecondsText() + " s");
            }
            Kinetic.selectTab("Auto");
        } else if (TELEOP.equals(name)) {
            Kinetic.resetHeading(); // as the template's TeleOp does without a pose from the auto
        }
    }

    /** The OpMode {@code name} stopped: the auto stops, and the drive stops. */
    void onStop(String name) {
        if (AUTO.equals(name)) {
            KineticAuto.stop();
            logStatus();
        }
        hasCommand = false;
        setupLive = false;
        rig.io.setPowers(new double[DrivePlant.MOTORS]);
    }

    // ------------------------------------------------------------------------------------------------ one step

    /** One simulator step for this profile (in place of the demo robot's). */
    void step(int tick) {
        sim.simTime += KineticSim.DT;
        Runnable r;
        while ((r = sim.commands.poll()) != null) r.run();
        if (initError != null) {
            // the template's Robot threw in init(): the SDK stops the OpMode (after INIT was reported, as on a robot)
            String header = initError.substring(0, initError.indexOf(':'));
            initError = null;
            sim.stopOpMode("stopped: " + header);
        }
        String active = sim.active;
        boolean running = "RUNNING".equals(sim.state);
        boolean live = running || "INIT".equals(sim.state);
        boolean driveTuning = sim.driveTuningActive();
        boolean tester = KineticCore.DEVICE_TESTER_OPMODE.equals(active);
        sim.simHubs.readToggles();
        if (driveTuning) rig.setAutoPush(Kinetic.toggle(DriveRig.AUTO_PUSH, true));

        // ---- the OpMode's loop: what the robot code commands this step
        rig.io.pose(est);
        hasCommand = false;
        if (live && AUTO.equals(active)) {
            autoLoop(running);
        } else if (running && TELEOP.equals(active)) {
            teleOp(sim.gamepad1 != null ? sim.gamepad1 : new GamepadState(), sim.gamepad2);
        } else if (live && tester) {
            testerLoop();
        } else if (!driveTuning) {
            rig.io.setPowers(new double[DrivePlant.MOTORS]); // the Vision check and no OpMode: nothing moves
        }

        // ---- the plant (and the Drive Tuning runner while it is active)
        sim.driveStep(driveTuning);
        DrivePlant p = rig.plant;
        if (!driveTuning) keepOnField(p); // Drive Tuning runs as in --profile drive, with no walls
        sim.poseX = SimMath.clamp(p.x(), 0, KineticSim.FIELD);
        sim.poseY = SimMath.clamp(p.y(), 0, KineticSim.FIELD);
        sim.heading = SimMath.wrap(p.heading());
        rig.io.pose(est);
        rig.io.robotVelocity(vel);
        rig.io.wheelVelocities(wheelV);
        rig.io.wheelPositions(wheelP);
        for (int i = 0; i < MOTORS.length; i++) {
            double[] m = sim.motors.get(MOTORS[i]);
            if (m == null) continue;
            m[0] = p.power(i);
            m[1] = wheelP[i];
            m[2] = wheelV[i];
        }
        sim.battery = p.batteryVolts();
        sim.simHubs.tick(sim.simTime, sim.battery);
        if (tick % 50 == 25) {
            sim.core.publishHubWarnings(sim.simHubs.warnings());
            sim.core.publishHeap();
        }

        // ---- topics (the template's Robot.update publishes these once per loop)
        publishDrive();
        publishOdometry();
        stepVision();
        if (setupLive && live) updateSetup();
        // the Device Tester's sensor watches (the IMU follows the plant's heading); every watch ends outside the tester
        sim.tester.sensors.stepWatches(tester && live && !sim.core.off(), sim.heading, sim.clockMs());
        if (tick % 50 == 0) Kinetic.battery(SimMath.round2(sim.battery));
        sim.publishStatus();
        if (live) publishTelemetry(active, "INIT".equals(sim.state));

        // ---- loop time: "Sim/Loop delay ms", then Kinetic.loop() once per OpMode loop
        double delay = KineticSim.loopDelayMs();
        if (live) {
            if (delay > 0) {
                double ms = delay * (0.5 + sim.diagRnd.nextDouble());
                if (sim.paced()) KineticSim.pauseMs(ms);
            }
            Kinetic.loop();
        }
    }

    /**
     * One step of "Kinetic Device Tester": the simulator's tester (dead-man, guard, and checks) sets the drive motors'
     * powers, and the plant moves with them, so a sign check or pair nudge reads the plant's encoders.
     */
    void testerLoop() {
        sim.tester.step(sim.t());
        double[] pw = new double[DrivePlant.MOTORS];
        for (int i = 0; i < MOTORS.length && i < pw.length; i++) {
            double[] m = sim.motors.get(MOTORS[i]);
            pw[i] = m == null ? 0 : m[0];
        }
        rig.io.setPowers(pw);
    }

    /**
     * The field walls: the robot stops where its footprint meets one (the plant has no walls, so TeleOp could otherwise
     * drive it off the field). Stopping puts the localizer on the true pose, as the plant's {@code place} does.
     */
    void keepOnField(DrivePlant p) {
        double lo = HALF_SIZE_IN, hi = KineticSim.FIELD - HALF_SIZE_IN;
        double x = SimMath.clamp(p.x(), lo, hi), y = SimMath.clamp(p.y(), lo, hi);
        if (x == p.x() && y == p.y()) return;
        p.place(x, y, p.heading());
        wallStops++;
    }

    // ------------------------------------------------------------------------------------------------ TeleOp

    /** The template's TeleOp loop: driver buttons, field-centric or robot-centric drive, and the operator's buttons. */
    void teleOp(GamepadState g1, GamepadState g2) {
        if (pressed("1", g1, text("Controls.DRIVER_RESET_HEADING", "BACK"))) Kinetic.resetHeading();
        Kinetic.DriveMode mode = Kinetic.driveMode(defaultMode());
        if (pressed("1", g1, text("Controls.DRIVER_TOGGLE_FIELD_CENTRIC", "LEFT_STICK_BUTTON"))) {
            mode = Kinetic.toggleDriveMode();
        }
        double fieldHeading = Kinetic.driveHeading(est[2]);
        boolean slow = held(g1, text("Controls.DRIVER_SLOW_MODE", "RIGHT_TRIGGER"));
        boolean field = mode == Kinetic.DriveMode.FIELD && !Double.isNaN(fieldHeading)
                && !Double.isInfinite(fieldHeading);
        double band = num("Controls.STICK_DEADBAND", 0.05);
        double scale = slow ? clamp01(num("Drive.SLOW_MODE_SCALE", 0.4)) : 1.0;
        double f = deadband(-g1.left_stick_y, band) * clamp01(num("Drive.TELEOP_DRIVE_SPEED", 1)) * scale;
        double l = deadband(-g1.left_stick_x, band) * clamp01(num("Drive.TELEOP_DRIVE_SPEED", 1)) * scale;
        double t = deadband(-g1.right_stick_x, band) * clamp01(num("Drive.TELEOP_TURN_SPEED", 1)) * scale;
        if (field) {
            double c = Math.cos(fieldHeading), s = Math.sin(fieldHeading);
            double rf = f * c + l * s;
            l = -f * s + l * c;
            f = rf;
        }
        cmdForward = f;
        cmdLeft = l;
        cmdTurn = t;
        hasCommand = true;
        double[] pw = mecanum.wheelSpeeds(f, l, 0);
        pw[0] -= t;
        pw[1] += t;
        pw[2] -= t;
        pw[3] += t;
        double max = 1;
        for (double v : pw) max = Math.max(max, Math.abs(v));
        for (int i = 0; i < pw.length; i++) pw[i] /= max;
        rig.io.setPowers(pw);
        // the operator's Superstructure buttons: with no mechanisms each one only logs
        GamepadState op = g2 != null ? g2 : new GamepadState();
        String[][] buttons = {{"intake", "Controls.OPERATOR_INTAKE", "RIGHT_BUMPER"},
                {"score", "Controls.OPERATOR_SCORE", "Y"}, {"stow", "Controls.OPERATOR_STOW", "A"},
                {"eject", "Controls.OPERATOR_EJECT", "LEFT_BUMPER"}};
        for (String[] b : buttons) {
            if (pressed("2", op, text(b[1], b[2]))) {
                Kinetic.log("info", "teleop", b[0] + ": the simulator's template robot has no mechanisms, so the"
                        + " button does nothing");
            }
        }
    }

    Kinetic.DriveMode defaultMode() {
        return flag("Drive.FIELD_CENTRIC", false) ? Kinetic.DriveMode.FIELD : Kinetic.DriveMode.ROBOT;
    }

    /** True on the step a gamepad control goes down (per gamepad slot and control). */
    private boolean pressed(String slot, GamepadState g, String button) {
        boolean now = held(g, button);
        Boolean before = heldBefore.put(slot + button, now);
        return now && !Boolean.TRUE.equals(before);
    }

    /** Whether a {@code RobotConstants.Button} control is held; NONE (unbound) and unknown names never are. */
    boolean held(GamepadState g, String button) {
        if (g == null || button == null) return false;
        double trigger = num("Controls.TRIGGER_THRESHOLD", 0.5);
        switch (button) {
            case "A": return g.a;
            case "B": return g.b;
            case "X": return g.x;
            case "Y": return g.y;
            case "DPAD_UP": return g.dpad_up;
            case "DPAD_DOWN": return g.dpad_down;
            case "DPAD_LEFT": return g.dpad_left;
            case "DPAD_RIGHT": return g.dpad_right;
            case "LEFT_BUMPER": return g.left_bumper;
            case "RIGHT_BUMPER": return g.right_bumper;
            case "LEFT_TRIGGER": return g.left_trigger > trigger;
            case "RIGHT_TRIGGER": return g.right_trigger > trigger;
            case "LEFT_STICK_BUTTON": return g.left_stick_button;
            case "RIGHT_STICK_BUTTON": return g.right_stick_button;
            case "BACK": return g.back;
            case "START": return g.start;
            default: return false;
        }
    }

    static double deadband(double v, double band) {
        return Math.abs(v) <= band ? 0 : v;
    }

    static double clamp01(double v) {
        return Double.isNaN(v) ? 0 : Math.max(0, Math.min(1, v));
    }

    // ------------------------------------------------------------------------------------------------ Auto

    /** INIT of "Auto": as the template's AutoMain (a KineticAutoOpMode) configures the library. */
    void autoInit() {
        KineticAuto.reset();
        if (autoFiles != null) KineticAuto.setFiles(autoFiles);
        KineticNamedCommands.clear();
        registerNamedCommands();
        KineticAuto.Options o = new KineticAuto.Options();
        o.alliance = null;
        o.allianceChooser = true;
        o.defaultAuto = text("Auto.DEFAULT_AUTO", "");
        o.defaultAlliance = "BLUE".equals(text("Field.ALLIANCE", "RED")) ? "blue" : "red";
        KineticAuto.configure(drivetrain, o);
        mecanum = KineticMecanum.fromProject(KineticAuto.project());
        placedKey = null;
        lastStatus = null;
        autoEnded = false;
    }

    /** Every named command of the project and the Superstructure: with no mechanisms, each logs and finishes. */
    void registerNamedCommands() {
        Set<String> names = new LinkedHashSet<String>(Arrays.asList(NAMED_COMMANDS));
        KineticProject p = KineticAuto.project();
        if (p.namedCommands != null) names.addAll(p.namedCommands.keySet());
        for (final String name : names) {
            KineticNamedCommands.register(name, new Runnable() {
                @Override
                public void run() {
                    noMechanism(name);
                }
            });
        }
    }

    void noMechanism(String command) {
        Kinetic.log("info", "auto", command + ": the simulator's template robot has no mechanisms, so it finished at"
                + " once");
    }

    /** One loop of "Auto": init_loop (chooser, preview, and the start pose) or loop (until the period ends). */
    void autoLoop(boolean running) {
        if (!running) {
            KineticAuto.initLoop();
            KineticAutoPlan plan = KineticAuto.plan();
            double[] sp = plan != null ? plan.startPose() : null;
            if (sp != null && finite(sp[0]) && finite(sp[1]) && finite(sp[2])) {
                // field staff put the robot on the chosen auto's start pose (once per auto, alliance, and pose)
                String key = KineticAuto.loadedAuto() + "|" + KineticAuto.alliance() + "|"
                        + String.format(Locale.US, "%.3f,%.3f,%.2f", sp[0], sp[1], sp[2]);
                if (!key.equals(placedKey)) {
                    placedKey = key;
                    drivetrain.setPose(sp[0], sp[1], Math.toRadians(sp[2]));
                    rig.io.pose(est);
                }
            }
            rig.io.setPowers(new double[DrivePlant.MOTORS]);
            logStatus();
            return;
        }
        if (sim.t() - sim.stateT0 > sim.autoSeconds()) {
            if (!autoEnded) {
                autoEnded = true;
                sim.stopOpMode("finished: the " + sim.autoSecondsText() + " s autonomous period ended");
            }
            return;
        }
        KineticAuto.update();
        logStatus();
    }

    private void logStatus() {
        String s = KineticAuto.status();
        if (s.equals(lastStatus)) return;
        lastStatus = s;
        String name = KineticAuto.loadedAuto();
        Kinetic.log("info", "auto", "Auto " + s + (name.isEmpty() ? "" : ": " + name)
                + (KineticAuto.STATUS_FINISHED.equals(s) ? String.format(Locale.US, " in %.1f s",
                KineticAuto.elapsedS()) : ""));
    }

    static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    /**
     * The template's drive as {@link KineticAuto} sees it: the localizer's pose estimate, and field-relative speeds
     * turned into wheel powers by the project's mecanum math ({@link KineticMecanum#fromProject}), on the plant.
     */
    final class PlantDrivetrain implements KineticDrivetrain {
        private String frame() {
            return KineticAuto.project().frame;
        }

        private double size() {
            return KineticAuto.project().fieldSizeIn;
        }

        @Override
        public double[] pose() {
            double[] p = new double[3];
            rig.io.pose(p);
            String f = frame();
            double[] xy = KineticFrames.fromPedro(f, size(), p[0], p[1]);
            double deg = KineticFrames.rotationFromPedro(f, Math.toDegrees(p[2]));
            return new double[]{xy[0], xy[1], Math.toRadians(deg)};
        }

        @Override
        public void setPose(double x, double y, double headingRad) {
            String f = frame();
            double[] xy = KineticFrames.toPedro(f, size(), x, y);
            double h = Math.toRadians(KineticFrames.rotationToPedro(f, Math.toDegrees(headingRad)));
            rig.plant.place(xy[0], xy[1], SimMath.wrap(h));
        }

        @Override
        public void driveFieldRelative(double vx, double vy, double omega) {
            if (!finite(vx) || !finite(vy) || !finite(omega)) {
                vx = 0;
                vy = 0;
                omega = 0;
            }
            // a velocity is a difference of points: convert (0, 0) and (vx, vy) and subtract (the frames are rigid)
            String f = frame();
            double s = size();
            double[] o = KineticFrames.toPedro(f, s, 0, 0);
            double[] v = KineticFrames.toPedro(f, s, vx, vy);
            double[] p = new double[3];
            rig.io.pose(p);
            KineticMecanum m = mecanum != null ? mecanum : KineticMecanum.fromProject(KineticAuto.project());
            rig.io.setPowers(m.fieldRelative(v[0] - o[0], v[1] - o[1], omega, p[2]));
        }
    }

    // ------------------------------------------------------------------------------------------------ topics

    void publishDrive() {
        DrivePlant p = rig.plant;
        drive.wheels(p.power(0), p.power(1), p.power(2), p.power(3))
                .wheelVelocities(wheelV[0], wheelV[1], wheelV[2], wheelV[3])
                .chassis(vel[0], vel[1], vel[2]);
        if (hasCommand) drive.command(cmdForward, cmdLeft, cmdTurn);
        drive.send();
    }

    void publishOdometry() {
        double c = Math.cos(est[2]), s = Math.sin(est[2]);
        odometry.pose(est[0], est[1], est[2]).velocity(vel[0] * c - vel[1] * s, vel[0] * s + vel[1] * c, vel[2])
                .send();
    }

    /**
     * The camera ({@code RobotConstants.Vision}: backend, position on the robot, and ENABLED): the simulator's tags
     * (the demo's, or --tag-layout's) through {@link SimCamera}, published as the template's Vision does, and the
     * fake stream's readings.
     */
    void stepVision() {
        tagsSeen = 0;
        visionPose = false;
        if (!flag("Vision.ENABLED", false)) {
            sim.vision.llValid = false;
            sim.vision.llTagIds = new int[0];
            return;
        }
        String backend = visionBackend();
        boolean limelight = LIMELIGHT.equals(backend);
        if (camera == null || !backend.equals(cameraBackend)) {
            camera = limelight ? SimCamera.limelight3A() : SimCamera.webcam640();
            cameraBackend = backend;
        }
        // the lens on the field (SDK setCameraPose convention: x right, y forward, z up; pitch -90 is level)
        double h = sim.heading, c = Math.cos(h), s = Math.sin(h);
        double fwd = num("Vision.CAMERA_FORWARD_IN", 0), left = -num("Vision.CAMERA_RIGHT_IN", 0);
        double cx = sim.poseX + fwd * c - left * s, cy = sim.poseY + fwd * s + left * c;
        double yaw = h + Math.toRadians(num("Vision.CAMERA_YAW_DEG", 0));
        double pitchUp = Math.toRadians(num("Vision.CAMERA_PITCH_DEG", -90) + 90);
        camera.setPose(cx, cy, num("Vision.CAMERA_UP_IN", 8), yaw, pitchUp, false);
        SimCamera.Tag[] tags = tags();
        if (obs.length < tags.length) {
            obs = new SimCamera.Obs[tags.length];
            for (int i = 0; i < obs.length; i++) obs[i] = new SimCamera.Obs();
        }
        SimCamera.Obs nearest = null;
        double rangeSum = 0;
        for (int i = 0; i < tags.length; i++) {
            if (!camera.observe(tags[i], obs[i])) continue;
            if (tagsSeen < tagIds.length) tagIds[tagsSeen] = obs[i].id;
            tagsSeen++;
            rangeSum += obs[i].range;
            if (nearest == null || obs[i].range < nearest.range) nearest = obs[i];
        }
        int n = Math.min(tagsSeen, tagIds.length);
        vision.status("OK").fps(camera.fps).latencyMs(camera.latencyMeanMs)
                .pipeline((int) Math.max(0, num("Vision.PIPELINE", 0)));
        if (nearest == null) {
            vision.noTarget().tags(new int[0], 0).tagCount(0);
        } else {
            double tx = limelight ? nearest.limelightTxDeg : nearest.txDeg;
            double ty = limelight ? nearest.limelightTyDeg : nearest.tyDeg;
            double ta = SimMath.clamp(100 * nearest.areaPx / ((double) camera.widthPx * camera.heightPx), 0.01, 100);
            double sd = 0.5 + 0.01 * rangeSum / n;
            double px = sim.poseX + visionRnd.nextGaussian() * sd, py = sim.poseY + visionRnd.nextGaussian() * sd;
            double ph = sim.heading + Math.toRadians(visionRnd.nextGaussian());
            KineticFrames.fromPedroInto(KineticFrames.FTC, KineticSim.FIELD, px, py, visionFtc, 0);
            visionFtc[2] = Math.toRadians(KineticFrames.rotationFromPedro(KineticFrames.FTC, Math.toDegrees(ph)));
            visionPose = true;
            vision.valid(true).target(tx, ty, ta).tags(tagIds, n).tagCount(tagsSeen)
                    .robotPose(visionFtc[0], visionFtc[1], visionFtc[2], tagsSeen).stdDevs(sd, sd, Math.toRadians(1));
            sim.vision.llTx = tx;
            sim.vision.llTy = ty;
            sim.vision.llTa = ta;
        }
        vision.send();
        sim.vision.llValid = nearest != null;
        sim.vision.llTagIds = Arrays.copyOf(tagIds, n);
    }

    /** The simulator's tags: the --tag-layout tags, or both alliances' demo tags and the low tags. */
    SimCamera.Tag[] tags() {
        SimCamera.Tag[] red = sim.vision.simTagsRed, blue = sim.vision.simTagsBlue;
        if (sim.vision.simLayoutTags != null || red == blue) return red;
        if (tagsAll == null || red != tagsRed || blue != tagsBlue) {
            SimCamera.Tag[] low = lowTags();
            SimCamera.Tag[] all = Arrays.copyOf(red, red.length + blue.length + low.length);
            System.arraycopy(blue, 0, all, red.length, blue.length);
            System.arraycopy(low, 0, all, red.length + blue.length, low.length);
            tagsRed = red;
            tagsBlue = blue;
            tagsAll = all;
        }
        return tagsAll;
    }

    /**
     * The low tag set: four {@link #LOW_TAG_SIZE_IN} in tags on a post at the field's center, {@link #LOW_TAG_Z_IN} in
     * up, one facing each wall (ids {@link #LOW_FIRST_TAG} toward the audience wall, then the right, far, and left
     * walls, Pedro frame). The demo tags are about 50 in up, out of a level camera's view; from the template's start
     * pose its level camera sees the first of these about 52 in ahead. Generic: no game element and no team's data.
     */
    static SimCamera.Tag[] lowTags() {
        double c = KineticSim.FIELD / 2, h = LOW_POST_HALF_IN, z = LOW_TAG_Z_IN, s = LOW_TAG_SIZE_IN;
        return new SimCamera.Tag[]{
                new SimCamera.Tag(LOW_FIRST_TAG, c, c - h, z, 0, -1, 0, s),
                new SimCamera.Tag(LOW_FIRST_TAG + 1, c + h, c, z, 1, 0, 0, s),
                new SimCamera.Tag(LOW_FIRST_TAG + 2, c, c + h, z, 0, 1, 0, s),
                new SimCamera.Tag(LOW_FIRST_TAG + 3, c - h, c, z, -1, 0, 0, s),
        };
    }

    // ------------------------------------------------------------------------------------------------ telemetry

    /** The Driver Station lines of the active OpMode, as the template's OpModes write them. */
    void publishTelemetry(String active, boolean init) {
        List<String[]> items = new ArrayList<String[]>();
        List<Object[]> caps = new ArrayList<Object[]>();
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            // the simulator's tester lines (KineticDeviceTester.showTelemetry), published by the simulator
            SimTelemetry.publish(sim, sim.gamepad1 != null ? sim.gamepad1 : new GamepadState(), 0, "", "");
            return;
        }
        if (KineticCore.DRIVE_TUNING_OPMODE.equals(active)) {
            items.add(new String[]{null, rig.telemetryLine(!init)});
            sim.solo.lines(items, rig.soloPrompt);
        } else if (AUTO.equals(active)) {
            String name = KineticAuto.loadedAuto();
            SimTelemetry.add(items, caps, "Auto", name.isEmpty() ? "(none: send one from the Auto Builder)" : name,
                    null);
            SimTelemetry.add(items, caps, "Alliance", KineticAuto.alliance(), null);
            SimTelemetry.add(items, caps, "Status", KineticAuto.status(), null);
            if (!init) {
                SimTelemetry.add(items, caps, "Time", String.format(Locale.US, "%.1f s", KineticAuto.elapsedS()),
                        KineticAuto.elapsedS());
                String path = KineticAuto.currentPath();
                if (!path.isEmpty()) SimTelemetry.add(items, caps, "Path", path, null);
                SimTelemetry.add(items, caps, "Pose", pose(est[0], est[1], est[2]), null);
            }
        } else if (VISION_CHECK.equals(active)) {
            if (!flag("Vision.ENABLED", false)) {
                SimTelemetry.add(items, caps, "Camera", "off: set RobotConstants.Vision.ENABLED to true to check it",
                        null);
            } else {
                SimTelemetry.add(items, caps, "Camera", visionBackend() + ", OK", null);
                SimTelemetry.add(items, caps, "Tags seen", tagsText(), tagsSeen);
                SimTelemetry.add(items, caps, "Vision pose", visionPose ? String.format(Locale.US,
                        "x %.1f in, y %.1f in, heading %.1f deg (ftc frame, %d tags)", visionFtc[0], visionFtc[1],
                        Math.toDegrees(visionFtc[2]), tagsSeen) : "none", null);
                SimTelemetry.add(items, caps, "Odometry pose", pose(est[0], est[1], est[2]), null);
            }
            items.add(new String[]{null, ROBOT_CHECK});
        } else {
            SimTelemetry.add(items, caps, "Drive", Kinetic.driveMode() == Kinetic.DriveMode.FIELD ? "field-centric"
                    : "robot-centric", null);
            SimTelemetry.add(items, caps, "Pose", pose(est[0], est[1], est[2]), null);
            SimTelemetry.add(items, caps, "Battery", String.format(Locale.US, "%.2f V", sim.battery),
                    SimMath.round2(sim.battery));
        }
        sim.core.publishTelemetry(active, items, caps);
    }

    private String tagsText() {
        if (tagsSeen <= 0) return "none";
        StringBuilder b = new StringBuilder();
        b.append(tagsSeen).append(tagsSeen == 1 ? " tag: " : " tags: ");
        for (int i = 0; i < Math.min(tagsSeen, tagIds.length); i++) {
            if (i > 0) b.append(", ");
            b.append(tagIds[i]);
        }
        return b.toString();
    }

    private static String pose(double x, double y, double headingRad) {
        return String.format(Locale.US, "x %.1f in, y %.1f in, heading %.1f deg", x, y, Math.toDegrees(headingRad));
    }

    // ------------------------------------------------------------------------------------------------ Setup topics

    /**
     * The resolved selection as the template's {@code SetupTopics} publishes it, topic name to value, in its order:
     * each selector's resolved id (a String; none for an id the template does not know, which its validation reports),
     * then each ticks field's resolved number (a Double). Empty when RobotConstants is not compiled in.
     */
    Map<String, Object> setupTopics() {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        if (constants == null) return out;
        for (String id : SETUP_SELECTORS) {
            String v = resolvedSelector(id);
            if (v != null) out.put(SETUP_PREFIX + id, v);
        }
        for (int i = 0; i < SETUP_TICKS.length; i++) out.put(SETUP_TICK_TOPICS[i], resolvedTicks(i, derivedTicks(i)));
        return out;
    }

    /**
     * INIT of a template OpMode, as the template's Robot does: the ticks are derived once (its {@code Derived}), and
     * every topic is sent.
     */
    void publishSetup() {
        if (constants == null) return;
        for (int i = 0; i < SETUP_TICKS.length; i++) setupDerived[i] = derivedTicks(i);
        for (String id : SETUP_SELECTORS) {
            String v = resolvedSelector(id);
            if (v != null) Kinetic.put(SETUP_PREFIX + id, v);
        }
        for (int i = 0; i < SETUP_TICKS.length; i++) {
            setupSent[i] = resolvedTicks(i, setupDerived[i]);
            Kinetic.put(SETUP_TICK_TOPICS[i], setupSent[i]);
        }
        setupLive = true;
    }

    /** Once per loop: sends a ticks topic again when its value changed (a field tuned live), as SetupTopics.update. */
    void updateSetup() {
        for (int i = 0; i < SETUP_TICKS.length; i++) {
            double v = resolvedTicks(i, setupDerived[i]);
            if (Double.doubleToLongBits(v) == Double.doubleToLongBits(setupSent[i])) continue;
            setupSent[i] = v;
            Kinetic.put(SETUP_TICK_TOPICS[i], v);
        }
    }

    /** A ticks field as the template's {@code Resolved}: a typed non-zero value wins; at 0 the derived one, else 0. */
    double resolvedTicks(int i, double derived) {
        double typed = num(SETUP_TICKS[i], 0);
        if (typed != 0) return typed;
        return derived > 0 && !Double.isInfinite(derived) ? derived : typed;
    }

    /**
     * A ticks field's derived value ({@code NaN}: none), as the template's {@code Derived}: the drive's and a
     * mechanism's from the selected motor's catalog row (encoder counts per output turn) and the typed gear ratio and
     * spool diameter, the pods' from the SDK's resolution (ticks per mm as a float; dead wheels x 25.4). {@code sdk}
     * derives nothing here: the simulated configuration gives no SDK motor type.
     */
    double derivedTicks(int i) {
        switch (i) {
            case 0:
                return cpr(DRIVE_MOTOR);
            case 1:
                return podTicksPerMm(text(ODOMETRY_POD, null));
            case 2:
                return podTicksPerMm(text(ODOMETRY_POD, null)) * MM_PER_IN;
            case 3: {
                double spool = num("Mechanisms.Lift.SPOOL_DIAMETER_IN", Double.NaN);
                double g = gear("Mechanisms.Lift.GEAR_RATIO");
                return spool > 0 ? cpr("Mechanisms.Lift.MOTOR") * g / (Math.PI * spool) : Double.NaN;
            }
            case 4:
                return cpr("Mechanisms.Arm.MOTOR") * gear("Mechanisms.Arm.GEAR_RATIO") / 360;
            case 5:
                return cpr("Mechanisms.Turret.MOTOR") * gear("Mechanisms.Turret.GEAR_RATIO") / 360;
            default:
                return cpr("Mechanisms.Flywheel.MOTOR");
        }
    }

    /**
     * The encoder counts per output turn of the catalog motor a selector names (a mechanism's: the template's default
     * id while it has no such constant, {@link #MECHANISM_MOTOR_DEFAULTS}), or {@code NaN}.
     */
    private double cpr(String selector) {
        String fallback = null;
        for (String[] d : MECHANISM_MOTOR_DEFAULTS) if (d[0].equals(selector)) fallback = d[1];
        String id = motorId(text(selector, fallback));
        MotorModel m = id == null || MOTOR_SDK.equals(id) || MOTOR_CUSTOM.equals(id) ? null : catalog.find(id);
        return m == null ? Double.NaN : m.encoderCountsPerRev;
    }

    /** A typed gear ratio: 1 when the field is missing, {@code NaN} when it is not positive. */
    private double gear(String path) {
        double g = num(path, 1);
        return g > 0 ? g : Double.NaN;
    }

    /** The SDK pod's ticks per mm (its float), or {@code NaN} for {@code custom} or an unknown id. */
    static double podTicksPerMm(String pod) {
        if (POD_4BAR.equals(pod)) return POD_4BAR_TICKS_PER_MM;
        if (POD_SWINGARM.equals(pod)) return POD_SWINGARM_TICKS_PER_MM;
        return Double.NaN;
    }

    /** A motor selector's id when the template knows it (a catalog row, {@code sdk}, or {@code custom}), else null. */
    String motorId(String v) {
        if (v == null) return null;
        if (MOTOR_SDK.equals(v) || MOTOR_CUSTOM.equals(v)) return v;
        return catalog.find(v) != null ? v : null;
    }

    /**
     * A selector's resolved id: the code's own id when it is valid, {@code auto} resolved against this robot's
     * configured devices (the template's detection order), or null for an id the template does not know.
     */
    String resolvedSelector(String id) {
        String v = text(id, null);
        if (v == null) return null;
        if (DRIVE_MOTOR.equals(id)) return motorId(v);
        if (ODOMETRY_POD.equals(id)) {
            return POD_4BAR.equals(v) || POD_SWINGARM.equals(v) || MOTOR_CUSTOM.equals(v) ? v : null;
        }
        if (LOCALIZER.equals(id)) {
            if (SELECT_AUTO.equals(v)) return detectedLocalizer();
            return Arrays.asList(LOCALIZERS).contains(v) ? v : null;
        }
        if (VISION_BACKEND.equals(id)) {
            if (SELECT_AUTO.equals(v)) return detectedVision();
            return WEBCAM.equals(v) || LIMELIGHT.equals(v) ? v : null;
        }
        return null;
    }

    /** The camera this robot runs: {@code Vision.BACKEND} resolved, or the webcam (the template's default). */
    String visionBackend() {
        String v = resolvedSelector(VISION_BACKEND);
        return v != null ? v : WEBCAM;
    }

    /**
     * {@code Localizer.TYPE = auto} on this robot's configured devices, in the template's order: a Pinpoint, an OTOS,
     * three dead-wheel encoders, two plus an IMU, else the drive encoders.
     */
    String detectedLocalizer() {
        List<DeviceInfo> d = devices;
        if (hasType(d, "Pinpoint")) return LOCALIZERS[0];
        if (hasType(d, "OTOS")) return LOCALIZERS[1];
        boolean parLeft = hasName(d, text("Hardware.PAR_LEFT", "parLeft"));
        boolean parRight = hasName(d, text("Hardware.PAR_RIGHT", "parRight"));
        boolean perp = hasName(d, text("Hardware.PERP", "perp"));
        if (parLeft && parRight && perp) return LOCALIZERS[2];
        if (parLeft && perp && hasType(d, "IMU")) return LOCALIZERS[3];
        return LOCALIZERS[4];
    }

    /** {@code Vision.BACKEND = auto} on this robot's configured devices: a Limelight, else the webcam. */
    String detectedVision() {
        List<DeviceInfo> d = devices;
        if (hasType(d, "Limelight")) return LIMELIGHT;
        return WEBCAM;
    }

    private static boolean hasType(List<DeviceInfo> devices, String type) {
        for (DeviceInfo i : devices) if (i.type != null && i.type.contains(type)) return true;
        return false;
    }

    private static boolean hasName(List<DeviceInfo> devices, String name) {
        for (DeviceInfo i : devices) if (i.name.equals(name)) return true;
        return false;
    }

    // ------------------------------------------------------------------------------------------------ INIT validation

    /**
     * The template's INIT error on this robot's devices ({@code HardwareValidation.requireDriveReady}: the header,
     * then one problem per line), or null when INIT goes on. Only the missing-device rows that stop INIT on the robot
     * (the drive's motors, the localizer's device or encoder ports, and the hub IMU it needs), in the template's words;
     * a missing camera or mechanism motor turns only that part off there, so it does not stop INIT here either.
     */
    String initError() {
        List<String> problems = initProblems();
        if (problems.isEmpty()) return null;
        StringBuilder sb = new StringBuilder(problems.size() == 1 ? "1 hardware problem"
                : problems.size() + " hardware problems").append(" stop INIT:");
        for (String p : problems) sb.append('\n').append(p);
        return sb.toString();
    }

    /** The missing-device problems that stop INIT, in the template's order: the drive, then the odometry. */
    List<String> initProblems() {
        List<String> out = new ArrayList<String>();
        if (constants == null) return out;
        Set<String> motors = named("DcMotor");
        String dt = null;
        try {
            dt = KineticAuto.project().robot.drivetrain;
        } catch (RuntimeException ignored) {
            // no project: the template's default drivetrain
        }
        if (dt == null) dt = "mecanum";
        boolean tank = "tank".equals(dt);
        if (tank || "mecanum".equals(dt) || "xdrive".equals(dt)) {
            String[] consts = tank ? new String[]{"FRONT_LEFT", "FRONT_RIGHT"}
                    : new String[]{"FRONT_LEFT", "FRONT_RIGHT", "BACK_LEFT", "BACK_RIGHT"};
            for (String c : consts) {
                String name = hardware(c);
                if (motors.contains(name)) continue;
                out.add("Drive (" + dt + "): no motor named " + quote(name) + ". Configured motors: " + list(motors)
                        + ". Rename them in the Driver Station configuration, or change RobotConstants.Hardware." + c
                        + ".");
            }
            if (tank) {
                String bl = hardware("BACK_LEFT"), br = hardware("BACK_RIGHT");
                if (motors.contains(bl) != motors.contains(br)) {
                    String has = motors.contains(bl) ? bl : br, lacks = motors.contains(bl) ? br : bl;
                    out.add("Drive (tank): " + has + " is configured but " + lacks + " is not. Configure both or "
                            + "neither.");
                }
            }
        }
        // the localizer as resolved (auto falls back on its own; an unknown id is not a missing device)
        String odo = resolvedSelector(LOCALIZER);
        if (odo == null) return out;
        String label = "Odometry (" + odo + ")";
        if (LOCALIZERS[0].equals(odo)) {
            i2c(label, "goBILDA Pinpoint", "PINPOINT", named("Pinpoint"), out);
        } else if (LOCALIZERS[1].equals(odo)) {
            i2c(label, "SparkFun OTOS", "OTOS", named("OTOS"), out);
        } else if (LOCALIZERS[2].equals(odo) || LOCALIZERS[3].equals(odo)) {
            String[] ports = LOCALIZERS[2].equals(odo) ? new String[]{"PAR_LEFT", "PAR_RIGHT", "PERP"}
                    : new String[]{"PAR_LEFT", "PERP"};
            for (String c : ports) {
                String name = hardware(c);
                if (motors.contains(name)) continue;
                out.add(label + ": no encoder port named " + quote(name) + ". Configured motors: " + list(motors)
                        + ". Name the port in the configuration, or change RobotConstants.Hardware." + c + ".");
            }
        }
        if (LOCALIZERS[3].equals(odo) || LOCALIZERS[4].equals(odo)) {
            // deadWheels2 and driveEncoders take the heading from the hub IMU
            Set<String> imus = named("IMU");
            String name = hardware("IMU");
            if (imus.contains(name)) return out;
            out.add(!imus.isEmpty() ? "Found an IMU named " + quote(imus.iterator().next()) + ". Rename it to "
                    + quote(name) + " in the configuration, or change RobotConstants.Hardware.IMU."
                    : "Odometry " + odo + " needs a heading, and no IMU named " + quote(name) + " is configured. "
                    + "Configure the hub IMU as " + quote(name) + ", or use a localizer with its own heading "
                    + "(pinpoint, otos, or deadWheels3).");
        }
        return out;
    }

    /** The template's row for a localizer on I2C ({@code HardwareValidation.checkI2c}). */
    private void i2c(String label, String kind, String constant, Set<String> found, List<String> out) {
        String name = hardware(constant);
        if (found.contains(name)) return;
        if (!found.isEmpty()) {
            out.add("Found a " + kind + " named " + quote(found.iterator().next()) + ". Rename it to " + quote(name)
                    + " in the configuration, or change RobotConstants.Hardware." + constant + ".");
            return;
        }
        Set<String> pinpoints = named("Pinpoint"), otos = named("OTOS");
        List<String> odometry = new ArrayList<String>(pinpoints);
        odometry.addAll(otos);
        String fix;
        if (!pinpoints.isEmpty() && !"PINPOINT".equals(constant)) {
            fix = "Set Localizer.TYPE = \"" + LOCALIZERS[0] + "\".";
        } else if (!otos.isEmpty() && !"OTOS".equals(constant)) {
            fix = "Set Localizer.TYPE = \"" + LOCALIZERS[1] + "\".";
        } else {
            fix = "Configure it, or set Localizer.TYPE to the odometry the robot has.";
        }
        out.add(label + ": no " + kind + " named " + quote(name) + ". Configured odometry devices: " + list(odometry)
                + ". " + fix);
    }

    /** The configured names of one device type, sorted (as the template's {@code Inventory} lists them). */
    private Set<String> named(String type) {
        Set<String> out = new TreeSet<String>();
        for (DeviceInfo i : devices) if (i.type != null && i.type.contains(type)) out.add(i.name);
        return out;
    }

    /** {@code RobotConstants.Hardware.<constant>}: the configuration name the template looks for. */
    private String hardware(String constant) {
        String[][] defaults = {{"FRONT_LEFT", MOTORS[0]}, {"FRONT_RIGHT", MOTORS[1]}, {"BACK_LEFT", MOTORS[2]},
                {"BACK_RIGHT", MOTORS[3]}, {"PINPOINT", "pinpoint"}, {"OTOS", "otos"}, {"PAR_LEFT", "parLeft"},
                {"PAR_RIGHT", "parRight"}, {"PERP", "perp"}, {"IMU", "imu"}};
        String def = null;
        for (String[] d : defaults) if (d[0].equals(constant)) def = d[1];
        return text("Hardware." + constant, def);
    }

    private static String quote(String s) {
        return "\"" + s + "\"";
    }

    /** Names joined with ", ", or "none" ({@code HardwareValidation.listOrNone}). */
    private static String list(Collection<String> names) {
        if (names.isEmpty()) return "none";
        StringBuilder sb = new StringBuilder();
        for (String n : names) sb.append(sb.length() == 0 ? "" : ", ").append(n);
        return sb.toString();
    }

    // ------------------------------------------------------------------------------------------------ RobotConstants

    /** The static field at {@code path} ("Drive.TELEOP_DRIVE_SPEED", nested classes then the field), or null. */
    private Field field(String path) {
        if (constants == null) return null;
        if (fieldCache.containsKey(path)) return fieldCache.get(path);
        Field out = null;
        try {
            String[] parts = path.split("\\.");
            Class<?> c = constants;
            for (int i = 0; i < parts.length - 1 && c != null; i++) {
                Class<?> next = null;
                for (Class<?> k : c.getClasses()) {
                    if (k.getSimpleName().equals(parts[i])) next = k;
                }
                c = next;
            }
            if (c != null) out = c.getField(parts[parts.length - 1]);
        } catch (Throwable ignored) {
            out = null;
        }
        fieldCache.put(path, out);
        return out;
    }

    /** The value at {@code path} (an enum as its name), or null. */
    Object value(String path) {
        Field f = field(path);
        if (f == null) return null;
        try {
            return f.get(null);
        } catch (Throwable e) {
            return null;
        }
    }

    double num(String path, double def) {
        Object v = value(path);
        return v instanceof Number && finite(((Number) v).doubleValue()) ? ((Number) v).doubleValue() : def;
    }

    boolean flag(String path, boolean def) {
        Object v = value(path);
        return v instanceof Boolean ? (Boolean) v : def;
    }

    String text(String path, String def) {
        Object v = value(path);
        if (v instanceof Enum) return ((Enum<?>) v).name();
        return v instanceof String ? (String) v : def;
    }

    /** Sets the static field at {@code path}; false when it is missing or the value does not fit. */
    boolean set(String path, Object value) {
        Field f = field(path);
        if (f == null) return false;
        try {
            f.set(null, value);
            return true;
        } catch (Throwable e) {
            return false;
        }
    }
}
