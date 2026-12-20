package com.kinetic.desktop.physics;

import com.kinetic.core.Json;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The parts of {@code kinetic-sim.json} (format "kinetic-sim", version 1; schema and full validator in
 * {@code app/shared/simConfig.ts}) that the motor, servo, hub, and battery binding reads: the battery, each motor's
 * model, each servo's model, the mechanisms, and which motors the drivetrain owns (FS5 binds those). The app validates
 * the whole file before it saves it; this reader checks what it uses and refuses a file it cannot use with a plain
 * reason. Values are kept in the file's units (inches, pounds, degrees, lb·in²); {@link SimPhysics} converts them.
 * Java 8, immutable after reading.
 */
public final class SimFile {
    public static final String FORMAT = "kinetic-sim";
    public static final int VERSION = 1;

    /** One configured motor's model: a catalog id, or typed values at 12 V. */
    public static final class Motor {
        public final String name;
        /** The catalog id (app/shared/motorCatalog.json), or null with {@link #custom}. */
        public final String catalogId;
        /** Typed values, or null with {@link #catalogId}. */
        public final CustomMotor custom;
        /**
         * Mounted mirrored on its mechanism (optional, default false): FORWARD code power turns the mechanism its negative
         * way, so code that sets REVERSE on this motor moves the mechanism positive, as on the robot. Mechanism motors only.
         */
        public final boolean reversed;

        Motor(String name, String catalogId, CustomMotor custom) {
            this(name, catalogId, custom, false);
        }

        Motor(String name, String catalogId, CustomMotor custom, boolean reversed) {
            this.name = name;
            this.catalogId = catalogId;
            this.custom = custom;
            this.reversed = reversed;
        }
    }

    /** A motor that is not in the catalog (values at 12 V, at the gearbox output). */
    public static final class CustomMotor {
        public final double freeRpm, stallTorqueNm, stallCurrentA, freeCurrentA, encoderCountsPerRev;

        CustomMotor(double freeRpm, double stallTorqueNm, double stallCurrentA, double freeCurrentA,
                    double encoderCountsPerRev) {
            this.freeRpm = freeRpm;
            this.stallTorqueNm = stallTorqueNm;
            this.stallCurrentA = stallCurrentA;
            this.freeCurrentA = freeCurrentA;
            this.encoderCountsPerRev = encoderCountsPerRev;
        }
    }

    /** A servo (position, with a range and a speed) or a continuous rotation servo (a free speed). */
    public static final class Servo {
        public final String name;
        public final boolean continuous;
        /** Position servos: travel over positions 0 to 1 (degrees) and time per 60 degrees (seconds). */
        public final double rangeDeg, secPer60Deg;
        /** Continuous rotation servos: speed at full power (rpm). */
        public final double freeRpm;

        Servo(String name, boolean continuous, double rangeDeg, double secPer60Deg, double freeRpm) {
            this.name = name;
            this.continuous = continuous;
            this.rangeDeg = rangeDeg;
            this.secPer60Deg = secPer60Deg;
            this.freeRpm = freeRpm;
        }
    }

    /** A limit switch: a digital device that reads pressed at one end of a mechanism's travel. */
    public static final class LimitSwitch {
        public final String device;
        /** "min" or "max". */
        public final String at;

        LimitSwitch(String device, String at) {
            this.device = device;
            this.at = at;
        }
    }

    /** One mechanism: "elevator", "arm", "flywheel", or "simple"; fields a plant does not use are NaN. */
    public static final class Mechanism {
        public final String name, plant;
        public final List<String> motors;
        /** The motor whose encoder measures it (the first motor when the file has none). */
        public final String encoder;
        /** Motor output turns per mechanism output turn. */
        public final double gearing;
        public final double movingMassLb, spoolDiameterIn, travelIn, comIn, moiLbIn2;
        /** NaN: no hard stop on that side. */
        public final double minDeg, maxDeg, startDeg;
        public final List<LimitSwitch> limitSwitches;

        Mechanism(String name, String plant, List<String> motors, String encoder, double gearing, double movingMassLb,
                  double spoolDiameterIn, double travelIn, double comIn, double moiLbIn2, double minDeg, double maxDeg,
                  double startDeg, List<LimitSwitch> limitSwitches) {
            this.name = name;
            this.plant = plant;
            this.motors = Collections.unmodifiableList(motors);
            this.encoder = encoder;
            this.gearing = gearing;
            this.movingMassLb = movingMassLb;
            this.spoolDiameterIn = spoolDiameterIn;
            this.travelIn = travelIn;
            this.comIn = comIn;
            this.moiLbIn2 = moiLbIn2;
            this.minDeg = minDeg;
            this.maxDeg = maxDeg;
            this.startDeg = startDeg;
            this.limitSwitches = Collections.unmodifiableList(limitSwitches);
        }
    }

