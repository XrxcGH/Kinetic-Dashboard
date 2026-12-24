// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.interop.InteropDemo;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.OdometryErrorModel;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.kinetic.sim.SimMath.fmt0;

/** The simulator's command line: the options, their --help, and the simulator they describe. */
final class SimOptions {
    static final String NO_FAKE_LIMELIGHT = "--no-fake-limelight";
    static final String TAG_LAYOUT_USAGE = "Usage: KineticSim --sim-camera --tag-layout FILE (a tag layout JSON file,"
            + " such as app/src/field/tagLayouts/decode.json)";

    /**
     * The storage folder when --storage is not given. The Kinetic app sets it instead of the option: on Windows, Java
     * reads the command line in the laptop's code page, which cannot hold every folder name, but the environment as
     * Unicode.
     */
    static final String STORAGE_ENV = "KINETIC_SIM_STORAGE";

    int port = KineticCore.DEFAULT_PORT;
    private int fallbackPort = KineticCore.FALLBACK_PORT;
    private boolean portBusy, localOnly;
    private List<String> coexist = new ArrayList<String>();
    File source;
    File storage = defaultStorage(System.getenv(STORAGE_ENV));
    private File examples;
    private boolean demoGamepad;
    private String profile = PROFILE_DEMO;
    private File motorCatalog;
    /** --seed and --hubs, or null for the profile's default. */
    private Long seedArg;
    private Integer hubArg;
    private List<String> faults = Collections.emptyList();
    private boolean simCamera;
    private OdometryErrorModel.Preset odometryError = OdometryErrorModel.OFF;
    private boolean fakeLimelight = true;
    private String tagLayout;
    private boolean headless, physicsFlywheel;
    /** --speed, or null when it is not given. */
    private Double speed;
    private boolean lowBattery, interopDemo;
    private String season;
    private final Map<String, String> seasonParams = new LinkedHashMap<String, String>();

    private SimOptions() {
    }

    static File defaultStorage(String env) {
        return new File(env == null || env.trim().isEmpty() ? "kinetic-sim-data" : env);
    }

    /** The options in {@code args}, or null after --help. A wrong value ends the program with exit code 2. */
    static SimOptions parse(String[] args) {
        SimOptions o = new SimOptions();
        return o.read(args) ? o : null;
    }

    private static void fail(String... lines) {
        for (String l : lines) System.err.println(l);
        System.exit(2);
    }

    /** Reads the options in order; false after --help. */
    private boolean read(String[] args) {
        for (int i = 0; i < args.length; i++) {
            String a = args[i];
            if ((a.equals("--port") || a.equals("-p")) && i + 1 < args.length) port = Integer.parseInt(args[++i]);
            else if (a.equals("--fallback-port") && i + 1 < args.length) fallbackPort = Integer.parseInt(args[++i]);
            else if (a.equals("--interop-demo")) interopDemo = true;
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
            else if (a.equals("--sim-camera")) simCamera = true;
            else if (a.equals(NO_FAKE_LIMELIGHT)) fakeLimelight = false;
            else if (a.equals("--tag-layout")) {
                if (i + 1 >= args.length) fail(TAG_LAYOUT_USAGE);
                tagLayout = args[++i];
            } else if (a.equals("--headless")) headless = true;
            else if (a.equals("--physics-flywheel")) physicsFlywheel = true;
            else if (a.equals("--speed") && i + 1 < args.length) {
                String s = args[++i];
                speed = parseSpeed(s);
                if (speed == null) fail("--speed needs max or a number from 0.1 to 100, got \"" + s + "\".");
            } else if (a.equals("--low-battery")) lowBattery = true;
            else if (a.equals("--season") && i + 1 < args.length) season = args[++i];
            else if (a.equals("--season-param") && i + 1 < args.length) {
                String err = SeasonPack.addParam(args[++i], seasonParams);
                if (err != null) fail(err);
            } else if (a.equals("--odometry-error") && i + 1 < args.length) {
                String s = args[++i];
                odometryError = OdometryErrorModel.preset(s);
                if (odometryError == null) {
                    fail("--odometry-error needs " + OdometryErrorModel.ids() + ", got \"" + s + "\".");
                }
            } else if (a.equals("--seed") && i + 1 < args.length) {
                String s = args[++i];
                try {
                    seedArg = Long.parseLong(s.trim());
                } catch (NumberFormatException e) {
                    fail("--seed needs a whole number, got \"" + s + "\".");
                }
            } else if (a.equals("--hubs") && i + 1 < args.length) {
                String s = args[++i];
                hubArg = SimHubs.parseHubCount(s);
                if (hubArg == null) {
                    fail("--hubs needs a whole number from 1 to " + SimHubs.MAX_HUBS + ", got \"" + s + "\".");
                }
            } else if (a.equals("--faults") && i + 1 < args.length) {
                try {
                    faults = SimHubs.parseFaults(args[++i]);
                } catch (IllegalArgumentException e) {
                    fail(e.getMessage());
                }
            } else if (a.equals("--fault") && i + 1 < args.length) {
                HandLift.readFault(args[++i]);
            } else if (a.equals("--help") || a.equals("-h")) {
                printHelp();
                return false;
            } else {
                System.err.println("Unknown argument: " + a);
            }
        }
        return true;
    }

