package org.xmlpull.v1;

import com.kinetic.desktop.DesktopXmlPullParser;
import com.kinetic.desktop.DesktopXmlSerializer;

/** Desktop stand-in for the XmlPull factory that Android provides: it makes the desktop parser and serializer. */
public class XmlPullParserFactory {
    protected boolean namespaceAware;
    protected boolean validating;

    protected XmlPullParserFactory() { }

    public static XmlPullParserFactory newInstance() { return new XmlPullParserFactory(); }

    public static XmlPullParserFactory newInstance(String classNames, Class context) { return new XmlPullParserFactory(); }

    public void setFeature(String name, boolean state) throws XmlPullParserException { }

    public boolean getFeature(String name) { return false; }

    public void setNamespaceAware(boolean awareness) { namespaceAware = awareness; }

    public boolean isNamespaceAware() { return namespaceAware; }

    public void setValidating(boolean validating) { this.validating = validating; }

    public boolean isValidating() { return validating; }

    public XmlPullParser newPullParser() throws XmlPullParserException { return new DesktopXmlPullParser(); }

    public XmlSerializer newSerializer() throws XmlPullParserException { return new DesktopXmlSerializer(); }
}
