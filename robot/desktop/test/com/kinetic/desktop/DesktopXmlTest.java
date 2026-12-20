package com.kinetic.desktop;

import android.util.Xml;

import com.qualcomm.robotcore.hardware.configuration.DeviceConfiguration;
import com.qualcomm.robotcore.hardware.configuration.ReadXMLFileHandler;

import org.junit.BeforeClass;
import org.junit.Test;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlSerializer;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileReader;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** The XML pull parser and serializer, and FIRST's own config reader running on them. */
public class DesktopXmlTest {
    @BeforeClass public static void scan() {
        DesktopRobot.scanClasses(); // FIRST's config reader needs the device-tag table
    }

    @Test public void parserWalksEventsAndAttributes() throws Exception {
        XmlPullParser p = DesktopXmlPullParser.of(new ByteArrayInputStream(
                "<a x=\"1\">\n  <b y=\"2\"/>text&amp;more</a>".getBytes(StandardCharsets.UTF_8)), "test");
        assertEquals(XmlPullParser.START_TAG, p.next());
        assertEquals("a", p.getName());
        assertEquals("1", p.getAttributeValue(null, "x"));
        assertEquals(1, p.getDepth());
        assertEquals(XmlPullParser.START_TAG, p.next());
        assertEquals("b", p.getName());
        assertEquals("2", p.getAttributeValue(0));
        assertEquals(XmlPullParser.END_TAG, p.next());
        assertEquals(XmlPullParser.TEXT, p.next());
        assertEquals("text&more", p.getText());
        assertEquals(XmlPullParser.END_TAG, p.next());
        assertEquals(XmlPullParser.END_DOCUMENT, p.next());
    }

    @Test public void serializerRoundTrips() throws Exception {
        XmlSerializer s = Xml.newSerializer();
        StringWriter w = new StringWriter();
        s.setOutput(w);
        s.startDocument("UTF-8", true);
        s.startTag(null, "Robot").attribute(null, "type", "FirstInspires-FTC");
        s.startTag(null, "Motor").attribute(null, "name", "a<b").endTag(null, "Motor");
        s.text("x & y");
        s.endTag(null, "Robot");
        s.endDocument();
        XmlPullParser p = DesktopXmlPullParser.of(new ByteArrayInputStream(w.toString().getBytes(StandardCharsets.UTF_8)), "round trip");
        p.next();
        assertEquals("FirstInspires-FTC", p.getAttributeValue(null, "type"));
        p.next();
        assertEquals("a<b", p.getAttributeValue(null, "name"));
    }

    @Test public void firstsConfigReaderParsesARobotFile() throws Exception {
        File config = DesktopEnv.config();
        assertTrue("set kinetic.desktop.config to robot/desktop/fixtures/config/sample-robot.xml", config != null && config.isFile());
        final List<String> names = new ArrayList<>();
        ReadXMLFileHandler reader = new ReadXMLFileHandler() {
            @Override public void onDeviceParsed(DeviceConfiguration device) {
                super.onDeviceParsed(device);
                names.add(device.getName());
            }
        };
        try (FileReader r = new FileReader(config)) {
            assertTrue(reader.parse(r).size() > 0);
        }
        for (String n : new String[] { "left_drive", "right_drive", "claw", "imu", "Webcam 1" }) {
            assertTrue(n + " not in " + names, names.contains(n));
        }
    }
}
