package com.kinetic.desktop.drive;

import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimImu;
import com.kinetic.desktop.hardware.SimMotorController;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.EncoderModel;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.hardware.bosch.BHI260IMU;
import com.qualcomm.hardware.bosch.BNO055IMUNew;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.ImuOrientationOnRobot;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;
import org.firstinspires.ftc.robotcore.external.navigation.Rotation;

import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;

/**
 * The team's drivetrain on Kinetic's {@link DrivePlant} (FTC-SIM-SPEC FS5): the drive motors the sim file names drive
 * the plant through their simulated hub ports, and the plant's true motion feeds every sensor the code reads: the drive
 * motors' encoders, dead-wheel pods on motor encoder ports, the hub IMU (with the hub's real mounting), a goBILDA
 * Pinpoint, or a SparkFun OTOS (FIRST's real driver classes over simulated chips). The robot stays inside the field
 * perimeter. The true pose goes to a {@link TruthSink} ("Field/Truth"). Mecanum, X-drive (four omni wheels at 45
 * degrees: the mecanum mix of wheel powers, with each wheel rolling 1/sqrt(2) of the chassis's travel, see
 * {@link DriveSpec#surfaceScale()}), and tank.
 *
 * <p><b>Frames.</b> The true pose is in the FTC field frame (inches, origin at the field center, heading
 * counterclockwise from +x); {@link #place} puts the robot there. Sensors start where the robot starts, as on power-up:
 * the IMU's yaw and the odometry chips' poses read zero until the code sets them, and a {@link #place} is not sensed
 * (it is a sim reset, not a motion).
 *
 * <p><b>Motor directions.</b> Which way a positive port power turns a wheel depends on how the motor is mounted, which
 * the sim file (schema version 1) does not hold. {@link Mounting#FOLLOW_CODE} (the default) takes the directions the
 * code gives each drive motor as the robot's, so code that drives the real robot correctly drives the simulated one;
 * {@link Mounting#LEFT_SIDE_REVERSED} mounts the left side mirrored, as FIRST's samples, Road Runner, and Pedro Pathing
 * expect, so a wrong direction in the code shows. Either way the motor type's orientation counts, as FIRST's
 * {@code DcMotorImpl} applies it (a goBILDA type turns counterclockwise for FORWARD).
 *
 * <p><b>Walls.</b> The perimeter stops the motion into it; the robot keeps its speed along the wall and its turn, so a
 * robot flush against the wall (most starting positions) still turns in place and slides along it.
 *
 * <p><b>Battery.</b> Alone, the plant has its own battery from the sim file. Bound by {@code SimPhysics}, it shares the
 * robot's one battery with the hubs and mechanisms ({@link #SimDrivetrain(DriveSpec, SimHardware, DriveErrors, long,
 * BatteryModel)}), which then steps it substep by substep ({@link #advanceSubstep}, {@link #publish}).
 *
 * <p><b>Commands.</b> Each substep the plant reads each drive port's command through a {@link MotorCommand}; the
 * default is the port's power (a velocity command as a fraction of the motor's top speed). The hub's velocity and
 * position loops (FS4) plug in here.
 *
 * <p>Thread use: {@link #step} on one physics thread; the OpMode's threads read the ports and chips meanwhile.
 */
public final class SimDrivetrain {
    /** The physics substep (s): the plant's. */
    public static final double SUBSTEP_S = DrivePlant.SUBSTEP_S;

    /** How the drive motors are mounted (see the class comment). */
    public enum Mounting { FOLLOW_CODE, LEFT_SIDE_REVERSED }

    /** The power (-1..1, positive turns the motor the way its port calls forward) a drive port applies now. */
    public interface MotorCommand {
        double power(SimMotorController.MotorPort port);
    }

    /** The port's commanded power as the hub would apply it without its velocity and position loops. */
    public static final MotorCommand PORT_POWER = new MotorCommand() {
        @Override
        public double power(SimMotorController.MotorPort port) {
            return port.power();
        }
    };

