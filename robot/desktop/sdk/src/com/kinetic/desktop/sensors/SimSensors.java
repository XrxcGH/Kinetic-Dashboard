package com.kinetic.desktop.sensors;

import com.kinetic.desktop.drive.OtosModel;
import com.kinetic.desktop.drive.PinpointModel;
import com.kinetic.desktop.drive.SimI2cRegisters;
import com.kinetic.desktop.drive.SimLynxI2cClient;
import com.kinetic.desktop.physics.SimPhysics;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.qualcomm.hardware.bosch.BNO055IMUNew;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.hardware.lynx.LynxI2cColorRangeSensor;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.rev.Rev2mDistanceSensor;
import com.qualcomm.hardware.rev.RevBlinkinLedDriver;
import com.qualcomm.hardware.rev.RevColorSensorV3;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.AnalogInput;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DigitalChannelController;
import com.qualcomm.robotcore.hardware.DigitalChannelImpl;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.I2cDeviceSynch;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchImplOnSimple;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchSimple;
import com.qualcomm.robotcore.hardware.LED;
import com.qualcomm.robotcore.hardware.ServoControllerEx;
import com.qualcomm.robotcore.hardware.configuration.ConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.AnalogSensorConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.DigitalIoDeviceConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.I2cDeviceConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.InstantiableUserConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.ServoConfigurationType;

import org.firstinspires.ftc.robotcore.external.Func;

