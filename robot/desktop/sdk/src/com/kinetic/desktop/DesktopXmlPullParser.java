package com.kinetic.desktop;

import android.content.res.XmlResourceParser;

import org.w3c.dom.Attr;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NamedNodeMap;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserException;

import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.util.ArrayList;
import java.util.List;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;

/**
 * An XML pull parser for the desktop, where Android's built-in one is absent. It reads the whole document (robot
 * configurations and resource files are small) and then replays it as pull events, so FIRST's own configuration
 * reader and writer run unchanged. Text that is only whitespace is skipped by {@link #next()}, as kXML does when
 * a caller asks only for tags; comments and processing instructions are not reported.
 */
public class DesktopXmlPullParser implements XmlResourceParser {
    private static final class Event {
        final int type;
        final String name;
        final String text;
        final int depth;
        final String[] attrNames;
        final String[] attrValues;
        final boolean empty;

        Event(int type, String name, String text, int depth, String[] attrNames, String[] attrValues, boolean empty) {
            this.type = type;
            this.name = name;
            this.text = text;
            this.depth = depth;
            this.attrNames = attrNames;
            this.attrValues = attrValues;
            this.empty = empty;
        }
    }

    private static final String[] NONE = new String[0];

    private final List<Event> events = new ArrayList<>();
    private int index = -1;
    private String encoding;
    private String source = "";

    public DesktopXmlPullParser() { }

    /** A parser already positioned at the start of the given document. */
    public static DesktopXmlPullParser of(InputStream in, String sourceName) throws XmlPullParserException {
        DesktopXmlPullParser p = new DesktopXmlPullParser();
        p.source = sourceName == null ? "" : sourceName;
        p.setInput(in, null);
        return p;
    }

    @Override public void setFeature(String name, boolean state) { }

    @Override public boolean getFeature(String name) { return false; }

    @Override public void setProperty(String name, Object value) throws XmlPullParserException {
        throw new XmlPullParserException("unsupported property " + name);
    }

    @Override public Object getProperty(String name) { return null; }

    @Override public void setInput(Reader in) throws XmlPullParserException {
        load(new InputSource(in));
    }

    @Override public void setInput(InputStream inputStream, String inputEncoding) throws XmlPullParserException {
        InputSource s = new InputSource(inputStream);
        if (inputEncoding != null) s.setEncoding(inputEncoding);
        encoding = inputEncoding;
        load(s);
    }

    private void load(InputSource in) throws XmlPullParserException {
        events.clear();
        index = 0;
        try {
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            f.setExpandEntityReferences(false);
            Document doc = f.newDocumentBuilder().parse(in);
            events.add(new Event(START_DOCUMENT, null, null, 0, NONE, NONE, false));
            walk(doc.getDocumentElement(), 1);
            events.add(new Event(END_DOCUMENT, null, null, 0, NONE, NONE, false));
        } catch (Exception e) {
            events.clear();
            throw new XmlPullParserException("could not read XML " + source + ": " + e.getMessage(), this, e);
        }
    }

