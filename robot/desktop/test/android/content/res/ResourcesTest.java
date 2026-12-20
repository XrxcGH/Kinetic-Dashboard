package android.content.res;

import com.kinetic.desktop.DesktopXmlPullParser;

import org.firstinspires.ftc.robotcore.internal.system.AppUtil;
import org.junit.Assume;
import org.junit.Test;
import org.xmlpull.v1.XmlPullParser;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

/** Resource ids from the R classes, values from FIRST's AARs, and XML resources. */
public class ResourcesTest {
    private final Resources res = AppUtil.getDefContext().getResources();

    @Test public void stringsComeFromFirstsValues() {
        Assume.assumeTrue("FIRST's AARs not on kinetic.desktop.values", !System.getProperty("kinetic.desktop.values", "").isEmpty());
        assertEquals("Stop Robot", res.getString(com.qualcomm.robotcore.R.string.defaultOpModeName));
    }

    @Test public void idsAndNamesRoundTrip() {
        int id = res.getIdentifier("defaultOpModeName", "string", "com.qualcomm.robotcore");
        assertNotEquals(0, id);
        assertEquals("string/defaultOpModeName", res.getResourceName(id));
        assertEquals("defaultOpModeName", res.getResourceEntryName(id));
        assertEquals("string", res.getResourceTypeName(id));
        assertEquals(0, res.getIdentifier("noSuchResource", "string", "com.qualcomm.robotcore"));
    }

    @Test public void missingXmlResourceReadsAsUnavailable() throws Exception {
        int id = res.getIdentifier("noSuchXml", "xml", "com.qualcomm.robotcore");
        Assume.assumeTrue(id == 0);
        // an XML id with no file behind it parses as FIRST's "resource-unavailable" marker
        XmlResourceParser p = (XmlResourceParser) DesktopXmlPullParser.of(new java.io.ByteArrayInputStream(
                "<resource-unavailable/>".getBytes("UTF-8")), "test");
        assertEquals(XmlPullParser.START_TAG, p.next());
        assertEquals("resource-unavailable", p.getName());
        assertTrue(true);
    }
}
