package com.kinetic.desktop.config;

import org.w3c.dom.Element;
import org.w3c.dom.NamedNodeMap;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;

/**
 * Reads the robot configuration XML the Robot Controller saves ({@code /sdcard/FIRST/<name>.xml}) the way the SDK's
 * {@code ReadXMLFileHandler} does, with no Android and no SDK classes:
 *
 * <pre>
 * &lt;Robot type="FirstInspires-FTC"&gt;
 *   &lt;LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173"&gt;
 *     &lt;LynxModule name="Control Hub" port="173"&gt;
 *       &lt;goBILDA5202SeriesMotor name="left_front_drive" port="0" /&gt;
 *       &lt;ControlHubImuBHI260AP name="imu" port="0" bus="0" /&gt;
 *     &lt;/LynxModule&gt;
 *     &lt;LynxModule name="Expansion Hub 2" port="2"&gt; ... &lt;/LynxModule&gt;
 *   &lt;/LynxUsbDevice&gt;
 *   &lt;Webcam name="Webcam 1" serialNumber="..." /&gt;
 *   &lt;EthernetDevice name="limelight" serialNumber="..." port="-1" ipAddress="..." /&gt;
 * &lt;/Robot&gt;
 * </pre>
 *
 * The SDK's rules kept here: the Robot element's other children are ignored; in a Control Hub ({@code serialNumber}
 * "(embedded)") the module whose port equals {@code parentModuleAddress} is the built-in hub at address 173; an I2C
 * device with no {@code bus} uses its port as the bus. Problems the Robot Controller tolerates (a duplicate name, a
 * port used twice, an unknown tag) are warnings, never errors; only a file that is not a configuration fails.
 */
public final class RobotConfigXml {
    /** The Robot element's type in a file the Robot Controller saved. */
    public static final String SAVED_TYPE = "FirstInspires-FTC";
    /** The type of FIRST's sample configurations (the FtcCommon resources). */
    public static final String TEMPLATE_TYPE = "FirstInspires-FTC-template";
    /** The serial number of the USB device inside a Control Hub. */
    public static final String EMBEDDED_SERIAL = "(embedded)";

    private RobotConfigXml() {
    }

    /** Reads a configuration file with the SDK 12.0 tag table; its name defaults to the file name without .xml. */
    public static RobotDescription parse(File file) throws ConfigException, IOException {
        return parse(file, SdkDeviceTags.SDK_12_0);
    }

    public static RobotDescription parse(File file, DeviceKinds kinds) throws ConfigException, IOException {
        InputStream in = new FileInputStream(file);
        try {
            return parse(new InputSource(in), stem(file.getName()), kinds);
        } finally {
            in.close();
        }
    }

    /** Reads configuration text; {@code fallbackName} names it when the Robot element has no name (may be null). */
    public static RobotDescription parse(String xml, String fallbackName) throws ConfigException {
        return parse(xml, fallbackName, SdkDeviceTags.SDK_12_0);
    }

    public static RobotDescription parse(String xml, String fallbackName, DeviceKinds kinds) throws ConfigException {
        try {
            return parse(new InputSource(new StringReader(xml)), fallbackName, kinds);
        } catch (IOException e) {
            throw new ConfigException("The configuration could not be read: " + e.getMessage(), e);
        }
    }

    private static String stem(String fileName) {
        return fileName.toLowerCase().endsWith(".xml") ? fileName.substring(0, fileName.length() - 4) : fileName;
    }

    private static RobotDescription parse(InputSource source, String fallbackName, DeviceKinds kinds)
            throws ConfigException, IOException {
        Element root;
        try {
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            // A configuration never has a DOCTYPE: refusing one keeps external entities out.
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            f.setXIncludeAware(false);
            f.setExpandEntityReferences(false);
            f.setNamespaceAware(false);
            DocumentBuilder b = f.newDocumentBuilder();
            b.setErrorHandler(null);
            root = b.parse(source).getDocumentElement();
        } catch (SAXException e) {
            throw new ConfigException("This file is not a robot configuration (it is not valid XML: " + e.getMessage() + ").", e);
        } catch (ParserConfigurationException e) {
            throw new ConfigException("The XML reader could not start: " + e.getMessage(), e);
        }
        if (!"Robot".equals(root.getTagName())) {
            throw new ConfigException("This file is not a robot configuration: its first element is <" + root.getTagName()
                    + ">, not <Robot>.");
        }
        return new Reader(kinds).read(root, fallbackName);
    }

