package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.bosch.BHI260IMU;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.rev.RevTouchSensor;
import com.qualcomm.robotcore.hardware.CRServoImplEx;
import com.qualcomm.robotcore.hardware.DcMotorImplEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannelImpl;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.I2cAddr;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.configuration.ConfigurationTypeManager;
import com.qualcomm.robotcore.hardware.configuration.DistributorInfo;
import com.qualcomm.robotcore.hardware.configuration.ExpansionHubMotorControllerPositionParams;
import com.qualcomm.robotcore.hardware.configuration.ExpansionHubMotorControllerVelocityParams;
import com.qualcomm.robotcore.hardware.configuration.UnspecifiedMotor;
import com.qualcomm.robotcore.hardware.configuration.annotations.DeviceProperties;
import com.qualcomm.robotcore.hardware.configuration.annotations.ExpansionHubPIDFPositionParams;
import com.qualcomm.robotcore.hardware.configuration.annotations.ExpansionHubPIDFVelocityParams;
import com.qualcomm.robotcore.hardware.configuration.annotations.MotorType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.ServoConfigurationType;
import com.qualcomm.robotcore.util.ClassUtil;

import org.firstinspires.ftc.robotcore.external.Predicate;

import java.lang.annotation.Annotation;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Builds a simulated robot's {@link HardwareMap} the way the SDK builds one from the robot's configuration: hubs (each
 * a {@link LynxModule} with its motor, servo, and digital controllers and its voltage sensor), and on them FIRST's own
 * device classes ({@code DcMotorImplEx}, {@code ServoImplEx}, {@code CRServoImplEx}, {@code DigitalChannelImpl},
 * {@code RevTouchSensor}) plus the desktop SDK's {@code BHI260IMU}. The configuration reader (FS1b) and tests call it;
 * it holds no team data.
 *
 * <pre>
 * SimHardware robot = new SimHardwareBuilder()
 *     .controlHub("Control Hub")
 *         .motor(0, "leftFront", GoBILDA5202Series.class)
 *         .servo(0, "claw")
 *         .imu(0, "imu")
 *     .build();
 * </pre>
 */
public class SimHardwareBuilder {
    /** The Control Hub's own module address, as the SDK assigns it. */
    public static final int CONTROL_HUB_ADDRESS = 173;
    /** The BHI260AP's I2C address on a Control Hub's bus 0. */
    public static final I2cAddr BHI260_ADDRESS = I2cAddr.create7bit(0x28);

    private final List<Hub> hubs = new ArrayList<Hub>();

    /** One hub in the configuration. */
    public final class Hub {
        final String name;
        final int address;
        final boolean parent;
        final Map<Integer, Object[]> motors = new LinkedHashMap<Integer, Object[]>();
        final Map<Integer, Object[]> servos = new LinkedHashMap<Integer, Object[]>();
        final Map<Integer, Object[]> digitals = new LinkedHashMap<Integer, Object[]>();
        final Map<String, Integer> imus = new LinkedHashMap<String, Integer>();

        Hub(String name, int address, boolean parent) {
            this.name = name;
            this.address = address;
            this.parent = parent;
        }

        /** A motor with no type set: the SDK's "Unspecified Motor" (FIRST's {@code UnspecifiedMotor}, 1440 ticks per rev). */
        public Hub motor(int port, String name) {
            return motor(port, name, (MotorConfigurationType) null);
        }

        /** A motor of the type FIRST's annotated class describes, such as {@code GoBILDA5202Series.class}. */
        public Hub motor(int port, String name, Class<?> annotatedMotorClass) {
            return motor(port, name, motorType(annotatedMotorClass));
        }

        public Hub motor(int port, String name, MotorConfigurationType type) {
            checkPort("motor", port, 4, motors);
            motors.put(port, new Object[]{name, type});
            return this;
        }

        public Hub servo(int port, String name) {
            checkPort("servo", port, 6, servos);
            servos.put(port, new Object[]{name, Boolean.FALSE});
            return this;
        }

        public Hub crServo(int port, String name) {
            checkPort("servo", port, 6, servos);
            servos.put(port, new Object[]{name, Boolean.TRUE});
            return this;
        }

        public Hub digital(int channel, String name) {
            checkPort("digital channel", channel, 8, digitals);
            digitals.put(channel, new Object[]{name, Boolean.FALSE});
            return this;
        }

        /** A REV touch sensor on a digital channel (pressed pulls the channel low). */
        public Hub touchSensor(int channel, String name) {
            checkPort("digital channel", channel, 8, digitals);
            digitals.put(channel, new Object[]{name, Boolean.TRUE});
            return this;
        }

        /** The Control Hub's IMU (BHI260AP) on an I2C bus, usually bus 0 and named "imu". */
        public Hub imu(int bus, String name) {
            if (bus < 0 || bus > 3) throw new IllegalArgumentException("I2C bus " + bus + " is invalid; valid buses are 0..3");
            imus.put(name, bus);
            return this;
        }

