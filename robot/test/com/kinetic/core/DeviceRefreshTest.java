package com.kinetic.core;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * The device list follows the configuration: the SDK loads the active configuration only after Kinetic attaches to the
 * event loop, so the first read is empty, and the FTC battery thread calls refreshDevicesIfChanged once a second.
 */
public class DeviceRefreshTest {
    /** A provider whose list grows when the configuration "loads"; counts the reads. */
    static final class FakeProvider implements DeviceProvider {
        final List<DeviceInfo> list = new ArrayList<DeviceInfo>();
        int reads;

        @Override
        public List<DeviceInfo> listDevices() {
            reads++;
            return new ArrayList<DeviceInfo>(list);
        }

        @Override
        public String configName() {
            return "Competition";
        }
    }

    @Test
    public void rereadsWhenTheMapOrItsSizeChanges() {
        KineticCore core = new KineticCore();
        FakeProvider p = new FakeProvider();
        core.setDeviceProvider(p);
        Object emptyMap = new Object();
        core.refreshDevices(); // attach(): the configuration is not loaded yet
        assertEquals(1, p.reads);
        assertTrue("first tick reads once", core.refreshDevicesIfChanged(emptyMap, 0));
        assertFalse("nothing changed: no read", core.refreshDevicesIfChanged(emptyMap, 0));
        assertEquals(2, p.reads);

        // the SDK loads the configuration into a new hardware map
        p.list.add(new DeviceInfo("frontLeft", "DcMotor", "x", "Control Hub, port 0", 0));
        p.list.add(new DeviceInfo("Expansion Hub 2", "LynxModule", "x", null, null));
        Object loaded = new Object();
        assertTrue(core.refreshDevicesIfChanged(loaded, 2));
        assertEquals(3, p.reads);
        assertFalse(core.refreshDevicesIfChanged(loaded, 2));
        assertEquals(3, p.reads);

        // same map object, devices added (a map filled in place)
        p.list.add(new DeviceInfo("imu", "IMU", "x", null, null));
        assertTrue(core.refreshDevicesIfChanged(loaded, 3));
        assertEquals(4, p.reads);
    }

    @Test
    public void noProviderNoRead() {
        KineticCore core = new KineticCore();
        assertFalse(core.refreshDevicesIfChanged(new Object(), 5));
    }
}
