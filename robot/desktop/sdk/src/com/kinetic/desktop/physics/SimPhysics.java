package com.kinetic.desktop.physics;

import com.kinetic.desktop.drive.DriveErrors;
import com.kinetic.desktop.drive.DriveSpec;
import com.kinetic.desktop.drive.SimDrivetrain;
import com.kinetic.desktop.hardware.SimDigitalController;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.desktop.hardware.SimMotorController;
import com.kinetic.desktop.hardware.SimServoController;
import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;

import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The binding layer between a simulated robot's hardware (wave 1's {@link SimHardware}: the hub ports the code
 * commands) and Kinetic's physics (robot/sim: {@link MotorModel} per catalog motor, {@link BatteryModel}, and the
 * mechanism plants), built from the team's {@code kinetic-sim.json} ({@link SimFile}). FTC-SIM-SPEC §4.3, §4.11, FS4.
 *
 * <p>Every configured motor becomes a {@link MotorChannel}: the hub firmware's loops for every run mode
 * ({@link HubMotorLoop}), and a {@link SimMotor} on a plant. A motor in a mechanism turns that mechanism's plant
 * (elevator: {@link ElevatorPlant}; arm: {@link ArmPlant}; flywheel: {@link FlywheelLoad.Plant}; simple: a
 * {@link SimpleMotorPlant} with the file's inertia and hard stops). The drivetrain's motors drive the drivetrain
 * ({@link SimDrivetrain}, FS5, bound here when a {@link DriveSpec} is given): the hub loops' output is the plant's
 * command, and the drivetrain writes their encoders and current. Any other motor turns only its own gearbox
 * ({@link #ROTOR_KG_M2}). A motor the file does not describe gets the catalog motor closest to its configured type, with
 * a warning.
 *
 * <p>Mechanism direction: FORWARD code power moves a mechanism its positive way (up, or out) and its encoder counts
 * up, the way a correctly wired robot behaves; that is, each motor's mount sign is its type's orientation
 * ({@link MotorChannel#typeSign}). A motor the sim file marks {@code reversed} is mounted mirrored, so code that sets
 * REVERSE on it moves the mechanism positive, as on the robot; code that needs REVERSE on an unmarked motor moves the
 * simulated mechanism the other way.
 *
 * <p>Battery: one {@link BatteryModel} for the whole robot. Each substep the drivetrain solves it for its motors plus
 * the hubs and the mechanisms' last draw, then the mechanisms solve it for theirs plus the hubs and the drivetrain's.
 * So drive current sags the lift and the reverse, and each hub reads the shared terminal volts less its wiring.
 *
 * <p>{@link #step} advances everything in 1 ms substeps: the hub firmware ticks every {@link HubMotorLoop#DEFAULT_PERIOD_S},
 * every plant shares one battery solve ({@link SimpleMotorPlant#advanceAll}), and each substep the ports get their
 * counts, hub velocity, and current, each hub its current and input voltage (the battery's terminal volts less its
 * wiring, {@link BatteryModel#hubInputVolts}), servos move, and limit switches read their mechanism's stops.
 *
 * <p>Brownout: a hub whose input falls below {@link #BROWNOUT_VOLTS} resets. For {@link #HUB_RESET_S} it drives nothing
 * (its motors coast, its servos stop) and reports not responding; then its encoder counts start again at zero, as a
 * real hub's do. Both values are estimates (UNVERIFIED); Kinetic's own guard calls 9 V the brownout sign
 * ({@code PowerGuard.BROWNOUT_VOLTS}), and {@link #minInputVolts} keeps each hub's lowest input for it.
 *
 * <p>Threads: the code's thread writes the ports; one physics thread calls {@link #step}. Java 8.
 */
public final class SimPhysics {
    /** Physics substep (s), robot/sim's. */
    public static final double SUBSTEP_S = SimpleMotorPlant.SUBSTEP_S;
    /** Current one hub draws for itself (A): an estimate. A {@link SimHub#hidden() hidden} hub draws none. */
    public static final double HUB_IDLE_A = 0.2;
    /** A hub's input below this resets it (V): an estimate. */
    public static final double BROWNOUT_VOLTS = 7.0;
    /** How long a reset hub drives nothing and does not respond (s): an estimate. */
    public static final double HUB_RESET_S = 1.0;
    /** Rotor inertia of a bare FTC motor (kg·m²): an estimate; seen at the gearbox output times the ratio squared. */
    public static final double ROTOR_KG_M2 = 1.5e-6;
    /** The speed (rpm) of the motor before its gearbox, for the reflected rotor inertia: an estimate. */
    public static final double BARE_MOTOR_RPM = 6000;
    /** The warning a reset hub reports while it is down. */
    public static final String BROWNOUT_WARNING = "The hub's battery input fell below %.1f V (%.1f V), so it reset: its"
            + " motors and servos stopped, and its encoders start again at zero.";

    static final double LB_TO_KG = 0.45359237, IN_TO_M = 0.0254, LB_IN2_TO_KG_M2 = LB_TO_KG * IN_TO_M * IN_TO_M;

    private final SimHardware hardware;
    private final SimFile file;
    private final BatteryModel battery;
    private final SimDrivetrain drivetrain;
    private final Map<SimMotorController.MotorPort, MotorChannel> byPort =
            new IdentityHashMap<SimMotorController.MotorPort, MotorChannel>();
    private double mechanismA;
    private final Map<String, MotorChannel> channels = new LinkedHashMap<String, MotorChannel>();
    private final Map<String, SimpleMotorPlant> mechanisms = new LinkedHashMap<String, SimpleMotorPlant>();
    private final Map<String, ServoModel> servos = new LinkedHashMap<String, ServoModel>();
    private final Map<ServoModel, SimHub> servoHubs = new LinkedHashMap<ServoModel, SimHub>();
    private final Map<String, HubState> hubs = new LinkedHashMap<String, HubState>();
    private final List<Object[]> limitSwitches = new ArrayList<Object[]>(); // {DigitalPort, plant, Boolean atMax}
    private final List<String> warnings = new ArrayList<String>();
    private final SimpleMotorPlant[] plants;
    private final MotorChannel[] channelArray;
    private long nanos;
    private long firmwareNanos;
    private final long firmwarePeriodNanos;
    private final long substepNanos = Math.round(SUBSTEP_S * 1e9);

    /** One hub's electrical state. */
    private static final class HubState {
        final String name;
        final SimHub hub;
        final List<MotorChannel> channels = new ArrayList<MotorChannel>();
        double minInputVolts = Double.POSITIVE_INFINITY;
        long resetUntil = -1;
        int resets;
        String warning;

        HubState(String name, SimHub hub) {
            this.name = name;
            this.hub = hub;
        }
    }

    /** Binds with the hub firmware's default loop period, with no drivetrain. */
    public static SimPhysics bind(SimHardware hardware, SimFile file, MotorModel.Catalog catalog) {
        return new SimPhysics(hardware, file, catalog, HubMotorLoop.DEFAULT_PERIOD_S);
    }

    /**
     * Binds with the hub firmware's default loop period and the drivetrain {@code drive} describes (null: none), with no
     * sensor errors. A drivetrain that cannot be bound (a drive motor the configuration lacks) is left out with a
     * warning; the mechanisms still run.
     */
    public static SimPhysics bind(SimHardware hardware, SimFile file, DriveSpec drive, MotorModel.Catalog catalog) {
        return new SimPhysics(hardware, file, catalog, HubMotorLoop.DEFAULT_PERIOD_S, drive, DriveErrors.NONE, 0);
    }

    /**
     * Binds {@code hardware} to plants per {@code file} (null: {@link SimFile#empty()}), with motor values from
     * {@code catalog} (null: robot/sim's built-in rows) and the hub firmware loop period {@code firmwarePeriodS}.
     */
    public SimPhysics(SimHardware hardware, SimFile file, MotorModel.Catalog catalog, double firmwarePeriodS) {
        this(hardware, file, catalog, firmwarePeriodS, null, DriveErrors.NONE, 0);
    }

    /**
     * As {@link #SimPhysics(SimHardware, SimFile, MotorModel.Catalog, double)}, with the drivetrain {@code drive}
     * describes (null: none), its sensor {@code errors}, and {@code seed} for the drive plant's own draws.
     */
    public SimPhysics(SimHardware hardware, SimFile file, MotorModel.Catalog catalog, double firmwarePeriodS,
                      DriveSpec drive, DriveErrors errors, long seed) {
        if (hardware == null) throw new IllegalArgumentException("The simulator needs the robot's hardware to bind.");
        if (!(firmwarePeriodS >= SUBSTEP_S) || Double.isInfinite(firmwarePeriodS)) {
            throw new IllegalArgumentException("The hub firmware's loop period must be at least " + SUBSTEP_S + " s, got "
                    + firmwarePeriodS + ".");
        }
        this.hardware = hardware;
        SimFile f = file == null ? SimFile.empty() : file;
        this.file = f;
        MotorModel.Catalog cat = catalog == null ? MotorModel.Catalog.builtInOnly() : catalog;
        this.battery = new BatteryModel(f.openCircuitVolts, f.internalOhms);
        this.firmwarePeriodNanos = Math.round(firmwarePeriodS * 1e9);
        this.firmwareNanos = firmwarePeriodNanos; // the first substep ticks

        HardwareMap map = hardware.hardwareMap();
        Map<SimHub, HubState> byHub = new LinkedHashMap<SimHub, HubState>();
        for (Map.Entry<String, SimHub> e : hardware.hubs().entrySet()) {
            HubState h = new HubState(e.getKey(), e.getValue());
            hubs.put(e.getKey(), h);
            byHub.put(e.getValue(), h);
        }

        // each motor's gearing comes from its mechanism
        Map<String, SimFile.Mechanism> mechOf = new LinkedHashMap<String, SimFile.Mechanism>();
        for (SimFile.Mechanism m : f.mechanisms()) for (String n : m.motors) mechOf.put(n, m);

        for (Map.Entry<String, SimMotorController.MotorPort> e : hardware.motors().entrySet()) {
            String name = e.getKey();
            SimMotorController.MotorPort port = e.getValue();
            DcMotor dc = map.dcMotor.contains(name) ? map.dcMotor.get(name) : null;
            SimHub hub = dc != null && dc.getController() instanceof SimMotorController
                    ? ((SimMotorController) dc.getController()).hub() : null;
            MotorModel model = modelFor(name, port, f, cat);
            SimFile.Mechanism mech = mechOf.get(name);
            if (mech != null && mech.gearing != 1) model = model.withGearing(mech.gearing);
            MotorChannel ch = new MotorChannel(name, port, hub, model);
            channels.put(name, ch);
            byPort.put(port, ch);
            HubState h = hub == null ? null : byHub.get(hub);
            if (h != null) h.channels.add(ch);
        }
        for (String n : f.motors().keySet()) {
            if (!channels.containsKey(n)) {
                warnings.add("kinetic-sim.json describes the motor \"" + n + "\", which is not in the robot's configuration; it was left out.");
            }
        }

        SimDrivetrain dt = null;
        if (drive != null) {
            try {
                dt = new SimDrivetrain(drive, hardware, errors, seed, battery);
            } catch (IllegalArgumentException e) {
                warnings.add("The drivetrain is not simulated: " + e.getMessage());
            }
        }
        this.drivetrain = dt;
        if (dt != null) {
            warnings.addAll(dt.warnings());
            for (String n : dt.driveMotors()) {
                MotorChannel ch = channels.get(n);
                if (ch != null) ch.drive = true;
            }
            dt.setMotorCommand(new SimDrivetrain.MotorCommand() {
                @Override
                public double power(SimMotorController.MotorPort port) {
                    MotorChannel ch = byPort.get(port);
                    return ch != null ? ch.appliedPower() : port.power();
                }
            });
        }

        List<SimpleMotorPlant> plantList = new ArrayList<SimpleMotorPlant>();
        for (SimFile.Mechanism m : f.mechanisms()) {
            SimpleMotorPlant p = buildMechanism(m);
            if (p == null) continue;
            mechanisms.put(m.name, p);
            plantList.add(p);
            bindLimitSwitches(m, p);
        }
        for (MotorChannel ch : channels.values()) {
            if (ch.mechanism != null || ch.drive) continue;
            double ratio = BARE_MOTOR_RPM / ch.model().freeRpm * ch.model().gearing;
            plantList.add(new SimpleMotorPlant(ROTOR_KG_M2 * ratio * ratio, ch.motor));
        }
        this.plants = plantList.toArray(new SimpleMotorPlant[0]);
        this.channelArray = channels.values().toArray(new MotorChannel[0]);

        for (Map.Entry<String, SimServoController.ServoPort> e : hardware.servos().entrySet()) {
            String name = e.getKey();
            Servo s = map.servo.contains(name) ? map.servo.get(name) : null;
            CRServo cr = s == null && map.crservo.contains(name) ? map.crservo.get(name) : null;
            boolean continuous = cr != null;
            SimFile.Servo spec = f.servos().get(name);
            if (spec == null) {
                spec = continuous ? new SimFile.Servo(name, true, Double.NaN, Double.NaN, 50)
                        : new SimFile.Servo(name, false, 270, 0.25, Double.NaN);
                warnings.add(String.format(Locale.US, "kinetic-sim.json does not describe the servo \"%s\"; the simulator uses"
                        + " %s.", name, continuous ? "a continuous rotation servo at 50 rpm" : "270 degrees at 0.25 s per 60 degrees"));
            } else if (spec.continuous != continuous) {
                warnings.add("kinetic-sim.json describes \"" + name + "\" as a " + (spec.continuous ? "continuous rotation " : "position ")
                        + "servo, but the configuration has a " + (continuous ? "continuous rotation " : "position ")
                        + "servo; the configuration's kind is used.");
                spec = continuous ? new SimFile.Servo(name, true, Double.NaN, Double.NaN, 50)
                        : new SimFile.Servo(name, false, 270, 0.25, Double.NaN);
            }
            ServoModel model = new ServoModel(name, e.getValue(), spec);
            servos.put(name, model);
            Object controller = continuous ? cr.getController() : s != null ? s.getController() : null;
            if (controller instanceof SimServoController) servoHubs.put(model, ((SimServoController) controller).hub());
        }
        // the hubs start at the battery's open-circuit volts, less their own draw
        battery.setLoad(HUB_IDLE_A * hubsUp());
        for (HubState h : hubs.values()) {
            double idle = idleA(h);
            h.hub.setCurrent(idle);
            h.hub.setInputVoltage(battery.hubInputVolts(idle));
        }
        for (MotorChannel ch : channelArray) ch.sense();
    }

    private MotorModel modelFor(String name, SimMotorController.MotorPort port, SimFile f, MotorModel.Catalog cat) {
        SimFile.Motor m = f.motors().get(name);
        if (m != null && m.catalogId != null) {
            MotorModel found = cat.find(m.catalogId);
            if (found != null) return found;
            warnings.add("The motor \"" + name + "\" names \"" + m.catalogId + "\", which is not in Kinetic's motor catalog;"
                    + " the simulator uses the built-in estimate instead.");
            return cat.get(m.catalogId);
        }
        if (m != null) {
            SimFile.CustomMotor c = m.custom;
            return new MotorModel("custom:" + name, "", "Typed values", c.freeRpm, c.stallTorqueNm, c.stallCurrentA,
                    c.freeCurrentA, 12, c.encoderCountsPerRev, "", MotorModel.ESTIMATE, 1, 1);
        }
        MotorModel closest = closestTo(port.motorType(), cat);
        warnings.add("kinetic-sim.json does not describe the motor \"" + name + "\"; the simulator uses "
                + closest.id + (closest.vendor.isEmpty() ? "" : " (" + closest.vendor + " " + closest.model + ")")
                + ", the catalog motor closest to its configured type.");
        return closest;
    }

    /** The catalog row whose encoder resolution and free speed are nearest the SDK motor type's; the fallback if none is near. */
    static MotorModel closestTo(MotorConfigurationType t, MotorModel.Catalog cat) {
        MotorModel best = null;
        double bestScore = Double.POSITIVE_INFINITY;
        if (t != null && t.getTicksPerRev() > 0 && t.getMaxRPM() > 0) {
            for (MotorModel m : cat.rows()) {
                double dc = Math.abs(m.encoderCountsPerRev - t.getTicksPerRev()) / t.getTicksPerRev();
                double dr = Math.abs(m.freeRpm - t.getMaxRPM()) / t.getMaxRPM();
                if (dc > 0.03 || dr > 0.15) continue;
                double score = dc + dr;
                if (score < bestScore) {
                    bestScore = score;
                    best = m;
                }
            }
        }
        return best != null ? best : cat.get(null);
    }

    private SimpleMotorPlant buildMechanism(SimFile.Mechanism m) {
        List<MotorChannel> list = new ArrayList<MotorChannel>();
        for (String n : m.motors) {
            MotorChannel ch = channels.get(n);
            if (ch == null) {
                warnings.add(hardware.servos().containsKey(n)
                        ? "The mechanism \"" + m.name + "\" uses the continuous rotation servo \"" + n + "\"; the simulator"
                                + " does not drive a mechanism with a servo yet, so the mechanism runs without it."
                        : "The mechanism \"" + m.name + "\" uses the motor \"" + n + "\", which is not in the robot's"
                                + " configuration; the mechanism runs without it.");
                continue;
            }
            list.add(ch);
        }
        if (list.isEmpty()) {
            warnings.add("The mechanism \"" + m.name + "\" has no configured motor, so it is not simulated.");
            return null;
        }
        SimMotor[] motors = new SimMotor[list.size()];
        for (int i = 0; i < motors.length; i++) motors[i] = list.get(i).motor;
        SimpleMotorPlant p;
        try {
            if ("elevator".equals(m.plant)) {
                p = new ElevatorPlant(m.movingMassLb * LB_TO_KG, m.spoolDiameterIn / 2 * IN_TO_M, 0, m.travelIn * IN_TO_M, motors);
            } else if ("arm".equals(m.plant)) {
                p = new ArmPlant(m.movingMassLb * LB_TO_KG, m.comIn * IN_TO_M, rad(m.minDeg), rad(m.maxDeg), rad(m.startDeg), motors);
            } else if ("flywheel".equals(m.plant)) {
                p = new FlywheelLoad.Plant(m.moiLbIn2 * LB_IN2_TO_KG_M2, null, motors);
            } else {
                p = new SimpleMotorPlant(m.moiLbIn2 * LB_IN2_TO_KG_M2, motors);
                p.limits(rad(m.minDeg), rad(m.maxDeg));
                p.place(rad(m.startDeg));
            }
        } catch (IllegalArgumentException e) {
            warnings.add("The mechanism \"" + m.name + "\" cannot be simulated: " + e.getMessage());
            return null;
        }
        for (int i = 0; i < list.size(); i++) {
            MotorChannel ch = list.get(i);
            ch.mechanism = m.name;
            SimFile.Motor spec = file.motors().get(ch.name);
            p.mount(i, ch.typeSign() * (spec != null && spec.reversed ? -1 : 1));
        }
        p.place(p.position()); // encoders read zero at the start, with the mount signs set
        return p;
    }

    private static double rad(double deg) {
        return Double.isNaN(deg) ? Double.NaN : Math.toRadians(deg);
    }

    private void bindLimitSwitches(SimFile.Mechanism m, SimpleMotorPlant p) {
        for (SimFile.LimitSwitch s : m.limitSwitches) {
            boolean atMax = "max".equals(s.at);
            if (Double.isNaN(atMax ? p.upperStop() : p.lowerStop())) {
                warnings.add("The limit switch \"" + s.device + "\" is at the " + s.at + " end of \"" + m.name
                        + "\", which has no hard stop there, so it never reads pressed.");
            }
            SimDigitalController.DigitalPort port;
            try {
                port = hardware.digital(s.device);
            } catch (IllegalArgumentException e) {
                warnings.add("The limit switch \"" + s.device + "\" of \"" + m.name + "\" is not a digital device in the"
                        + " robot's configuration; it was left out.");
                continue;
            }
            limitSwitches.add(new Object[]{port, p, atMax});
        }
    }

    // ------------------------------------------------------------------------------------------------ the call cost

    /**
     * Tells {@code cost} how each hub is reached: a Control Hub's own module (address
     * {@link SimHardwareBuilder#CONTROL_HUB_ADDRESS}) is embedded and every other hub is on RS-485 behind it; with no
     * Control Hub, the parent hub is on USB and the others on RS-485 behind it. A {@link SimHub#hidden() hidden} hub
     * (devices the configuration lacks) costs as the Control Hub's own module: on a robot they would sit on a real hub.
     */
    public void assignLinks(HubCallCost cost) {
        boolean controlHub = false;
        for (HubState h : hubs.values()) {
            if (!h.hub.hidden() && hardware.module(h.name).getModuleAddress() == SimHardwareBuilder.CONTROL_HUB_ADDRESS) {
                controlHub = true;
            }
        }
        for (HubState h : hubs.values()) {
            LynxModule module = hardware.module(h.name);
            HubCallCost.Link link;
            if (h.hub.hidden()) {
                link = HubCallCost.Link.EMBEDDED;
            } else if (controlHub) {
                link = module.getModuleAddress() == SimHardwareBuilder.CONTROL_HUB_ADDRESS ? HubCallCost.Link.EMBEDDED
                        : HubCallCost.Link.RS485;
            } else {
                link = module.isParent() ? HubCallCost.Link.USB : HubCallCost.Link.RS485;
            }
            cost.setLink(h.hub, link);
        }
    }

    // ------------------------------------------------------------------------------------------------ stepping

    /** Advances the robot by {@code seconds} of simulated time (1 ms substeps; a remainder is a shorter substep). */
    public synchronized void step(double seconds) {
        if (!(seconds >= 0) || Double.isInfinite(seconds)) {
            throw new IllegalArgumentException("Time to advance must be zero or more seconds, got " + seconds + ".");
        }
        long left = Math.round(seconds * 1e9);
        while (left > 0) {
            long n = Math.min(substepNanos, left);
            substep(n);
            left -= n;
        }
        if (drivetrain != null && seconds > 0) drivetrain.publish();
    }

    private void substep(long n) {
        double h = n / 1e9;
        if (firmwareNanos >= firmwarePeriodNanos) {
            firmwareNanos -= firmwarePeriodNanos;
            if (firmwareNanos >= firmwarePeriodNanos) firmwareNanos = 0;
            for (MotorChannel ch : channelArray) ch.firmwareTick();
        }
        for (MotorChannel ch : channelArray) ch.applyOutput();
        double hubsA = HUB_IDLE_A * hubsUp(), driveA = 0;
        if (drivetrain != null) {
            // one battery: the drivetrain's solve carries the hubs and the mechanisms' last draw, and the reverse
            drivetrain.setOtherLoadA(hubsA + mechanismA);
            drivetrain.advanceSubstep(h);
            driveA = drivetrain.motorCurrentA();
        }
        if (plants.length > 0) {
            SimpleMotorPlant.advanceAll(h, battery, hubsA + driveA, plants);
            mechanismA = battery.loadA() - hubsA - driveA;
        } else {
            battery.setLoad(hubsA + driveA);
        }
        for (MotorChannel ch : channelArray) if (!ch.drive) ch.sense();
        nanos += n;
        firmwareNanos += n;
        updateHubs();
        for (Map.Entry<String, ServoModel> e : servos.entrySet()) {
            ServoModel s = e.getValue();
            SimHub hub = servoHubs.get(s);
            HubState hs = hub == null ? null : stateOf(hub);
            if (hs == null || hs.resetUntil < 0) s.advance(h);
        }
        for (Object[] ls : limitSwitches) {
            SimpleMotorPlant p = (SimpleMotorPlant) ls[1];
            boolean pressed = (Boolean) ls[2] ? p.atUpperStop() : p.atLowerStop();
            ((SimDigitalController.DigitalPort) ls[0]).setInput(!pressed); // a pressed switch pulls the channel low
        }
    }

    /** The hubs that are up and draw idle current (a hidden hub draws none). */
    private int hubsUp() {
        int up = 0;
        for (HubState h : hubs.values()) if (h.resetUntil < 0 && !h.hub.hidden()) up++;
        return up;
    }

    private static double idleA(HubState h) {
        return h.hub.hidden() ? 0 : HUB_IDLE_A;
    }

    private HubState stateOf(SimHub hub) {
        for (HubState h : hubs.values()) if (h.hub == hub) return h;
        return null;
    }

    private void updateHubs() {
        for (HubState h : hubs.values()) {
            boolean down = h.resetUntil >= 0;
            double amps = down ? 0 : idleA(h);
            for (MotorChannel ch : h.channels) amps += ch.current();
            double volts = battery.hubInputVolts(amps);
            h.hub.setCurrent(amps);
            h.hub.setInputVoltage(volts);
            if (volts < h.minInputVolts) h.minInputVolts = volts;
            if (down) {
                if (nanos >= h.resetUntil) endReset(h);
            } else if (volts < BROWNOUT_VOLTS) {
                startReset(h, volts);
            }
        }
    }

    private void startReset(HubState h, double volts) {
        h.resetUntil = nanos + Math.round(HUB_RESET_S * 1e9);
        h.resets++;
        for (MotorChannel ch : h.channels) ch.setOff(true);
        h.hub.setNotResponding(true);
        h.warning = String.format(Locale.US, BROWNOUT_WARNING, BROWNOUT_VOLTS, volts);
        List<String> w = h.hub.warnings();
        w.add(h.warning);
        h.hub.setWarnings(w);
    }

    private void endReset(HubState h) {
        h.resetUntil = -1;
        for (MotorChannel ch : h.channels) {
            if (ch.drive) drivetrain.zeroEncoder(ch.name);
            else ch.zeroCounts();
            ch.setOff(false);
        }
        h.hub.setNotResponding(false);
        List<String> w = h.hub.warnings();
        w.remove(h.warning);
        h.hub.setWarnings(w);
        h.warning = null;
    }

    // ------------------------------------------------------------------------------------------------ truth and state

    public SimHardware hardware() {
        return hardware;
    }

    public BatteryModel battery() {
        return battery;
    }

    /** The drivetrain, or null when the sim file has none (or it could not be bound: see {@link #warnings}). */
    public SimDrivetrain drivetrain() {
        return drivetrain;
    }

    /** Simulated time since binding (s). */
    public synchronized double timeS() {
        return nanos / 1e9;
    }

    public synchronized long nanoTime() {
        return nanos;
    }

    public MotorChannel motor(String name) {
        MotorChannel ch = channels.get(name);
        if (ch == null) throw new IllegalArgumentException("no simulated motor named \"" + name + "\"");
        return ch;
    }

    public Map<String, MotorChannel> motors() {
        return Collections.unmodifiableMap(channels);
    }

    /** A mechanism's plant by its name in the sim file (its position, velocity, and truth gains). */
    public SimpleMotorPlant mechanism(String name) {
        SimpleMotorPlant p = mechanisms.get(name);
        if (p == null) throw new IllegalArgumentException("no simulated mechanism named \"" + name + "\"");
        return p;
    }

    public Map<String, SimpleMotorPlant> mechanisms() {
        return Collections.unmodifiableMap(mechanisms);
    }

    public ServoModel servo(String name) {
        ServoModel s = servos.get(name);
        if (s == null) throw new IllegalArgumentException("no simulated servo named \"" + name + "\"");
        return s;
    }

    public Map<String, ServoModel> servos() {
        return Collections.unmodifiableMap(servos);
    }

    /** A hub's lowest input voltage since binding (V). */
    public synchronized double minInputVolts(String hubName) {
        return hub(hubName).minInputVolts;
    }

    /** How many times a hub has reset after a brownout. */
    public synchronized int brownouts(String hubName) {
        return hub(hubName).resets;
    }

    /** True while a hub is down after a brownout. */
    public synchronized boolean isResetting(String hubName) {
        return hub(hubName).resetUntil >= 0;
    }

    private HubState hub(String name) {
        HubState h = hubs.get(name);
        if (h == null) throw new IllegalArgumentException("no simulated hub named \"" + name + "\"");
        return h;
    }

    /** What binding left out or assumed, in plain language (for the sim bar or the host's log). */
    public List<String> warnings() {
        return Collections.unmodifiableList(warnings);
    }
}
