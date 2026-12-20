package com.kinetic.desktop.config;

import java.util.Arrays;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/**
 * What a configured device is to the simulator: which hub ports it uses and which plant or sensor model can drive it.
 * The robot configuration XML names each device by its SDK tag (for example {@code goBILDA5202SeriesMotor}); a
 * {@link DeviceKinds} table turns the tag into one of these.
 */
public enum DeviceKind {
    /** A DC motor on a hub motor port (0 to 3). */
    MOTOR("motor"),
    /** A servo on a servo port (0 to 5), or a PWM device the SDK treats as a servo (Blinkin, SPARK Mini). */
    SERVO("servo"),
    /** A continuous rotation servo on a servo port. */
    CR_SERVO("continuous rotation servo"),
    /** A digital port device (0 to 7): touch sensor, limit switch, LED. */
    DIGITAL("digital device"),
    /** An analog input (0 to 3): potentiometer, analog touch sensor. */
    ANALOG("analog input"),
    /** An I2C device (bus 0 to 3): IMU, Pinpoint, OTOS, color and distance sensors. */
    I2C("I2C device"),
    /** A USB webcam (a child of the Robot element). */
    WEBCAM("webcam"),
    /** A network device on USB (a Limelight 3A): a child of the Robot element. */
    ETHERNET("network device"),
    /** A hub itself (LynxModule): hardwareMap also maps its name to its VoltageSensor. */
    HUB("hub"),
    /** A tag the simulator does not know: it becomes an inert device that reads zeros. */
    UNKNOWN("device");

    private final String label;

    DeviceKind(String label) {
        this.label = label;
    }

    /** Lowercase words for messages ("motor", "I2C device"). */
    public String label() {
        return label;
    }

    private static final Map<String, Set<DeviceKind>> REQUESTED = new HashMap<String, Set<DeviceKind>>();

    private static void map(Set<DeviceKind> kinds, String... simpleNames) {
        for (String n : simpleNames) REQUESTED.put(n, Collections.unmodifiableSet(kinds));
    }

    static {
        map(EnumSet.of(MOTOR), "DcMotor", "DcMotorEx", "DcMotorImpl", "DcMotorImplEx");
        // DcMotorSimple also covers a CR servo in the SDK (CRServo extends DcMotorSimple).
        REQUESTED.put("DcMotorSimple", Collections.unmodifiableSet(EnumSet.of(MOTOR, CR_SERVO)));
        map(EnumSet.of(SERVO), "Servo", "ServoImpl", "ServoImplEx", "PwmControl", "RevBlinkinLedDriver");
        map(EnumSet.of(CR_SERVO), "CRServo", "CRServoImpl", "CRServoImplEx");
        map(EnumSet.of(DIGITAL), "DigitalChannel", "DigitalChannelImpl", "LED");
        map(EnumSet.of(DIGITAL, ANALOG), "TouchSensor");
        map(EnumSet.of(ANALOG), "AnalogInput", "AnalogSensor");
        map(EnumSet.of(I2C, ANALOG), "DistanceSensor", "OpticalDistanceSensor", "LightSensor");
        map(EnumSet.of(I2C), "IMU", "BNO055IMU", "BNO055IMUNew", "BHI260IMU", "GoBildaPinpointDriver", "SparkFunOTOS",
                "OctoQuad", "OctoQuadBase", "OctoQuadImpl", "ColorSensor", "NormalizedColorSensor", "ColorRangeSensor",
                "RevColorSensorV3", "Rev2mDistanceSensor", "HuskyLens", "I2cDeviceSynch", "I2cDeviceSynchSimple",
                "GyroSensor", "Gyro", "CompassSensor");
        map(EnumSet.of(WEBCAM), "WebcamName", "CameraName");
        map(EnumSet.of(ETHERNET), "Limelight3A");
        map(EnumSet.of(HUB), "LynxModule", "VoltageSensor");
    }

    /**
     * The kinds a {@code hardwareMap.get(type, name)} call accepts, by the requested type's simple name
     * ({@code DcMotorEx} accepts a motor). An empty set means "any kind" (for {@code HardwareDevice}, {@code Object},
     * and types the table does not list, such as a team's own I2C driver).
     */
    public static Set<DeviceKind> acceptedFor(String requestedSimpleName) {
        Set<DeviceKind> s = requestedSimpleName == null ? null : REQUESTED.get(requestedSimpleName);
        return s == null ? Collections.<DeviceKind>emptySet() : s;
    }

    /** The kind to create for a requested type the configuration lacks (the first accepted kind, else UNKNOWN). */
    public static DeviceKind createdFor(String requestedSimpleName) {
        Set<DeviceKind> s = acceptedFor(requestedSimpleName);
        for (DeviceKind k : Arrays.asList(values())) if (s.contains(k)) return k;
        return UNKNOWN;
    }
}
