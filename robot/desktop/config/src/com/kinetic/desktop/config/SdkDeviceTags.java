package com.kinetic.desktop.config;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The device tags of FTC SDK 12.0, read from FIRST's {@code @DeviceProperties} annotations and the SDK's built-in
 * configuration types, with the kind each one is. The app's twin is {@code SDK_DEVICE_TAGS} in
 * {@code app/shared/robotConfigXml.ts}; {@code app/tests/sim/robotConfigXml.test.mjs} checks that both list the same
 * tags with the same kinds.
 */
public final class SdkDeviceTags implements DeviceKinds {
    /** The table for FTC SDK 12.0. */
    public static final SdkDeviceTags SDK_12_0 = new SdkDeviceTags();

    private final Map<String, DeviceKind> tags;

    private SdkDeviceTags() {
        Map<String, DeviceKind> m = new LinkedHashMap<String, DeviceKind>();
        // Motors (@MotorType), and "Motor", the unspecified motor
        for (String t : new String[]{"Motor", "goBILDA5201SeriesMotor", "goBILDA5202SeriesMotor", "Matrix12vMotor",
                "NeveRest20Gearmotor", "NeveRest3.7v1Gearmotor", "NeveRest40Gearmotor", "NeveRest60Gearmotor",
                "RevRobotics20HDHexMotor", "RevRobotics40HDHexMotor", "RevRoboticsCoreHexMotor",
                "RevRoboticsUltraplanetaryHDHexMotor", "StudicaMaverick", "TetrixMotor"}) {
            m.put(t, DeviceKind.MOTOR);
        }
        // Servo ports (@ServoType)
        m.put("Servo", DeviceKind.SERVO);
        m.put("ServoFullRange", DeviceKind.SERVO);
        m.put("RevBlinkinLedDriver", DeviceKind.SERVO);
        m.put("ContinuousRotationServo", DeviceKind.CR_SERVO);
        m.put("RevSPARKMini", DeviceKind.CR_SERVO);
        // Digital and analog ports
        m.put("DigitalDevice", DeviceKind.DIGITAL);
        m.put("RevTouchSensor", DeviceKind.DIGITAL);
        m.put("Led", DeviceKind.DIGITAL);
        m.put("AnalogInput", DeviceKind.ANALOG);
        m.put("ModernRoboticsAnalogTouchSensor", DeviceKind.ANALOG);
        m.put("OpticalDistanceSensor", DeviceKind.ANALOG);
        // I2C (@I2cDeviceType and the built-in I2C types)
        for (String t : new String[]{"ControlHubImuBHI260AP", "LynxEmbeddedIMU", "AdafruitBNO055IMU", "AndyMarkIMU",
                "RevExternalImu", "KauaiLabsNavxMicro", "goBILDAPinpoint", "SparkFunOTOS", "OctoQuadFTC",
                "RevColorSensorV3", "LynxColorSensor", "AdafruitColorSensor", "ColorSensor", "AndyMarkColor",
                "REV_VL53L0X_RANGE_SENSOR", "AndyMarkTOF", "MaxSonarI2CXL", "ModernRoboticsI2cRangeSensor",
                "ModernRoboticsI2cCompassSensor", "Gyro", "IrSeekerV3", "HuskyLens",
                "QWIIC_LED_STICK"}) {
            m.put(t, DeviceKind.I2C);
        }
        m.put("Webcam", DeviceKind.WEBCAM);
        m.put("EthernetDevice", DeviceKind.ETHERNET);
        tags = Collections.unmodifiableMap(m);
    }

    @Override
    public DeviceKind kindOf(String xmlTag) {
        return xmlTag == null ? null : tags.get(xmlTag);
    }

    /** Every tag with its kind, in the table's order. */
    public Map<String, DeviceKind> all() {
        return tags;
    }

    /**
     * The tag a device created for a missing name gets: an unspecified motor, a standard servo, and so on. I2C and
     * unknown devices get the empty tag (the host makes an inert device of the requested type).
     */
    public static String defaultTag(DeviceKind kind) {
        switch (kind) {
            case MOTOR: return "Motor";
            case SERVO: return "Servo";
            case CR_SERVO: return "ContinuousRotationServo";
            case DIGITAL: return "DigitalDevice";
            case ANALOG: return "AnalogInput";
            case WEBCAM: return "Webcam";
            case ETHERNET: return "EthernetDevice";
            case HUB: return "LynxModule";
            default: return "";
        }
    }
}
