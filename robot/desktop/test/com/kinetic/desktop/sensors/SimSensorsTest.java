package com.kinetic.desktop.sensors;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.DeviceTags;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.qualcomm.hardware.dfrobot.HuskyLens;
import com.qualcomm.hardware.lynx.LynxI2cColorRangeSensor;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.maxbotix.MaxSonarI2CXL;
import com.qualcomm.hardware.rev.Rev2mDistanceSensor;
import com.qualcomm.hardware.rev.RevBlinkinLedDriver;
import com.qualcomm.hardware.rev.RevColorSensorV3;
import com.qualcomm.robotcore.hardware.AnalogInput;
import com.qualcomm.robotcore.hardware.DigitalChannelController;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.LED;
import com.qualcomm.robotcore.hardware.NormalizedColorSensor;
import com.qualcomm.robotcore.hardware.NormalizedRGBA;
import com.qualcomm.robotcore.hardware.OpticalDistanceSensor;
import com.qualcomm.robotcore.hardware.ServoControllerEx;
import com.qualcomm.robotcore.hardware.TouchSensor;

import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * FS7's sensors through FIRST's own driver classes, against field fixtures: the REV 2m distance sensor's ray cast, the
 * REV color sensors' color and distance, analog inputs, the LED and Blinkin recordings, and the inert stand-ins.
 */
public class SimSensorsTest {
    private final List<String> notices = new ArrayList<String>();
    private final List<String> published = new ArrayList<String>();
    private SimSensors sensors;
    private SimHardware hw;
    private LynxModule module;

    @Before public void build() {
        AndroidShims.assume(getClass());
        sensors = new SimSensors(new SimSensors.Notices() {
            @Override
            public void notice(String key, String text) {
                notices.add(text);
            }
        });
        sensors.outputs().setSink(new OutputLog.Sink() {
            @Override
            public void publish(String topic, Object value) {
                published.add(topic + "=" + value);
            }
        });
        hw = new SimHardwareBuilder().controlHub("Control Hub").build();
        module = hw.module("Control Hub");
    }

    private <T> T i2c(Class<T> type, String name, String tag) {
        List<HardwareDevice> built = sensors.buildI2c(name, tag, DeviceTags.forTag(tag), module, 1);
        assertFalse(tag + " was not built: " + notices, built.isEmpty());
        for (HardwareDevice d : built) if (type.isInstance(d)) return type.cast(d);
        throw new AssertionError(tag + " built " + built + ", not a " + type.getSimpleName());
    }

    /** As the code gets it: FIRST's lazy I2C initialization runs at the hardware map's get. */
    private <T> T got(Class<T> type, String name, String tag) {
        T device = i2c(type, name, tag);
        HardwareMap map = hw.hardwareMap();
        map.put(name, (HardwareDevice) device);
        return map.get(type, name);
    }

    // ------------------------------------------------------------------------------------------------ distance

    @Test public void distanceSensorReadsTheGapToThePerimeterAlongItsFacing() {
        Rev2mDistanceSensor d = got(Rev2mDistanceSensor.class, "front_distance", "REV_VL53L0X_RANGE_SENSOR");
        // the robot at the field's center facing +x: the wall is 72 in ahead
        assertEquals(72, d.getDistance(DistanceUnit.INCH), 0.05);
        sensors.scene().setPose(40, 0, 0);
        assertEquals(32, d.getDistance(DistanceUnit.INCH), 0.05);
        // turned to face +y, in a corner region: the +y wall is 72 − 10 in away
        sensors.scene().setPose(40, 10, Math.PI / 2);
        assertEquals(62, d.getDistance(DistanceUnit.INCH), 0.05);
        // a sensor on the robot's left side facing left, with the robot facing +x
        sensors.mount("front_distance", SensorMount.forward(0, 6, 90));
        sensors.scene().setPose(0, 50, 0);
        assertEquals(16, d.getDistance(DistanceUnit.INCH), 0.05);
    }

