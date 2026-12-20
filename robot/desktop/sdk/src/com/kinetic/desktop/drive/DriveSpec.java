package com.kinetic.desktop.drive;

import com.kinetic.core.Json;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.MotorModel;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The drivetrain, odometry, IMU, body, and battery of a simulated robot, as the team's sim file
 * ({@code kinetic-sim.json}, schema version 1, {@code app/shared/simConfig.ts}) describes them, plus the motor model of
 * each drive motor. The app validates the file; this reader checks only what the drive needs and names the value when
 * something is missing. Everything is in the file's units (inches, pounds, degrees); {@link #truth()} turns it into
 * Kinetic's {@link DrivePlant} true values. Mecanum, X-drive (four omni wheels at 45 degrees, one at each corner), and
 * tank (schema version 1; swerve is not simulated yet).
 */
public final class DriveSpec {
    public enum Type { MECANUM, XDRIVE, TANK }

    public enum OdometryKind { NONE, DRIVE_ENCODERS, DEAD_WHEELS_2, DEAD_WHEELS_3, PINPOINT, OTOS }

    /** A dead-wheel pod read through a motor port's encoder. */
    public static final class Pod {
        /** The motor whose encoder port the pod is plugged into. */
        public String encoder;
        /** True for a forward pod (it measures forward travel), false for a strafe pod. */
        public boolean forward;
        /** Position from the robot center: x forward, y left (in). */
        public double xIn, yIn;
        public double wheelDiameterIn;
        public double ticksPerRev;
        /** The raw count goes down when the robot moves forward (or left, for a strafe pod). */
        public boolean reversed;
    }

    public Type type = Type.MECANUM;
    /** Mecanum and X-drive motor names (one motor per corner wheel). */
    public String frontLeft, frontRight, backLeft, backRight;
    /** Tank motor names (1 to 4 a side). */
    public List<String> left = new ArrayList<String>(), right = new ArrayList<String>();
    public double wheelDiameterIn = 4.094, gearRatio = 1, trackWidthIn = 14.5, wheelbaseIn = 13, strafeEfficiency = 0.85;
    /** The robot body: mass, frame size (width across, length front to back), and turning inertia (null = estimated). */
    public double massLb = 25, widthIn = 18, lengthIn = 18;
    public Double moiLbIn2;
    public double openCircuitVolts = 13, internalOhms = BatteryModel.DEFAULT_INTERNAL_OHMS;
    /** The motor model of each drive motor, by configured name. */
    public Map<String, MotorModel> motors = new LinkedHashMap<String, MotorModel>();

    public OdometryKind odometry = OdometryKind.NONE;
    /** Pinpoint or OTOS: the device's configured name. */
    public String odometryDevice;
    /** Pinpoint: the X pod's left offset, the Y pod's forward offset (in), and its counts per millimeter. */
    public double forwardPodYIn, strafePodXIn, podTicksPerMm = 19.89436789;
    /** OTOS: its mounting and the scalars that correct this robot's sensor. */
    public double otosOffsetXIn, otosOffsetYIn, otosOffsetHeadingDeg, otosLinearScalar = 1, otosAngularScalar = 1;
    /** Dead wheels (2 or 3). */
    public List<Pod> pods = new ArrayList<Pod>();

    /** The hub IMU the code reads, and how the hub is really mounted (RevHubOrientationOnRobot names); null = none named. */
    public String imuDevice, imuLogo = "UP", imuUsb = "FORWARD";

    // ------------------------------------------------------------------------------------------------ reading

