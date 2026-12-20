package android.util;

import com.kinetic.desktop.DesktopXmlPullParser;
import com.kinetic.desktop.DesktopXmlSerializer;

import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlSerializer;

/** Desktop stand-in for Android's {@code Xml}: the platform's XML pull parser and serializer. */
public final class Xml {
    public static final String FEATURE_RELAXED = "http://xmlpull.org/v1/doc/features.html#relaxed";

    private Xml() { }

    public static XmlPullParser newPullParser() { return new DesktopXmlPullParser(); }

    public static XmlSerializer newSerializer() { return new DesktopXmlSerializer(); }

    /** The parser itself when it already is an attribute set (the desktop parser is). */
    public static AttributeSet asAttributeSet(XmlPullParser parser) {
        if (parser instanceof AttributeSet) return (AttributeSet) parser;
        throw new IllegalArgumentException("not a desktop XML parser: " + parser);
    }
}