    private static void printHelp() {
        System.out.println("Usage: KineticSim [--port 5810] [--fallback-port 5812] [--port-busy] [--source DIR]"
                + " [--storage DIR] [--examples DIR] [--demo-gamepad] [--coexist IDS]"
                + " [--profile demo|drive|mechanisms|template] [--motor-catalog FILE] [--seed N] [--hubs N]"
                + " [--faults F] [--sim-camera] [--tag-layout FILE] [--no-fake-limelight]");
        System.out.println("       [--headless] [--speed max|N] [--physics-flywheel]");
        System.out.println("       [--low-battery] [--local-only] [--exit-with-parent]");
        System.out.println("       [--season FILE|none] [--season-param NAME=VALUE]");
        System.out.println("       [--odometry-error off|calibrated|typical|rough]");
        System.out.println("       [--fault envelope] (with --profile mechanisms): the lift's upper hard stop"
                + " moves to " + fmt0(HandLift.ENVELOPE_FAULT_TOP_IN) + " in, past the 29 in expansion height");
        usage("--fallback-port N", "the port to use when --port is in use (default "
                + KineticCore.FALLBACK_PORT + ")");
        usage("--port-busy", "hold --port with a stand-in server that answers 404, so the simulator"
                + " starts on the fallback port");
        usage("--storage DIR", "the folder for tunables, autos, layouts, and logs (default: the environment variable "
                + STORAGE_ENV + ", else kinetic-sim-data)");
        usage("--local-only", "listen on 127.0.0.1 only, so no other computer can connect");
        usage("--exit-with-parent", "stop when standard input closes (for a program that runs the simulator)");
        usage("--coexist IDS", "report these tool ids (comma-separated, for example"
                + " ftcDashboard,panels,nextFtc) in hello.coexist (default: none)");
        usage("--demo-gamepad", "start with the \"" + KineticSim.DEMO_GAMEPAD + "\" toggle on: the gamepad monitor"
                + " shows moving demo input (the robot does not move)");
        usage("--profile P", "demo (default): the demo robot; drive: adds the \""
                + KineticCore.DRIVE_TUNING_OPMODE + "\" OpMode on a simulated mecanum drive; mechanisms: adds"
                + " the \"" + KineticCore.MECHANISM_TUNING_OPMODE + "\" OpMode, a two-motor lift with a limit"
                + " switch, an arm, a wrist servo, a launcher flywheel, and a turret (default --hubs 3)"
                + "; template: the Kinetic starter template's robot (its topics, tunables, and OpModes on the"
                + " drive plant, no game mechanisms; default --examples robot/sim/assets/template/kinetic)");
        usage("", "with --profile template, four generic AprilTags (ids " + TemplateRobot.LOW_FIRST_TAG
                + " to " + (TemplateRobot.LOW_FIRST_TAG + 3) + ", " + fmt0(TemplateRobot.LOW_TAG_SIZE_IN)
                + " in) stand on a post at the field's center, " + fmt0(TemplateRobot.LOW_TAG_Z_IN)
                + " in up, one facing each wall, beside the demo tags, so the template's level camera sees"
                + " a tag from the start pose; --sim-camera --tag-layout F replaces both. The template's"
                + " OpModes publish their resolved hardware selection as Setup/<target id> topics at INIT,"
                + " and \"" + KineticCore.DEVICE_TESTER_OPMODE + "\" drives the four drive motors");
        usage("--motor-catalog F", "motor catalog JSON for the physics profiles (the run-sim scripts pass"
                + " app/shared/motorCatalog.json when it exists)");
        usage("--seed N", "seed of every noise source (default " + KineticSim.SIM_SEED + " for the demo, 1 for the"
                + " other profiles)");
        usage("--hubs N", "1 to " + SimHubs.MAX_HUBS + " hubs (default " + SimHubs.DEFAULT_HUBS + ", "
                + MechanismRig.HUBS + " with --profile mechanisms): 1 is the Control Hub only (the flywheel"
                + " and intake motor then report no hub), 3 adds \"Expansion Hub 3\", and 4 adds a fourth hub"
                + " with a long name (for layout checks)");
        usage("--faults F", "turn fault toggles on at start: all, or a comma-separated list of "
                + String.join(", ", SimHubs.FAULTS) + "; the brownout then repeats every "
                + fmt0(SimHubs.BROWNOUT_REPEAT_SEC) + " s, and every hub after the Control Hub reports bulk"
                + " reads OFF (for UI audits)");
        usage("--sim-camera", "adds the second camera below and allows --tag-layout (the Limelight always"
                + " reports what the simulated camera, " + SimCamera.LIMELIGHT_3A + ", sees: frustum,"
                + " incidence, every corner in the image, range, and area)");
        usage("", "with --sim-camera, a second camera, \"" + SimColorTarget.CAMERA + "\" (" + SimCamera.WEBCAM_640
                + "), shows game pieces of three colors and publishes " + SimColorTarget.CAMERA + "/box/* for"
                + " the ones inside the " + SimColorTarget.GROUP + " thresholds");
        usage("--tag-layout F", "with --sim-camera: a tag layout file (app/src/field/tagLayouts/*.json) whose"
                + " posed tags replace the demo tags; tags with no field pose are skipped");
        usage("--no-fake-limelight", "do not start the fake Limelight REST server (the app's Limelight tools"
                + " then report that the robot has no Limelight proxy)");
        usage("--headless", "every timer reads simulated time, so a run with the same --seed gives the same"
                + " output");
        usage("--speed S", "max: no pacing sleep (as fast as the laptop runs), or 0.1 to 100 times real time"
                + " (default 1); timers read simulated time when S is not 1");
        usage("--physics-flywheel", "the flywheel runs on a motor plant whose game pieces take energy from it,"
                + " on the simulated battery, held by KineticMechanismControl (gains \"" + PhysicsFlywheel.CONTROL
                + "\") in RUN_WITHOUT_ENCODER; adds the hood servo and " + PhysicsFlywheel.EXIT_SPEED + "; with"
                + " --profile mechanisms the launcher gets the same load, so BURST shows speed dips");
        usage("--low-battery", "the demo battery rests at " + KineticSim.LOW_BATTERY_REST_V + " V instead of "
                + KineticSim.BATTERY_REST_V + " V, so the low-battery notice and warnings show (it sags further under"
                + " load)");
        usage("--interop-demo", "add synthetic stand-ins for other FTC libraries, mirrored through Kinetic's"
                + " adapters: an FTC Dashboard-style packet and field drawing (Dash/* and Field/Dash/Overlay),"
                + " and \"" + InteropDemo.THEN_TELEOP + "\" as the TeleOp that \""
                + InteropDemo.AUTO + "\" selects when it ends");
        usage("--season F", "a season pack (" + SeasonPack.FORMAT + ", app/shared/seasons/*.season.json):"
                + " the AUTO notices and auto-stop use its AUTO seconds, the Kinetic Auto robot holds at most"
                + " its possession max and starts with its preload, Sim/Held is published, and Shooter/Shots"
                + " gets the launchCount role; none runs without a pack, as when --season is not given (the"
                + " run-sim scripts pass the BIOBUZZ pack by default)");
        usage("--season-param P", "NAME=VALUE sets a pack param (repeatable; a later one wins; null clears"
                + " it): " + SeasonPack.TIP_THRESHOLD + "=N turns on the demo CELL model (Sim/Score/Tips and"
                + " Sim/Score/CellCount), and " + SeasonPack.FIRST_TIP_LAUNCHES + "=N sets the pieces for the"
                + " first tip (default: " + SeasonPack.TIP_THRESHOLD + ")");
        usage("--odometry-error P", OdometryErrorModel.ids() + " (default off): Field/Robot becomes the"
                + " modeled estimate of two odometry pods and an IMU (pod scale, offset, scrub, and slip,"
                + " plus IMU scale, bias, and noise), so it drifts from Field/Truth with distance and turning"
                + " (the presets are estimates)");
        System.out.println("  Fault toggles (Sim/Fault/...) and the \"" + SimHubs.LOOP_DELAY + "\" number can"
                + " also be changed from the app while the simulator runs.");
        System.out.println("  The Robot Check's sensors: \"" + SimTesterSensors.TOUCH_TOGGLE + "\" presses \""
                + SimTesterSensors.TOUCH + "\", and \"" + SimTesterSensors.DISTANCE_NUMBER + "\" sets what \""
                + SimTesterSensors.DISTANCE + "\" reads.");
    }

