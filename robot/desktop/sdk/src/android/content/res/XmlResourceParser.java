package android.content.res;

import android.util.AttributeSet;

import org.xmlpull.v1.XmlPullParser;

/** Desktop stand-in for Android's {@code XmlResourceParser}: a pull parser over an XML resource. */
public interface XmlResourceParser extends XmlPullParser, AttributeSet, AutoCloseable {
    @Override String getAttributeNamespace(int index);

    @Override void close();
}