    public final double openCircuitVolts, internalOhms;
    private final Map<String, Motor> motors;
    private final Map<String, Servo> servos;
    private final List<Mechanism> mechanisms;
    private final Set<String> drivetrainMotors;

    private SimFile(double openCircuitVolts, double internalOhms, Map<String, Motor> motors, Map<String, Servo> servos,
                    List<Mechanism> mechanisms, Set<String> drivetrainMotors) {
        this.openCircuitVolts = openCircuitVolts;
        this.internalOhms = internalOhms;
        this.motors = Collections.unmodifiableMap(motors);
        this.servos = Collections.unmodifiableMap(servos);
        this.mechanisms = Collections.unmodifiableList(mechanisms);
        this.drivetrainMotors = Collections.unmodifiableSet(drivetrainMotors);
    }

    /** A file with no motors, servos, or mechanisms on the generic 13 V battery (a robot with no sim file yet). */
    public static SimFile empty() {
        return new SimFile(13.0, 0.03, new LinkedHashMap<String, Motor>(), new LinkedHashMap<String, Servo>(),
                new ArrayList<Mechanism>(), new LinkedHashSet<String>());
    }

    /** Every configured motor's model, by name. */
    public Map<String, Motor> motors() {
        return motors;
    }

    /** Every servo and continuous rotation servo, by name. */
    public Map<String, Servo> servos() {
        return servos;
    }

    public List<Mechanism> mechanisms() {
        return mechanisms;
    }

    /** The drivetrain's motors (bound by the drivetrain step, FS5); empty with no drivetrain. */
    public Set<String> drivetrainMotors() {
        return drivetrainMotors;
    }

    // ------------------------------------------------------------------------------------------------ reading