    private final DriveSpec spec;
    private final SimHardware hardware;
    private final HardwareMap map;
    private final DriveErrors errors;
    private final DrivePlant plant;
    /** Each drive motor's own model, for its port's current. */
    private final MotorModel[] models;
    /** Each drive port's encoder counts per plant wheel count (its own motor's counts per turn over the plant's). */
    private final double[] countScale;
    private final List<String> names;
    private final SimMotorController.MotorPort[] ports;
    private final DcMotorSimple[] devices;
    /** Each drive motor's plant port (mecanum: its own; tank: 0 for the left side, 2 for the right). */
    private final int[] plantPort;
    private final boolean[] leftSide;
    private final List<Pod> pods = new ArrayList<Pod>();
    private final List<ChassisMotion> chips = new ArrayList<ChassisMotion>();
    private PinpointModel pinpoint;
    private OtosModel otos;
    private final Map<IMU, ImuOrientationOnRobot> imus = new IdentityHashMap<IMU, ImuOrientationOnRobot>();
    private final double[] slipIn = new double[DrivePlant.MOTORS], lastSpeed = new double[DrivePlant.MOTORS],
            slipVel = new double[DrivePlant.MOTORS];
    /** The wheel radius in the plant's wheel units (the real radius times {@link DriveSpec#surfaceScale()}). */
    private final double wheelRadiusIn;
    private final List<String> warnings = new ArrayList<String>();

    private volatile FieldWalls walls = FieldWalls.standard();
    private volatile Mounting mounting = Mounting.FOLLOW_CODE;
    private volatile MotorCommand command = PORT_POWER;
    private volatile TruthSink truthSink = TruthSink.NONE;
    private double imuZero;
    /** Each drive port's count when its hub restarted after a brownout (the hub counts from zero again). */
    private final double[] encoderZero;
    private long wallContacts;
    private boolean touching;

    /**
     * Binds {@code spec}'s drivetrain to {@code hardware} (built from the robot's configuration), with sensor
     * {@code errors} ({@link DriveErrors#NONE} for none) and {@code seed} for the plant's own random draws. The robot
     * starts at the field's center facing +x; call {@link #place} for another start. Throws
     * {@link IllegalArgumentException} naming a drive motor, pod, or odometry device the configuration lacks.
     */
    public SimDrivetrain(DriveSpec spec, SimHardware hardware, DriveErrors errors, long seed) {
        this(spec, hardware, errors, seed, null);
    }

    /**
     * As {@link #SimDrivetrain(DriveSpec, SimHardware, DriveErrors, long)}, on {@code battery} shared with the robot's
     * other loads (null: the plant's own battery from the sim file).
     */
    public SimDrivetrain(DriveSpec spec, SimHardware hardware, DriveErrors errors, long seed, BatteryModel battery) {
        if (spec == null || hardware == null) throw new IllegalArgumentException("a simulated drivetrain needs its sim file and hardware");
        this.spec = spec;
        this.hardware = hardware;
        this.map = hardware.hardwareMap();
        this.errors = errors == null ? DriveErrors.NONE : errors;
        DrivePlant.Truth truth = spec.truth();
        this.plant = new DrivePlant(truth, null, seed, battery, plantMotors(spec));
        this.wheelRadiusIn = spec.wheelDiameterIn / 2 * spec.surfaceScale();
        this.names = Collections.unmodifiableList(spec.driveMotorNames());
        int n = names.size();
        models = new MotorModel[n];
        countScale = new double[n];
        ports = new SimMotorController.MotorPort[n];
        devices = new DcMotorSimple[n];
        encoderZero = new double[n];
        plantPort = new int[n];
        leftSide = new boolean[n];
        for (int i = 0; i < n; i++) {
            String name = names.get(i);
            models[i] = spec.driveMotor(name);
            countScale[i] = models[i].encoderCountsPerRev * spec.gearRatio / truth.wheelCountsPerRev;
            ports[i] = port(name, "drive motor");
            devices[i] = find(DcMotorSimple.class, name);
            if (spec.type != DriveSpec.Type.TANK) {
                plantPort[i] = i;
                leftSide[i] = i == DrivePlant.FL || i == DrivePlant.BL;
            } else {
                leftSide[i] = i < spec.left.size();
                plantPort[i] = leftSide[i] ? 0 : 2;
            }
        }
        bindOdometry();
        bindImus();
        if (spec.imuDevice != null && !hasImu(spec.imuDevice)) {
            warn(String.format(java.util.Locale.US, "The sim file names the IMU \"%s\", but %s; the sim file's mounting"
                    + " (logo %s, USB %s) is not used, and every hub IMU is simulated as mounted logo UP, USB FORWARD.",
                    spec.imuDevice, imuMismatch(spec.imuDevice), spec.imuLogo, spec.imuUsb));
        }
        plant.place(0, 0, 0);
    }

