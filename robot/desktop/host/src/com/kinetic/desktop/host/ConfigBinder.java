package com.kinetic.desktop.host;

import com.kinetic.desktop.DesktopWebcam;
import com.kinetic.desktop.DeviceTags;
import com.kinetic.desktop.config.ConfigException;
import com.kinetic.desktop.config.ConfiguredDevice;
import com.kinetic.desktop.config.DeviceKind;
import com.kinetic.desktop.config.DeviceKinds;
import com.kinetic.desktop.config.DeviceLookup;
import com.kinetic.desktop.config.Hub;
import com.kinetic.desktop.config.RobotConfigXml;
import com.kinetic.desktop.config.RobotDescription;
import com.kinetic.desktop.config.SdkDeviceTags;
import com.kinetic.desktop.drive.DriveSpec;
import com.kinetic.desktop.hardware.MissingDevices;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.kinetic.desktop.hardware.SimHub;
import com.kinetic.desktop.physics.SimFile;
import com.qualcomm.hardware.bosch.BHI260IMU;
import com.qualcomm.hardware.limelightvision.Limelight3A;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.configuration.BuiltInConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.ConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.InstantiableUserConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.ServoConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.ServoFlavor;
import com.qualcomm.robotcore.util.SerialNumber;

import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The simulated robot's devices from the team's robot configuration (spec §4.2, Q5): reads the configuration XML with
 * device kinds from FIRST's own device annotations ({@link DeviceTags}, Wave 1 answer 8), builds the hubs and devices
 * with {@link SimHardwareBuilder}, and answers the code's requests for names the configuration lacks.
 *
 * <ul>
 *   <li>Hubs are built in the order the SDK connects them: per USB connection in file order, the parent hub first,
 *   then the others in file order (FIRST's {@code HardwareFactory.mapLynxUsbDevice}). The hardware map orders its
 *   devices by name, as FIRST's does.</li>
 *   <li>A name the configuration lacks is created (a simulated device of the requested type) and flagged, so the
 *   OpMode keeps running; the flag says what to add to the configuration.</li>
 *   <li>A configured name requested as the wrong type, or a device the simulator does not build yet, fails with the
 *   SDK's own message, as on the robot. The built device is always checked with {@code type.isInstance}, since the
 *   configuration's kinds are coarser than the SDK's driver classes.</li>
 * </ul>
 */
public final class ConfigBinder implements MissingDevices.Resolver {
    /** Module address for the hidden hub of each created device (never put in the hardware map). */
    static final int CREATED_HUB_ADDRESS = 99;

    /** Kinds from FIRST's device-type table; the SDK 12.0 table for tags it does not have. */
    public static final DeviceKinds SDK_KINDS = new DeviceKinds() {
        @Override
        public DeviceKind kindOf(String xmlTag) {
            DeviceKind k = kindOfType(DeviceTags.forTag(xmlTag));
            return k != null ? k : SdkDeviceTags.SDK_12_0.kindOf(xmlTag);
        }
    };

    private final RobotDescription robot;
    private final DeviceLookup lookup;
    private final SimHardware hardware;
    private final HardwareMap map;
    private final List<SimHardware> created = new ArrayList<SimHardware>();
    private final Set<String> notBuilt = new LinkedHashSet<String>();
    private final Map<String, String> notices = new LinkedHashMap<String, String>();
    private final List<String> pending = new ArrayList<String>();
    private int createdHubs;

    private ConfigBinder(RobotDescription robot) {
        this.robot = robot;
        this.lookup = new DeviceLookup(robot);
        List<String> problems = new ArrayList<String>();
        this.hardware = build(robot, notBuilt, problems);
        this.map = hardware.hardwareMap();
        for (String w : robot.warnings()) notice("config:" + w, w);
        for (String p : problems) notice("build:" + p, p);
        addUsbDevices();
    }

    /** Reads the configuration file and builds its devices. */
    public static ConfigBinder fromFile(File xml) throws IOException, ConfigException {
        return new ConfigBinder(RobotConfigXml.parse(xml, SDK_KINDS));
    }

    /** Builds a configuration already read. */
    public static ConfigBinder of(RobotDescription robot) {
        return new ConfigBinder(robot);
    }

    /** A robot with no configuration: every device the code asks for is created and flagged. */
    public static ConfigBinder empty() {
        try {
            return new ConfigBinder(RobotConfigXml.parse("<Robot type=\"" + RobotConfigXml.SAVED_TYPE + "\"/>", "", SDK_KINDS));
        } catch (ConfigException e) {
            throw new IllegalStateException(e);
        }
    }

    public RobotDescription robot() {
        return robot;
    }

    /** The hardware map the OpModes get. */
    public HardwareMap hardwareMap() {
        return map;
    }

    /** The configured hubs and devices, by name, for the plants (FS4 onward). */
    public SimHardware hardware() {
        return hardware;
    }

    /** Each device created for a missing name, in its own simulated hub (its ports, for the plants). */
    public List<SimHardware> created() {
        synchronized (this) {
            return Collections.unmodifiableList(new ArrayList<SimHardware>(created));
        }
    }

    /** The lookup's record of created names and its "not in the configuration" messages. */
    public DeviceLookup lookup() {
        return lookup;
    }

    /** Configured devices the simulator does not build yet (they fail at {@code hardwareMap.get}, as unknown). */
    public Set<String> notBuilt() {
        return Collections.unmodifiableSet(notBuilt);
    }

    /** New notices since the last call (configuration warnings, created devices, wrong types), each once. */
    public synchronized List<String> takeNotices() {
        List<String> out = new ArrayList<String>(pending);
        pending.clear();
        return out;
    }

    /** Every notice so far, in order. */
    public synchronized List<String> notices() {
        return new ArrayList<String>(notices.values());
    }

    private synchronized void notice(String key, String text) {
        if (notices.containsKey(key)) return;
        notices.put(key, text);
        pending.add(text);
    }

    // ------------------------------------------------------------------------------------------------ building

    /** A device kind from FIRST's configuration type (null for none or an unknown tag). */
    static DeviceKind kindOfType(ConfigurationType t) {
        if (t == null) return null;
        if (t instanceof MotorConfigurationType) return DeviceKind.MOTOR;
        if (t instanceof ServoConfigurationType) {
            return ((ServoConfigurationType) t).getServoFlavor() == ServoFlavor.CONTINUOUS ? DeviceKind.CR_SERVO : DeviceKind.SERVO;
        }
        if (t instanceof BuiltInConfigurationType) {
            switch ((BuiltInConfigurationType) t) {
                case LYNX_MODULE:
                case SERVO_HUB: return DeviceKind.HUB;
                case WEBCAM: return DeviceKind.WEBCAM;
                case ETHERNET_OVER_USB_DEVICE: return DeviceKind.ETHERNET;
                default: break;
            }
        }
        switch (t.getDeviceFlavor()) {
            case MOTOR: return DeviceKind.MOTOR;
            case SERVO: return DeviceKind.SERVO;
            case I2C: return DeviceKind.I2C;
            case ANALOG_SENSOR: return DeviceKind.ANALOG;
            case DIGITAL_IO: return DeviceKind.DIGITAL;
            case ETHERNET_OVER_USB: return DeviceKind.ETHERNET;
            default: return null;
        }
    }

    /** The hubs in the order FIRST's HardwareFactory connects them: per USB connection, the parent first. */
    static List<Hub> sdkHubOrder(List<Hub> hubs) {
        Map<String, List<Hub>> byUsb = new LinkedHashMap<String, List<Hub>>();
        for (Hub h : hubs) {
            String key = h.usbName() + "\u0000" + h.usbSerial();
            List<Hub> l = byUsb.get(key);
            if (l == null) byUsb.put(key, l = new ArrayList<Hub>());
            l.add(h);
        }
        List<Hub> out = new ArrayList<Hub>();
        for (List<Hub> group : byUsb.values()) {
            for (Hub h : group) if (h.parent()) out.add(h);
            for (Hub h : group) if (!h.parent()) out.add(h);
        }
        return out;
    }

    private static SimHardware build(RobotDescription robot, Set<String> notBuilt, List<String> problems) {
        SimHardwareBuilder b = new SimHardwareBuilder();
        for (Hub h : sdkHubOrder(robot.hubs())) {
            if (h.servoHub()) {
                problems.add("The Servo Hub \"" + h.name() + "\" is not simulated yet; its servos are left out.");
                for (ConfiguredDevice d : robot.devicesOn(h)) notBuilt.add(d.name());
                continue;
            }
            SimHardwareBuilder.Hub hub = h.embedded() ? b.controlHub(h.name()) : b.expansionHub(h.name(), h.address());
            for (ConfiguredDevice d : robot.devicesOn(h)) {
                try {
                    if (!addDevice(hub, d)) notBuilt.add(d.name());
                } catch (IllegalArgumentException e) {
                    notBuilt.add(d.name());
                    problems.add("\"" + d.name() + "\" was left out: " + e.getMessage() + ".");
                }
            }
        }
        return b.build(); // no hubs: an empty map
    }

    /** Adds one configured device to its hub; false when the simulator does not build that kind of device yet. */
    private static boolean addDevice(SimHardwareBuilder.Hub hub, ConfiguredDevice d) {
        ConfigurationType type = DeviceTags.forTag(d.tag());
        switch (d.kind()) {
            case MOTOR:
                if (type instanceof MotorConfigurationType) hub.motor(d.port(), d.name(), (MotorConfigurationType) type);
                else hub.motor(d.port(), d.name());
                return true;
            case SERVO:
                hub.servo(d.port(), d.name());
                return true;
            case CR_SERVO:
                hub.crServo(d.port(), d.name());
                return true;
            case DIGITAL:
                if ("RevTouchSensor".equals(d.tag())) hub.touchSensor(d.port(), d.name());
                else hub.digital(d.port(), d.name());
                return true;
            case I2C:
                if (isBhi260(type, d.tag())) {
                    hub.imu(d.bus(), d.name());
                    return true;
                }
                return false;
            default:
                return false;
        }
    }

    private static boolean isBhi260(ConfigurationType type, String tag) {
        if ("ControlHubImuBHI260AP".equals(tag)) return true;
        if (type instanceof InstantiableUserConfigurationType) {
            Class<?> c = ((InstantiableUserConfigurationType) type).getClazz();
            return c != null && BHI260IMU.class.isAssignableFrom(c);
        }
        return false;
    }

    /** Webcams (an inert camera until FS8) and network devices on USB (the inert Limelight 3A stand-in). */
    private void addUsbDevices() {
        for (ConfiguredDevice d : robot.devices()) {
            if (d.hub() != null) continue;
            try {
                String serial = d.attributes().get("serialNumber");
                if (d.kind() == DeviceKind.WEBCAM) {
                    map.put(d.name(), serial == null || serial.isEmpty()
                            ? new DesktopWebcam(d.name())
                            : new DesktopWebcam(d.name(), SerialNumber.fromStringOrNull(serial)));
                } else if (d.kind() == DeviceKind.ETHERNET) {
                    String ip = d.attributes().get("ipAddress");
                    map.put(d.name(), new Limelight3A(serial == null ? null : SerialNumber.fromStringOrNull(serial), d.name(),
                            InetAddress.getByName(ip == null || ip.isEmpty() ? "172.29.0.1" : ip)));
                } else {
                    notBuilt.add(d.name());
                }
            } catch (Exception | LinkageError e) {
                notBuilt.add(d.name());
                notice("usb:" + d.name(), "\"" + d.name() + "\" (" + d.tag() + ") could not be simulated: " + e);
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ requests

    /** Installs this binder as the hardware map's answer for names the configuration lacks. */
    public void install() {
        MissingDevices.install(this);
    }

    @Override
    public boolean resolve(HardwareMap requested, Class<?> type, String name) {
        if (requested != map) return false; // another map (a test's, or FIRST's empty one): not this robot's
        DeviceLookup.Result r = lookup.find(type.getSimpleName(), name);
        switch (r.outcome()) {
            case WRONG_TYPE:
                notice("wrong:" + name + ":" + type.getName(), r.message());
                return false;
            case FOUND:
            case FOUND_HUB:
                if (r.device() != null && !r.device().created()) {
                    if (notBuilt.contains(name)) {
                        notice("notbuilt:" + name, "\"" + name + "\" (" + r.device().tag() + ") is in the robot"
                                + " configuration, but the simulator does not simulate that device yet, so the code cannot"
                                + " get it.");
                    } else {
                        notice("wrong:" + name + ":" + type.getName(), "\"" + name + "\" is " + r.device().where()
                                + " (" + r.device().tag() + ") in the robot configuration, which is not a "
                                + type.getSimpleName() + ". Fix the type in the code, or the device in the configuration.");
                    }
                }
                return false;
            case CREATED:
            default:
                HardwareDevice d = createDevice(r.device(), type, name);
                if (d == null) {
                    notice("cannot:" + name + ":" + type.getName(), "\"" + name + "\" is not in the robot configuration,"
                            + " and the simulator cannot create a " + type.getSimpleName() + " yet. Add it to the"
                            + " configuration, or fix the name in the code.");
                    return false;
                }
                map.put(name, d);
                notice("created:" + name, r.message());
                return true;
        }
    }

    // ------------------------------------------------------------------------------------------------ the sim file

    /**
     * Creates every device the sim file (and its drivetrain, {@code drive}, may be null) names that the configuration
     * lacks, before the plants bind: motors (the drivetrain's, the mechanisms', and the dead-wheel pods' ports), servos,
     * limit switches, and the IMU. Each is flagged as a created device is when the code asks for it, and sits on hidden
     * hubs ("Kinetic created devices N", four motors, six servos, eight switches, and one IMU each) that {@link #hardware}
     * takes in, so the plants drive it. The hidden hubs draw no idle current and cost calls as the Control Hub does: on
     * a robot each device would sit on a hub already counted. A name the configuration has, even as another kind, is
     * left as configured.
     * Returns the names created.
     */
    public synchronized List<String> addSimDevices(SimFile file, DriveSpec drive) {
        Set<String> motors = new LinkedHashSet<String>(), servos = new LinkedHashSet<String>(),
                crServos = new LinkedHashSet<String>(), switches = new LinkedHashSet<String>(), imus = new LinkedHashSet<String>();
        if (file != null) {
            motors.addAll(file.drivetrainMotors());
            for (SimFile.Mechanism m : file.mechanisms()) {
                motors.addAll(m.motors);
                for (SimFile.LimitSwitch s : m.limitSwitches) switches.add(s.device);
            }
            motors.addAll(file.motors().keySet());
            for (SimFile.Servo s : file.servos().values()) (s.continuous ? crServos : servos).add(s.name);
        }
        if (drive != null) {
            motors.addAll(drive.driveMotorNames());
            for (DriveSpec.Pod p : drive.pods) if (p.encoder != null) motors.add(p.encoder);
            if (drive.imuDevice != null) imus.add(drive.imuDevice);
        }
        List<String> m = missing(motors, "DcMotorEx"), s = missing(servos, "Servo"), cr = missing(crServos, "CRServo"),
                sw = missing(switches, "TouchSensor"), im = missing(imus, "IMU");
        List<String> out = new ArrayList<String>();
        int mi = 0, si = 0, ci = 0, wi = 0, ii = 0;
        while (mi < m.size() || si < s.size() || ci < cr.size() || wi < sw.size() || ii < im.size()) {
            SimHardwareBuilder b = new SimHardwareBuilder();
            SimHardwareBuilder.Hub hub = b.expansionHub("Kinetic created devices " + (++createdHubs), CREATED_HUB_ADDRESS);
            List<String> names = new ArrayList<String>();
            for (int port = 0; port < 4 && mi < m.size(); port++, mi++) {
                hub.motor(port, m.get(mi));
                names.add(m.get(mi));
            }
            int servo = 0;
            for (; servo < 6 && si < s.size(); servo++, si++) {
                hub.servo(servo, s.get(si));
                names.add(s.get(si));
            }
            for (; servo < 6 && ci < cr.size(); servo++, ci++) {
                hub.crServo(servo, cr.get(ci));
                names.add(cr.get(ci));
            }
            for (int port = 0; port < 8 && wi < sw.size(); port++, wi++) {
                hub.touchSensor(port, sw.get(wi));
                names.add(sw.get(wi));
            }
            if (ii < im.size()) {
                hub.imu(0, im.get(ii));
                names.add(im.get(ii++));
            }
            SimHardware sim = b.build();
            hide(sim);
            for (String n : names) {
                HardwareDevice d = deviceNamed(sim, n);
                if (d == null) continue;
                map.put(n, d);
                out.add(n);
            }
            created.add(sim);
            hardware.absorb(sim);
        }
        return out;
    }

    /** The names the configuration lacks, each flagged now as the lookup flags a created device (with its notice). */
    private List<String> missing(Set<String> names, String simpleType) {
        List<String> out = new ArrayList<String>();
        for (String n : names) {
            if (n == null || n.isEmpty() || map.tryGet(HardwareDevice.class, n) != null) continue;
            DeviceLookup.Result r = lookup.find(simpleType, n);
            if (r.outcome() != DeviceLookup.Outcome.CREATED) continue;
            notice("created:" + n, r.message());
            out.add(n);
        }
        return out;
    }

    /** Marks a created device's hubs hidden: no idle current of their own, and Control Hub call costs (SimPhysics). */
    private static void hide(SimHardware sim) {
        for (SimHub h : sim.hubs().values()) h.setHidden(true);
    }

    private static HardwareDevice deviceNamed(SimHardware sim, String name) {
        HardwareDevice device = sim.hardwareMap().tryGet(HardwareDevice.class, name);
        if (device != null) return device;
        for (HardwareDevice x : sim.hardwareMap().unsafeIterable()) {
            if (sim.hardwareMap().getNamesOf(x).contains(name)) return x;
        }
        return null;
    }

    /** A simulated device for a created name, on its own hidden hub; null when the kind cannot be made yet. */
    private synchronized HardwareDevice createDevice(ConfiguredDevice d, Class<?> type, String name) {
        DeviceKind kind = d == null ? DeviceKind.UNKNOWN : d.kind();
        if (kind == DeviceKind.WEBCAM) return new DesktopWebcam(name);
        SimHardwareBuilder b = new SimHardwareBuilder();
        SimHardwareBuilder.Hub hub = b.expansionHub("Kinetic created device " + (++createdHubs), CREATED_HUB_ADDRESS);
        switch (kind) {
            case MOTOR: hub.motor(0, name); break;
            case SERVO: hub.servo(0, name); break;
            case CR_SERVO: hub.crServo(0, name); break;
            case DIGITAL:
                if (type.getSimpleName().equals("TouchSensor")) hub.touchSensor(0, name);
                else hub.digital(0, name);
                break;
            case I2C:
                if (!type.isAssignableFrom(BHI260IMU.class)) return null;
                hub.imu(0, name);
                break;
            default:
                return null;
        }
        SimHardware sim = b.build();
        hide(sim);
        HardwareDevice device = sim.hardwareMap().tryGet(HardwareDevice.class, name);
        if (device == null) {
            // a touch sensor or digital channel is mapped under its own name; any device of that name will do
            for (HardwareDevice x : sim.hardwareMap().unsafeIterable()) {
                if (sim.hardwareMap().getNamesOf(x).contains(name)) {
                    device = x;
                    break;
                }
            }
        }
        if (device == null || !type.isInstance(device)) return null;
        created.add(sim);
        return device;
    }
}