    /** One parse: collects hubs, devices, and warnings. */
    private static final class Reader {
        private final DeviceKinds kinds;
        private final List<Hub> hubs = new ArrayList<Hub>();
        private final List<ConfiguredDevice> devices = new ArrayList<ConfiguredDevice>();
        private final List<String> warnings = new ArrayList<String>();

        Reader(DeviceKinds kinds) {
            this.kinds = kinds == null ? SdkDeviceTags.SDK_12_0 : kinds;
        }

        RobotDescription read(Element root, String fallbackName) {
            String type = root.getAttribute("type");
            if (!type.equals(SAVED_TYPE) && !type.equals(TEMPLATE_TYPE)) {
                warnings.add("The configuration's type is \"" + type + "\", not \"" + SAVED_TYPE
                        + "\". Kinetic reads it anyway.");
            }
            String name = root.getAttribute("name");
            if (name.isEmpty()) name = fallbackName == null ? "" : fallbackName;
            for (Element e : children(root)) {
                String tag = e.getTagName();
                if (tag.equals("LynxUsbDevice")) {
                    readUsbDevice(e);
                } else if (tag.equals("Webcam") || tag.equals("EthernetDevice")) {
                    String n = e.getAttribute("name");
                    if (n.isEmpty()) {
                        warnings.add("A <" + tag + "> has no name, so the code cannot ask for it.");
                        continue;
                    }
                    DeviceKind kind = tag.equals("Webcam") ? DeviceKind.WEBCAM : DeviceKind.ETHERNET;
                    devices.add(new ConfiguredDevice(n, tag, kind, null, intAttr(e, "port", n), -1, attrs(e), false));
                } else {
                    warnings.add("<" + tag + describeName(e) + "> is not a hub, a webcam, or a network device. The Robot "
                            + "Controller ignores it, and so does the simulator.");
                }
            }
            checkNames();
            checkPorts();
            return new RobotDescription(name, type, hubs, devices, warnings);
        }

        private void readUsbDevice(Element usb) {
            String usbName = usb.getAttribute("name");
            String serial = usb.getAttribute("serialNumber");
            boolean embedded = EMBEDDED_SERIAL.equals(serial);
            int parentAddress = intAttr(usb, "parentModuleAddress", usbName);
            for (Element m : children(usb)) {
                String tag = m.getTagName();
                if (!tag.equals("LynxModule") && !tag.equals("ServoHub")) {
                    warnings.add("<" + tag + describeName(m) + "> inside \"" + usbName + "\" is not a hub. The Robot "
                            + "Controller ignores it, and so does the simulator.");
                    continue;
                }
                String hubName = m.getAttribute("name");
                int address = intAttr(m, "port", hubName);
                boolean isParent = address == parentAddress;
                boolean builtIn = embedded && isParent && tag.equals("LynxModule");
                if (builtIn) address = Hub.CONTROL_HUB_ADDRESS;
                for (Hub h : hubs) {
                    if (h.address() == address && h.usbSerial().equals(serial)) {
                        warnings.add("\"" + hubName + "\" and \"" + h.name() + "\" both have address " + address
                                + ". Each hub on one USB connection needs its own address.");
                    }
                }
                Hub hub = new Hub(hubName, tag, address, builtIn, isParent, usbName, serial);
                hubs.add(hub);
                for (Element d : children(m)) readDevice(hub, d);
            }
        }

