// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.SimHandler;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.kinetic.tuning.KineticTestRunner;
import com.kinetic.tuning.MechanismTests;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.kinetic.sim.SimMath.round3;

/**
 * {@code --profile mechanisms}: the demo robot plus generic, physics-backed mechanism devices, so one
 * simulator serves every page. Synthetic values only (no team's robot):
 * <ul>
 * <li>a lift: {@link #LIFT_LEFT} and {@link #LIFT_RIGHT} on one spool ({@link ElevatorPlant}: constant gravity, hard
 * stops, slide friction); {@link #LIFT_RIGHT} is mounted mirrored, so the robot code runs it REVERSE (the Check
 * step's follower direction finds a wrong one); the digital limit switch {@link #LIFT_DOWN} reads pressed within
 * {@link #SWITCH_M} of the bottom stop;</li>
 * <li>an arm: {@link #ARM} on a 2:1 chain ({@link ArmPlant}: cosine gravity), resting on its lower stop at
 * {@link #ARM_REST_DEG} degrees from horizontal-forward;</li>
 * <li>a positional servo {@link #WRIST} (it holds 0.5 until the Device Tester sets its {@code position});</li>
 * <li>a launcher flywheel {@link #LAUNCHER} ({@link SimpleMotorPlant}), beside the demo's own {@code flywheel};
 * and</li>
 * <li>with {@code --profile mechanisms}, a turret {@link #TURRET} on a slip ring ({@link HandTurret}: no stops, no
 * gravity) that the robot's TeleOp holds at {@link #TURRET_TARGET} with {@code KineticMechanismControl.continuous(360)}
 * and the live {@code Kinetic.gains("Turret")}, taking the shortest way around. The "Aim" gains are not this turret's:
 * they steer the routes' heading.</li>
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
 * (the runner locks itself, then {@link SimTuneIO} takes the physics lock).
 */
public final class MechanismRig implements TestHandler, SimTuneIO.Resolver, SimTuneIO.Loads {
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
    /** The turret's motor: a catalog motor through {@link #TURRET_GEAR}. */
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
    /** The runner's last prompt, for the Driver Station line. */
    final SimSoloPads.Prompt soloPrompt = new SimSoloPads.Prompt();
    private volatile HubReader hubs;
    private volatile Map<String, Object> startedParams;
    /** The wrist servo's position (0 to 1). */
    volatile double wristPosition = 0.5;
    /** The robot's TeleOp controllers (sim thread only). */
    final KineticMechanismControl liftCtl, armCtl;
    private final double liftTicksPerIn, armTicksPerDeg;
    private final double[] sense = new double[5];
    /** The turret's port, plant, and TeleOp controller (all null in a rig built without the turret). */
    public final SimMotor turret;
    public final HandTurret turretPlant;
    final KineticMechanismControl turretCtl;
    private final double turretTicksPerDeg;
    /** The turret's position and velocity in ticks (sim thread only). */
    private final double[] turretSense = new double[2];
    /**
     * The wrist demo: with the {@link #WRIST_ON_ARM} toggle on, the {@link #WRIST} servo rides on the arm, and the
     * profile publishes its absolute angle ({@link #WRIST_ANGLE}: the arm's angle plus the servo's, from
     * horizontal-forward) and the arm's angle ({@link #WRIST_PARENT}: the gravity offset a wrist's code passes to
     * {@code KineticGains.gravityAngleOffset}, in degrees). Off by default: neither topic is published.
     */
    public static final String WRIST_ON_ARM = "Sim/Wrist on arm", WRIST_ANGLE = "Sim/Wrist/Angle deg",
            WRIST_PARENT = "Sim/Wrist/Arm deg";
    /** Degrees the wrist servo turns over its whole range (0 to 1); at 0.5 it is in line with the arm. */
    static final double WRIST_RANGE_DEG = 180;
    /** True once {@link #setUpTopics()} registered the toggle (a rig without topics never reads it). */
    private volatile boolean wristTopics;

    /**
     * A rig with motors from {@code catalog} (null: the built-in fallback) on a robot whose other configured devices
     * are {@code others} (the demo's: its motors get default plants on demand).
     */
    public MechanismRig(MotorModel.Catalog catalog, List<DeviceInfo> others) {
        this(catalog, others, false);
    }

    /**
     * The same, and with {@code physicsFlywheel} (--physics-flywheel) the launcher carries a {@link FlywheelLoad}, so
     * BURST's feeder motor puts game pieces into it ({@link SimTuneIO.Loads}) and the speed dips.
     */
    public MechanismRig(MotorModel.Catalog catalog, List<DeviceInfo> others, boolean physicsFlywheel) {
        this(catalog, others, physicsFlywheel, false);
    }