import java.lang.reflect.Constructor;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * The robot's sensors and light outputs beyond motors, servos, switches, the IMU, and odometry (FS7; FTC-SIM-SPEC §4.4),
 * built with FIRST's own driver classes over simulated chips and ports, as the SDK builds them from a configuration:
 *
 * <ul>
 *   <li>REV 2m Distance Sensor: {@link DistanceChip}, a ray cast from the sensor's mount against the field perimeter and
 *   any boxes in the {@link SensorScene}.</li>
 *   <li>REV Color Sensor V3 and V2: {@link ColorV3Chip} and {@link ColorV2Chip}: color and distance from the surface in
 *   front of the sensor, or the floor under it (see {@link #mount}, {@link #setSurface}).</li>
 *   <li>Analog inputs: {@link SimAnalogController}, 0 V until a source drives them ({@link #analog},
 *   {@link #potentiometer}).</li>
 *   <li>LEDs (FIRST's {@code LED}) and the REV Blinkin: each change recorded in {@link #outputs()} and published as a
 *   Kinetic topic.</li>
 *   <li>Every other device FIRST's device table knows: an inert stand-in (Wave 2 answer): FIRST's real class over a chip
 *   or port that reads zeros, or, when that class cannot be built, a minimal {@link InertDevice} of the type the code
 *   asks for. Each says once, when the code first uses it, that it is not simulated yet.</li>
 * </ul>
 *
 * <p>Mounts: a distance sensor with no mount set sits at the robot's center facing its front; a color sensor at the
 * center facing the floor from {@link SensorMount#DEFAULT_HEIGHT_IN}. Building a device never waits more than
 * {@link #BUILD_TIMEOUT_MS} for a driver's constructor; one that takes longer is left out with a notice.
 */
public final class SimSensors {
    /** The longest a driver's constructor may take before the device is left out (ms). */
    public static final long BUILD_TIMEOUT_MS = 3000;
    /** How far a distance sensor's rays go before nothing is found (in): past the REV 2m sensor's range. */
    static final double DISTANCE_RAY_IN = DistanceChip.MAX_RANGE_MM / 25.4 + 1;
    /** Rays across a distance sensor's cone. */
    static final int CONE_RAYS = 9;

    /** Where this sensors' notices go: each key once. */
    public interface Notices {
        void notice(String key, String text);
    }

    /** FIRST's built-in I2C configuration types (no annotated class): the driver class the SDK's factory builds. */
    private static final Map<String, String> BUILT_IN_I2C = new LinkedHashMap<String, String>();

    static {
        BUILT_IN_I2C.put("LynxColorSensor", "com.qualcomm.hardware.lynx.LynxI2cColorRangeSensor");
        BUILT_IN_I2C.put("ColorSensor", "com.qualcomm.hardware.modernrobotics.ModernRoboticsI2cColorSensor");
        BUILT_IN_I2C.put("AdafruitColorSensor", "com.qualcomm.hardware.adafruit.AdafruitI2cColorSensor");
        BUILT_IN_I2C.put("Gyro", "com.qualcomm.hardware.modernrobotics.ModernRoboticsI2cGyro");
        BUILT_IN_I2C.put("IrSeekerV3", "com.qualcomm.hardware.modernrobotics.ModernRoboticsI2cIrSeekerSensorV3");
    }

    private final Notices notices;
    private final SensorScene scene = new SensorScene();
    private final OutputLog outputs = new OutputLog();
    private final Map<String, SensorMount> mounts = Collections.synchronizedMap(new LinkedHashMap<String, SensorMount>());
    private final Map<String, SensorView> surfaces = Collections.synchronizedMap(new LinkedHashMap<String, SensorView>());
    private final Map<String, SimI2cRegisters> chips = Collections.synchronizedMap(new LinkedHashMap<String, SimI2cRegisters>());
    private final Map<String, SimAnalogController.Channel> analogs =
            Collections.synchronizedMap(new LinkedHashMap<String, SimAnalogController.Channel>());
    private final Map<LynxModule, SimAnalogController> analogControllers = new LinkedHashMap<LynxModule, SimAnalogController>();

    public SimSensors(Notices notices) {
        this.notices = notices != null ? notices : new Notices() {
            @Override
            public void notice(String key, String text) {
            }
        };
    }

    public SensorScene scene() {
        return scene;
    }

    public OutputLog outputs() {
        return outputs;
    }

    /** The drivetrain's true pose (from the robot's physics) moves the sensors. */
    public void attach(SimPhysics physics) {
        scene.attach(physics == null ? null : physics.drivetrain());
    }

    // ------------------------------------------------------------------------------------------------ settings

    /** Where the sensor named {@code name} sits on the robot. */
    public void mount(String name, SensorMount mount) {
        if (mount == null) mounts.remove(name);
        else mounts.put(name, mount);
    }

    public SensorMount mountOf(String name, SensorMount fallback) {
        SensorMount m = mounts.get(name);
        return m != null ? m : fallback;
    }

    /**
     * A surface held {@code distanceIn} in front of (or under) the sensor named {@code name}, such as a game piece in
     * the intake: the sensor sees it instead of the field until {@link #clearSurface}.
     */
    public void setSurface(String name, Surface surface, double distanceIn) {
        if (surface == null) throw new IllegalArgumentException("Set a surface, or clear it.");
        surfaces.put(name, new SensorView(surface, distanceIn));
    }

    public void clearSurface(String name) {
        surfaces.remove(name);
    }

    /** The simulated chip behind an I2C sensor, or null. */
    public SimI2cRegisters chip(String name) {
        return chips.get(name);
    }

    /** The analog input of a device built here, to drive its voltage. */
    public SimAnalogController.Channel analog(String name) {
        SimAnalogController.Channel c = analogs.get(name);
        if (c == null) throw new IllegalArgumentException("no simulated analog input named \"" + name + "\"");
        return c;
    }

    /**
     * A potentiometer on {@code plant}'s shaft (an arm, in radians) feeding the analog input {@code name}: 0 V at the
     * plant's {@code zeroDeg}, rising linearly to 3.3 V over {@code rangeDeg} (a REV potentiometer: 270°), clipped at both
     * ends. The REV potentiometer's real curve is not linear (UNVERIFIED); this is the ideal one.
     */
    public void potentiometer(String name, final SimpleMotorPlant plant, final double zeroDeg, final double rangeDeg) {
        if (plant == null || !(rangeDeg > 0)) throw new IllegalArgumentException("A potentiometer needs a plant and a range above zero.");
        if (!plant.units().startsWith("rad")) {
            throw new IllegalArgumentException("A potentiometer needs a plant that turns (radians), not one in " + plant.units() + ".");
        }
        analog(name).setSource(new SimAnalogController.Source() {
            @Override
            public double volts() {
                double deg = Math.toDegrees(plant.position()) - zeroDeg;
                return SimAnalogController.MAX_VOLTS * deg / rangeDeg;
            }
        });
    }

    // ------------------------------------------------------------------------------------------------ views

    /** What a sensor sees, from its mount (or a surface set for it). */
    SensorView.Source view(final String name, final SensorMount fallback, final double coneDeg, final double maxIn) {
        return new SensorView.Source() {
            @Override
            public SensorView look() {
                SensorView held = surfaces.get(name);
                if (held != null) return held;
                SensorMount m = mountOf(name, fallback);
                double[] p = scene.place(m);
                if (m.down) return new SensorView(scene.floorAt(p[0], p[1]), m.heightIn);
                SensorScene.Hit h = scene.castCone(p[0], p[1], p[2], Math.toRadians(coneDeg), coneDeg > 0 ? CONE_RAYS : 1, maxIn);
                return h.hit() ? new SensorView(h.surface, h.distanceIn) : SensorView.NOTHING;
            }
        };
    }

    private SimI2cRegisters chipFor(String name, Class<?> driver) {
        if (driver == null) return null;
        if (Rev2mDistanceSensor.class.isAssignableFrom(driver)) {
            return new DistanceChip(view(name, SensorMount.CENTER_FORWARD, DistanceChip.CONE_DEG, DISTANCE_RAY_IN));
        }
        if (RevColorSensorV3.class.isAssignableFrom(driver)) {
            return new ColorV3Chip(view(name, SensorMount.CENTER_DOWN, 0, ColorLight.RANGE_IN));
        }
        if (LynxI2cColorRangeSensor.class.isAssignableFrom(driver)) {
            return new ColorV2Chip(view(name, SensorMount.CENTER_DOWN, 0, ColorLight.RANGE_IN));
        }
        if (GoBildaPinpointDriver.class.isAssignableFrom(driver)) return new PinpointModel();
        if (SparkFunOTOS.class.isAssignableFrom(driver)) return new OtosModel();
        return null;
    }

    // ------------------------------------------------------------------------------------------------ building

    /**
     * The devices for one configured I2C entry ({@code type} from FIRST's device table, {@code tag} its XML tag) on
     * {@code module}'s {@code bus}, built by FIRST's own {@code createInstances} (or, for a built-in type, its driver's
     * constructor) over a simulated chip: a modeled one where there is one, else an inert chip. Empty when it cannot be
     * built (the reason is a notice).
     */
    public List<HardwareDevice> buildI2c(final String name, String tag, ConfigurationType type, final LynxModule module,
                                         final int bus) {
        final Class<?> driver = driverOf(type, tag);
        SimI2cRegisters model = chipFor(name, driver);
        final InertChip inert = model == null ? new InertChip(name) : null;
        final SimI2cRegisters chip = model != null ? model : inert;
        List<HardwareDevice> out;
        if (type instanceof I2cDeviceConfigurationType) {
            final I2cDeviceConfigurationType t = (I2cDeviceConfigurationType) type;
            out = construct(name, tag, new Callable<List<HardwareDevice>>() {
                @Override
                public List<HardwareDevice> call() {
                    return t.createInstances(new Func<I2cDeviceSynchSimple>() {
                        @Override
                        public I2cDeviceSynchSimple value() {
                            return client(module, bus, name, chip);
                        }
                    });
                }
            });
        } else if (driver != null) {
            out = construct(name, tag, new Callable<List<HardwareDevice>>() {
                @Override
                public List<HardwareDevice> call() throws Exception {
                    return Collections.singletonList(newI2cDriver(driver, client(module, bus, name, chip)));
                }
            });
        } else {
            return Collections.emptyList();
        }
        if (out.isEmpty()) return out;
        chips.put(name, chip);
        if (inert != null) inert.arm(imuInterfaceOf(out) ? olderImuInterface(name, tag) : notSimulated(name, tag));
        return out;
    }

    /** True when the entry built a BNO055's IMU-interface driver, which the plant turns (the older one reads the chip). */
    private static boolean imuInterfaceOf(List<HardwareDevice> devices) {
        for (HardwareDevice d : devices) if (d instanceof BNO055IMUNew) return true;
        return false;
    }

    /** The notice for a BNO055 used through its older BNO055IMU interface (an inert chip), said once per device. */
    private Runnable olderImuInterface(final String name, final String tag) {
        return new Runnable() {
            @Override
            public void run() {
                notices.notice("inert:" + name, "\"" + name + "\" (" + tag + ") is simulated through FIRST's IMU interface"
                        + " only. Through the older BNO055IMU interface the chip does not answer, so initialize() returns"
                        + " false; get it as an IMU to simulate it.");
            }
        };
    }

    private static SimLynxI2cClient client(LynxModule module, int bus, String name, SimI2cRegisters chip) {
        SimLynxI2cClient c = new SimLynxI2cClient(module, bus, chip);
        c.setUserConfiguredName(name);
        return c;
    }

    /** A driver built the way FIRST's factory builds one: its (client, owned) constructor, simple or full client. */
    private static HardwareDevice newI2cDriver(Class<?> driver, SimLynxI2cClient client) throws Exception {
        for (Constructor<?> c : driver.getConstructors()) {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 0 || p.length > 2 || (p.length == 2 && p[1] != boolean.class)) continue;
            Object arg;
            if (p[0] == I2cDeviceSynchSimple.class) arg = client;
            else if (p[0] == I2cDeviceSynch.class) arg = new I2cDeviceSynchImplOnSimple(client, true);
            else continue;
            return (HardwareDevice) (p.length == 2 ? c.newInstance(arg, true) : c.newInstance(arg));
        }
        throw new IllegalArgumentException(driver.getSimpleName() + " has no I2C client constructor");
    }

    /** The analog inputs of a hub (one controller per hub, made on first use). */
    public synchronized SimAnalogController analogController(LynxModule module, String hubName) {
        SimAnalogController c = analogControllers.get(module);
        if (c == null) analogControllers.put(module, c = new SimAnalogController(hubName, module));
        return c;
    }

    /**
     * The devices for one configured analog entry: FIRST's {@code AnalogInput} reads the simulated input; any other
     * analog sensor class reads it too, but says once that it is not simulated yet.
     */
    public List<HardwareDevice> buildAnalog(final String name, String tag, ConfigurationType type, final SimAnalogController ctrl,
                                            final int port) {
        SimAnalogController.Channel channel = ctrl.channel(port);
        List<HardwareDevice> out;
        if (type instanceof AnalogSensorConfigurationType) {
            final AnalogSensorConfigurationType t = (AnalogSensorConfigurationType) type;
            out = construct(name, tag, new Callable<List<HardwareDevice>>() {
                @Override
                public List<HardwareDevice> call() {
                    return t.createInstances(ctrl, port);
                }
            });
        } else {
            out = Collections.<HardwareDevice>singletonList(new AnalogInput(ctrl, port));
        }
        if (out.isEmpty()) return out;
        analogs.put(name, channel);
        boolean plain = true;
        for (HardwareDevice d : out) plain &= d.getClass() == AnalogInput.class;
        if (!plain) channel.onFirstRead(notSimulated(name, tag));
        return out;
    }

    /**
     * The devices for one configured digital entry other than a plain channel or a touch sensor: FIRST's {@code LED}
     * (each change recorded), or another digital class, which says once that it is not simulated yet.
     */
    public List<HardwareDevice> buildDigital(final String name, final String tag, ConfigurationType type,
                                             DigitalChannelController hub, final int port) {
        if (!(type instanceof DigitalIoDeviceConfigurationType)) return Collections.emptyList();
        final DigitalIoDeviceConfigurationType t = (DigitalIoDeviceConfigurationType) type;
        final TappedDigitalController ctrl = new TappedDigitalController(hub, port);
        List<HardwareDevice> out = construct(name, tag, new Callable<List<HardwareDevice>>() {
            @Override
            public List<HardwareDevice> call() {
                return t.createInstances(ctrl, port);
            }
        });
        tapDigital(name, tag, hub, ctrl, out);
        return out;
    }

    private void tapDigital(final String name, String tag, final DigitalChannelController hub, TappedDigitalController ctrl,
                            List<HardwareDevice> out) {
        LED led = null;
        boolean modeled = true;
        for (HardwareDevice d : out) {
            if (d instanceof LED) led = (LED) d;
            else if (!(d instanceof DigitalChannelImpl)) modeled = false;
        }
        if (led != null && modeled) {
            ctrl.setTap(new TappedDigitalController.Tap() {
                @Override
                public void used(int channel, boolean write) {
                    // an input (before the SDK's reset at the OpMode's start) lights nothing, as on a robot; FIRST's
                    // LED drives its pin low to light (enable(true) writes false)
                    if (write && hub.getDigitalChannelMode(channel) == DigitalChannel.Mode.OUTPUT) {
                        outputs.record(OutputLog.LED, name, hub.getDigitalChannelState(channel) ? "off" : "on");
                    }
                }
            });
        } else if (!modeled) {
            final Runnable notice = notSimulated(name, tag);
            ctrl.setTap(new TappedDigitalController.Tap() {
                private boolean said;

                @Override
                public synchronized void used(int channel, boolean write) {
                    if (said) return;
                    said = true;
                    notice.run();
                }
            });
        }
    }

    /**
     * The devices for one configured PWM entry that is not a plain servo (FIRST's custom servo flavor): the REV Blinkin
     * (each pattern recorded), or another class, such as a SPARK Mini, which says once that it is not simulated yet.
     */
    public List<HardwareDevice> buildServo(final String name, final String tag, ConfigurationType type, ServoControllerEx hub,
                                           final int port) {
        if (!(type instanceof ServoConfigurationType)) return Collections.emptyList();
        final ServoConfigurationType t = (ServoConfigurationType) type;
        final TappedServoController ctrl = new TappedServoController(hub, port);
        List<HardwareDevice> out = construct(name, tag, new Callable<List<HardwareDevice>>() {
            @Override
            public List<HardwareDevice> call() {
                return t.createInstances(ctrl, port);
            }
        });
        tapServo(name, tag, ctrl, out);
        return out;
    }

    private void tapServo(final String name, String tag, TappedServoController ctrl, List<HardwareDevice> out) {
        boolean blinkin = !out.isEmpty();
        for (HardwareDevice d : out) blinkin &= d instanceof RevBlinkinLedDriver;
        if (blinkin) {
            ctrl.setTap(new TappedServoController.Tap() {
                @Override
                public void commanded(TappedServoController c, int port) {
                    String pattern = c.hub().isServoPwmEnabled(port) ? BlinkinPatterns.at(c.hub().getServoPosition(port)) : "off";
                    outputs.record(OutputLog.BLINKIN, name, pattern);
                }
            });
        } else if (!out.isEmpty()) {
            final Runnable notice = notSimulated(name, tag);
            ctrl.setTap(new TappedServoController.Tap() {
                private boolean said;

                @Override
                public synchronized void commanded(TappedServoController c, int port) {
                    if (said) return;
                    said = true;
                    notice.run();
                }
            });
        }
    }

    // ------------------------------------------------------------------------------------------------ created names

    /**
     * A sensor for a name the configuration lacks, of the type the code asks for, on a hidden hub ({@code module}, with
     * its servo and digital controllers): a simulated distance or color sensor, odometry chip, analog input, LED, or
     * Blinkin; else FIRST's class for that type over an inert chip, with its notice. Null when none fits (the caller
     * may then make an {@link InertDevice}).
     */
    public HardwareDevice create(Class<?> requested, String name, LynxModule module, ServoControllerEx servos,
                                 DigitalChannelController digitals, String hubName) {
        if (requested == null || requested == HardwareDevice.class || requested == Object.class) return null;
        Class<?> driver = null;
        for (Class<?> c : new Class<?>[]{Rev2mDistanceSensor.class, RevColorSensorV3.class, GoBildaPinpointDriver.class,
                SparkFunOTOS.class, LynxI2cColorRangeSensor.class}) {
            if (requested.isAssignableFrom(c)) {
                driver = c;
                break;
            }
        }
        if (driver != null) return first(buildI2c(name, tagOf(driver), typeOf(driver), module, 1), requested);
        if (requested.isAssignableFrom(AnalogInput.class)) {
            return first(buildAnalog(name, "AnalogInput", null, analogController(module, hubName), 0), requested);
        }
        if (requested.isAssignableFrom(LED.class) && digitals != null) {
            return first(buildDigital(name, "Led", typeOf(LED.class), digitals, 0), requested);
        }
        if (requested.isAssignableFrom(RevBlinkinLedDriver.class) && servos != null) {
            return first(buildServo(name, "RevBlinkinLedDriver", typeOf(RevBlinkinLedDriver.class), servos, 0), requested);
        }
        // a FIRST (or team) I2C driver class for that type: built over an inert chip
        ConfigurationType t = i2cTypeFor(requested);
        if (t != null) return first(buildI2c(name, ((InstantiableUserConfigurationType) t).getXmlTag(), t, module, 1), requested);
        return null;
    }

    /** An {@link InertDevice} of {@code requested} (an interface) for {@code name}, with its notice now. Null for a class. */
    public HardwareDevice standIn(Class<?> requested, String name, String tag) {
        if (!InertDevice.canStandIn(requested)) return null;
        Object d = InertDevice.of(requested, name, tag == null || tag.isEmpty() ? requested.getSimpleName() : tag);
        notSimulated(name, tag == null || tag.isEmpty() ? requested.getSimpleName() : tag).run();
        return (HardwareDevice) d;
    }

    private static HardwareDevice first(List<HardwareDevice> devices, Class<?> requested) {
        for (HardwareDevice d : devices) if (requested.isInstance(d)) return d;
        return null;
    }

    // ------------------------------------------------------------------------------------------------ helpers

    /** The notice for a device the simulator builds but does not model, said once per device. */
    Runnable notSimulated(final String name, final String tag) {
        return new Runnable() {
            @Override
            public void run() {
                notices.notice("inert:" + name, "\"" + name + "\" (" + tag + ") is not simulated yet, so it reads zeros. "
                        + "The OpMode keeps running.");
            }
        };
    }

    /** The driver class of a configuration type, or of a built-in tag; null when there is none. */
    static Class<?> driverOf(ConfigurationType type, String tag) {
        if (type instanceof InstantiableUserConfigurationType) {
            Class<?> c = ((InstantiableUserConfigurationType) type).getClazz();
            if (c != null) return c;
        }
        String n = tag == null ? null : BUILT_IN_I2C.get(tag);
        if (n == null) return null;
        try {
            return Class.forName(n, false, SimSensors.class.getClassLoader());
        } catch (Exception | LinkageError e) {
            return null;
        }
    }

    private static String tagOf(Class<?> driver) {
        if (driver == LynxI2cColorRangeSensor.class) return "LynxColorSensor";
        ConfigurationType t = typeOf(driver);
        return t instanceof InstantiableUserConfigurationType ? ((InstantiableUserConfigurationType) t).getXmlTag()
                : driver.getSimpleName();
    }

    /** FIRST's configuration type whose annotated class is exactly {@code driver}, or null (a built-in type). */
    private static ConfigurationType typeOf(Class<?> driver) {
        for (ConfigurationType t : com.kinetic.desktop.DeviceTags.all().values()) {
            if (t instanceof InstantiableUserConfigurationType && ((InstantiableUserConfigurationType) t).getClazz() == driver) {
                return t;
            }
        }
        return null;
    }

    /** An I2C configuration type whose class is a {@code requested}; null when none (or several unrelated). */
    private static ConfigurationType i2cTypeFor(Class<?> requested) {
        for (ConfigurationType t : com.kinetic.desktop.DeviceTags.all().values()) {
            if (!(t instanceof I2cDeviceConfigurationType)) continue;
            Class<?> c = ((I2cDeviceConfigurationType) t).getClazz();
            if (c != null && requested.isAssignableFrom(c)) return t;
        }
        return null;
    }

    /**
     * Runs a driver's construction with a time limit, on its own thread: a constructor that throws or takes longer than
     * {@link #BUILD_TIMEOUT_MS} leaves the device out with a notice (empty list).
     */
    private List<HardwareDevice> construct(String name, String tag, final Callable<List<HardwareDevice>> build) {
        final Object[] result = new Object[1];
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    result[0] = build.call();
                } catch (Throwable e) {
                    result[0] = e;
                }
            }
        }, "Kinetic builds " + name);
        t.setDaemon(true);
        t.start();
        try {
            t.join(BUILD_TIMEOUT_MS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        Object r = result[0];
        if (t.isAlive()) {
            t.interrupt();
            notices.notice("build:" + name, "\"" + name + "\" (" + tag + ") was left out: its driver took longer than "
                    + BUILD_TIMEOUT_MS / 1000 + " s to build.");
            return Collections.emptyList();
        }
        if (r instanceof Throwable) {
            Throwable e = (Throwable) r;
            if (e.getCause() != null && e instanceof RuntimeException && e.getMessage() == null) e = e.getCause();
            notices.notice("build:" + name, "\"" + name + "\" (" + tag + ") was left out: its driver could not be built ("
                    + e + ").");
            return Collections.emptyList();
        }
        @SuppressWarnings("unchecked") List<HardwareDevice> list = (List<HardwareDevice>) r;
        if (list == null) return Collections.emptyList();
        List<HardwareDevice> out = new ArrayList<HardwareDevice>();
        for (HardwareDevice d : list) if (d != null) out.add(d);
        return out;
    }
}
