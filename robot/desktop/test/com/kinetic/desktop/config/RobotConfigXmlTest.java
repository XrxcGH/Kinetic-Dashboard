package com.kinetic.desktop.config;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

/** The configuration XML parser on generic fixtures (robot/desktop/fixtures/config); no team data. */
public class RobotConfigXmlTest {
    static File fixture(String name) {
        String dir = System.getProperty("kinetic.desktop.fixtures");
        File base = dir != null ? new File(dir) : null;
        if (base == null) {
            for (File f = new File("").getAbsoluteFile(); f != null; f = f.getParentFile()) {
                File c = new File(f, "robot/desktop/fixtures");
                if (c.isDirectory()) {
                    base = c;
                    break;
                }
            }
        }
        assertNotNull("robot/desktop/fixtures not found; set -Dkinetic.desktop.fixtures", base);
        File f = new File(new File(base, "config"), name);
        assertTrue("missing fixture " + f, f.isFile());
        return f;
    }

    static List<String> names(List<ConfiguredDevice> ds) {
        List<String> out = new ArrayList<String>();
        for (ConfiguredDevice d : ds) out.add(d.name());
        return out;
    }

    @Test
    public void controlHubAlone() throws Exception {
        RobotDescription r = RobotConfigXml.parse(fixture("control-hub.xml"));
        assertEquals("Control Hub Only", r.name());
        assertEquals(RobotConfigXml.SAVED_TYPE, r.type());
        assertEquals(1, r.hubs().size());
        Hub ch = r.hubs().get(0);
        assertEquals("Control Hub", ch.name());
        assertEquals(173, ch.address());
        assertTrue(ch.embedded());
        assertTrue(ch.parent());
        assertEquals("(embedded)", ch.usbSerial());
        assertEquals(11, r.devices().size());
        assertTrue(r.warnings().toString(), r.warnings().isEmpty());

        assertEquals(java.util.Arrays.asList("left_front_drive", "left_back_drive", "right_front_drive", "right_back_drive"),
                names(r.devicesOf(DeviceKind.MOTOR)));
        ConfiguredDevice m = r.device("right_back_drive");
        assertEquals("goBILDA5202SeriesMotor", m.tag());
        assertEquals(3, m.port());
        assertEquals(-1, m.bus());
        assertEquals("Control Hub, motor port 3", m.where());
        assertEquals(DeviceKind.SERVO, r.device("claw").kind());
        assertEquals(DeviceKind.CR_SERVO, r.device("intake_roller").kind());
        assertEquals("Control Hub, servo port 1", r.device("intake_roller").where());
        assertEquals(DeviceKind.DIGITAL, r.device("lift_bottom").kind());
        assertEquals(DeviceKind.ANALOG, r.device("arm_pot").kind());
        ConfiguredDevice imu = r.device("imu");
        assertEquals(DeviceKind.I2C, imu.kind());
        assertEquals("ControlHubImuBHI260AP", imu.tag());
        assertEquals(0, imu.bus());
        ConfiguredDevice pinpoint = r.device("pinpoint");
        assertEquals(1, pinpoint.bus());
        assertEquals("Control Hub, I2C bus 1", pinpoint.where());
        ConfiguredDevice cam = r.device("Webcam 1");
        assertEquals(DeviceKind.WEBCAM, cam.kind());
        assertNull(cam.hub());
        assertEquals("USB", cam.where());
        assertEquals("false", cam.attributes().get("autoOpen"));
    }

    @Test
    public void controlHubPlusExpansionHub() throws Exception {
        RobotDescription r = RobotConfigXml.parse(fixture("control-hub-expansion-hub.xml"));
        assertEquals("Two Hubs", r.name());
        assertEquals(2, r.hubs().size());
        Hub ex = r.hub("Expansion Hub 2");
        Hub ch = r.hub("Control Hub");
        assertEquals(2, ex.address());
        assertFalse(ex.embedded());
        assertFalse(ex.parent());
        assertEquals(173, ch.address());
        assertTrue(ch.embedded());
        assertTrue(r.warnings().toString(), r.warnings().isEmpty());
        assertEquals(16, r.devices().size());
        assertEquals(8, r.devicesOf(DeviceKind.MOTOR).size());
        assertEquals(6, r.devicesOn(ch).size());
        assertEquals(9, r.devicesOn(ex).size());
        assertEquals("Expansion Hub 2, motor port 0", r.device("lift_left").where());
        assertEquals("Control Hub, motor port 0", r.device("left_front_drive").where());
        assertEquals("RevRoboticsCoreHexMotor", r.device("arm").tag());
        assertEquals(2, r.device("front_distance").bus());
        assertEquals(DeviceKind.I2C, r.device("otos").kind());
        ConfiguredDevice ll = r.device("limelight");
        assertEquals(DeviceKind.ETHERNET, ll.kind());
        assertEquals("172.29.0.1", ll.attributes().get("ipAddress"));
        assertEquals(-1, ll.port());
    }