    @Test public void distanceSensorSeesFieldElementsAndReportsOutOfRangeBeyondTwoMeters() {
        Rev2mDistanceSensor d = got(Rev2mDistanceSensor.class, "front_distance", "REV_VL53L0X_RANGE_SENSOR");
        sensors.scene().addBox(20, -5, 30, 5, Surface.BLACK);
        assertEquals(20, d.getDistance(DistanceUnit.INCH), 0.05);
        sensors.scene().clearElements();
        // the cone is 25° wide: an element just off the center line is still seen, along the ray that reaches it
        sensors.scene().addBox(20, 3, 30, 10, Surface.BLACK);
        double offCenter = d.getDistance(DistanceUnit.INCH);
        assertTrue(String.valueOf(offCenter), offCenter > 20 && offCenter < 20.5);
        sensors.scene().clearElements();
        sensors.scene().setPerimeter(200); // nothing within 2 m
        assertEquals(DistanceChip.OUT_OF_RANGE_MM / 10.0, d.getDistance(DistanceUnit.CM), 1e-9);
        assertTrue(notices.toString(), notices.isEmpty());
    }

    // ------------------------------------------------------------------------------------------------ color V3

    @Test public void colorSensorV3SeesTheFloorUnderItAndATapeLine() {
        RevColorSensorV3 c = got(RevColorSensorV3.class, "sample_color", "RevColorSensorV3");
        NormalizedColorSensor n = c;
        NormalizedRGBA tile = n.getNormalizedColors();
        assertTrue("gray tile reads gray: " + tile.red + " " + tile.green + " " + tile.blue,
                Math.abs(tile.red - tile.green) < 0.25 * tile.green && tile.green > 0);
        assertEquals(SensorMount.DEFAULT_HEIGHT_IN, c.getDistance(DistanceUnit.INCH), 0.05);

        sensors.scene().addFloorPatch(-2, -2, 2, 2, Surface.RED); // red tape under the robot
        NormalizedRGBA red = n.getNormalizedColors();
        assertTrue(red.red > 2 * red.green && red.red > 2 * red.blue);
        assertTrue(c.red() > c.green() && c.red() > c.blue());

        sensors.scene().setPose(30, 0, 0); // off the tape
        NormalizedRGBA off = n.getNormalizedColors();
        assertEquals(tile.red, off.red, 1e-6);
    }

    @Test public void colorSensorV3SeesAHeldGamePieceAtItsDistance() {
        RevColorSensorV3 c = got(RevColorSensorV3.class, "intake_color", "RevColorSensorV3");
        sensors.mount("intake_color", SensorMount.forward(8, 0, 0));
        // facing the wall 64 in away: nothing within its range
        assertTrue(c.getDistance(DistanceUnit.INCH) > 5);
        sensors.setSurface("intake_color", Surface.YELLOW, 1.5);
        assertEquals(1.5, c.getDistance(DistanceUnit.INCH), 0.05);
        NormalizedRGBA y = c.getNormalizedColors();
        assertTrue(y.red > 3 * y.blue && y.green > 3 * y.blue);
        sensors.setSurface("intake_color", Surface.BLUE, 0.8);
        NormalizedRGBA b = c.getNormalizedColors();
        assertTrue(b.blue > 2 * b.red && b.blue > 2 * b.green);
        // closer is brighter
        assertTrue(b.alpha > 0 && b.blue > 0);
        sensors.clearSurface("intake_color");
        assertTrue(c.getDistance(DistanceUnit.INCH) > 5);
    }

    // ------------------------------------------------------------------------------------------------ color V2

    @Test public void colorSensorV2ReadsColorAndDistanceThroughFirstsDriver() {
        LynxI2cColorRangeSensor c = got(LynxI2cColorRangeSensor.class, "old_color", "LynxColorSensor");
        sensors.setSurface("old_color", Surface.RED, 2);
        assertEquals(2 * 2.54, c.getDistance(DistanceUnit.CM), 0.1);
        NormalizedRGBA red = c.getNormalizedColors();
        assertTrue(red.red > 2 * red.green && red.red > 2 * red.blue);
        sensors.clearSurface("old_color");
        sensors.mount("old_color", SensorMount.forward(0, 0, 0));
        assertTrue("out of range reads NaN, as the real sensor", Double.isNaN(c.getDistance(DistanceUnit.CM)));
    }

    // ------------------------------------------------------------------------------------------------ analog