    /**
     * Reads the drive parts of a sim file. Motor models come from {@code catalog} (a motor's {@code catalogId}) or the
     * file's typed values. Throws {@link IllegalArgumentException} naming the value when the drive cannot be built.
     */
    public static DriveSpec fromSimFile(String json, MotorModel.Catalog catalog) {
        Map<String, Object> root;
        try {
            root = Json.parseObject(json);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("The simulator file is not valid JSON (" + e.getMessage() + ").");
        }
        if (root == null) throw new IllegalArgumentException("The simulator file is not a JSON object.");
        Object version = root.get("version");
        if (!(version instanceof Number) || ((Number) version).intValue() != 1) {
            throw new IllegalArgumentException("The simulator file has version " + version + "; this simulator reads version 1.");
        }
        if (catalog == null) catalog = MotorModel.Catalog.builtInOnly();
        DriveSpec s = new DriveSpec();
        Map<String, Object> robot = obj(root, "robot");
        if (robot != null) {
            s.massLb = num(robot, "massLb", "robot", s.massLb);
            s.widthIn = num(robot, "widthIn", "robot", s.widthIn);
            s.lengthIn = num(robot, "lengthIn", "robot", s.lengthIn);
            Object moi = robot.get("moiLbIn2");
            s.moiLbIn2 = moi instanceof Number ? ((Number) moi).doubleValue() : null;
        }
        Map<String, Object> battery = obj(root, "battery");
        if (battery != null) {
            s.openCircuitVolts = num(battery, "openCircuitVolts", "battery", s.openCircuitVolts);
            s.internalOhms = num(battery, "internalOhms", "battery", s.internalOhms);
        }
        Map<String, Object> dt = obj(root, "drivetrain");
        if (dt == null) throw new IllegalArgumentException("The simulator file has no drivetrain; choose the drive motors first.");
        String type = str(dt, "type", "drivetrain");
        Map<String, Object> m = obj(dt, "motors");
        if (m == null) throw new IllegalArgumentException("drivetrain.motors is missing.");
        if ("mecanum".equals(type) || "xdrive".equals(type)) {
            s.type = "mecanum".equals(type) ? Type.MECANUM : Type.XDRIVE;
            s.frontLeft = str(m, "frontLeft", "drivetrain.motors");
            s.frontRight = str(m, "frontRight", "drivetrain.motors");
            s.backLeft = str(m, "backLeft", "drivetrain.motors");
            s.backRight = str(m, "backRight", "drivetrain.motors");
        } else if ("tank".equals(type)) {
            s.type = Type.TANK;
            s.left = names(m.get("left"), "drivetrain.motors.left");
            s.right = names(m.get("right"), "drivetrain.motors.right");
        } else {
            throw new IllegalArgumentException("drivetrain.type \"" + type
                    + "\" is not simulated; schema version 1 has mecanum, xdrive, and tank.");
        }
        s.wheelDiameterIn = num(dt, "wheelDiameterIn", "drivetrain", s.wheelDiameterIn);
        s.gearRatio = num(dt, "gearRatio", "drivetrain", s.gearRatio);
        s.trackWidthIn = num(dt, "trackWidthIn", "drivetrain", s.trackWidthIn);
        s.wheelbaseIn = num(dt, "wheelbaseIn", "drivetrain", s.wheelbaseIn);
        s.strafeEfficiency = num(dt, "strafeEfficiency", "drivetrain", s.strafeEfficiency);

        Map<String, Object> motorFile = obj(root, "motors");
        for (String name : s.driveMotorNames()) s.motors.put(name, motorModel(motorFile, name, catalog));

        Map<String, Object> odo = obj(root, "odometry");
        String kind = odo == null ? "none" : str(odo, "kind", "odometry");
        if ("none".equals(kind)) {
            s.odometry = OdometryKind.NONE;
        } else if ("driveEncoders".equals(kind)) {
            s.odometry = OdometryKind.DRIVE_ENCODERS;
        } else if ("pinpoint".equals(kind)) {
            s.odometry = OdometryKind.PINPOINT;
            s.odometryDevice = str(odo, "device", "odometry");
            s.forwardPodYIn = num(odo, "forwardPodYIn", "odometry", 0);
            s.strafePodXIn = num(odo, "strafePodXIn", "odometry", 0);
            s.podTicksPerMm = num(odo, "podTicksPerMm", "odometry", s.podTicksPerMm);
        } else if ("otos".equals(kind)) {
            s.odometry = OdometryKind.OTOS;
            s.odometryDevice = str(odo, "device", "odometry");
            s.otosOffsetXIn = num(odo, "offsetXIn", "odometry", 0);
            s.otosOffsetYIn = num(odo, "offsetYIn", "odometry", 0);
            s.otosOffsetHeadingDeg = num(odo, "offsetHeadingDeg", "odometry", 0);
            s.otosLinearScalar = num(odo, "linearScalar", "odometry", 1);
            s.otosAngularScalar = num(odo, "angularScalar", "odometry", 1);
        } else if ("deadWheels2".equals(kind) || "deadWheels3".equals(kind)) {
            s.odometry = "deadWheels2".equals(kind) ? OdometryKind.DEAD_WHEELS_2 : OdometryKind.DEAD_WHEELS_3;
            Object list = odo.get("pods");
            if (!(list instanceof List)) throw new IllegalArgumentException("odometry.pods is missing.");
            int i = 0;
            for (Object o : (List<?>) list) {
                String p = "odometry.pods." + i++;
                if (!(o instanceof Map)) throw new IllegalArgumentException(p + " is not an object.");
                @SuppressWarnings("unchecked") Map<String, Object> po = (Map<String, Object>) o;
                Pod pod = new Pod();
                pod.encoder = str(po, "encoder", p);
                pod.forward = !"strafe".equals(str(po, "direction", p));
                pod.xIn = num(po, "xIn", p, 0);
                pod.yIn = num(po, "yIn", p, 0);
                pod.wheelDiameterIn = num(po, "wheelDiameterIn", p, 1.26);
                pod.ticksPerRev = num(po, "ticksPerRev", p, 2000);
                pod.reversed = Boolean.TRUE.equals(po.get("reversed"));
                s.pods.add(pod);
            }
            int want = s.odometry == OdometryKind.DEAD_WHEELS_2 ? 2 : 3;
            if (s.pods.size() != want) throw new IllegalArgumentException("odometry.pods must list " + want + " pods for " + kind + ".");
        } else {
            throw new IllegalArgumentException("odometry.kind \"" + kind + "\" is not simulated in schema version 1.");
        }

        Map<String, Object> imu = obj(root, "imu");
        if (imu != null) {
            s.imuDevice = str(imu, "device", "imu");
            s.imuLogo = str(imu, "logo", "imu");
            s.imuUsb = str(imu, "usb", "imu");
        }
        s.check();
        return s;
    }