        public Hub controlHub(String name) {
            return SimHardwareBuilder.this.controlHub(name);
        }

        public Hub expansionHub(String name, int address) {
            return SimHardwareBuilder.this.expansionHub(name, address);
        }

        public SimHardware build() {
            return SimHardwareBuilder.this.build();
        }

        private void checkPort(String what, int port, int count, Map<Integer, Object[]> used) {
            if (port < 0 || port >= count) {
                throw new IllegalArgumentException(String.format(Locale.US, "%s %d is invalid; valid ports are 0..%d", what, port, count - 1));
            }
            if (used.containsKey(port)) {
                throw new IllegalArgumentException(String.format(Locale.US, "%s %d on %s is already configured", what, port, name));
            }
        }
    }

    /** A Control Hub (its own module, address 173, the IMU's home). */
    public Hub controlHub(String name) {
        Hub hub = new Hub(name, CONTROL_HUB_ADDRESS, true);
        hubs.add(hub);
        return hub;
    }

    /** An Expansion Hub (or a second hub) at a module address. */
    public Hub expansionHub(String name, int address) {
        Hub hub = new Hub(name, address, hubs.isEmpty());
        hubs.add(hub);
        return hub;
    }

    /**
     * The motor type FIRST's annotated motor class describes (ticks per revolution, gearing, maximum RPM, the hub's
     * PIDF defaults), built without the SDK's configuration type registry but the way its {@code ConfigurationTypeManager}
     * builds it: the {@code @MotorType} (or the deprecated one), then {@code @DistributorInfo} and the hub's velocity
     * and position PIDF annotations found by FIRST's inheritance search ({@code ClassUtil.searchInheritance}), the new
     * PIDF annotation winning over the old one, and last the {@code @DeviceProperties}.
     */
    public static MotorConfigurationType motorType(Class<?> annotatedMotorClass) {
        ConfigurationTypeManager.ClassSource source = ConfigurationTypeManager.ClassSource.APK;
        MotorType motorType = annotatedMotorClass.getAnnotation(MotorType.class);
        DeviceProperties props = annotatedMotorClass.getAnnotation(DeviceProperties.class);
        com.qualcomm.robotcore.hardware.configuration.MotorType deprecated =
                annotatedMotorClass.getAnnotation(com.qualcomm.robotcore.hardware.configuration.MotorType.class);
        MotorConfigurationType type;
        if (motorType != null && props != null) {
            // ConfigurationTypeManager.addConfigurationType and createAppropriateConfigurationType
            type = new MotorConfigurationType(annotatedMotorClass, xmlTag(props.xmlTag()), source);
            processMotorSupportAnnotations(annotatedMotorClass, type);
            type.processAnnotation(motorType);
            type.processAnnotation(props);
        } else if (deprecated != null) {
            // ConfigurationTypeManager.addMotorTypeFromDeprecatedAnnotation
            type = new MotorConfigurationType(annotatedMotorClass, xmlTag(deprecated.xmlTag()), source);
            type.processAnnotation(deprecated);
            processMotorSupportAnnotations(annotatedMotorClass, type);
        } else {
            // not a motor type the SDK would register; described as far as its annotations go
            type = new MotorConfigurationType(annotatedMotorClass,
                    props != null ? xmlTag(props.xmlTag()) : annotatedMotorClass.getSimpleName(), source);
            processMotorSupportAnnotations(annotatedMotorClass, type);
            if (motorType != null) type.processAnnotation(motorType);
            if (props != null) type.processAnnotation(props);
        }
        type.finishedAnnotations(annotatedMotorClass);
        return type;
    }

    /** ConfigurationTypeManager.getXmlTag: the annotation's tag, trimmed, with a string resource decoded. */
    private static String xmlTag(String tag) {
        return ClassUtil.decodeStringRes(tag.trim());
    }

    /** ConfigurationTypeManager.processMotorSupportAnnotations. */
    private static void processMotorSupportAnnotations(Class<?> cls, MotorConfigurationType type) {
        type.processAnnotation(findAnnotation(cls, DistributorInfo.class));
        processNewOldAnnotations(type, cls, ExpansionHubPIDFVelocityParams.class, ExpansionHubMotorControllerVelocityParams.class);
        processNewOldAnnotations(type, cls, ExpansionHubPIDFPositionParams.class, ExpansionHubMotorControllerPositionParams.class);
    }