    @Test public void analogInputReadsTheDrivenVoltage() {
        SimAnalogController ctrl = sensors.analogController(module, "Control Hub");
        List<HardwareDevice> built = sensors.buildAnalog("arm_pot", "AnalogInput", DeviceTags.forTag("AnalogInput"), ctrl, 2);
        AnalogInput pot = (AnalogInput) built.get(0);
        assertEquals(3.3, pot.getMaxVoltage(), 1e-9);
        assertEquals(0, pot.getVoltage(), 1e-9);
        sensors.analog("arm_pot").setVolts(1.25);
        assertEquals(1.25, pot.getVoltage(), 1e-9);
        sensors.analog("arm_pot").setVolts(9);
        assertEquals(3.3, pot.getVoltage(), 1e-9);
        final double[] v = {0.5};
        sensors.analog("arm_pot").setSource(new SimAnalogController.Source() {
            @Override
            public double volts() {
                return v[0];
            }
        });
        v[0] = 2.0;
        assertEquals(2.0, pot.getVoltage(), 1e-9);
        assertTrue(notices.toString(), notices.isEmpty());
    }

    @Test public void anAnalogSensorTheSimulatorDoesNotModelReadsZeroAndSaysSoOnce() {
        SimAnalogController ctrl = sensors.analogController(module, "Control Hub");
        List<HardwareDevice> built = sensors.buildAnalog("ods", "OpticalDistanceSensor",
                DeviceTags.forTag("OpticalDistanceSensor"), ctrl, 0);
        OpticalDistanceSensor ods = (OpticalDistanceSensor) built.get(0);
        assertTrue(notices.isEmpty()); // building it says nothing: using it does
        assertEquals(0, ods.getRawLightDetected(), 1e-9);
        ods.getLightDetected();
        assertEquals(notices.toString(), 1, notices.size());
        assertTrue(notices.get(0), notices.get(0).contains("\"ods\"") && notices.get(0).contains("not simulated yet"));
    }

    // ------------------------------------------------------------------------------------------------ outputs

    @Test public void blinkinPatternsAreRecordedAndPublished() {
        ServoControllerEx servos = (ServoControllerEx) hw.hardwareMap().servoController.get("Control Hub");
        List<HardwareDevice> built = sensors.buildServo("lights", "RevBlinkinLedDriver",
                DeviceTags.forTag("RevBlinkinLedDriver"), servos, 5);
        RevBlinkinLedDriver blinkin = (RevBlinkinLedDriver) built.get(0);
        blinkin.setPattern(RevBlinkinLedDriver.BlinkinPattern.RED);
        assertEquals("RED", sensors.outputs().latest(OutputLog.BLINKIN, "lights"));
        blinkin.setPattern(RevBlinkinLedDriver.BlinkinPattern.RED); // the same pattern again: no new change
        blinkin.setPattern(RevBlinkinLedDriver.BlinkinPattern.RAINBOW_RAINBOW_PALETTE);
        assertEquals("RAINBOW_RAINBOW_PALETTE", sensors.outputs().latest(OutputLog.BLINKIN, "lights"));
        assertEquals(2, sensors.outputs().changes().size());
        assertEquals("[Sim/Blinkin/lights=RED, Sim/Blinkin/lights=RAINBOW_RAINBOW_PALETTE]", published.toString());
        assertTrue(notices.toString(), notices.isEmpty());
    }

    @Test public void ledChangesAreRecordedAndPublished() {
        DigitalChannelController digital = hw.hardwareMap().get(DigitalChannelController.class, "Control Hub");
        List<HardwareDevice> built = sensors.buildDigital("status_led", "Led", DeviceTags.forTag("Led"), digital, 3);
        LED led = (LED) built.get(0);
        led.enable(true); // before the OpMode starts the channel is an input: nothing lights
        assertTrue(sensors.outputs().changes().isEmpty());
        led.resetDeviceConfigurationForOpMode(); // as the SDK does at each OpMode's start: an output
        led.enable(true);
        assertEquals("on", sensors.outputs().latest(OutputLog.LED, "status_led"));
        led.enable(false);
        assertEquals("off", sensors.outputs().latest(OutputLog.LED, "status_led"));
        assertTrue(published.toString(), published.contains("Sim/LED/status_led=on"));
        assertTrue(notices.toString(), notices.isEmpty());
    }

