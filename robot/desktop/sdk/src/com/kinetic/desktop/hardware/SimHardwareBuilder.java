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
import com.qualcomm.robotcore.hardware.configuration.UnspecifiedMotor;
import com.qualcomm.robotcore.hardware.configuration.annotations.DeviceProperties;
import com.qualcomm.robotcore.hardware.configuration.annotations.MotorType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.MotorConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.ServoConfigurationType;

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
     * PIDF defaults), built without the SDK's configuration type registry.
     */
    public static MotorConfigurationType motorType(Class<?> annotatedMotorClass) {
        DeviceProperties props = annotatedMotorClass.getAnnotation(DeviceProperties.class);
        String xmlTag = props != null ? props.xmlTag() : annotatedMotorClass.getSimpleName();
        MotorConfigurationType type = new MotorConfigurationType(annotatedMotorClass, xmlTag,
                ConfigurationTypeManager.ClassSource.APK);
        if (props != null) type.processAnnotation(props);
        MotorType motorType = annotatedMotorClass.getAnnotation(MotorType.class);
        if (motorType != null) type.processAnnotation(motorType);
        for (Annotation a : annotatedMotorClass.getAnnotations()) type.processAnnotation((Object) a);
        type.finishedAnnotations(annotatedMotorClass);
        return type;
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