    /**
     * ConfigurationTypeManager.processNewOldAnnotations: the new annotation if the search finds it, else the old one.
     * As in FIRST's code, each step of the search asks the motor class itself ({@code Class.getAnnotation}, which
     * also sees an {@code @Inherited} annotation of a superclass).
     */
    private static <N extends Annotation, O extends Annotation> void processNewOldAnnotations(
            final MotorConfigurationType type, final Class<?> cls, final Class<N> newType, final Class<O> oldType) {
        boolean found = ClassUtil.searchInheritance(cls, new Predicate<Class<?>>() {
            @Override
            public boolean test(Class<?> c) {
                return processAnnotationIfPresent(type, cls, newType);
            }
        });
        if (!found) {
            ClassUtil.searchInheritance(cls, new Predicate<Class<?>>() {
                @Override
                public boolean test(Class<?> c) {
                    return processAnnotationIfPresent(type, cls, oldType);
                }
            });
        }
    }

    /** ConfigurationTypeManager.processAnnotationIfPresent. */
    private static <A extends Annotation> boolean processAnnotationIfPresent(MotorConfigurationType type, Class<?> cls,
                                                                            Class<A> annotationType) {
        A a = cls.getAnnotation(annotationType);
        if (a == null) return false;
        type.processAnnotation((Object) a);
        return true;
    }

    /** ConfigurationTypeManager.findAnnotation: the first class up the inheritance (and interfaces) that has it. */
    private static <A extends Annotation> A findAnnotation(Class<?> cls, final Class<A> annotationType) {
        final List<A> result = new ArrayList<A>(1);
        result.add(null);
        ClassUtil.searchInheritance(cls, new Predicate<Class<?>>() {
            @Override
            public boolean test(Class<?> c) {
                A a = c.getAnnotation(annotationType);
                if (a == null) return false;
                result.set(0, a);
                return true;
            }
        });
        return result.get(0);
    }

    static ServoConfigurationType servoType(boolean continuous) {
        return new ServoConfigurationType(continuous ? CRServoImplEx.class : com.qualcomm.robotcore.hardware.ServoImplEx.class,
                continuous ? "ContinuousRotationServo" : "Servo", ConfigurationTypeManager.ClassSource.APK);
    }

    public SimHardware build() {
        HardwareMap map = new HardwareMap(null, null);
        SimHardware out = new SimHardware(map);
        for (Hub h : hubs) {
            LynxModule module = new LynxModule(null, h.address, h.parent, true);
            SimHub hub = SimHub.of(module);
            map.put(h.name, module);
            out.hubs.put(h.name, module);

            SimMotorController motors = new SimMotorController(h.name, module);
            map.dcMotorController.put(h.name, motors);
            SimServoController servos = new SimServoController(h.name, module);
            map.servoController.put(h.name, servos);
            SimDigitalController digitals = new SimDigitalController(h.name, module);
            map.put(h.name, digitals);
            map.voltageSensor.put(h.name, new SimVoltageSensor(module));

            for (Map.Entry<Integer, Object[]> e : h.motors.entrySet()) {
                String name = (String) e.getValue()[0];
                MotorConfigurationType type = (MotorConfigurationType) e.getValue()[1];
                if (type == null) type = motorType(UnspecifiedMotor.class);
                DcMotorImplEx motor = new DcMotorImplEx(motors, e.getKey(), DcMotorSimple.Direction.FORWARD, type);
                map.dcMotor.put(name, motor);
                out.motors.put(name, motors.port(e.getKey()));
            }
            for (Map.Entry<Integer, Object[]> e : h.servos.entrySet()) {
                String name = (String) e.getValue()[0];
                boolean continuous = (Boolean) e.getValue()[1];
                if (continuous) {
                    map.crservo.put(name, new CRServoImplEx(servos, e.getKey(), DcMotorSimple.Direction.FORWARD, servoType(true)));
                } else {
                    map.servo.put(name, new com.qualcomm.robotcore.hardware.ServoImplEx(servos, e.getKey(),
                            Servo.Direction.FORWARD, servoType(false)));
                }
                out.servos.put(name, servos.port(e.getKey()));
            }
            for (Map.Entry<Integer, Object[]> e : h.digitals.entrySet()) {
                String name = (String) e.getValue()[0];
                boolean touch = (Boolean) e.getValue()[1];
                if (touch) map.touchSensor.put(name, new RevTouchSensor(digitals, e.getKey()));
                else map.digitalChannel.put(name, new DigitalChannelImpl(digitals, e.getKey()));
                out.digitals.put(name, digitals.port(e.getKey()));
            }
            for (Map.Entry<String, Integer> e : h.imus.entrySet()) {
                SimI2cDevice client = new SimI2cDevice(module, e.getValue(), BHI260_ADDRESS);
                client.setUserConfiguredName(e.getKey());
                BHI260IMU imu = new BHI260IMU(client, true);
                map.put(e.getKey(), imu);
                out.imus.put(e.getKey(), imu);
            }
            out.simHubs.put(h.name, hub);
        }
        return out;
    }
}