    private void walk(Element e, int depth) {
        NamedNodeMap attrs = e.getAttributes();
        String[] names = new String[attrs.getLength()];
        String[] values = new String[attrs.getLength()];
        for (int i = 0; i < names.length; i++) {
            Attr a = (Attr) attrs.item(i);
            names[i] = a.getName();
            values[i] = a.getValue();
        }
        NodeList kids = e.getChildNodes();
        events.add(new Event(START_TAG, e.getTagName(), null, depth, names, values, kids.getLength() == 0));
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < kids.getLength(); i++) {
            Node k = kids.item(i);
            if (k.getNodeType() == Node.TEXT_NODE || k.getNodeType() == Node.CDATA_SECTION_NODE) {
                text.append(k.getNodeValue());
                continue;
            }
            flushText(text, depth);
            if (k instanceof Element) walk((Element) k, depth + 1);
        }
        flushText(text, depth);
        events.add(new Event(END_TAG, e.getTagName(), null, depth, NONE, NONE, false));
    }

    private void flushText(StringBuilder text, int depth) {
        if (text.length() == 0) return;
        events.add(new Event(TEXT, null, text.toString(), depth, NONE, NONE, false));
        text.setLength(0);
    }

    private Event cur() {
        return index >= 0 && index < events.size() ? events.get(index) : null;
    }

    @Override public String getInputEncoding() { return encoding; }

    @Override public void defineEntityReplacementText(String entityName, String replacementText) { }

    @Override public int getNamespaceCount(int depth) { return 0; }

    @Override public String getNamespacePrefix(int pos) { return null; }

    @Override public String getNamespaceUri(int pos) { return null; }

    @Override public String getNamespace(String prefix) { return null; }

    @Override public int getDepth() {
        Event e = cur();
        return e == null ? 0 : e.depth;
    }

    @Override public String getPositionDescription() {
        Event e = cur();
        String what = e == null ? "unset" : TYPES[e.type] + (e.name != null ? " <" + e.name + ">" : "");
        return what + (source.isEmpty() ? "" : " in " + source) + " (event " + index + ")";
    }

    @Override public int getLineNumber() { return -1; }

    @Override public int getColumnNumber() { return -1; }

    @Override public boolean isWhitespace() throws XmlPullParserException {
        Event e = cur();
        if (e == null || e.type != TEXT) throw new XmlPullParserException("not text", this, null);
        return e.text.trim().isEmpty();
    }

    @Override public String getText() {
        Event e = cur();
        return e != null && e.type == TEXT ? e.text : null;
    }

    @Override public char[] getTextCharacters(int[] holderForStartAndLength) {
        String t = getText();
        if (t == null) {
            holderForStartAndLength[0] = -1;
            holderForStartAndLength[1] = -1;
            return null;
        }
        holderForStartAndLength[0] = 0;
        holderForStartAndLength[1] = t.length();
        return t.toCharArray();
    }

    @Override public String getNamespace() { return NO_NAMESPACE; }

    @Override public String getName() {
        Event e = cur();
        return e == null ? null : e.name;
    }

    @Override public String getPrefix() { return null; }

    @Override public boolean isEmptyElementTag() throws XmlPullParserException {
        Event e = cur();
        if (e == null || e.type != START_TAG) throw new XmlPullParserException("not a start tag", this, null);
        return e.empty;
    }

    @Override public int getAttributeCount() {
        Event e = cur();
        return e != null && e.type == START_TAG ? e.attrNames.length : -1;
    }

    @Override public String getAttributeNamespace(int index) { return NO_NAMESPACE; }

    @Override public String getAttributeName(int i) { return attrs(i) ? cur().attrNames[i] : null; }

    @Override public String getAttributePrefix(int index) { return null; }

    @Override public String getAttributeType(int index) { return "CDATA"; }

    @Override public boolean isAttributeDefault(int index) { return false; }

    @Override public String getAttributeValue(int i) { return attrs(i) ? cur().attrValues[i] : null; }

    @Override public String getAttributeValue(String namespace, String name) {
        Event e = cur();
        if (e == null || e.type != START_TAG) return null;
        for (int i = 0; i < e.attrNames.length; i++) {
            String n = e.attrNames[i];
            if (n.equals(name) || (namespace != null && !namespace.isEmpty() && n.endsWith(":" + name))) return e.attrValues[i];
        }
        return null;
    }

    private boolean attrs(int i) {
        Event e = cur();
        return e != null && e.type == START_TAG && i >= 0 && i < e.attrNames.length;
    }

    @Override public int getEventType() throws XmlPullParserException {
        Event e = cur();
        if (e == null) throw new XmlPullParserException("no input", this, null);
        return e.type;
    }

    /** The next tag, text that is not only whitespace, or the end of the document. */
    @Override public int next() throws XmlPullParserException, IOException {
        int t;
        do {
            t = nextToken();
        } while (t == TEXT && getText().trim().isEmpty());
        return t;
    }

    @Override public int nextToken() throws XmlPullParserException, IOException {
        if (events.isEmpty()) throw new XmlPullParserException("no input", this, null);
        if (index < events.size() - 1) index++;
        return cur().type;
    }

    @Override public void require(int type, String namespace, String name) throws XmlPullParserException {
        Event e = cur();
        if (e == null || e.type != type || (name != null && !name.equals(e.name))) {
            throw new XmlPullParserException("expected " + TYPES[type] + (name == null ? "" : " " + name)
                    + " but found " + getPositionDescription(), this, null);
        }
    }

    @Override public String nextText() throws XmlPullParserException, IOException {
        require(START_TAG, null, null);
        int t = nextToken();
        String text = "";
        if (t == TEXT) {
            text = getText();
            t = nextToken();
        }
        if (t != END_TAG) throw new XmlPullParserException("expected end tag after text", this, null);
        return text;
    }

    @Override public int nextTag() throws XmlPullParserException, IOException {
        int t = next();
        if (t != START_TAG && t != END_TAG) throw new XmlPullParserException("expected a tag", this, null);
        return t;
    }

    // AttributeSet

    @Override public int getAttributeNameResource(int index) { return 0; }

    @Override public boolean getAttributeBooleanValue(int index, boolean defaultValue) {
        String v = getAttributeValue(index);
        return v == null ? defaultValue : Boolean.parseBoolean(v);
    }

    @Override public boolean getAttributeBooleanValue(String namespace, String attribute, boolean defaultValue) {
        String v = getAttributeValue(namespace, attribute);
        return v == null ? defaultValue : Boolean.parseBoolean(v);
    }

    @Override public int getAttributeIntValue(String namespace, String attribute, int defaultValue) {
        String v = getAttributeValue(namespace, attribute);
        try { return v == null ? defaultValue : Integer.decode(v); } catch (NumberFormatException e) { return defaultValue; }
    }

    @Override public float getAttributeFloatValue(String namespace, String attribute, float defaultValue) {
        String v = getAttributeValue(namespace, attribute);
        try { return v == null ? defaultValue : Float.parseFloat(v); } catch (NumberFormatException e) { return defaultValue; }
    }

    @Override public String getIdAttribute() { return getAttributeValue(null, "id"); }

    @Override public String getClassAttribute() { return getAttributeValue(null, "class"); }

    @Override public void close() { events.clear(); index = -1; }
}