    /** Reads a {@code kinetic-sim.json} file (UTF-8). */
    public static SimFile read(File file) throws IOException {
        InputStream in = new FileInputStream(file);
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            try {
                return parse(new String(out.toByteArray(), "UTF-8"));
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException(file.getName() + ": " + e.getMessage(), e);
            }
        } finally {
            in.close();
        }
    }

    /** Parses the file's text; throws {@link IllegalArgumentException} with a plain reason when it cannot be used. */
    public static SimFile parse(String json) {
        Object raw;
        try {
            raw = Json.parse(json);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("The simulator file is not valid JSON (" + e.getMessage() + ").");
        }
        if (!(raw instanceof Map)) throw new IllegalArgumentException("The simulator file is not a JSON object.");
        Map<String, Object> root = map(raw, "the file");
        if (!FORMAT.equals(root.get("format"))) {
            throw new IllegalArgumentException("This is not a kinetic-sim.json file (format must be \"" + FORMAT + "\").");
        }
        Object v = root.get("version");
        if (!(v instanceof Number) || ((Number) v).doubleValue() != VERSION) {
            if (v instanceof Number && ((Number) v).doubleValue() > VERSION) {
                throw new IllegalArgumentException("This simulator file was made by a newer Kinetic (version " + v
                        + "). Update Kinetic to use it.");
            }
            throw new IllegalArgumentException("The simulator file has no valid version (expected " + VERSION + ").");
        }

        Map<String, Object> battery = map(root.get("battery"), "battery");
        double ocv = num(battery, "openCircuitVolts", "battery", 0, 30, true);
        double ohms = num(battery, "internalOhms", "battery", 0, 10, false);

        Map<String, Motor> motors = new LinkedHashMap<String, Motor>();
        Object mo = root.get("motors");
        if (mo != null) {
            for (Map.Entry<String, Object> e : map(mo, "motors").entrySet()) {
                motors.put(e.getKey(), readMotor(e.getKey(), e.getValue()));
            }
        }

        Map<String, Servo> servos = new LinkedHashMap<String, Servo>();
        Object so = root.get("servos");
        if (so != null) {
            for (Map.Entry<String, Object> e : map(so, "servos").entrySet()) {
                servos.put(e.getKey(), readServo(e.getKey(), e.getValue()));
            }
        }

        List<Mechanism> mechanisms = new ArrayList<Mechanism>();
        Object mechs = root.get("mechanisms");
        if (mechs != null) {
            if (!(mechs instanceof List)) throw new IllegalArgumentException("mechanisms must be a list.");
            int i = 0;
            for (Object m : (List<?>) mechs) mechanisms.add(readMechanism(m, i++));
        }

        Set<String> drive = new LinkedHashSet<String>();
        Object dt = root.get("drivetrain");
        if (dt != null) {
            Map<String, Object> d = map(dt, "drivetrain");
            Map<String, Object> dm = map(d.get("motors"), "drivetrain.motors");
            for (Object name : dm.values()) {
                if (name instanceof String) drive.add((String) name);
                else if (name instanceof List) {
                    for (Object n : (List<?>) name) if (n instanceof String) drive.add((String) n);
                }
            }
        }

        // a motor drives one thing: the drivetrain or one mechanism
        Map<String, String> owner = new LinkedHashMap<String, String>();
        Set<String> inMechanism = new LinkedHashSet<String>();
        for (Mechanism m : mechanisms) inMechanism.addAll(m.motors);
        for (Motor m : motors.values()) {
            if (m.reversed && !inMechanism.contains(m.name)) {
                throw new IllegalArgumentException("motors." + m.name + ".reversed is for a mechanism's motors; \"" + m.name
                        + "\" is in no mechanism.");
            }
        }
        for (String n : drive) owner.put(n, "the drivetrain");
        for (Mechanism m : mechanisms) {
            for (String n : m.motors) {
                String had = owner.put(n, "the mechanism \"" + m.name + "\"");
                if (had != null) {
                    throw new IllegalArgumentException("The motor \"" + n + "\" is chosen for " + had + " and for the mechanism \""
                            + m.name + "\"; a motor can drive only one of them.");
                }
            }
        }
        return new SimFile(ocv, ohms, motors, servos, mechanisms, drive);
    }

    private static Motor readMotor(String name, Object v) {
        String path = "motors." + name;
        Map<String, Object> o = map(v, path);
        Object id = o.get("catalogId");
        Object c = o.get("custom");
        Object rev = o.get("reversed");
        if (rev != null && !(rev instanceof Boolean)) throw new IllegalArgumentException(path + ".reversed must be true or false.");
        CustomMotor custom = null;
        if (c != null) {
            Map<String, Object> m = map(c, path + ".custom");
            String p = path + ".custom";
            custom = new CustomMotor(num(m, "freeRpm", p, 0, 100000, true), num(m, "stallTorqueNm", p, 0, 1000, true),
                    num(m, "stallCurrentA", p, 0, 200, true), num(m, "freeCurrentA", p, 0, 200, false),
                    num(m, "encoderCountsPerRev", p, 0, 1e6, true));
            if (!(custom.freeCurrentA < custom.stallCurrentA)) {
                throw new IllegalArgumentException(p + ".freeCurrentA must be less than stallCurrentA.");
            }
        }
        if (id != null && !(id instanceof String && !((String) id).isEmpty())) {
            throw new IllegalArgumentException(path + ".catalogId must be a catalog motor id.");
        }
        if (id == null && custom == null) throw new IllegalArgumentException("Choose the motor model of \"" + name + "\".");
        if (id != null && custom != null) {
            throw new IllegalArgumentException(path + " has a catalog motor and typed values; keep one.");
        }
        return new Motor(name, (String) id, custom, Boolean.TRUE.equals(rev));
    }

    private static Servo readServo(String name, Object v) {
        String path = "servos." + name;
        Map<String, Object> o = map(v, path);
        Object kind = o.get("kind");
        if ("servo".equals(kind)) {
            return new Servo(name, false, num(o, "rangeDeg", path, 0, 3600, true), num(o, "secPer60Deg", path, 0, 10, true),
                    Double.NaN);
        }
        if ("crServo".equals(kind)) {
            return new Servo(name, true, Double.NaN, Double.NaN, num(o, "freeRpm", path, 0, 10000, true));
        }
        throw new IllegalArgumentException(path + ".kind must be one of servo, crServo.");
    }

    private static Mechanism readMechanism(Object v, int i) {
        String p = "mechanisms." + i;
        Map<String, Object> o = map(v, p);
        Object nameV = o.get("name");
        if (!(nameV instanceof String) || ((String) nameV).isEmpty()) {
            throw new IllegalArgumentException(p + ".name must be a name (text that is not empty).");
        }
        String name = (String) nameV;
        Object plantV = o.get("plant");
        if (!"elevator".equals(plantV) && !"arm".equals(plantV) && !"flywheel".equals(plantV) && !"simple".equals(plantV)) {
            throw new IllegalArgumentException(p + ".plant must be one of elevator, arm, flywheel, simple.");
        }
        String plant = (String) plantV;
        List<String> motors = new ArrayList<String>();
        Object ml = o.get("motors");
        if (ml instanceof List) {
            for (Object m : (List<?>) ml) {
                if (!(m instanceof String) || ((String) m).isEmpty()) motors.clear();
                else motors.add((String) m);
            }
        }
        if (motors.isEmpty()) throw new IllegalArgumentException(p + ".motors must list at least one motor name.");
        for (int a = 0; a < motors.size(); a++) {
            for (int b = 0; b < a; b++) {
                if (motors.get(a).equals(motors.get(b))) {
                    throw new IllegalArgumentException(p + ".motors lists \"" + motors.get(a) + "\" twice.");
                }
            }
        }
        Object enc = o.get("encoder");
        String encoder = motors.get(0);
        if (enc != null) {
            if (!(enc instanceof String) || !motors.contains(enc)) {
                throw new IllegalArgumentException(p + ".encoder must be one of the mechanism's motors.");
            }
            encoder = (String) enc;
        }
        double gearing = num(o, "gearing", p, 0, 10000, true);
        double mass = Double.NaN, spool = Double.NaN, travel = Double.NaN, com = Double.NaN, moi = Double.NaN;
        double min = Double.NaN, max = Double.NaN, start = Double.NaN;
        if ("elevator".equals(plant)) {
            mass = num(o, "movingMassLb", p, 0, 200, true);
            spool = num(o, "spoolDiameterIn", p, 0, 12, true);
            travel = num(o, "travelIn", p, 0, 200, true);
        } else if ("arm".equals(plant)) {
            mass = num(o, "movingMassLb", p, 0, 200, true);
            com = num(o, "comIn", p, 0, 100, true);
        } else {
            moi = num(o, "moiLbIn2", p, 0, 1e6, true);
        }
        if ("arm".equals(plant) || "simple".equals(plant)) {
            min = optNum(o, "minDeg", p, -3600, 3600);
            max = optNum(o, "maxDeg", p, -3600, 3600);
            start = num(o, "startDeg", p, -3600, 3600, false);
            if (!Double.isNaN(min) && !Double.isNaN(max) && !(min < max)) {
                throw new IllegalArgumentException(p + ".minDeg must be below maxDeg.");
            }
            if ((!Double.isNaN(min) && start < min) || (!Double.isNaN(max) && start > max)) {
                throw new IllegalArgumentException(p + ".startDeg must be between minDeg and maxDeg.");
            }
        }
        List<LimitSwitch> switches = new ArrayList<LimitSwitch>();
        Object ls = o.get("limitSwitches");
        if (ls != null) {
            if (!(ls instanceof List)) throw new IllegalArgumentException(p + ".limitSwitches must be a list.");
            int j = 0;
            for (Object s : (List<?>) ls) {
                String sp = p + ".limitSwitches." + (j++);
                Map<String, Object> so = map(s, sp);
                Object dev = so.get("device");
                Object at = so.get("at");
                if (!(dev instanceof String) || ((String) dev).isEmpty()) {
                    throw new IllegalArgumentException(sp + ".device must be a name (text that is not empty).");
                }
                if (!"min".equals(at) && !"max".equals(at)) throw new IllegalArgumentException(sp + ".at must be one of min, max.");
                switches.add(new LimitSwitch((String) dev, (String) at));
            }
        }
        return new Mechanism(name, plant, motors, encoder, gearing, mass, spool, travel, com, moi, min, max, start, switches);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object v, String path) {
        if (!(v instanceof Map)) throw new IllegalArgumentException(path + " must be an object.");
        return (Map<String, Object>) v;
    }

    private static double num(Map<String, Object> o, String key, String path, double min, double max, boolean above) {
        Object v = o.get(key);
        String p = path + "." + key;
        if (!(v instanceof Number)) throw new IllegalArgumentException(p + " must be a number.");
        double d = ((Number) v).doubleValue();
        if (Double.isNaN(d) || Double.isInfinite(d) || (above ? d <= min : d < min) || d > max) {
            throw new IllegalArgumentException(p + " is " + v + "; it must be " + (above ? "more than " : "at least ") + fmt(min)
                    + " and at most " + fmt(max) + ".");
        }
        return d;
    }

    private static double optNum(Map<String, Object> o, String key, String path, double min, double max) {
        return o.get(key) == null ? Double.NaN : num(o, key, path, min, max, false);
    }

    private static String fmt(double d) {
        return d == Math.rint(d) && Math.abs(d) < 1e15 ? Long.toString((long) d) : Double.toString(d);
    }
}
