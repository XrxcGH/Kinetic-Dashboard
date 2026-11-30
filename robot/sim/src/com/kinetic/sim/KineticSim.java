package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.AssetProvider;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceProvider;
import com.kinetic.core.GamepadSink;
import com.kinetic.core.GamepadState;
import com.kinetic.core.HardwareMonitor;
import com.kinetic.core.HwSetHandler;
import com.kinetic.core.Json;
import com.kinetic.core.LogSink;
import com.kinetic.core.OpModeControl;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.KineticCore;
import com.kinetic.sim.BioBuzzConstants.Shooter;
import com.kinetic.sim.BioBuzzConstants.Vision;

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
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Laptop simulator of a Kinetic robot: runs the real Kinetic core with fake OpModes, physics, devices, gamepad injection,
 * a Limelight MJPEG stream, and the team's tunables, so the desktop app can be developed without a robot.
 *
 * Usage: java -cp out com.kinetic.sim.KineticSim [--port 5810] [--source DIR] [--storage DIR]
 */
public final class KineticSim {
    static final double DT = 0.02;
    // BIOBUZZ 2026-27 field (from the team's FieldModel): 141.348 in square, Pedro frame, origin at the RED audience corner.
    static final double FIELD = 141.348;
    // Aim point of each alliance's UP cell at match start (RED HIVE axis x = 57.924 in).
    static final double RED_GOAL_X = 57.924, RED_GOAL_Y = 54.156;
    static final double BLUE_GOAL_X = 83.424, BLUE_GOAL_Y = 87.192;
    // RED anchor start: centered on the HIVE axis, front touching the audience wall (front extent 9.77 in), facing the wall.
    static final double RED_START_X = 57.924, RED_START_Y = 9.77, RED_START_H = -Math.PI / 2;
    volatile boolean blue;

    double goalX() {
        return blue ? BLUE_GOAL_X : RED_GOAL_X;
    }

    double goalY() {
        return blue ? BLUE_GOAL_Y : RED_GOAL_Y;
    }

    final KineticCore core = KineticCore.get();
    final Random rnd = new Random(38063);
    final long startMs = System.currentTimeMillis();

    // pose (pedro frame, inches/radians) and Limelight results: read by the camera thread
    volatile double poseX = RED_START_X, poseY = RED_START_Y, heading = RED_START_H;
    volatile double llTx, llTy, llTa, llRange;
    volatile boolean llValid;

    // shooter
    double flywheelTps, targetTps, lastShotT, shotDip;
    int shots;
    boolean feeding, atSpeed, atSpeedNotified;
    double battery = 13.1;
    boolean lowBatteryNotified;
    final List<String> recordedRows = new ArrayList<String>();

    // gamepads (null = released)
    volatile GamepadState gamepad1, gamepad2;

    // OpMode state machine (only touched on the sim thread)
    final ConcurrentLinkedQueue<Runnable> commands = new ConcurrentLinkedQueue<Runnable>();
    String active;
    String state = "STOPPED";
    double stateT0;
    double loopMs = 20;

    // autonomous route following
    double[] route;
    int routeIdx;
    double routePause;
    int lap;

    // devices: name -> {power, positionTicks, velocityTps}
    final Map<String, double[]> motors = new LinkedHashMap<String, double[]>();
    final Map<String, double[]> crServos = new LinkedHashMap<String, double[]>();
    // device tester commands: name -> {prop code, value, time}
    final ConcurrentHashMap<String, double[]> testerCmds = new ConcurrentHashMap<String, double[]>();

    PrintWriter logFile;