    private static MotorModel motorModel(Map<String, Object> motorFile, String name, MotorModel.Catalog catalog) {
        Map<String, Object> entry = motorFile == null ? null : obj(motorFile, name);
        if (entry == null) {
            throw new IllegalArgumentException("motors." + name + " is missing: choose the motor model of the drive motor \""
                    + name + "\".");
        }
        Object id = entry.get("catalogId");
        if (id instanceof String) {
            MotorModel mm = catalog.find((String) id);
            if (mm == null) {
                throw new IllegalArgumentException("motors." + name + ": the catalog motor \"" + id
                        + "\" is not in the motor catalog (" + catalog.origin + ").");
            }
            return mm;
        }
        Map<String, Object> c = obj(entry, "custom");
        if (c == null) throw new IllegalArgumentException("motors." + name + " has neither a catalogId nor custom values.");
        String p = "motors." + name + ".custom";
        return new MotorModel("custom-" + name, "", "typed values", num(c, "freeRpm", p, 0), num(c, "stallTorqueNm", p, 0),
                num(c, "stallCurrentA", p, 0), num(c, "freeCurrentA", p, 0), 12.0, num(c, "encoderCountsPerRev", p, 0),
                "kinetic-sim.json", MotorModel.ESTIMATE, 1, 1);
    }

    private void check() {
        if (!(wheelDiameterIn > 0)) throw new IllegalArgumentException("drivetrain.wheelDiameterIn must be above zero.");
        if (!(gearRatio > 0)) throw new IllegalArgumentException("drivetrain.gearRatio must be above zero.");
        if (!(trackWidthIn > 0)) throw new IllegalArgumentException("drivetrain.trackWidthIn must be above zero.");
        if (!(massLb > 0)) throw new IllegalArgumentException("robot.massLb must be above zero.");
        if (!(widthIn > 0) || !(lengthIn > 0)) throw new IllegalArgumentException("robot.widthIn and robot.lengthIn must be above zero.");
        try {
            SimDrivetrain.mounting(imuLogo, imuUsb);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("imu.logo \"" + imuLogo + "\" and imu.usb \"" + imuUsb
                    + "\" are not a hub mounting: each is UP, DOWN, FORWARD, BACKWARD, LEFT, or RIGHT, and they cannot be parallel.");
        }
        if (type == Type.MECANUM && !(strafeEfficiency > 0)) {
            throw new IllegalArgumentException("drivetrain.strafeEfficiency must be above zero.");
        }
        if (type == Type.TANK && (left.isEmpty() || right.isEmpty())) {
            throw new IllegalArgumentException("drivetrain.motors must list at least one left and one right motor.");
        }
    }

