package com.kinetic.core;

import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** DeviceInfo writes the optional hub identity and hub name only when they are set (older apps ignore both). */
public class DeviceInfoTest {
    private static Map<String, Object> json(DeviceInfo d) {
        return Json.parseObject(Json.write(d));
    }

    @Test
    public void plainDeviceHasNoHubKeys() {
        Map<String, Object> m = json(new DeviceInfo("lift", "DcMotor", "x.DcMotorImplEx", "Control Hub, port 0", 0));
        assertEquals("lift", m.get("name"));
        assertEquals("DcMotor", m.get("type"));
        assertEquals("Control Hub, port 0", m.get("connection"));
        assertEquals(0, ((Number) m.get("port")).intValue());
        assertFalse(m.containsKey("hub"));
        assertFalse(m.containsKey("hubName"));
    }

    @Test
    public void hubNameWhenSet() {
        DeviceInfo d = new DeviceInfo("lift", "DcMotor", "x", null, 1);
        d.hubName = "Expansion Hub 2";
        Map<String, Object> m = json(d);
        assertEquals("Expansion Hub 2", m.get("hubName"));
        assertFalse(m.containsKey("hub"));
        assertFalse("null connection left out", m.containsKey("connection"));
    }

    @Test
    @SuppressWarnings("unchecked")
    public void hubIdentityWhenSet() {
        DeviceInfo d = new DeviceInfo("Control Hub", "LynxModule", "com.qualcomm.hardware.lynx.LynxModule", null, null);
        d.hub = Json.obj("address", 173, "parent", true, "firmware", "1.8.2", "serial", null);
        Map<String, Object> m = json(d);
        assertTrue(m.containsKey("hub"));
        Map<String, Object> hub = (Map<String, Object>) m.get("hub");
        assertEquals(173, ((Number) hub.get("address")).intValue());
        assertEquals(Boolean.TRUE, hub.get("parent"));
        assertEquals("1.8.2", hub.get("firmware"));
        assertTrue("an unknown serial is null, not missing", hub.containsKey("serial"));
        assertEquals(null, hub.get("serial"));
        assertFalse(m.containsKey("hubName"));
        assertFalse(m.containsKey("port"));
    }
}