    static final OpModeInfo[] OPMODES = {
            new OpModeInfo("Manual TeleOp", "0 Competition", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("00 Robot Check", "1 Start here", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Pinpoint Live", "1 Start here", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("BioBuzzRobot", "AutoShoot", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Limelight Diagnostic", "AutoShoot", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Shooter Tuner", "AutoShoot", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo(KineticCore.DEVICE_TESTER_OPMODE, "Kinetic", "TELEOP", "ANDROID_STUDIO"),
            new OpModeInfo("Auto Route Picker", "2 Autonomous", "AUTONOMOUS", "ANDROID_STUDIO"),
            new OpModeInfo("PedroPathingAuto_Forward", "", "AUTONOMOUS", "ANDROID_STUDIO"),
            new OpModeInfo("PedroPathingAuto_Strafe", "", "AUTONOMOUS", "ANDROID_STUDIO")};

    static final String[] ROUTES = {"self_shoot_only", "self_shoot_step_off", "self_anchor_shoot_park", "partner_safe_rear_wall_b6"};

    public static void main(String[] args) throws Exception {
        System.setProperty("java.awt.headless", "true");
        int port = KineticCore.DEFAULT_PORT;
        File source = null;
        File storage = new File("kinetic-sim-data");
        for (int i = 0; i < args.length; i++) {
            String a = args[i];
            if ((a.equals("--port") || a.equals("-p")) && i + 1 < args.length) port = Integer.parseInt(args[++i]);
            else if (a.equals("--source") && i + 1 < args.length) source = new File(args[++i]);
            else if (a.equals("--storage") && i + 1 < args.length) storage = new File(args[++i]);
            else if (a.equals("--help") || a.equals("-h")) {
                System.out.println("Usage: KineticSim [--port 5810] [--source DIR] [--storage DIR]");
                return;
            } else {
                System.err.println("Unknown argument: " + a);
            }
        }
        new KineticSim().run(port, source, storage);
    }

    void run(int port, final File source, File storage) throws Exception {
        if (!storage.isDirectory() && !storage.mkdirs()) throw new IOException("Cannot create " + storage);
        File robotLog = new File(storage, "robotControllerLog.txt");
        logFile = new PrintWriter(new OutputStreamWriter(new FileOutputStream(robotLog, true), "UTF-8"), true);
        final SimpleDateFormat logFmt = new SimpleDateFormat("MM-dd HH:mm:ss.SSS", Locale.US);

        core.setRobotInfo("Kinetic Simulator", "12.0", "sim", "Simulator", true);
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
                return "BioBuzz (sim)";
            }
        });
        core.setHardwareMonitor(new HardwareMonitor() {
            @Override
            public void sample(KineticCore c, boolean includeCurrent) {
                sampleHardware(c, includeCurrent);
            }
        });
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState s) {
                if (slot == 1) gamepad1 = s;
                else gamepad2 = s;
            }
        });
        core.camera("Limelight", new FakeCamera(this));
        for (String m : new String[]{"frontLeft", "frontRight", "backLeft", "backRight", "flywheel", "intakeMotor"}) {
            motors.put(m, new double[3]);
        }
        for (String s : new String[]{"feeder", "servoLeft", "servoRight"}) crServos.put(s, new double[3]);

        // team-style registrations before the server starts (saved overrides are applied at start)
        Kinetic.tunables(BioBuzzConstants.class);
        Kinetic.chooser("Auto/Route", ROUTES, ROUTES[0]);
        Kinetic.chooser("Auto/Alliance", new String[]{"RED", "BLUE"}, "RED");
        Kinetic.button("Shooter/Record row");
        Kinetic.toggle("Drive/Slow mode", false);
        Kinetic.number("Shooter/Offset tps", 0);

        core.setOpModes(Arrays.asList(OPMODES));
        core.start(port, storage);
        core.refreshDevices();
        System.out.println();
        System.out.println("Kinetic simulator running: http://localhost:" + core.port() + "/  (WebSocket ws://localhost:"
                + core.port() + "/ws)");
        System.out.println("Storage: " + storage.getAbsolutePath() + (source != null ? "   Source: " + source : ""));
        System.out.println("Press Ctrl+C to stop.");
        System.out.println();

        long next = System.nanoTime();
        int tick = 0;
        while (true) {
            long t0 = System.nanoTime();
            try {
                step(tick++);
            } catch (Throwable t) {
                core.logInternal("error", "Simulator step failed: " + t);
                t.printStackTrace();
            }
            loopMs = (System.nanoTime() - t0) / 1e6 + 19.0 + rnd.nextDouble() * 2;
            next += 20_000_000L;
            long sleep = (next - System.nanoTime()) / 1_000_000L;
            if (sleep > 0) Thread.sleep(sleep);
            else next = System.nanoTime();
        }
    }

    double t() {
        return (System.currentTimeMillis() - startMs) / 1000.0;
    }

    // ------------------------------------------------------------------------------------------------ OpModes

    final class SimOpModeControl implements OpModeControl {
        @Override
        public List<OpModeInfo> listOpModes() {
            return Arrays.asList(OPMODES);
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
        }
        core.setOpModeState(name, "STOPPED");
        if (why != null) core.log("info", "opmode", name + " " + why);
        // the SDK switches to its idle OpMode after a stop
        core.setOpModeState(KineticCore.STOP_OPMODE, "STOPPED");
    }

    void onInit() {
        shots = 0;
        atSpeedNotified = false;
        if (isAuto(active)) {
            String alliance = Kinetic.chooser("Auto/Alliance", new String[]{"RED", "BLUE"}, "RED");
            blue = "BLUE".equals(alliance);
            poseX = blue ? FIELD - RED_START_X : RED_START_X;
            poseY = blue ? FIELD - RED_START_Y : RED_START_Y;
            heading = blue ? RED_START_H + Math.PI : RED_START_H;
            route = buildRoute(active);
            Kinetic.path("Path", route);
        }
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            core.setHwSetHandler(new HwSetHandler() {
                @Override
                public String handle(String name, String prop, double value) {
                    return testerCommand(name, prop, value);
                }
            });
        }
    }

    void onStart() {
        routeIdx = 0;
        routePause = 0;
        lap = 0;
        core.log("info", "telemetry", active + " started");
        if (isAuto(active)) {
            String r = Kinetic.chooser("Auto/Route", ROUTES, ROUTES[0]);
            Kinetic.notify("info", "Autonomous started", active + ": route " + r + ", 30 s");
            Kinetic.selectTab("Auto");
        } else {
            Kinetic.notify("info", active + " started", "Hold the right trigger on gamepad 1 to spin up the shooter.");
        }
    }

    static boolean isAuto(String name) {
        for (OpModeInfo o : OPMODES) if (o.name.equals(name)) return "AUTONOMOUS".equals(o.flavor);
        return false;
    }

    double[] buildRoute(String opMode) {
        double x0 = poseX, y0 = poseY;
        if ("PedroPathingAuto_Forward".equals(opMode)) return new double[]{x0, y0, x0, y0 + 48};
        if ("PedroPathingAuto_Strafe".equals(opMode)) return new double[]{x0, y0, x0 + 48 * (x0 < 72 ? 1 : -1), y0};
        String r = Kinetic.chooser("Auto/Route", ROUTES, ROUTES[0]);
        // RED waypoints that keep clear of the HIVE frame (x 45.9..95.4, y 51.2..90.1); BLUE is the half-turn image.
        double[] red;
        if ("self_shoot_only".equals(r)) {
            red = new double[]{RED_START_X, RED_START_Y};
        } else if ("self_shoot_step_off".equals(r)) {
            red = new double[]{RED_START_X, RED_START_Y, RED_START_X, RED_START_Y + 14};
        } else if ("self_anchor_shoot_park".equals(r)) {
            red = new double[]{RED_START_X, RED_START_Y, 34, 22, 22, 48, 18, 80, 14, 106};
        } else {
            // partner_safe_rear_wall_b6: to the FLOWER on the RED wall, then back to shoot from the anchor
            red = new double[]{RED_START_X, RED_START_Y, 30, 30, 15, 47.3, 30, 30, RED_START_X, RED_START_Y + 4};
        }
        if (!blue) return red;
        double[] out = new double[red.length];
        for (int i = 0; i < red.length; i++) out[i] = FIELD - red[i];
        return out;
    }

    // ------------------------------------------------------------------------------------------------ simulation step

    void step(int tick) {
        Runnable r;
        while ((r = commands.poll()) != null) r.run();
        GamepadState g1 = gamepad1 != null ? gamepad1 : new GamepadState();
        boolean running = "RUNNING".equals(state);
        boolean active_ = running || "INIT".equals(state);
        double now = t();

        // ---- inputs (exercise the Kinetic API like team code does)
        String route = Kinetic.chooser("Auto/Route", ROUTES, ROUTES[0]);
        String alliance = Kinetic.chooser("Auto/Alliance", new String[]{"RED", "BLUE"}, "RED");
        blue = "BLUE".equals(alliance);
        boolean slow = Kinetic.toggle("Drive/Slow mode", false);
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
        double maxV = BioBuzzConstants.Robot.MAX_SPEED_IN_PER_SEC * (slow ? 0.4 : 1.0);
        double maxW = Math.toRadians(BioBuzzConstants.Robot.MAX_TURN_DEG_PER_SEC) * (slow ? 0.5 : 1.0);
        double range = Math.hypot(goalX() - poseX, goalY() - poseY);
        boolean wantSpin = false;
        feeding = false;
        double tableTps = shotTable(range) + offset;
        if (running && !isAuto(active) && !KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            vx = -g1.left_stick_y * maxV;
            vy = -g1.left_stick_x * maxV;
            omega = -g1.right_stick_x * maxW;
            if ("Shooter Tuner".equals(active)) {
                wantSpin = true;
                targetTps = tableTps;
            } else if (g1.right_trigger > 0.2) {
                wantSpin = true;
                targetTps = Shooter.MANUAL_TARGET_TPS + offset;
            }
            feeding = wantSpin && g1.a && flywheelTps >= Shooter.MANUAL_MIN_TPS;
            motors.get("intakeMotor")[0] = g1.right_bumper ? 1.0 : g1.left_bumper ? -0.5 : 0;
        } else if (running && isAuto(active) && this.route != null) {
            double autoT = now - stateT0;
            if (autoT > BioBuzzConstants.Auto.AUTO_DURATION_SEC) {
                stopOpMode("finished: the 30 s autonomous period ended");
            } else {
                double[] cmd = followRoute(range, tableTps);
                vx = cmd[0];
                vy = cmd[1];
                omega = cmd[2];
                wantSpin = cmd[3] > 0;
                feeding = cmd[4] > 0;
            }
        } else if (KineticCore.DEVICE_TESTER_OPMODE.equals(active) && active_) {
            applyTesterCommands(now);
        }
        if (!wantSpin && !KineticCore.DEVICE_TESTER_OPMODE.equals(active)) targetTps = Shooter.FLYWHEEL_IDLE_TPS;

        // ---- drive kinematics (field frame)
        double c = Math.cos(heading), s = Math.sin(heading);
        poseX = clamp(poseX + (vx * c - vy * s) * DT, 9, FIELD - 9);
        poseY = clamp(poseY + (vx * s + vy * c) * DT, 9, FIELD - 9);
        heading = wrap(heading + omega * DT);
        double fl = (vx - vy - omega * 10) / Math.max(1, maxV), fr = (vx + vy + omega * 10) / Math.max(1, maxV);
        double bl = (vx + vy - omega * 10) / Math.max(1, maxV), br = (vx - vy + omega * 10) / Math.max(1, maxV);
        if (!KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            setMotor("frontLeft", fl);
            setMotor("frontRight", fr);
            setMotor("backLeft", bl);
            setMotor("backRight", br);
        }

        // ---- flywheel physics: first-order lag toward F-scaled target, noise, dips when a ball is fed
        double ffScale = Shooter.FLYWHEEL_APPLY_PIDF ? Shooter.FLYWHEEL_PIDF_F / 12.5 : 0.9;
        double tau = 0.35 * 40.0 / Math.max(1.0, Shooter.FLYWHEEL_PIDF_P);
        double cmdTarget = KineticCore.DEVICE_TESTER_OPMODE.equals(active)
                ? motors.get("flywheel")[0] * 2800 : targetTps;
        double ss = cmdTarget * ffScale;
        if (cmdTarget <= 1) tau = 1.2; // coasting down
        flywheelTps += (ss - flywheelTps) * Math.min(1, DT / tau) + rnd.nextGaussian() * (cmdTarget > 0 ? 6 : 0.5);
        flywheelTps = Math.max(0, flywheelTps);
        atSpeed = targetTps > 0 && flywheelTps >= targetTps * (1 - Shooter.AT_SPEED_BELOW_FRAC) - Shooter.AT_SPEED_FLOOR_TPS
                && flywheelTps <= targetTps * (1 + Shooter.AT_SPEED_ABOVE_FRAC) + Shooter.AT_SPEED_FLOOR_TPS;
        boolean gated = Shooter.FEED_MODE == Shooter.FeedMode.CONTINUOUS || atSpeed;
        if (feeding && gated && now - lastShotT >= Shooter.FEED_SECONDS_PER_SHOT) {
            lastShotT = now;
            shots++;
            flywheelTps -= targetTps * Shooter.SHOT_DIP_FRAC * 2.5;
        }
        if (!KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            motors.get("flywheel")[0] = clamp(flywheelTps / 2800, 0, 1);
            crServos.get("feeder")[0] = feeding ? Shooter.FEEDER_FORWARD_POWER : 0;
            double intake = motors.get("intakeMotor")[0];
            crServos.get("servoLeft")[0] = intake;
            crServos.get("servoRight")[0] = -intake;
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

        // ---- battery: slow drain 13.1 -> 12.2 V over 15 minutes plus load sag
        double load = Math.abs(motors.get("flywheel")[0]) + (Math.abs(fl) + Math.abs(fr) + Math.abs(bl) + Math.abs(br)) / 4;
        double trend = Math.max(12.2, 13.1 - 0.9 * now / 900.0);
        battery = trend - 0.35 * load + rnd.nextGaussian() * 0.01;
        if (trend < 12.4 && !lowBatteryNotified) {
            lowBatteryNotified = true;
            Kinetic.notify("warn", "Low battery", String.format(Locale.US, "%.2f V: swap the battery before the next match",
                    battery));
        }

        // ---- Limelight (camera looks along heading + CAMERA_YAW_DEG)
        double camH = heading + Math.toRadians(Vision.CAMERA_YAW_DEG);
        double bearing = Math.atan2(goalY() - poseY, goalX() - poseX);
        double tx = -Math.toDegrees(wrap(bearing - camH));
        double ty = Math.toDegrees(Math.atan2(38.0 - Vision.CAMERA_HEIGHT_IN, range)) + 10 - Vision.CAMERA_PITCH_UP_DEG / 4;
        if (Vision.CAMERA_RESULTS_ROLLED_180) {
            tx = -tx;
            ty = -ty;
        }
        llValid = Math.abs(tx) < 29.8 && range < 130;
        llTx = llValid ? tx + rnd.nextGaussian() * 0.15 : 0;
        llTy = llValid ? ty + rnd.nextGaussian() * 0.1 : 0;
        llTa = llValid ? clamp(2400.0 / (range * range), 0.01, 10) : 0;
        llRange = range;

        // ---- topics
        Kinetic.put("Shooter/TargetTps", targetTps);
        Kinetic.put("Shooter/VelocityTps", flywheelTps);
        Kinetic.put("Shooter/RangeIn", range);
        Kinetic.put("Shooter/AtSpeed", atSpeed);
        Kinetic.put("Shooter/Shots", shots);
        Kinetic.put("Limelight/tx", llTx);
        Kinetic.put("Limelight/ty", llTy);
        Kinetic.put("Limelight/ta", llTa);
        Kinetic.put("Limelight/valid", llValid);
        Kinetic.put("Limelight/tags", llValid ? new String[]{"24"} : new String[0]);
        Kinetic.put("Limelight/rangeIn", llValid ? range : 0);
        Kinetic.put("Drive/HeadingDeg", Math.toDegrees(heading));
        Kinetic.pose("Robot", poseX, poseY, heading);
        if (tick % 10 == 0) {
            // Only what changes: the field itself is drawn by the app (BIOBUZZ 2026-27 from the robot code's field model).
            Kinetic.field("Overlay")
                    .circle(goalX(), goalY(), 2.0, blue ? "#4a78b5" : "#c8553d")
                    .line(new double[]{poseX, poseY, goalX(), goalY()}, llValid ? "#7cc69a" : "#7a756c")
                    .send();
        }
        if (tick % 50 == 0) Kinetic.put("Robot/Battery", round2(battery));
        if (!isAuto(active) || !active_) {
            if (tick % 5 == 0) trail();
        }

        // ---- telemetry (like telemetry.update() in the OpMode loop)
        if (active_) publishTelemetry(g1, range, route, alliance);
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

    double[] followRoute(double range, double tableTps) {
        double[] out = new double[5];
        if (routeIdx * 2 + 3 >= route.length) {
            lap++;
            if (lap >= BioBuzzConstants.Auto.LAPS || route.length <= 4) {
                // park and hold
                return out;
            }
            routeIdx = 0;
            poseX = route[0];
            poseY = route[1];
        }
        if (routePause > 0) {
            routePause -= DT;
            out[3] = 1;
            targetTps = tableTps;
            out[4] = atSpeed ? 1 : 0;
            // turn the shooter (back of the robot, camera side) toward the goal
            double want = Math.atan2(goalY() - poseY, goalX() - poseX) - Math.toRadians(Vision.CAMERA_YAW_DEG);
            out[2] = clamp(wrap(want - heading) * 4, -3, 3);
            return out;
        }
        double tx = route[routeIdx * 2 + 2], ty = route[routeIdx * 2 + 3];
        double dx = tx - poseX, dy = ty - poseY;
        double d = Math.hypot(dx, dy);
        if (d < 1.5) {
            routeIdx++;
            boolean shootStop = ty >= 90;
            if (shootStop) routePause = BioBuzzConstants.Auto.SETTLE_SEC + 2.2;
            return out;
        }
        double v = Math.min(BioBuzzConstants.Auto.CRUISE_SPEED_IN_PER_SEC, d * 3);
        double fx = dx / d * v, fy = dy / d * v;
        double c = Math.cos(heading), s = Math.sin(heading);
        out[0] = fx * c + fy * s;
        out[1] = -fx * s + fy * c;
        double want = Math.atan2(dy, dx);
        out[2] = clamp(wrap(want - heading) * 3, -3, 3);
        out[3] = ty >= 80 ? 1 : 0; // spin up on the way to a shooting pose
        if (out[3] > 0) targetTps = tableTps;
        return out;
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

    void publishTelemetry(GamepadState g1, double range, String route, String alliance) {
        List<String[]> items = new ArrayList<String[]>();
        List<Object[]> caps = new ArrayList<Object[]>();
        boolean init = "INIT".equals(state);
        if (init) {
            add(items, caps, "Status", "Initialized; press START", null);
            if (isAuto(active)) {
                add(items, caps, "Route", route, null);
                add(items, caps, "Alliance", alliance, null);
            }
        }
        if (KineticCore.DEVICE_TESTER_OPMODE.equals(active)) {
            add(items, caps, "Device Tester", "Send commands from Kinetic (Devices tab).", null);
            for (Map.Entry<String, double[]> e : testerCmds.entrySet()) {
                add(items, caps, e.getKey(), String.format(Locale.US, "%s %.2f", propName((int) e.getValue()[0]),
                        e.getValue()[1]), null);
            }
            items.add(new String[]{null, "Motors stop 1 s after the last power command (dead-man)."});
        } else {
            add(items, caps, "Flywheel", String.format(Locale.US, "%.0f / %.0f tps%s", flywheelTps, targetTps,
                    atSpeed ? " (at speed)" : ""), null);
            add(items, caps, "Shoot speed", fmt0(targetTps) + " tps", targetTps);
            add(items, caps, "Flywheel (tps)", fmt0(flywheelTps), flywheelTps);
            add(items, caps, "Heading / pitch / roll (deg)", String.format(Locale.US, "%.1f / %.1f / %.1f",
                    Math.toDegrees(heading), rnd.nextGaussian() * 0.2, rnd.nextGaussian() * 0.2), null);
            add(items, caps, "Limelight", llValid ? String.format(Locale.US, "tag 24, tx %.1f, range %.1f in", llTx, range)
                    : "no tag", null);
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
            }
        }
        core.publishTelemetry(active, items, caps);
    }

    static void add(List<String[]> items, List<Object[]> caps, String k, String v, Object raw) {
        items.add(new String[]{k, v});
        caps.add(new Object[]{k, raw != null ? raw : v});
    }

    // ------------------------------------------------------------------------------------------------ devices

    List<DeviceInfo> devices() {
        List<DeviceInfo> l = new ArrayList<DeviceInfo>();
        String mc = "com.qualcomm.hardware.lynx.LynxDcMotorController";
        l.add(new DeviceInfo("frontLeft", "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx", "Control Hub, port 0", 0));
        l.add(new DeviceInfo("backLeft", "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx", "Control Hub, port 1", 1));
        l.add(new DeviceInfo("frontRight", "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx", "Control Hub, port 2", 2));
        l.add(new DeviceInfo("backRight", "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx", "Control Hub, port 3", 3));
        l.add(new DeviceInfo("flywheel", "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx", "Expansion Hub 2, port 0", 0));
        l.add(new DeviceInfo("intakeMotor", "DcMotor", "com.qualcomm.robotcore.hardware.DcMotorImplEx", "Expansion Hub 2, port 1", 1));
        l.add(new DeviceInfo("feeder", "CRServo", "com.qualcomm.robotcore.hardware.CRServoImplEx", "Control Hub, servo port 0", 0));
        l.add(new DeviceInfo("servoLeft", "CRServo", "com.qualcomm.robotcore.hardware.CRServoImplEx", "Control Hub, servo port 1", 1));
        l.add(new DeviceInfo("servoRight", "CRServo", "com.qualcomm.robotcore.hardware.CRServoImplEx", "Control Hub, servo port 2", 2));
        l.add(new DeviceInfo("pinpoint", "Pinpoint", "com.qualcomm.hardware.gobilda.GoBildaPinpointDriver", "Control Hub, I2C bus 1, address 0x31", null));
        l.add(new DeviceInfo("limelight", "Limelight", "com.qualcomm.hardware.limelightvision.Limelight3A", "Ethernet over USB, 172.29.0.1", null));
        l.add(new DeviceInfo("imu", "IMU", "com.qualcomm.hardware.rev.RevHubImuImpl", "Control Hub, I2C bus 0, address 0x28", null));
        l.add(new DeviceInfo("Control Hub", "LynxModule", "com.qualcomm.hardware.lynx.LynxModule", "Embedded; module 173", null));
        l.add(new DeviceInfo("Expansion Hub 2", "LynxModule", "com.qualcomm.hardware.lynx.LynxModule", "RS485; module 2", null));
        l.add(new DeviceInfo("Control Hub voltage", "VoltageSensor", "com.qualcomm.hardware.lynx.LynxVoltageSensor", "Embedded; module 173", null));
        if (mc.isEmpty()) l.clear();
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
            if (includeCurrent) c.putHardware(n + "/current", round3(Math.abs(m[0]) * 4.2 + 0.05 + rnd.nextDouble() * 0.05));
        }
        for (Map.Entry<String, double[]> e : crServos.entrySet()) {
            c.putHardware("HW/" + e.getKey() + "/power", round3(e.getValue()[0]));
        }
    }

    static final int P_POWER = 1, P_VELOCITY = 2;

    static String propName(int p) {
        return p == P_POWER ? "power" : "velocity";
    }

    String testerCommand(String name, String prop, double value) {
        if ("stop".equals(prop)) {
            testerCmds.clear();
            commands.add(new Runnable() {
                @Override
                public void run() {
                    for (double[] m : motors.values()) m[0] = 0;
                    for (double[] s : crServos.values()) s[0] = 0;
                }
            });
            return "All devices stopped";
        }
        boolean isMotor = motors.containsKey(name), isCr = crServos.containsKey(name);
        if (!isMotor && !isCr) {
            for (DeviceInfo d : devices()) {
                if (d.name.equals(name)) {
                    throw new IllegalArgumentException("'" + name + "' (" + d.type + ") is not a motor, servo, or"
                            + " continuous servo; the device tester drives only those");
                }
            }
            throw new IllegalArgumentException("No motor, servo, or continuous servo named '" + name
                    + "' in the active configuration");
        }
        if ("power".equals(prop)) {
            double v = clamp(value, -1, 1);
            testerCmds.put(name, new double[]{P_POWER, v, t()});
            return name + " power " + v;
        }
        if ("velocity".equals(prop)) {
            if (!isMotor) throw new IllegalArgumentException("'" + name + "' does not support velocity control");
            testerCmds.put(name, new double[]{P_VELOCITY, value, t()});
            return name + " velocity " + value + " ticks/s";
        }
        if ("position".equals(prop)) {
            throw new IllegalArgumentException("'" + name + "' is not a servo; set its power instead");
        }
        throw new IllegalArgumentException("Unknown property '" + prop + "'");
    }

    void applyTesterCommands(double now) {
        for (double[] m : motors.values()) m[0] = 0;
        for (double[] s : crServos.values()) s[0] = 0;
        for (Map.Entry<String, double[]> e : testerCmds.entrySet()) {
            double[] cmd = e.getValue();
            if (now - cmd[2] > 1.0) {
                testerCmds.remove(e.getKey());
                core.log("info", "telemetry", e.getKey() + " stopped (no command for 1 s)");
                continue;
            }
            double[] m = motors.get(e.getKey());
            if (m != null) m[0] = cmd[0] == P_POWER ? cmd[1] : clamp(cmd[1] / 2800, -1, 1);
            double[] s = crServos.get(e.getKey());
            if (s != null) s[0] = cmd[1];
        }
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
}