    /** What the configuration has under the sim file's IMU name, for the warning: nothing, another IMU, or not an IMU. */
    private String imuMismatch(String name) {
        HardwareDevice found = null;
        for (HardwareDevice d : map.unsafeIterable()) {
            if (map.getNamesOf(d).contains(name)) {
                found = d;
                if (d instanceof IMU) break;
            }
        }
        if (found == null) return "the robot's configuration has no device by that name";
        String label;
        try {
            label = found.getDeviceName();
        } catch (RuntimeException e) {
            label = null;
        }
        String type = found.getClass().getSimpleName();
        if (label == null || label.trim().isEmpty()) label = type;
        else label = label.trim() + " (" + type + ")";
        String article = "AEIOUaeiou".indexOf(label.charAt(0)) >= 0 ? "an " : "a ";
        return "in the robot's configuration that name is " + article + label + (found instanceof IMU
                ? ", an IMU the simulator does not turn with the robot (it turns the hub IMUs: the BHI260AP and the BNO055)"
                : ", not an IMU");
    }

    private boolean hasImu(String name) {
        for (IMU imu : imus.keySet()) if (map.getNamesOf(imu).contains(name)) return true;
        return false;
    }

    /** Logs a warning (as FIRST's RobotLog does) and keeps it for {@link #warnings()}. */
    private void warn(String message) {
        warnings.add(message);
        RobotLog.ww("Kinetic", message);
    }

    private SimMotorController.MotorPort port(String name, String what) {
        try {
            return hardware.motor(name);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("The sim file names the " + what + " \"" + name
                    + "\", but the robot's configuration has no motor port by that name.");
        }
    }

    private void bindOdometry() {
        switch (spec.odometry) {
            case DEAD_WHEELS_2:
            case DEAD_WHEELS_3:
                for (int i = 0; i < spec.pods.size(); i++) {
                    DriveSpec.Pod p = spec.pods.get(i);
                    pods.add(new Pod(p, port(p.encoder, "odometry pod's encoder port"), errors.podScale(i)));
                }
                break;
            case PINPOINT: {
                GoBildaPinpointDriver d = find(GoBildaPinpointDriver.class, spec.odometryDevice);
                if (d == null) d = SimOdometryDevices.pinpoint(map, firstHub("Pinpoint"), 1, spec.odometryDevice, new PinpointModel());
                SimI2cRegisters chip = SimOdometryDevices.model(d);
                if (!(chip instanceof PinpointModel)) throw notSimulated("Pinpoint", spec.odometryDevice);
                pinpoint = (PinpointModel) chip;
                pinpoint.setPhysical(spec.forwardPodYIn, spec.strafePodXIn, spec.podTicksPerMm, errors);
                chips.add(pinpoint);
                break;
            }
            case OTOS: {
                SparkFunOTOS d = find(SparkFunOTOS.class, spec.odometryDevice);
                if (d == null) d = SimOdometryDevices.otos(map, firstHub("OTOS"), 2, spec.odometryDevice, new OtosModel());
                SimI2cRegisters chip = SimOdometryDevices.model(d);
                if (!(chip instanceof OtosModel)) throw notSimulated("OTOS", spec.odometryDevice);
                otos = (OtosModel) chip;
                otos.setPhysical(spec.otosOffsetXIn, spec.otosOffsetYIn, spec.otosOffsetHeadingDeg, spec.otosLinearScalar,
                        spec.otosAngularScalar, errors);
                chips.add(otos);
                break;
            }
            default:
                break; // none, or drive encoders: the drive motors' own encoders are written every substep
        }
    }