    // ------------------------------------------------------------------------------------------------ derived

    /**
     * The drive motors, in plant port order for mecanum and X-drive (front left, front right, back left, back right),
     * else left then right.
     */
    public List<String> driveMotorNames() {
        List<String> out = new ArrayList<String>();
        if (type != Type.TANK) {
            Collections.addAll(out, frontLeft, frontRight, backLeft, backRight);
        } else {
            out.addAll(left);
            out.addAll(right);
        }
        return out;
    }

    /**
     * The first drive motor's model: the one Kinetic's {@link DrivePlant} loads the battery with for every drive motor
     * (the plant holds one model). The chassis's true values ({@link #truth()}) and each port's current use each motor's
     * own model ({@link #driveMotor(String)}).
     */
    public MotorModel driveMotor() {
        List<String> names = driveMotorNames();
        return driveMotor(names.isEmpty() ? null : names.get(0));
    }

    /** The model of the drive motor of that configured name (the generic fallback motor when it has none). */
    public MotorModel driveMotor(String name) {
        MotorModel m = name == null ? null : motors.get(name);
        return m != null ? m : MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    /**
     * How far the plant's wheel units run per inch a wheel's surface rolls. Mecanum and tank wheels roll the way the
     * chassis moves (1). An X-drive's omni wheels sit at 45 degrees, so a wheel rolls 1/sqrt(2) of the chassis's forward or
     * sideways travel, and its turn lever arm is (track + wheelbase) / 2 / sqrt(2): in the plant's units (sqrt(2) per
     * inch of wheel surface) the mecanum mix of wheel powers and wheel speeds holds unchanged.
     */
    public double surfaceScale() {
        return type == Type.XDRIVE ? Math.sqrt(2) : 1;
    }

    /** Rolling resistance of a drivetrain on tiles (fraction of weight) that {@link #truth()} adds to static friction. */
    public static final double ROLLING_RESISTANCE = 0.02;

    /**
     * Kinetic's {@link DrivePlant} true values for this robot, from the motor models and the body. With {@code n} drive
     * motors, each motor {@code i} pushing with {@code g_i = kT_i / R_i} per volt, and {@code k} the
     * {@link #surfaceScale()}:
     * <ul>
     *   <li>kV (V per in/s): the motors' back EMF at the wheel, {@code gearRatio / (kv_i × wheel radius × k)}, averaged
     *   with weights {@code g_i};</li>
     *   <li>kA (V per in/s²): the volts that accelerate the robot's mass through the motors,
     *   {@code mass × r × k / (gearRatio × Σ g_i)} ({@code mass × r × R / (n × gearRatio × kT)} for one model);</li>
     *   <li>kS (V): the gearbox friction implied by the free currents, {@code Ifree_i × R_i} averaged with weights
     *   {@code g_i}, plus {@link #ROLLING_RESISTANCE} of the weight;</li>
     *   <li>lateral gains: the forward ones divided by the strafe efficiency, which is also the plant's lateral
     *   multiplier (an X-drive's omni wheels strafe as they drive: 1; a tank does not strafe); the turn gain kA from the
     *   turning inertia (the sim file's, or a uniform slab of the frame's size);</li>
     *   <li>wheel encoder counts per wheel turn: the motor's counts per output turn times the gear ratio (an X-drive's
     *   inches per count carry {@code k}, so its wheels count the distance they really roll).</li>
     * </ul>
     * Mixed drive motor models are pooled into one chassis this way; the plant still drives its wheels together, so
     * mixed motors do not pull the robot to one side. Coasting and braking keep the plant's generic coefficients (an
     * X-drive coasts sideways as it does forward). Sensor noise is off; errors come from {@link DriveErrors}.
     */
    public DrivePlant.Truth truth() {
        MotorModel m = driveMotor();
        List<String> names = driveMotorNames();
        if (names.isEmpty()) names = Collections.singletonList(null);
        double k = surfaceScale();
        double rIn = wheelDiameterIn / 2, rM = rIn * 0.0254, kg = massLb * 0.45359237;
        double g = 0, gKv = 0, gKs = 0; // Σ kT/R (N·m per V), and the kV and friction volts weighted by it
        for (String name : names) {
            MotorModel mi = driveMotor(name);
            double gi = mi.ktNmPerAmp / mi.resistanceOhm;
            g += gi;
            gKv += gi * gearRatio / (mi.kvRadPerSecPerVolt * rIn * k);
            gKs += gi * mi.freeCurrentA * mi.resistanceOhm;
        }
        DrivePlant.Truth t = new DrivePlant.Truth();
        t.tank = type == Type.TANK;
        t.kV = gKv / g;
        double kAPerMps2 = kg * rM * k / (gearRatio * g);
        t.kA = kAPerMps2 * 0.0254;
        double rollingVolts = ROLLING_RESISTANCE * kg * 9.80665 * rM * k / (gearRatio * g);
        t.kS = gKs / g + rollingVolts;
        double se = type == Type.MECANUM ? strafeEfficiency : 1;
        t.kSLateral = t.kS / se;
        t.kVLateral = t.kV / se;
        t.kALateral = t.kA / se;
        t.trackWidthIn = trackWidthIn;
        t.wheelbaseIn = wheelbaseIn;
        t.lateralMultiplier = se;
        if (type == Type.XDRIVE) { // the same omni wheels at the same angle each way: sideways is forward turned 90 degrees
            t.coastALateral = t.coastA;
            t.coastBLateral = t.coastB;
            t.brakeALateral = t.brakeA;
            t.brakeBLateral = t.brakeB;
        }
        double moi = moiLbIn2 != null ? moiLbIn2 : massLb * (widthIn * widthIn + lengthIn * lengthIn) / 12;
        double turn = t.turnRadiusIn();
        // the turn axis is in wheel-surface units: an effective mass of I / r² at the wheels
        t.kAAngular = t.kA * (moi / (turn * turn)) / massLb;
        t.wheelCountsPerRev = m.encoderCountsPerRev * gearRatio;
        t.wheelInPerTick = Math.PI * wheelDiameterIn * k / t.wheelCountsPerRev;
        t.motorId = m.id;
        t.openCircuitVolts = openCircuitVolts;
        t.batteryOhms = internalOhms;
        t.localizer = DrivePlant.DRIVE_ENCODERS; // the odometry devices are simulated here, from the true motion
        t.velocityNoise = 0;
        t.imuNoise = 0;
        t.batteryNoise = 0;
        return t;
    }

    // ------------------------------------------------------------------------------------------------ JSON helpers

    @SuppressWarnings("unchecked")
    private static Map<String, Object> obj(Map<String, Object> m, String k) {
        Object o = m.get(k);
        return o instanceof Map ? (Map<String, Object>) o : null;
    }

    private static String str(Map<String, Object> m, String k, String path) {
        Object o = m.get(k);
        if (!(o instanceof String) || ((String) o).isEmpty()) {
            throw new IllegalArgumentException(path + "." + k + " is missing.");
        }
        return (String) o;
    }

    private static double num(Map<String, Object> m, String k, String path, double def) {
        Object o = m.get(k);
        if (o == null) return def;
        if (!(o instanceof Number)) throw new IllegalArgumentException(path + "." + k + " must be a number.");
        double v = ((Number) o).doubleValue();
        if (Double.isNaN(v) || Double.isInfinite(v)) throw new IllegalArgumentException(path + "." + k + " must be a finite number.");
        return v;
    }

    private static List<String> names(Object o, String path) {
        List<String> out = new ArrayList<String>();
        if (o instanceof List) {
            for (Object e : (List<?>) o) if (e instanceof String && !((String) e).isEmpty()) out.add((String) e);
        }
        if (out.isEmpty() || out.size() > 4) throw new IllegalArgumentException(path + " must list 1 to 4 motor names.");
        return out;
    }

    @Override
    public String toString() {
        return String.format(Locale.US, "%s drive, %.3f in wheels, %.2f:1, %s odometry",
                type == Type.MECANUM ? "mecanum" : type == Type.XDRIVE ? "X-drive" : "tank", wheelDiameterIn, gearRatio, odometry);
    }
}