    @Test
    public void nameFallsBackToTheFileName() throws Exception {
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"Portal\" serialNumber=\"(embedded)\" "
                + "parentModuleAddress=\"173\"><LynxModule name=\"Control Hub\" port=\"173\" /></LynxUsbDevice></Robot>";
        assertEquals("Practice Bot", RobotConfigXml.parse(xml, "Practice Bot").name());
        assertEquals("", RobotConfigXml.parse(xml, null).name());
    }

    @Test
    public void embeddedModuleWithAnOldAddressIsTheControlHub() throws Exception {
        // Saved before the Control Hub address rule: the parent module still has address 1; the SDK assumes 173.
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"Portal\" serialNumber=\"(embedded)\" "
                + "parentModuleAddress=\"1\"><LynxModule name=\"Control Hub\" port=\"1\"><Motor name=\"m\" port=\"0\" />"
                + "</LynxModule><LynxModule name=\"Expansion Hub 2\" port=\"2\" /></LynxUsbDevice></Robot>";
        RobotDescription r = RobotConfigXml.parse(xml, "x");
        assertEquals(173, r.hub("Control Hub").address());
        assertTrue(r.hub("Control Hub").embedded());
        assertEquals(2, r.hub("Expansion Hub 2").address());
        assertEquals(DeviceKind.MOTOR, r.device("m").kind());
    }

    @Test
    public void expansionHubOverUsbIsNotEmbedded() throws Exception {
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"Expansion Hub Portal 1\" "
                + "serialNumber=\"DQ12345\" parentModuleAddress=\"2\"><LynxModule name=\"Expansion Hub 2\" port=\"2\">"
                + "<RevRoboticsUltraplanetaryHDHexMotor name=\"m\" port=\"1\" /></LynxModule></LynxUsbDevice></Robot>";
        RobotDescription r = RobotConfigXml.parse(xml, "x");
        Hub h = r.hub("Expansion Hub 2");
        assertEquals(2, h.address());
        assertFalse(h.embedded());
        assertTrue(h.parent());
        assertEquals("DQ12345", h.usbSerial());
    }

    @Test
    public void i2cWithoutBusUsesItsPort() throws Exception {
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"P\" serialNumber=\"(embedded)\" "
                + "parentModuleAddress=\"173\"><LynxModule name=\"Control Hub\" port=\"173\">"
                + "<RevColorSensorV3 name=\"c\" port=\"2\" /></LynxModule></LynxUsbDevice></Robot>";
        assertEquals(2, RobotConfigXml.parse(xml, "x").device("c").bus());
    }

    @Test
    public void problemsAreWarningsNotErrors() throws Exception {
        RobotDescription r = RobotConfigXml.parse(fixture("problems.xml"));
        List<String> w = r.warnings();
        String all = String.join("\n", w);
        assertTrue(all, all.contains("Two devices are named \"drive\" (Control Hub, motor port 0, and Control Hub, motor port 1)."));
        assertTrue(all, all.contains("\"drive\" and \"spare\" are both on Control Hub motor port 0."));
        assertTrue(all, all.contains("\"too_far\" is on motor port 4, but a hub has motor ports 0 to 3."));
        assertTrue(all, all.contains("A <Servo> on Control Hub port 2 has no name, so the code cannot ask for it."));
        assertTrue(all, all.contains("\"custom_i2c\" has the device type TeamMadeSensor, which the simulator does not know "
                + "(a team-written or library I2C driver). It becomes an inert I2C device that reads zeros."));
        assertTrue(all, all.contains("\"mystery\" has the device type MysteryThing, which the simulator does not know. It "
                + "becomes an inert device that reads zeros."));
        assertTrue(all, all.contains("<MotorController name=\"Old Motor Controller\"> is not a hub, a webcam, or a network "
                + "device. The Robot Controller ignores it, and so does the simulator."));
        assertEquals(all, 7, w.size());
        assertEquals(DeviceKind.I2C, r.device("custom_i2c").kind());
        assertEquals(3, r.device("custom_i2c").bus());
        assertEquals(DeviceKind.UNKNOWN, r.device("mystery").kind());
        assertEquals(2, r.devicesNamed("drive").size());
    }

