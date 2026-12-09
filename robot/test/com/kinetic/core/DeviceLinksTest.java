package com.kinetic.core;

import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * DeviceLinks reads the SDK's connection texts (the formats of FTC SDK 8 to 12) and makes the hub identity true: a
 * child on RS485 names its parent instead of repeating the parent's serial, and the Control Hub's built-in module says
 * it is built in instead of "(embedded)".
 */
public class DeviceLinksTest {
    @Test
    public void hubModuleFromRealTexts() {
        assertEquals(Integer.valueOf(173), DeviceLinks.module("USB (embedded); module 173"));
        assertEquals(Integer.valueOf(2), DeviceLinks.module("USB DQ2ABCDE; module 2; port 3"));
        assertEquals(Integer.valueOf(173), DeviceLinks.module("USB (embedded); module 173; bus 1; addr7=0x31"));
        assertNull(DeviceLinks.module("eth0:172.29.0.1"));
        assertNull(DeviceLinks.module(null));
        assertNull(DeviceLinks.module(""));
        assertNull("not a module number", DeviceLinks.module("modules everywhere"));
    }

    @Test
    public void i2cBusFromRealTexts() {
        assertEquals(Integer.valueOf(1), DeviceLinks.i2cBus("USB (embedded); module 173; bus 1; addr7=0x31"));
        assertEquals(Integer.valueOf(0), DeviceLinks.i2cBus("USB (embedded); module 173; bus 0; addr7=0x28"));
        assertEquals(Integer.valueOf(3), DeviceLinks.i2cBus("Expansion Hub 2, I2C bus 3, address 0x52"));
        assertNull("a motor has no bus", DeviceLinks.i2cBus("USB (embedded); module 173; port 0"));
        assertNull(DeviceLinks.i2cBus("busy"));
        assertNull(DeviceLinks.i2cBus(null));
    }

    @Test
    public void networkAndUsbLinks() {
        // a Limelight 3A is a network adapter on a USB port, whatever its interface is called
        assertEquals(DeviceLinks.USB_NETWORK, DeviceLinks.link("eth0:172.29.0.1"));
        assertEquals(DeviceLinks.USB_NETWORK, DeviceLinks.link("usb0:172.29.0.1"));
        assertEquals("172.29.0.1", DeviceLinks.ipAddress("eth0:172.29.0.1"));
        assertEquals(DeviceLinks.USB_NETWORK, DeviceLinks.link("Ethernet over USB, 172.29.0.1"));
        assertEquals("only a text that says Ethernet and not USB", DeviceLinks.ETHERNET,
                DeviceLinks.link("Ethernet, 10.0.0.5"));
        assertEquals("usb-network", DeviceLinks.USB_NETWORK);
        assertEquals(DeviceLinks.USB, DeviceLinks.link("USB (VendorProduct:vid=0x46d,pid=0x825|SN0001)"));
        assertNull("on a hub: the hub says where", DeviceLinks.link("USB (embedded); module 173; bus 1; addr7=0x31"));
        assertNull("not an address", DeviceLinks.ipAddress("version 1.8.2.300"));
        assertNull("out of range", DeviceLinks.ipAddress("eth0:300.1.1.1"));
        assertNull(DeviceLinks.link("something else"));
        assertNull(DeviceLinks.link(null));
    }

    @Test
    public void embeddedSerialAndPortal() {
        assertTrue(DeviceLinks.embeddedSerial("(embedded)"));
        assertTrue(DeviceLinks.embeddedSerial(" (Embedded) "));
        assertFalse(DeviceLinks.embeddedSerial("DQ2ABCDE"));
        assertFalse(DeviceLinks.embeddedSerial(null));
        assertTrue(DeviceLinks.sdkPortal("com.qualcomm.hardware.lynx.LynxUsbDeviceDelegate"));
        assertTrue(DeviceLinks.sdkPortal("com.qualcomm.hardware.lynx.LynxUsbDeviceImpl"));
        assertFalse(DeviceLinks.sdkPortal("com.qualcomm.hardware.lynx.LynxModule"));
        assertFalse(DeviceLinks.sdkPortal(null));
    }

    @Test
    public void parentOfAChild() {
        Map<String, String> parents = new LinkedHashMap<String, String>();
        parents.put("Control Hub", "(embedded)");
        assertEquals("Control Hub", DeviceLinks.parentOf("(embedded)", parents));
        assertEquals("the only parent", "Control Hub", DeviceLinks.parentOf(null, parents));
        parents.put("Expansion Hub 1", "DQ2ABCDE");
        assertEquals("Expansion Hub 1", DeviceLinks.parentOf("DQ2ABCDE", parents));
        assertNull("two parents, no match", DeviceLinks.parentOf("other", parents));
        assertNull(DeviceLinks.parentOf("x", null));
    }

    @Test
    public void hubIdentityIsTrue() {
        Map<String, Object> ch = DeviceLinks.hubIdentity(Json.obj("address", 173, "parent", true, "firmware", "1.8.2", "serial", "(embedded)"), null);
        assertNull(ch.get("serial"));
        assertTrue(ch.containsKey("serial"));
        assertEquals(Boolean.TRUE, ch.get("embedded"));
        assertFalse(ch.containsKey("via"));

        Map<String, Object> child = DeviceLinks.hubIdentity(Json.obj("address", 2, "parent", false, "firmware", "1.8.2", "serial", "(embedded)"), "Control Hub");
        assertNull(child.get("serial"));
        assertEquals("Control Hub", child.get("via"));
        assertFalse(child.containsKey("embedded"));

        Map<String, Object> usb = DeviceLinks.hubIdentity(Json.obj("address", 1, "parent", true, "firmware", "1.8.2", "serial", "DQ2ABCDE"), null);
        assertEquals("DQ2ABCDE", usb.get("serial"));
        assertFalse(usb.containsKey("embedded"));

        Map<String, Object> orphan = DeviceLinks.hubIdentity(Json.obj("address", 3, "parent", false, "firmware", null, "serial", "DQ2ABCDE"), null);
        assertNull(orphan.get("serial"));
        assertFalse(orphan.containsKey("via"));
        assertNull(DeviceLinks.hubIdentity(null, "x"));
    }

    @Test
    public void deviceInfoWritesBusAndLink() {
        DeviceInfo d = new DeviceInfo("imu", "IMU", "x.BHI260IMU", "USB (embedded); module 173; bus 0; addr7=0x28", null);
        d.hubName = "Control Hub";
        d.bus = 0;
        Map<String, Object> m = Json.parseObject(Json.write(d));
        assertEquals(0, ((Number) m.get("bus")).intValue());
        assertEquals("Control Hub", m.get("hubName"));
        assertFalse(m.containsKey("link"));
        DeviceInfo ll = new DeviceInfo("limelight", "Limelight", "x.Limelight3A", "eth0:172.29.0.1", null);
        ll.link = DeviceLinks.link(ll.connection);
        Map<String, Object> l = Json.parseObject(Json.write(ll));
        assertEquals("usb-network", l.get("link"));
        assertFalse(l.containsKey("bus"));
    }
}