    /**
     * The same, and with {@code withTurret} a {@link #TURRET} motor on a slip-ring turret ({@link HandTurret}),
     * held by the robot's TeleOp with {@code KineticMechanismControl.continuous} and draggable with simDrag.
     * {@code --profile mechanisms} builds the rig with the turret; the shorter constructors build it without one, for
     * tests.
     */
    public MechanismRig(MotorModel.Catalog catalog, List<DeviceInfo> others, boolean physicsFlywheel,
            boolean withTurret) {
        this.catalog = catalog == null ? MotorModel.Catalog.builtInOnly() : catalog;
        if (others != null) for (DeviceInfo d : others) otherDevices.put(d.name, d.type);
        liftLeft = new SimMotor(LIFT_LEFT, this.catalog.get(LIFT_MOTOR));
        liftRight = new SimMotor(LIFT_RIGHT, this.catalog.get(LIFT_MOTOR));
        arm = new SimMotor(ARM, this.catalog.get(ARM_MOTOR).withGearing(ARM_CHAIN));
        launcher = new SimMotor(LAUNCHER, this.catalog.get(LAUNCHER_MOTOR));
        turret = withTurret ? new SimMotor(TURRET, this.catalog.get(TURRET_MOTOR).withGearing(TURRET_GEAR)) : null;
        dedicated = turret == null ? new SimMotor[]{liftLeft, liftRight, arm, launcher}
                : new SimMotor[]{liftLeft, liftRight, arm, launcher, turret};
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
        launcherPlant = (physicsFlywheel ? new FlywheelLoad.Plant(LAUNCHER_INERTIA, new FlywheelLoad(), launcher)
                : new SimpleMotorPlant(LAUNCHER_INERTIA, launcher)).viscous(LAUNCHER_VISCOUS).faults(faults);
        for (SimMotor m : dedicated) ports.put(m.name(), m);
        addPlant(lift);
        addPlant(armPlant);
        addPlant(launcherPlant);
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

    /** The profile's devices, each with a hub and port (the demo's are {@link SimDevices#configuredDevices()}). */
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

    /** The TeleOp's live gains and targets ("Arm/Target deg" is the demo's own number). */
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
        if (turretCtl != null) {
            double turretKv = turret.motor().gearing / turret.motor().kvRadPerSecPerVolt / degPerRad;
            KineticGains tg = new KineticGains().gravity(KineticGains.Gravity.NONE).pid(0.5, 0, 0.01)
                    .feedforward(round3(turretPlant.staticFrictionVolts() / 2), round3(turretKv),
                            round3(turretPlant.voltsForTorque(turretPlant.inertia()) / degPerRad), 0);
            turretCtl.useGains(Kinetic.gains("Turret", tg));
            turretTarget();
        }
        Kinetic.toggle(WRIST_ON_ARM, false);
        wristTopics = true;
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
        if (turretCtl != null) turretCtl.stop();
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
        step(dt, testerPowers, teleOp, tuning, liftTarget, armTarget, Double.NaN, otherA);
    }

    /**
     * The same, and the robot's TeleOp also turns the turret (when the rig has one) to {@code turretTarget} degrees
     * the shortest way around (NaN keeps its last target, or leaves it unpowered before the first).
     */
    public void step(double dt, Map<String, double[]> testerPowers, boolean teleOp, boolean tuning,
            double liftTarget, double armTarget, double turretTarget, double otherA) {
        try {
            double liftPower = 0, armPower = 0;
            double turretPower = 0;
            if (teleOp) {
                boolean down;
                synchronized (lock) {
                    sense[0] = liftLeft.getCurrentPosition();
                    sense[1] = liftLeft.getVelocity();
                    sense[2] = arm.getCurrentPosition();
                    sense[3] = arm.getVelocity();
                    sense[4] = battery.volts();
                    down = liftSwitch.pressed();
                    if (turret != null) {
                        turretSense[0] = turret.getCurrentPosition();
                        turretSense[1] = turret.getVelocity();
                    }
                }
                // outside the lock: the controllers publish their topics
                liftPower = liftCtl.limitReverse(down).goTo(liftTarget).update(sense[0], sense[1], sense[4], dt);
                armPower = armCtl.goTo(armTarget).update(sense[2], sense[3], sense[4], dt);
                if (turretCtl != null) {
                    turretPower = turretCtl.goTo(turretTarget).update(turretSense[0], turretSense[1], sense[4], dt);
                }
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
                    if (turret != null) setPower(turret, turretPower);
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
        if (wristTopics && Kinetic.toggle(WRIST_ON_ARM, false)) publishWrist();
    }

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

    /** The simulated motor on {@code name}'s port, or null when none was made. */
    SimMotor snapshotPort(String name) {
        synchronized (lock) {
            return ports.get(name);
        }
    }

    @Override
    public SimTuneIO.Switch digital(String name) {
        if (LIFT_DOWN.equals(name)) return liftSwitch;
        if (ports.containsKey(name) || "DcMotor".equals(otherDevices.get(name))) {
            throw new IllegalArgumentException(name + " is a motor, not a digital channel or touch sensor.");
        }
        throw new IllegalArgumentException("No digital channel or touch sensor named " + name
                + " in the configuration.");
    }

    /** The launcher's game-piece load with --physics-flywheel; null for every other motor, or without the flag. */
    @Override
    public FlywheelLoad flywheelLoad(SimMotor wheel) {
        return wheel == launcher && launcherPlant instanceof FlywheelLoad.Plant
                ? ((FlywheelLoad.Plant) launcherPlant).load() : null;
    }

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
                    + ". To stop it, press STOP in Kinetic or on the Driver Station.";
        }
        if (fault != null) return "Stopped by a fault: " + fault.message;
        return "Ready (" + (started ? "running" : "INIT") + "): start a test on Kinetic's Mechanisms page.";
    }