    @Test
    public void notAConfiguration() throws Exception {
        try {
            RobotConfigXml.parse(fixture("not-a-robot.xml"));
            fail("expected a ConfigException");
        } catch (ConfigException e) {
            assertEquals("This file is not a robot configuration: its first element is <preferences>, not <Robot>.",
                    e.getMessage());
        }
        try {
            RobotConfigXml.parse("this is not xml", "x");
            fail("expected a ConfigException");
        } catch (ConfigException e) {
            assertTrue(e.getMessage(), e.getMessage().startsWith("This file is not a robot configuration (it is not valid XML"));
        }
    }

    @Test
    public void refusesADoctype() throws Exception {
        String xml = "<?xml version=\"1.0\"?><!DOCTYPE Robot [<!ENTITY x SYSTEM \"file:///etc/hosts\">]>"
                + "<Robot type=\"FirstInspires-FTC\">&x;</Robot>";
        try {
            RobotConfigXml.parse(xml, "x");
            fail("expected a ConfigException");
        } catch (ConfigException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("not valid XML"));
        }
    }

    @Test
    public void templateTypeAndOtherTypes() throws Exception {
        String sample = "<Robot name=\"Sample\" type=\"FirstInspires-FTC-template\" />";
        assertTrue(RobotConfigXml.parse(sample, null).warnings().isEmpty());
        RobotDescription odd = RobotConfigXml.parse("<Robot type=\"Other\" />", null);
        assertEquals("[The configuration's type is \"Other\", not \"FirstInspires-FTC\". Kinetic reads it anyway.]",
                odd.warnings().toString());
    }

    @Test
    public void customKindTableIsUsed() throws Exception {
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"P\" serialNumber=\"(embedded)\" "
                + "parentModuleAddress=\"173\"><LynxModule name=\"Control Hub\" port=\"173\">"
                + "<NewSdkMotor name=\"m\" port=\"0\" /></LynxModule></LynxUsbDevice></Robot>";
        DeviceKinds kinds = new DeviceKinds() {
            @Override
            public DeviceKind kindOf(String tag) {
                return tag.equals("NewSdkMotor") ? DeviceKind.MOTOR : SdkDeviceTags.SDK_12_0.kindOf(tag);
            }
        };
        RobotDescription r = RobotConfigXml.parse(xml, "x", kinds);
        assertEquals(DeviceKind.MOTOR, r.device("m").kind());
        assertTrue(r.warnings().isEmpty());
    }

    @Test
    public void servoHubHasOnlyServoPorts() throws Exception {
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"P\" serialNumber=\"(embedded)\" "
                + "parentModuleAddress=\"173\"><LynxModule name=\"Control Hub\" port=\"173\" />"
                + "<ServoHub name=\"Servo Hub 3\" port=\"3\"><Servo name=\"s\" port=\"5\" />"
                + "<goBILDA5202SeriesMotor name=\"m\" port=\"0\" /></ServoHub></LynxUsbDevice></Robot>";
        RobotDescription r = RobotConfigXml.parse(xml, "x");
        assertTrue(r.hub("Servo Hub 3").servoHub());
        assertEquals("Servo Hub 3, servo port 5", r.device("s").where());
        assertEquals("[\"m\" is on Servo Hub 3, a Servo Hub, which has only servo ports.]", r.warnings().toString());
    }

    @Test
    public void twoHubsWithOneNameKeepTheirOwnPorts() throws Exception {
        String xml = "<Robot type=\"FirstInspires-FTC\"><LynxUsbDevice name=\"P\" serialNumber=\"(embedded)\" "
                + "parentModuleAddress=\"173\"><LynxModule name=\"Hub\" port=\"173\">"
                + "<goBILDA5202SeriesMotor name=\"a\" port=\"0\" /></LynxModule><LynxModule name=\"Hub\" port=\"2\">"
                + "<goBILDA5202SeriesMotor name=\"b\" port=\"0\" /></LynxModule></LynxUsbDevice></Robot>";
        RobotDescription r = RobotConfigXml.parse(xml, "x");
        assertEquals("[Two hubs are named \"Hub\". Rename one in the configuration.]", r.warnings().toString());
    }
}
