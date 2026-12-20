package com.kinetic.desktop;

import org.xmlpull.v1.XmlSerializer;

import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * A small XML writer for the desktop, where Android's built-in serializer is absent. It writes what FIRST's
 * configuration writer asks for (declaration, tags, attributes, text, and whitespace) with standard escaping.
 * Namespaces are written as given and not managed.
 */
public class DesktopXmlSerializer implements XmlSerializer {
    private Writer out;
    private final Deque<String> open = new ArrayDeque<>();
    private boolean startTagOpen;

    @Override public void setFeature(String name, boolean state) { }

    @Override public boolean getFeature(String name) { return false; }

    @Override public void setProperty(String name, Object value) { }

    @Override public Object getProperty(String name) { return null; }

    @Override public void setOutput(OutputStream os, String encoding) {
        Charset cs = encoding == null ? StandardCharsets.UTF_8 : Charset.forName(encoding);
        out = new OutputStreamWriter(os, cs);
    }

    @Override public void setOutput(Writer writer) { out = writer; }

    private Writer w() throws IOException {
        if (out == null) throw new IOException("no output set");
        return out;
    }

    private void closeStartTag() throws IOException {
        if (startTagOpen) {
            w().write('>');
            startTagOpen = false;
        }
    }

    @Override public void startDocument(String encoding, Boolean standalone) throws IOException {
        w().write("<?xml version='1.0' encoding='" + (encoding == null ? "UTF-8" : encoding) + "'"
                + (standalone == null ? "" : " standalone='" + (standalone ? "yes" : "no") + "'") + " ?>");
    }

    @Override public void endDocument() throws IOException {
        while (!open.isEmpty()) endTag(null, open.peek());
        flush();
    }

    @Override public void setPrefix(String prefix, String namespace) { }

    @Override public String getPrefix(String namespace, boolean generatePrefix) { return null; }

    @Override public int getDepth() { return open.size(); }

    @Override public String getNamespace() { return null; }

    @Override public String getName() { return open.peek(); }

    @Override public XmlSerializer startTag(String namespace, String name) throws IOException {
        closeStartTag();
        w().write('<');
        w().write(name);
        open.push(name);
        startTagOpen = true;
        return this;
    }

    @Override public XmlSerializer attribute(String namespace, String name, String value) throws IOException {
        if (!startTagOpen) throw new IllegalStateException("attribute outside a start tag: " + name);
        w().write(' ');
        w().write(name);
        w().write("=\"");
        w().write(escape(value, true));
        w().write('"');
        return this;
    }

    @Override public XmlSerializer endTag(String namespace, String name) throws IOException {
        String top = open.pop();
        if (name != null && !name.equals(top)) throw new IllegalStateException("</" + name + "> does not close <" + top + ">");
        if (startTagOpen) {
            w().write(" />");
            startTagOpen = false;
        } else {
            w().write("</" + top + ">");
        }
        return this;
    }

    @Override public XmlSerializer text(String text) throws IOException {
        closeStartTag();
        w().write(escape(text, false));
        return this;
    }

    @Override public XmlSerializer text(char[] buf, int start, int len) throws IOException {
        return text(new String(buf, start, len));
    }

    @Override public void cdsect(String text) throws IOException {
        closeStartTag();
        w().write("<![CDATA[" + text + "]]>");
    }

    @Override public void entityRef(String text) throws IOException {
        closeStartTag();
        w().write("&" + text + ";");
    }

    @Override public void processingInstruction(String text) throws IOException {
        closeStartTag();
        w().write("<?" + text + "?>");
    }

    @Override public void comment(String text) throws IOException {
        closeStartTag();
        w().write("<!--" + text + "-->");
    }

    @Override public void docdecl(String text) throws IOException {
        w().write("<!DOCTYPE" + text + ">");
    }

    @Override public void ignorableWhitespace(String text) throws IOException {
        closeStartTag();
        w().write(text);
    }

    @Override public void flush() throws IOException {
        closeStartTag();
        if (out != null) out.flush();
    }

    private static String escape(String s, boolean attr) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '&': b.append("&amp;"); break;
                case '<': b.append("&lt;"); break;
                case '>': b.append("&gt;"); break;
                case '"': if (attr) b.append("&quot;"); else b.append(c); break;
                case '\n': if (attr) b.append("&#10;"); else b.append(c); break;
                default: b.append(c);
            }
        }
        return b.toString();
    }
}