    /**
     * The device of that type and configured name, or null, without initializing it: {@code tryGet} and {@code get} run an
     * I2C driver's initialization, which on a robot happens when the OpMode first gets the device, not at power-up.
     */
    private <T> T find(Class<T> type, String name) {
        String wanted = name == null ? "" : name.trim();
        for (HardwareDevice d : map.unsafeIterable()) {
            if (type.isInstance(d) && map.getNamesOf(d).contains(wanted)) return type.cast(d);
        }
        return null;
    }

    /** The first hub, for an odometry chip the configuration lacks (created and flagged, as missing devices are). */
    private LynxModule firstHub(String what) {
        for (String hub : hardware.hubs().keySet()) {
            warn(String.format(java.util.Locale.US, "The robot's configuration has no %s named \"%s\"; the simulator added"
                    + " one on %s.", what, spec.odometryDevice, hub));
            return hardware.module(hub);
        }
        throw new IllegalArgumentException("The sim file names the " + what + " \"" + spec.odometryDevice
                + "\", but the robot's configuration has no hub to put it on.");
    }

    private static IllegalArgumentException notSimulated(String what, String name) {
        return new IllegalArgumentException("The " + what + " \"" + name + "\" is not a simulated chip; build it with SimOdometryDevices.");
    }

    /** Finds the hub IMUs in the map (again: code may add one by name later). The sim file's IMU gets its mounting. */
    private void bindImus() {
        for (HardwareDevice d : map.unsafeIterable()) { // no get(): that would initialize the device
            if (!isHubImu(d) || imus.containsKey(d)) continue;
            IMU imu = (IMU) d;
            boolean named = spec.imuDevice != null && map.getNamesOf(imu).contains(spec.imuDevice);
            imus.put(imu, named ? mounting(spec.imuLogo, spec.imuUsb) : mounting("UP", "FORWARD"));
        }
    }

    /**
     * Each plant port's motor model, so mixed drive motors draw their own current: mecanum and X-drive by corner, tank
     * left, left, right, right (a side's first and second motors; one motor stands for both ports of its side).
     */
    static MotorModel[] plantMotors(DriveSpec spec) {
        MotorModel[] out = new MotorModel[DrivePlant.MOTORS];
        if (spec.type != DriveSpec.Type.TANK) {
            List<String> names = spec.driveMotorNames();
            for (int i = 0; i < out.length && i < names.size(); i++) out[i] = spec.driveMotor(names.get(i));
            return out;
        }
        for (int side = 0; side < 2; side++) {
            List<String> motors = side == 0 ? spec.left : spec.right;
            if (motors.isEmpty()) continue;
            out[2 * side] = spec.driveMotor(motors.get(0));
            out[2 * side + 1] = spec.driveMotor(motors.get(motors.size() > 1 ? 1 : 0));
        }
        return out;
    }

    /** A hub IMU the plant moves: the Control Hub's BHI260AP, or the BNO055 of older hubs through FIRST's IMU interface. */
    static boolean isHubImu(HardwareDevice d) {
        return d instanceof BHI260IMU || d instanceof BNO055IMUNew;
    }