    /**
     * A motor's rated top speed (ticks/s): the mechanism shaft's free speed times its encoder counts per turn; NaN when
     * unknown.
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
        sink = soloPrompt.wrap(s); // the prompt line reads what the runner sends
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
            if (turretPlant != null) turretPlant.hand.release();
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
                throw new IllegalArgumentException("No simulated mechanism named " + group + " to drag: the"
                        + " mechanisms profile has a lift (" + LIFT_LEFT + ", " + LIFT_RIGHT + ")"
                        + (turretPlant == null ? " and an arm (" + ARM + ")."
                        : ", an arm (" + ARM + "), and a turret (" + TURRET + ")."));
            }
            Hand hand = plant == lift ? lift.hand : plant == turretPlant ? turretPlant.hand
                    : armPlant.hand;
            if (done) {
                hand.release();
                return Json.obj("group", group, "held", false);
            }
            double target = params != null ? targetFromParams(plant, params, hand, value) : Double.NaN;
            if (Double.isNaN(target)) {
                if (plant == turretPlant) { // the copy of the angle nearest where it points now
                    double period = 2 * Math.PI, want = Math.toRadians(value);
                    target = want - period * Math.floor((want - plant.position()) / period + 0.5);
                } else {
                    target = plant == lift ? lift.lowerStop() + value * IN / SPOOL_RADIUS_M
                            : Math.toRadians(ARM_REST_DEG + value);
                }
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
            if (turretPlant != null && turretPlant.motor(0) == m) return turretPlant;
        }
        return null;
    }

    private SimpleMotorPlant plantByName(String group) {
        String g = group.toLowerCase(Locale.ROOT);
        if (g.contains("lift") || g.contains("elevator") || g.contains("slide")) return lift;
        if (g.contains("arm")) return armPlant;
        if (turretPlant != null && g.contains("turret")) return turretPlant;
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

    /**
     * The mechanisms profile's part of one sim step (after the demo's motor values): who drives the mechanism motors
     * (the Device Tester's commands, the robot's TeleOp through {@code KineticMechanismControl}, the mechanism runner,
     * or nobody: power 0), the plants advance on their battery (the demo's other motors add their current), the runner
     * steps while "Kinetic Mechanism Tuning" is in INIT or running, and the plant-backed motors report their readings
     * into {@link KineticSim#motors} (and the wrist into {@link KineticSim#servos}). The {@code brownout} simulator
     * fault joins the {@code Sim/Fault/brownout} toggle.
     */
    void robotStep(KineticSim sim, boolean tester, boolean teleOp, boolean tuning) {
        double liftTarget = teleOp ? liftTarget() : Double.NaN;
        double armTarget = teleOp ? armTarget() : Double.NaN;
        // read only when the rig has the turret, so a rig without one adds no topic
        double turretTarget = teleOp && hasTurret() ? turretTarget() : Double.NaN;
        double otherA = OTHER_LOAD_A;
        for (Map.Entry<String, double[]> e : sim.motors.entrySet()) {
            // a motor a plant drives draws its own current in the solve: counted once
            if (plantDriven(e.getKey(), tuning)) continue;
            if (sim.physicsFlywheel != null && Hardware.FLYWHEEL.equals(e.getKey())) {
                otherA += sim.physicsFlywheel.batteryA();
                continue;
            }
            otherA += Math.abs(e.getValue()[0]) * 4.2 + 0.05;
        }
        step(KineticSim.DT, tester ? sim.motors : null, teleOp, tuning, liftTarget, armTarget, turretTarget, otherA);
        if (brownout()) sim.simHubs.brownout = true;
        writeBack(sim.motors, sim.servos, tuning);
    }
}