    /** --speed's value: "max" ({@link KineticSim#SPEED_MAX}) or a number from 0.1 to 100; null when it is neither. */
    static Double parseSpeed(String s) {
        if (s == null) return null;
        String t = s.trim();
        if (t.equalsIgnoreCase("max")) return KineticSim.SPEED_MAX;
        try {
            double v = Double.parseDouble(t);
            return v >= 0.1 && v <= 100 ? v : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** A --speed value for messages ("2", "0.5"). */
    static String speedText(double v) {
        return v == Math.rint(v) ? String.valueOf((long) v) : String.valueOf(v);
    }

    /** --profile values. */
    static final String PROFILE_DEMO = "demo", PROFILE_DRIVE = "drive", PROFILE_MECHANISMS = "mechanisms";
    static final String PROFILE_TEMPLATE = "template";
    static final String[] PROFILES = {PROFILE_DEMO, PROFILE_DRIVE, PROFILE_MECHANISMS, PROFILE_TEMPLATE};

    static boolean isProfile(String p) {
        return Arrays.asList(PROFILES).contains(p);
    }

    /** --seed default: the demo keeps its fixed {@link KineticSim#SIM_SEED}; every other profile starts from 1. */
    static long defaultSeed(String profile) {
        return PROFILE_DEMO.equals(profile) ? KineticSim.SIM_SEED : 1L;
    }

    /** --hubs default: the mechanisms profile has more motors than two hubs have ports, so it starts with three. */
    static int defaultHubs(String profile) {
        return PROFILE_MECHANISMS.equals(profile) ? MechanismRig.HUBS : SimHubs.DEFAULT_HUBS;
    }

    /** One option line of --help: the option, padded to a column, then what it does. */
    private static void usage(String option, String text) {
        System.out.println(String.format(Locale.US, "  %-18s %s", option, text));
    }

    /** The simulator these options describe, ready for {@link KineticSim#run}. */
    KineticSim build() {
        if (!isProfile(profile)) {
            fail("Unknown --profile \"" + profile + "\": use demo, drive, mechanisms, or template.");
        }
        long seed = seedArg != null ? seedArg : defaultSeed(profile);
        MotorModel.Catalog catalog = null;
        if (!PROFILE_DEMO.equals(profile) || physicsFlywheel) {
            catalog = MotorModel.Catalog.load(motorCatalog);
            for (String w : catalog.warnings()) System.err.println(w);
            System.out.println(catalog.summary() + "; seed " + seed);
        }
        int hubCount = hubArg != null ? hubArg : defaultHubs(profile);
        KineticSim sim = new KineticSim();
        sim.applySeed(seed);
        if (PROFILE_MECHANISMS.equals(profile)) {
            // before the hubs: they map every configured motor (the mechanism ones too) to its hub
            sim.mechRig = new MechanismRig(catalog, SimDevices.configuredDevices(), physicsFlywheel, true);
            System.out.println("Mechanisms profile: a two-motor lift (" + MechanismRig.LIFT_LEFT + ", "
                    + MechanismRig.LIFT_RIGHT + " mounted mirrored, so the robot code runs it REVERSE; limit switch "
                    + MechanismRig.LIFT_DOWN + "), an arm (" + MechanismRig.ARM + "), a wrist servo ("
                    + MechanismRig.WRIST + "), a launcher flywheel (" + MechanismRig.LAUNCHER + "), and a turret ("
                    + MechanismRig.TURRET + ", on a slip ring) on " + hubCount + " hubs; select \""
                    + KineticCore.MECHANISM_TUNING_OPMODE + "\" to run tests");
        }
        HandLift.applyFault(sim.mechRig);
        sim.simHubs = new SimHubs(sim, hubCount);
        sim.simHubs.startWith(faults);
        if (PROFILE_DRIVE.equals(profile)) {
            DrivePlant.Truth truth = driveRig(sim, catalog, seed);
            System.out.println("Drive profile: generic " + (truth.tank ? "tank" : "mecanum") + " drive, "
                    + truth.localizer + " localizer; select \"" + KineticCore.DRIVE_TUNING_OPMODE + "\" to run tests"
                    + (sim.driveRig.hardwareMap() == null ? " (fake team classes not compiled in)" : ""));
        }
        if (PROFILE_TEMPLATE.equals(profile)) {
            driveRig(sim, catalog, seed);
            sim.templateRobot = new TemplateRobot(sim, seed, catalog);
            if (examples == null) examples = TemplateRobot.findExamples();
            System.out.println(sim.templateRobot.summary());
        }
        sim.simClock = headless || speed != null && speed != 1;
        if (speed != null) sim.speed = speed;
        if (sim.simClock) {
            System.out.println("Headless: every timer reads simulated time"
                    + (sim.paced() ? ", at " + speedText(sim.speed) + " times real time"
                    : ", as fast as the laptop runs (no pacing sleep)") + "; seed " + seed);
        }
        if (physicsFlywheel) {
            sim.physicsFlywheel = new PhysicsFlywheel(catalog, sim.mechRig);
            System.out.println("Physics flywheel: " + Hardware.FLYWHEEL + " on a motor plant with a game-piece load,"
                    + " held by KineticMechanismControl (gains \"" + PhysicsFlywheel.CONTROL + "\"), a hood servo ("
                    + PhysicsFlywheel.HOOD + "), and " + PhysicsFlywheel.EXIT_SPEED
                    + (sim.mechRig != null ? "; the launcher has the same load, so a BURST shows speed dips" : ""));
        }
        if (lowBattery) {
            sim.batteryRestV = KineticSim.LOW_BATTERY_REST_V;
            sim.battery = KineticSim.LOW_BATTERY_REST_V;
            System.out.println("Low battery: the demo battery rests at " + KineticSim.LOW_BATTERY_REST_V + " V");
        }
        sim.examplesDir = examples;
        sim.demoGamepadDefault = demoGamepad;
        sim.fallbackPort = fallbackPort;
        sim.portBusy = portBusy;
        sim.localOnly = localOnly;
        sim.coexistIds = coexist;
        sim.vision.simCameraGate = simCamera;
        if (simCamera) {
            System.out.println("--sim-camera: the Webcam camera and --tag-layout are on (the Limelight reports what "
                    + SimCamera.limelight3A() + " sees)");
        }
        sim.vision.fakeLimelightOn = fakeLimelight;
        if (tagLayout != null) {
            if (!simCamera) {
                fail("--tag-layout needs --sim-camera: the simulated camera decides which of the layout's tags are"
                        + " seen.", TAG_LAYOUT_USAGE);
            }
            sim.vision.simLayoutTags = loadTagLayout(new File(tagLayout));
        }
        sim.interopDemo = interopDemo;
        sim.odometry.useError(odometryError);
        if (sim.odometry.error != null) {
            System.out.println("Odometry error: Field/Robot is the modeled estimate (" + sim.odometry.error.summary()
                    + "); Field/Truth is the true pose; seed " + seed);
        }
        if (season != null && !SeasonPack.NONE.equalsIgnoreCase(season.trim())) {
            List<String> notes = new ArrayList<String>();
            sim.season = SeasonPack.load(new File(season), seasonParams, notes);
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
        return sim;
    }

    /** Gives {@code sim} a drive rig with the generic drive's true values, and returns them. */
    private static DrivePlant.Truth driveRig(KineticSim sim, MotorModel.Catalog catalog, long seed) {
        DrivePlant.Truth truth = new DrivePlant.Truth();
        sim.driveRig = new DriveRig(truth, catalog.get(truth.motorId), seed, sim.simHubs, sim.simGamepads);
        return truth;
    }

    /**
     * The tags of a --tag-layout file, or null when none has a field pose (one line says so, and the demo tags stay).
     * Stops the simulator with a clear message when the file cannot be read.
     */
    static SimCamera.Tag[] loadTagLayout(File f) {
        SimCamera.Layout layout;
        try {
            layout = SimCamera.loadLayout(f, KineticSim.FIELD);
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
}