    static RevHubOrientationOnRobot mounting(String logo, String usb) {
        return new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.valueOf(logo),
                RevHubOrientationOnRobot.UsbFacingDirection.valueOf(usb));
    }

    // ------------------------------------------------------------------------------------------------ settings

    public void setMounting(Mounting m) {
        mounting = m == null ? Mounting.FOLLOW_CODE : m;
    }

    public Mounting mounting() {
        return mounting;
    }

    public void setMotorCommand(MotorCommand c) {
        command = c == null ? PORT_POWER : c;
    }

    public void setWalls(FieldWalls w) {
        walls = w;
    }

    public void setTruthSink(TruthSink sink) {
        truthSink = sink == null ? TruthSink.NONE : sink;
    }

    /**
     * Puts the robot at rest at ({@code xIn}, {@code yIn}) facing {@code headingRad} in the field frame. Sensors do not
     * sense the move: encoders, odometry chips, and the IMU's yaw keep their readings.
     */
    public synchronized void place(double xIn, double yIn, double headingRad) {
        double before = plant.heading();
        double[] p = {xIn, yIn, headingRad};
        FieldWalls w = walls;
        if (w != null) w.confine(p, spec.lengthIn, spec.widthIn);
        plant.place(p[0], p[1], p[2]);
        imuZero += p[2] - before;
        java.util.Arrays.fill(lastSpeed, 0);
        java.util.Arrays.fill(slipVel, 0);
        touching = false;
    }

    // ------------------------------------------------------------------------------------------------ time

    /** Advances {@code dtS} seconds in {@link #SUBSTEP_S} substeps, then publishes the true pose. */
    public synchronized void step(double dtS) {
        if (!(dtS > 0)) return;
        bindImus();
        double end = plant.time() + dtS;
        while (plant.time() < end - 1e-12) substep(Math.min(SUBSTEP_S, end - plant.time()));
        publish();
    }

    /** One substep of at most {@link #SUBSTEP_S} (s), inside the caller's own substep ({@code SimPhysics}). */
    public synchronized void advanceSubstep(double h) {
        if (h > 0) substep(Math.min(SUBSTEP_S, h));
    }

    /** After {@link #advanceSubstep}s: the hub IMUs (any the code added by now too) and the true pose. */
    public synchronized void publish() {
        bindImus();
        updateImus();
        truthSink.truePose(plant.x(), plant.y(), plant.heading(), plant.time());
    }

    /** The current everything else draws from a shared battery (A), solved with the drive motors each substep. */
    public void setOtherLoadA(double amps) {
        plant.setOtherLoadA(amps);
    }

    /** The drive motors' battery current in the last substep (A). */
    public double motorCurrentA() {
        return plant.motorCurrentA();
    }

    /** A drive motor's hub restarted (a brownout): its port counts from zero again. */
    public synchronized void zeroEncoder(String motorName) {
        int i = names.indexOf(motorName);
        if (i < 0) return;
        encoderZero[i] += ports[i].encoderTicks();
        ports[i].setEncoderTicks(0);
        ports[i].setEncoderOffset(0);
        ports[i].setVelocity(0);
    }

    private void substep(double h) {
        // commands: each drive port's power, turned into wheel-forward power by its mounting
        int brakes = 0;
        if (spec.type != DriveSpec.Type.TANK) {
            for (int i = 0; i < ports.length; i++) plant.setPower(plantPort[i], wheelSign(i) * command.power(ports[i]));
        } else {
            double left = 0, right = 0;
            int nl = 0, nr = 0;
            for (int i = 0; i < ports.length; i++) {
                double p = wheelSign(i) * command.power(ports[i]);
                if (leftSide[i]) { left += p; nl++; } else { right += p; nr++; }
            }
            left = nl > 0 ? left / nl : 0;
            right = nr > 0 ? right / nr : 0;
            plant.setPower(0, left);
            plant.setPower(1, left);
            plant.setPower(2, right);
            plant.setPower(3, right);
        }
        for (SimMotorController.MotorPort p : ports) if (p.zeroPowerBehavior() == DcMotor.ZeroPowerBehavior.BRAKE) brakes++;
        plant.setBrake(brakes * 2 >= ports.length);

        double x0 = plant.x(), y0 = plant.y(), h0 = plant.heading();
        plant.advance(h);
        double[] pose = {plant.x(), plant.y(), plant.heading()};
        FieldWalls w = walls;
        double freeX = pose[0], freeY = pose[1];
        if (w != null && w.confine(pose, spec.lengthIn, spec.widthIn)) {
            // the wall stops the motion into it; the speed along it and the turn stay
            double c = Math.cos(pose[2]), s = Math.sin(pose[2]);
            double vr = plant.velocity(DrivePlant.X), vl = plant.velocity(DrivePlant.Y);
            double vx = vr * c - vl * s, vy = vr * s + vl * c; // field frame
            if ((pose[0] < freeX && vx > 0) || (pose[0] > freeX && vx < 0)) vx = 0;
            if ((pose[1] < freeY && vy > 0) || (pose[1] > freeY && vy < 0)) vy = 0;
            plant.contact(pose[0], pose[1], pose[2], vx * c + vy * s, -vx * s + vy * c, plant.velocity(DrivePlant.W));
            if (!touching) wallContacts++;
            touching = true;
        } else {
            touching = false;
        }
        double t = plant.time();
        // the robot center's true motion in its own frame (the plant's midpoint heading, so this inverts its step)
        double dX = pose[0] - x0, dY = pose[1] - y0, dth = pose[2] - h0, hm = h0 + dth / 2;
        double c = Math.cos(hm), s = Math.sin(hm);
        double dxr = dX * c + dY * s, dyr = -dX * s + dY * c;
        for (ChassisMotion chip : chips) chip.sense(t, h, dxr, dyr, dth);
        writeWheels(h);
        for (Pod p : pods) p.sense(t, dxr, dyr, dth); // after the wheels: a pod's port reads the pod
    }

    /**
     * +1 when a positive port power drives drive motor {@code i}'s wheel forward, else -1. The port's power is the code's
     * power times its direction and its motor type's orientation (FIRST's {@code DcMotorImpl}), so the type's sign
     * comes back out: FOLLOW_CODE then drives each wheel the way the code's own power and direction ask.
     */
    private int wheelSign(int i) {
        MotorConfigurationType t = ports[i].motorType();
        int type = t != null && t.getOrientation() == Rotation.CCW ? -1 : 1;
        if (mounting == Mounting.LEFT_SIDE_REVERSED) return type * (leftSide[i] ? -1 : 1);
        DcMotorSimple d = devices[i];
        return type * (d != null && d.getDirection() == DcMotorSimple.Direction.REVERSE ? -1 : 1);
    }

    private void writeWheels(double h) {
        DrivePlant.Truth truth = plant.truth();
        double vx = plant.velocity(DrivePlant.X), vy = plant.velocity(DrivePlant.Y), w = plant.velocity(DrivePlant.W);
        double turn = w * truth.turnRadiusIn();
        double[] speed = new double[DrivePlant.MOTORS];
        if (truth.tank) {
            speed[0] = speed[1] = vx - turn;
            speed[2] = speed[3] = vx + turn;
        } else {
            double lat = vy / truth.lateralMultiplier;
            speed[DrivePlant.FL] = vx - lat - turn;
            speed[DrivePlant.FR] = vx + lat + turn;
            speed[DrivePlant.BL] = vx + lat - turn;
            speed[DrivePlant.BR] = vx - lat + turn;
        }
        if (errors.on()) {
            for (int i = 0; i < speed.length; i++) {
                double ds = speed[i] - lastSpeed[i];
                double k = speed[i] * ds > 0 ? errors.slipAccelS(i) : errors.slipBrakeS(i);
                slipIn[i] += k * ds;
                slipVel[i] = k * ds / h;
            }
        }
        System.arraycopy(speed, 0, lastSpeed, 0, speed.length);
        double volts = plant.batteryVoltsExact();
        for (int i = 0; i < ports.length; i++) {
            int pp = plantPort[i];
            int sign = wheelSign(i);
            double ticks = plant.wheelTicks(pp) + slipIn[pp] / truth.wheelInPerTick;
            double tps = plant.wheelTicksPerSec(pp) + slipVel[pp] / truth.wheelInPerTick;
            ports[i].setEncoderTicks(sign * ticks * countScale[i] - encoderZero[i]);
            ports[i].setVelocity(sign * tps * countScale[i]);
            double shaft = speed[pp] / wheelRadiusIn * spec.gearRatio; // gearbox output rad/s
            ports[i].setCurrent(Math.abs(models[i].currentPerMotorA(plant.power(pp) * volts, shaft)));
        }
    }

    private void updateImus() {
        double t = plant.time();
        long nanos = (long) (t * 1e9);
        double yaw = plant.heading() - imuZero + errors.hubImuDrift * t;
        Quaternion q = new Quaternion((float) Math.cos(yaw / 2), 0f, 0f, (float) Math.sin(yaw / 2), nanos);
        double rate = plant.velocity(DrivePlant.W) + errors.hubImuDrift;
        for (Map.Entry<IMU, ImuOrientationOnRobot> e : imus.entrySet()) {
            SimImu sim = SimImu.of(e.getKey());
            sim.setRobotOrientation(q, e.getValue(), nanos);
            sim.setRobotAngularVelocity(0, 0, rate, e.getValue(), nanos);
        }
    }

    // ------------------------------------------------------------------------------------------------ readings

    /** The true pose {x, y, heading} (in, in, rad) in the field frame. */
    public synchronized double[] truePose() {
        return new double[]{plant.x(), plant.y(), plant.heading()};
    }

    public synchronized double x() {
        return plant.x();
    }

    public synchronized double y() {
        return plant.y();
    }

    public synchronized double heading() {
        return plant.heading();
    }

    /** Simulated time (s) since the drivetrain was built. */
    public synchronized double time() {
        return plant.time();
    }

    /** The plant (for tests and the tuning harness; step the drivetrain, not the plant). */
    public DrivePlant plant() {
        return plant;
    }

    public DriveSpec spec() {
        return spec;
    }

    public DriveErrors errors() {
        return errors;
    }

    /** The Pinpoint chip, or null. */
    public PinpointModel pinpoint() {
        return pinpoint;
    }

    /** The OTOS chip, or null. */
    public OtosModel otos() {
        return otos;
    }

    /** Times the robot ran into the perimeter (each new contact counts once). */
    public synchronized long wallContacts() {
        return wallContacts;
    }

    /** The drive motors' configured names, in the plant's port order (mecanum, X-drive) or left then right (tank). */
    public List<String> driveMotors() {
        return names;
    }

    /** What the binding warned about (a missing odometry chip it added, an IMU the configuration lacks), in order. */
    public synchronized List<String> warnings() {
        return Collections.unmodifiableList(new ArrayList<String>(warnings));
    }

    // ------------------------------------------------------------------------------------------------ pods

    /** A dead-wheel pod on a motor port's encoder. */
    private static final class Pod {
        final SimMotorController.MotorPort port;
        final EncoderModel encoder;
        final boolean forward;
        final double xIn, yIn, radiusIn, scale, sign;
        double travelIn;

        Pod(DriveSpec.Pod p, SimMotorController.MotorPort port, double scaleError) {
            if (!(p.wheelDiameterIn > 0) || !(p.ticksPerRev > 0)) {
                throw new IllegalArgumentException("The odometry pod on \"" + p.encoder + "\" needs a wheel diameter and counts per turn.");
            }
            this.port = port;
            this.encoder = new EncoderModel(p.ticksPerRev);
            this.forward = p.forward;
            this.xIn = p.xIn;
            this.yIn = p.yIn;
            this.radiusIn = p.wheelDiameterIn / 2;
            this.scale = 1 + scaleError;
            this.sign = p.reversed ? -1 : 1;
            encoder.update(0, 0);
        }

        void sense(double t, double dxr, double dyr, double dth) {
            travelIn += (forward ? dxr - dth * yIn : dyr + dth * xIn) * scale;
            encoder.update(t, sign * travelIn / radiusIn);
            port.setEncoderTicks(encoder.position());
            port.setVelocity(encoder.hubVelocity());
        }
    }
}