    // ------------------------------------------------------------------------------------------------ inert

    @Test public void anUnsimulatedI2cSensorIsFirstsClassReadingZerosWithOneNotice() {
        MaxSonarI2CXL sonar = got(MaxSonarI2CXL.class, "sonar", "MaxSonarI2CXL");
        assertEquals(0, sonar.getDistanceAsync(DistanceUnit.CM), 1e-9);
        sonar.getDistanceAsync(DistanceUnit.CM);
        HuskyLens lens = got(HuskyLens.class, "lens", "HuskyLens");
        lens.blocks();
        lens.blocks();
        assertEquals(notices.toString(), 2, notices.size());
        assertTrue(notices.get(0), notices.get(0).contains("\"sonar\" (MaxSonarI2CXL) is not simulated yet"));
        assertTrue(notices.get(1), notices.get(1).contains("\"lens\" (HuskyLens) is not simulated yet"));
    }

    @Test public void everyI2cTypeInFirstsTableBuilds() {
        for (String tag : DeviceTags.all().keySet()) {
            if (!(DeviceTags.forTag(tag) instanceof com.qualcomm.robotcore.hardware.configuration.typecontainers.I2cDeviceConfigurationType)
                    && SimSensors.driverOf(DeviceTags.forTag(tag), tag) == null) {
                continue;
            }
            if (DeviceTags.forTag(tag).getDeviceFlavor() != com.qualcomm.robotcore.hardware.configuration.ConfigurationType.DeviceFlavor.I2C) {
                continue;
            }
            List<HardwareDevice> built = sensors.buildI2c("d_" + tag, tag, DeviceTags.forTag(tag), module, 2);
            assertFalse(tag + ": " + notices, built.isEmpty());
        }
    }

    @Test public void aStandInAnswersZerosForTheRequestedInterface() {
        DistanceSensor d = InertDevice.of(DistanceSensor.class, "lidar", "TeamLidar");
        assertEquals(0, d.getDistance(DistanceUnit.MM), 1e-9);
        assertEquals("TeamLidar (not simulated)", d.getDeviceName());
        assertTrue(InertDevice.is(d));
        NormalizedColorSensor c = InertDevice.of(NormalizedColorSensor.class, "c", "TeamColor");
        NormalizedRGBA rgba = c.getNormalizedColors();
        assertNotNull(rgba);
        assertEquals(0, rgba.red, 0);
        TouchSensor t = (TouchSensor) sensors.standIn(TouchSensor.class, "bump", "TeamBumper");
        assertFalse(t.isPressed());
        assertEquals(notices.toString(), 1, notices.size());
        assertTrue(notices.get(0).contains("\"bump\" (TeamBumper) is not simulated yet"));
    }

    @Test public void createdNamesGetSimulatedSensorsOfTheRequestedType() {
        SimHardware hidden = new SimHardwareBuilder().expansionHub("Hidden", 99).build();
        HardwareMap m = hidden.hardwareMap();
        ServoControllerEx servos = (ServoControllerEx) m.servoController.get("Hidden");
        DigitalChannelController digital = m.get(DigitalChannelController.class, "Hidden");
        LynxModule hub = hidden.module("Hidden");
        HardwareDevice d = sensors.create(DistanceSensor.class, "dist", hub, servos, digital, "Hidden");
        assertTrue(String.valueOf(d), d instanceof Rev2mDistanceSensor);
        HardwareDevice c = sensors.create(NormalizedColorSensor.class, "col", hub, servos, digital, "Hidden");
        assertTrue(String.valueOf(c), c instanceof RevColorSensorV3);
        assertTrue(sensors.create(AnalogInput.class, "pot", hub, servos, digital, "Hidden") instanceof AnalogInput);
        assertTrue(sensors.create(LED.class, "led", hub, servos, digital, "Hidden") instanceof LED);
        assertTrue(sensors.create(RevBlinkinLedDriver.class, "bl", hub, servos, digital, "Hidden") instanceof RevBlinkinLedDriver);
        assertTrue(sensors.create(HuskyLens.class, "hl", hub, servos, digital, "Hidden") instanceof HuskyLens);
    }
}
