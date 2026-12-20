package com.kinetic.desktop;

import com.qualcomm.robotcore.hardware.configuration.ConfigurationType;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** The device-tag table FIRST builds from @MotorType, @ServoType, and @DeviceProperties classes. */
public class DeviceTagsTest {
    @Test public void tableHasMotorsServosAndSensors() {
        Map<String, ConfigurationType> all = DeviceTags.all();
        assertTrue("only " + all.size() + " tags", all.size() > 40);
        assertNotNull(all.get("goBILDA5202SeriesMotor")); // @MotorType
        assertNotNull(all.get("Servo"));                  // @ServoType
        assertNotNull(all.get("ControlHubImuBHI260AP"));  // @DeviceProperties (I2C)
        assertTrue(DeviceTags.annotated().containsKey("goBILDA5202SeriesMotor"));
    }

    @Test public void unknownTagIsNull() {
        assertNull(DeviceTags.forTag("NoSuchDeviceTag"));
        assertNotNull(DeviceTags.forTag("goBILDA5202SeriesMotor"));
    }
}
