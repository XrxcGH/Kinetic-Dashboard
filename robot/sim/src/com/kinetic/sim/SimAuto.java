// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticAutoPlan;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommandFactory;
import com.kinetic.auto.KineticCommands;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticFrames;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.core.AutoFiles;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * The simulator's "Kinetic Auto" OpMode: runs Auto Builder autos with {@link KineticAuto} on the simulated robot, like
 * a team's {@code KineticAutoOpMode} subclass on a real one (init: configure; init_loop: chooser, hot reload, preview;
 * start; loop: update; stop).
 * <ul>
 *   <li>{@link SimDrivetrain}: the sim's holonomic physics as a {@link KineticDrivetrain}. Field-relative commands
 *   become target velocities that the robot reaches under acceleration limits, so the controller has real lag to
 *   correct.</li>
 *   <li>Named commands that drive the sim's mechanisms: {@code spinUp} (flywheel to launch speed), {@code intake} (a
 *   command: the intake runs and pieces arrive until the robot holds {@link #capacity}; it also ends when its path
 *   marker or its deadline or race group ends, or when another command turns the intake off, and it leaves the intake
 *   off), {@code stopIntake} (intake off; older autos use it), and {@code score} (intake off, spins up, waits until at
 *   speed, feeds until the robot holds no pieces or {@link #SCORE_TIMEOUT_S} passes). Each one logs what it did
 *   (source "auto").</li>
 *   <li>Files: the runtime's endpoints serve {@code <--storage>/autos} (the SD card folder). On the first run (no such
 *   folder yet) the example project, paths, and autos from {@code robot/sim/assets/kinetic} are copied there.</li>
 * </ul>
 * Everything here runs on the simulator thread (KineticSim.step), the "OpMode thread" KineticAuto expects.
 */
final class SimAuto {
    static final String OPMODE = "Kinetic Auto";
    /** Pieces the robot can hold without a season pack; it then starts every auto with a full load (the preload). */
    static final int CAPACITY = 3;
    /** The score command gives up after this long (s). */
    static final double SCORE_TIMEOUT_S = 4.0;
    /** Drivetrain acceleration limits of the simulated robot (in/s², rad/s²). */
    static final double MAX_ACCEL_IN = 160.0, MAX_ALPHA_RAD = 24.0;
    /** A drive command older than this (s) counts as stale and the robot brakes (like a motor dead-man). */
    static final double COMMAND_TIMEOUT_S = 0.25;

    final KineticSim sim;
    final SimDrivetrain drivetrain = new SimDrivetrain();

    // mechanisms (read by KineticSim.step)
    boolean spinLatched;   // spinUp: keep the flywheel at launch speed
    boolean scoring;       // a score command runs (flywheel on)
    boolean feedRequest;   // score wants to feed now
    boolean intakeOn;
    double held = CAPACITY; // pieces in the robot (fractional while the intake pulls one in)

    // --season: the pack's possession max and preload; CAPACITY for both without a pack
    /** Pieces the robot can hold: the pack's possession max (G407 in BIOBUZZ), else {@link #CAPACITY}. */
    int capacity = CAPACITY;
    /** Pieces the robot starts every auto with: the pack's preload, else {@link #CAPACITY}. */
    int preload = CAPACITY;
    /** The pack's possession rule id ("G407"); null without a pack (then nothing is logged). */
    String possessionRule;
    /** The over-possession line was logged in this auto. */
    boolean overLogged;

    private String placedKey;
    private String lastStatus;

    SimAuto(KineticSim sim) {
        this.sim = sim;
    }

    /** Takes the possession max and the preload from a season pack (null: {@link #CAPACITY} for both). */
    void useSeason(SeasonPack pack) {
        capacity = capacityOf(pack);
        preload = preloadOf(pack);
        possessionRule = pack != null && pack.possessionMax > 0 ? pack.possessionRule : null;
        held = preload;
    }

    /** The pack's possession max, or {@link #CAPACITY} without a pack or a possession check. */
    static int capacityOf(SeasonPack pack) {
        return pack != null && pack.possessionMax > 0 ? pack.possessionMax : CAPACITY;
    }

    /** The pack's preload (at most {@link #capacityOf}), or the capacity without a pack or a preload. */
    static int preloadOf(SeasonPack pack) {
        int cap = capacityOf(pack);
        return pack != null && pack.preload >= 0 ? Math.min(pack.preload, cap) : cap;
    }

    // ------------------------------------------------------------------------------------------------ drivetrain

    /**
     * The simulated drivetrain in the Auto Builder project frame. The sim's own pose is pedro (inches, radians), so
     * points and rotations are converted with {@link KineticFrames} when the project uses another frame.
     */
    final class SimDrivetrain implements KineticDrivetrain {
        /** Commanded field velocity (pedro): in/s, in/s, rad/s, and when it was sent (sim time). */
        double cmdVx, cmdVy, cmdW, cmdT = Double.NEGATIVE_INFINITY;
        /** Actual field velocity (pedro) after the acceleration limits. */
        double vx, vy, w;

        private String frame() {
            return KineticAuto.project().frame;
        }

        private double size() {
            return KineticAuto.project().fieldSizeIn;
        }

        @Override
        public double[] pose() {
            String f = frame();
            double[] xy = KineticFrames.fromPedro(f, size(), sim.poseX, sim.poseY);
            double deg = KineticFrames.rotationFromPedro(f, Math.toDegrees(sim.heading));
            return new double[]{xy[0], xy[1], Math.toRadians(deg)};
        }

        @Override
        public void setPose(double x, double y, double headingRad) {
            String f = frame();
            double[] xy = KineticFrames.toPedro(f, size(), x, y);
            sim.poseX = xy[0];
            sim.poseY = xy[1];
            sim.heading = SimMath.wrap(Math.toRadians(KineticFrames.rotationToPedro(f, Math.toDegrees(headingRad))));
        }

        @Override
        public void driveFieldRelative(double vxInPerS, double vyInPerS, double omegaRadPerS) {
            if (!Double.isFinite(vxInPerS) || !Double.isFinite(vyInPerS) || !Double.isFinite(omegaRadPerS)) {
                vxInPerS = 0;
                vyInPerS = 0;
                omegaRadPerS = 0;
            }
            // a velocity is a difference of points: convert (0, 0) and (vx, vy) and subtract (the frames are rigid)
            String f = frame();
            double s = size();
            double[] o = KineticFrames.toPedro(f, s, 0, 0);
            double[] v = KineticFrames.toPedro(f, s, vxInPerS, vyInPerS);
            cmdVx = v[0] - o[0];
            cmdVy = v[1] - o[1];
            cmdW = omegaRadPerS; // both frames are counter-clockwise
            cmdT = sim.simTime;
        }

        void halt() {
            cmdVx = cmdVy = cmdW = 0;
            vx = vy = w = 0;
            cmdT = Double.NEGATIVE_INFINITY;
        }

        /**
         * Moves the actual velocity toward the command under the acceleration limits and the robot's top speed, and
         * returns it robot-relative {forward, left, omega} for the sim's integrator.
         */
        double[] step(double dt) {
            boolean fresh = sim.simTime - cmdT <= COMMAND_TIMEOUT_S;
            double tx = fresh ? cmdVx : 0, ty = fresh ? cmdVy : 0, tw = fresh ? cmdW : 0;
            double vMax = DemoConstants.Robot.MAX_SPEED_IN_PER_SEC;
            double wMax = Math.toRadians(DemoConstants.Robot.MAX_TURN_DEG_PER_SEC);
            double tn = Math.sqrt(tx * tx + ty * ty);
            if (tn > vMax) {
                tx *= vMax / tn;
                ty *= vMax / tn;
            }
            tw = SimMath.clamp(tw, -wMax, wMax);
            double dx = tx - vx, dy = ty - vy;
            double dn = Math.sqrt(dx * dx + dy * dy), dmax = MAX_ACCEL_IN * dt;
            if (dn > dmax) {
                dx *= dmax / dn;
                dy *= dmax / dn;
            }
            vx += dx;
            vy += dy;
            w += SimMath.clamp(tw - w, -MAX_ALPHA_RAD * dt, MAX_ALPHA_RAD * dt);
            double c = Math.cos(sim.heading), sn = Math.sin(sim.heading);
            return new double[]{vx * c + vy * sn, -vx * sn + vy * c, w};
        }
    }

    // ------------------------------------------------------------------------------------------------ named commands

    void registerCommands() {
        KineticNamedCommands.register("spinUp", new Runnable() {
            @Override
            public void run() {
                spinLatched = true;
                log(String.format(Locale.US, "spinUp: flywheel to launch speed (%.0f tps at %.0f in from the goal)",
                        KineticSim.shotTable(sim.rangeToGoal()), sim.rangeToGoal()));
            }
        });
        KineticNamedCommands.register("intake", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return new IntakeCommand();
            }
        });
        KineticNamedCommands.register("stopIntake", new Runnable() {
            @Override
            public void run() {
                intakeOn = false;
                log(String.format(Locale.US, "stopIntake: intake off (holding %d of %d pieces)", pieces(), capacity));
            }
        });
        KineticNamedCommands.register("score", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return new ScoreCommand();
            }
        });
    }

    int pieces() {
        return (int) Math.floor(held + 1e-9);
    }

    /**
     * Runs the intake until the robot is full ({@link #capacity} pieces), or until something ends it first: the end of
     * the path whose event marker started it, the deadline or race group it runs in, or another command that turns the
     * intake off ({@code score}, {@code stopIntake}, or a second intake that ended). The intake is off afterwards.
     */
    final class IntakeCommand implements KineticCommand {
        @Override
        public void initialize() {
            intakeOn = true;
            log(String.format(Locale.US, "intake: intake on (holding %d of %d pieces)", pieces(), capacity));
            if (possessionRule != null && pieces() >= capacity && !overLogged) {
                // once per auto: one more piece would break the pack's possession limit
                overLogged = true;
                Kinetic.log("warn", "auto", String.format(Locale.US, "Intake would hold %d of %d pieces (risk of %s)",
                        pieces() + 1, capacity, possessionRule));
            }
        }

        @Override
        public void execute() {
            // pieces arrive in update() while intakeOn is set
        }

        @Override
        public boolean isFinished() {
            // also ends when another command turned the intake off, so a parallel group never waits on it forever
            return !intakeOn || pieces() >= capacity;
        }

        @Override
        public void end(boolean interrupted) {
            intakeOn = false;
            log(String.format(Locale.US, pieces() >= capacity ? "intake: full, intake off (holding %d of %d pieces)"
                    : "intake: intake off (holding %d of %d pieces)", pieces(), capacity));
        }
    }

    /**
     * Spins up, waits until the flywheel is at speed (and settled), then feeds until the robot is empty. The intake is
     * off while it feeds.
     */
    final class ScoreCommand implements KineticCommand {
        double t0;
        int shots0, pieces0;

        @Override
        public void initialize() {
            t0 = KineticCommands.nowS();
            shots0 = sim.shots;
            pieces0 = pieces();
            intakeOn = false; // no intaking while feeding
            scoring = true;
            feedRequest = false;
            double aim = aimErrorDeg();
            log(String.format(Locale.US, "score: launching %d piece%s from %.0f in (shooter %.0f° off the goal)",
                    pieces0, pieces0 == 1 ? "" : "s", sim.rangeToGoal(), aim));
        }

        @Override
        public void execute() {
            double el = KineticCommands.nowS() - t0;
            feedRequest = el >= DemoConstants.Auto.SETTLE_SEC && sim.atSpeed && pieces() > 0;
        }

        @Override
        public boolean isFinished() {
            return pieces() <= 0 || KineticCommands.nowS() - t0 >= SCORE_TIMEOUT_S;
        }

        @Override
        public void end(boolean interrupted) {
            feedRequest = false;
            scoring = false;
            spinLatched = false;
            int launched = sim.shots - shots0;
            double el = KineticCommands.nowS() - t0;
            String how = interrupted ? "interrupted" : pieces() > 0 ? "timed out" : "done";
            log(String.format(Locale.US, "score: %s, launched %d of %d in %.1f s", how, launched, pieces0, el));
        }
    }

    /** Degrees between the shooter (the back of the robot, the camera side) and the alliance's goal. */
    double aimErrorDeg() {
        double want = Math.atan2(sim.goalY() - sim.poseY, sim.goalX() - sim.poseX);
        double shooter = sim.heading + Math.toRadians(DemoConstants.Vision.CAMERA_YAW_DEG);
        return Math.abs(Math.toDegrees(SimMath.wrap(want - shooter)));
    }

    void log(String msg) {
        Kinetic.log("info", "auto", msg);
    }

    // ------------------------------------------------------------------------------------------------ OpMode hooks

    /** OpMode init(): like KineticAutoOpMode.init. */
    void init(boolean blue) {
        KineticAuto.reset();
        KineticNamedCommands.clear();
        registerCommands();
        spinLatched = scoring = feedRequest = intakeOn = false;
        held = preload;
        overLogged = false;
        drivetrain.halt();
        placedKey = null;
        lastStatus = null;
        KineticAuto.Options o = new KineticAuto.Options();
        // the sim already has an "Auto/Alliance" chooser (RED, BLUE) that also aims its camera: follow that one
        o.allianceChooser = false;
        KineticAuto.configure(drivetrain, o);
        useAlliance(blue ? "blue" : "red");
    }

    /** The chooser's alliance is the match-wide one already, so this is no pick (competition mode: only the code's). */
    private static void useAlliance(String a) {
        if (!a.equals(KineticAuto.alliance())) KineticAuto.setAlliance(a);
    }
    /** OpMode init_loop(): chooser, hot reload, route preview; places the robot on the chosen auto's start pose. */
    void initLoop(boolean blue) {
        useAlliance(blue ? "blue" : "red");
        KineticAuto.initLoop();
        KineticAutoPlan plan = KineticAuto.plan();
        double[] sp = plan != null ? plan.startPose() : null;
        if (sp != null && Double.isFinite(sp[0]) && Double.isFinite(sp[1]) && Double.isFinite(sp[2])) {
            // field staff put the robot on the start pose of the chosen auto (once per auto, alliance, and pose)
            String key = KineticAuto.loadedAuto() + "|" + KineticAuto.alliance() + "|"
                    + String.format(Locale.US, "%.3f,%.3f,%.2f", sp[0], sp[1], sp[2]);
            if (!key.equals(placedKey)) {
                placedKey = key;
                drivetrain.halt();
                drivetrain.setPose(sp[0], sp[1], Math.toRadians(sp[2]));
            }
        }
        logStatus();
    }

    void start() {
        held = preload;
        KineticAuto.start();
        logStatus();
    }

    /** OpMode loop(): runs the auto, then the mechanisms (pieces arrive while the intake runs). */
    void update(double dt) {
        KineticAuto.update();
        if (intakeOn && held < capacity) {
            int before = pieces();
            held = Math.min(capacity, held + dt / Math.max(0.05, DemoConstants.Auto.INTAKE_SEC_PER_PIECE));
            if (pieces() > before) log(String.format(Locale.US, "intake: took a piece (holding %d of %d)", pieces(), capacity));
        }
        logStatus();
    }

    void stop() {
        KineticAuto.stop();
        spinLatched = scoring = feedRequest = intakeOn = false;
        drivetrain.halt();
        logStatus();
    }

    /** Called by the sim when a piece leaves the shooter. */
    void onShot() {
        held = Math.max(0, held - 1);
    }

    boolean spinning() {
        return spinLatched || scoring;
    }

    boolean feeding() {
        return feedRequest && pieces() > 0;
    }

    private void logStatus() {
        String s = KineticAuto.status();
        if (s.equals(lastStatus)) return;
        lastStatus = s;
        String name = KineticAuto.loadedAuto();
        log("Kinetic Auto " + s + (name.isEmpty() ? "" : ": " + name)
                + (KineticAuto.STATUS_FINISHED.equals(s) ? String.format(Locale.US, " in %.1f s", KineticAuto.elapsedS()) : ""));
    }

    /** Driver Station telemetry lines. */
    void telemetry(List<String[]> items, List<Object[]> caps, boolean init) {
        String name = KineticAuto.loadedAuto();
        SimTelemetry.add(items, caps, "Auto", name.isEmpty() ? "(none: send one from the Auto Builder)" : name, null);
        SimTelemetry.add(items, caps, "Alliance", KineticAuto.alliance(), null);
        SimTelemetry.add(items, caps, "Status", KineticAuto.status(), null);
        if (!init) {
            SimTelemetry.add(items, caps, "Time", String.format(Locale.US, "%.1f s", KineticAuto.elapsedS()),
                    KineticAuto.elapsedS());
            String path = KineticAuto.currentPath();
            if (!path.isEmpty()) SimTelemetry.add(items, caps, "Path", path, null);
            SimTelemetry.add(items, caps, "Pieces held", String.valueOf(pieces()), pieces());
        }
        String[] w = KineticAuto.warnings();
        int n = Math.min(3, w.length);
        for (int i = 0; i < n; i++) SimTelemetry.add(items, caps, "Warning", w[i], null);
        if (w.length > n) SimTelemetry.add(items, caps, "Warning", (w.length - n) + " more on the dashboard", null);
    }

    // ------------------------------------------------------------------------------------------------ example files

    /**
     * Finds the bundled examples (a folder holding kinetic.project.json, paths/, and autos/): the --examples folder,
     * else robot/sim/assets/kinetic next to the compiled classes or below the working directory. Null when none.
     */
    static File findExamples(File explicit) {
        List<File> c = new ArrayList<File>();
        if (explicit != null) c.add(explicit);
        try {
            File code = new File(SimAuto.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            // robot/sim/out (run-sim) -> robot/sim/assets/kinetic
            for (File p = code; p != null; p = p.getParentFile()) {
                c.add(new File(p, "assets" + File.separator + "kinetic"));
                c.add(new File(p, "robot" + File.separator + "sim" + File.separator + "assets" + File.separator + "kinetic"));
            }
        } catch (Throwable ignored) {
        }
        File cwd = new File(".").getAbsoluteFile();
        c.add(new File(cwd, "robot/sim/assets/kinetic"));
        c.add(new File(cwd, "sim/assets/kinetic"));
        c.add(new File(cwd, "assets/kinetic"));
        for (File f : c) {
            if (new File(f, AutoFiles.PROJECT_FILE).isFile()) return f;
        }
        return null;
    }

    /**
     * Copies the examples into &lt;storage&gt;/autos when that folder does not exist yet (the first run). Files that are
     * already there are never replaced, and deleting them later keeps them deleted. Returns the number copied.
     */
    static int installExamples(File storage, File examples) {
        File dest = new File(storage, AutoFiles.SD_SUBDIR);
        if (dest.exists() || examples == null) return 0;
        int n = 0;
        try {
            n += copy(new File(examples, AutoFiles.PROJECT_FILE), new File(dest, AutoFiles.PROJECT_FILE));
            for (String dir : new String[]{AutoFiles.PATHS_DIR, AutoFiles.AUTOS_DIR}) {
                String[] names = new File(examples, dir).list();
                if (names == null) continue;
                Arrays.sort(names);
                for (String name : names) {
                    String rel = dir + "/" + name;
                    if (!AutoFiles.validPath(rel)) continue;
                    n += copy(new File(new File(examples, dir), name), new File(new File(dest, dir), name));
                }
            }
        } catch (IOException e) {
            System.err.println("Could not install the example autos: " + e);
        }
        return n;
    }

    private static int copy(File from, File to) throws IOException {
        if (!from.isFile() || to.exists()) return 0;
        File parent = to.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new IOException("Cannot create " + parent);
        // not Files.copy(Path, Path): on Windows it keeps the source's modified time; a fresh copy is stamped now
        Files.write(to.toPath(), Files.readAllBytes(from.toPath()));
        return 1;
    }
}