        private void readDevice(Hub hub, Element d) {
            String tag = d.getTagName();
            if (tag.equals("Nothing")) return; // an empty port in the SDK's own files
            String n = d.getAttribute("name");
            int port = intAttr(d, "port", n.isEmpty() ? tag : n);
            if (n.isEmpty()) {
                warnings.add("A <" + tag + "> on " + hub.name() + " port " + port + " has no name, so the code cannot "
                        + "ask for it.");
                return;
            }
            boolean hasBus = d.hasAttribute("bus");
            DeviceKind kind = kinds.kindOf(tag);
            if (kind == null) {
                kind = hasBus ? DeviceKind.I2C : DeviceKind.UNKNOWN;
                warnings.add("\"" + n + "\" has the device type " + tag + ", which the simulator does not know"
                        + (hasBus ? " (a team-written or library I2C driver). It becomes an inert I2C device"
                                  : ". It becomes an inert device")
                        + " that reads zeros.");
            }
            int bus = -1;
            if (kind == DeviceKind.I2C) bus = hasBus ? intAttr(d, "bus", n) : port; // the SDK's legacy rule
            devices.add(new ConfiguredDevice(n, tag, kind, hub, port, bus, attrs(d), false));
        }

        /** Two devices with one name: hardwareMap gives the code only one of them. */
        private void checkNames() {
            Map<String, ConfiguredDevice> seen = new HashMap<String, ConfiguredDevice>();
            Set<String> hubNames = new HashSet<String>();
            for (Hub h : hubs) {
                if (!hubNames.add(h.name())) {
                    warnings.add("Two hubs are named \"" + h.name() + "\". Rename one in the configuration.");
                }
            }
            for (ConfiguredDevice d : devices) {
                ConfiguredDevice first = seen.get(d.name());
                if (first == null) {
                    seen.put(d.name(), d);
                } else {
                    warnings.add("Two devices are named \"" + d.name() + "\" (" + first.where() + ", and " + d.where()
                            + "). The code gets only one of them; rename one in the configuration.");
                }
            }
        }

        /** Ports outside a hub's range, and two devices on one port. */
        private void checkPorts() {
            Map<String, ConfiguredDevice> used = new HashMap<String, ConfiguredDevice>();
            for (ConfiguredDevice d : devices) {
                Hub h = d.hub();
                if (h == null) continue;
                String family;
                int max;
                switch (d.kind()) {
                    case MOTOR: family = "motor port"; max = 3; break;
                    case SERVO:
                    case CR_SERVO: family = "servo port"; max = 5; break;
                    case DIGITAL: family = "digital port"; max = 7; break;
                    case ANALOG: family = "analog port"; max = 3; break;
                    case I2C: family = "I2C bus"; max = 3; break;
                    default: continue;
                }
                int p = d.kind() == DeviceKind.I2C ? d.bus() : d.port();
                if (p < 0 || p > max) {
                    warnings.add("\"" + d.name() + "\" is on " + family + " " + p + ", but a hub has " + family + "s 0 to "
                            + max + ".");
                    continue;
                }
                if (h.servoHub() && !family.equals("servo port")) {
                    warnings.add("\"" + d.name() + "\" is on " + h.name() + ", a Servo Hub, which has only servo ports.");
                    continue;
                }
                if (d.kind() == DeviceKind.I2C) continue; // several I2C devices share a bus
                String key = h.name() + "\u0000" + h.address() + "\u0000" + family + "\u0000" + p;
                ConfiguredDevice first = used.get(key);
                if (first == null) {
                    used.put(key, d);
                } else {
                    warnings.add("\"" + first.name() + "\" and \"" + d.name() + "\" are both on " + h.name() + " " + family
                            + " " + p + ".");
                }
            }
        }

        private int intAttr(Element e, String attr, String who) {
            if (!e.hasAttribute(attr)) return -1;
            String v = e.getAttribute(attr).trim();
            try {
                return Integer.parseInt(v);
            } catch (NumberFormatException x) {
                warnings.add("\"" + who + "\" has " + attr + " \"" + v + "\", which is not a whole number.");
                return -1;
            }
        }
    }

    private static String describeName(Element e) {
        String n = e.getAttribute("name");
        return n.isEmpty() ? "" : " name=\"" + n + "\"";
    }

    private static Map<String, String> attrs(Element e) {
        Map<String, String> m = new LinkedHashMap<String, String>();
        NamedNodeMap a = e.getAttributes();
        for (int i = 0; i < a.getLength(); i++) m.put(a.item(i).getNodeName(), a.item(i).getNodeValue());
        return m;
    }

    private static List<Element> children(Element e) {
        List<Element> l = new ArrayList<Element>();
        for (Node n = e.getFirstChild(); n != null; n = n.getNextSibling()) if (n instanceof Element) l.add((Element) n);
        return l;
    }
}
