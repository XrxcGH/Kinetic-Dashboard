package com.kinetic.desktop;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;

/**
 * Android resource values (strings, string arrays, colors, integers, booleans, and dimensions) read from the library
 * AARs, {@code res} folders, or {@code values.xml} files named by {@link DesktopEnv#VALUES}. On a robot these come from the APK's compiled
 * resources; on the desktop the same library files supply them, so SDK messages such as the default OpMode's
 * "Stop Robot" read the same. Keys are {@code "type/name"}; the first source that defines a name wins.
 */
public final class DesktopValues {
    private static final Object LOCK = new Object();
    private static Map<String, Object> values;

    private DesktopValues() { }

    /** The value for {@code type/name}: a String, String[], Integer (colors and integers), Boolean, or Float. */
    public static Object get(String type, String name) {
        return all().get(type + "/" + name);
    }

    /**
     * Opens an XML resource ({@code res/xml/<name>.xml}) from the first AAR or {@code res} folder that has it, or
     * returns null. The caller closes the stream.
     */
    public static InputStream openXml(String name) {
        for (File f : DesktopEnv.valuesEntries()) {
            try {
                if (f.getName().endsWith(".aar") || f.getName().endsWith(".zip")) {
                    ZipFile z = new ZipFile(f);
                    ZipEntry e = z.getEntry("res/xml/" + name + ".xml");
                    if (e == null) { z.close(); continue; }
                    byte[] bytes;
                    try (InputStream in = z.getInputStream(e)) { bytes = readAll(in); } finally { z.close(); }
                    return new java.io.ByteArrayInputStream(bytes);
                } else if (f.isDirectory()) {
                    File x = new File(new File(f, "xml"), name + ".xml");
                    if (x.isFile()) return new FileInputStream(x);
                }
            } catch (java.io.IOException e) {
                android.util.Log.w("DesktopValues", "could not read xml/" + name + " from " + f + ": " + e);
            }
        }
        return null;
    }

    private static byte[] readAll(InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return b.toByteArray();
    }

    /** Forgets loaded values so the next read uses the current {@link DesktopEnv#VALUES} (tests). */
    public static void reset() {
        synchronized (LOCK) { values = null; }
    }

    private static Map<String, Object> all() {
        synchronized (LOCK) {
            if (values == null) {
                Map<String, Object> m = new HashMap<>();
                for (File f : DesktopEnv.valuesEntries()) load(f, m);
                values = Collections.unmodifiableMap(m);
            }
            return values;
        }
    }

    private static void load(File f, Map<String, Object> into) {
        try {
            if (f.getName().endsWith(".aar") || f.getName().endsWith(".zip")) {
                try (ZipFile z = new ZipFile(f)) {
                    ZipEntry e = z.getEntry("res/values/values.xml");
                    if (e != null) try (InputStream in = z.getInputStream(e)) { parse(in, into); }
                }
            } else if (f.isDirectory()) {
                File[] xs = new File(f, "values").listFiles((d, n) -> n.endsWith(".xml"));
                if (xs != null) {
                    java.util.Arrays.sort(xs);
                    for (File x : xs) try (InputStream in = new FileInputStream(x)) { parse(in, into); }
                }
            } else if (f.isFile()) {
                try (InputStream in = new FileInputStream(f)) { parse(in, into); }
            }
        } catch (Exception e) {
            android.util.Log.w("DesktopValues", "could not read resource values from " + f + ": " + e);
        }
    }

    static void parse(InputStream in, Map<String, Object> into) throws Exception {
        DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
        dbf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        dbf.setExpandEntityReferences(false);
        DocumentBuilder db = dbf.newDocumentBuilder();
        Document doc = db.parse(in);
        NodeList items = doc.getDocumentElement().getChildNodes();
        for (int i = 0; i < items.getLength(); i++) {
            Node n = items.item(i);
            if (!(n instanceof Element)) continue;
            Element e = (Element) n;
            String tag = e.getTagName();
            String name = e.getAttribute("name");
            if (name.isEmpty()) continue;
            String type = "item".equals(tag) ? e.getAttribute("type") : tag;
            Object v = value(type, e);
            if (v == null) continue;
            String key = ("string-array".equals(type) || "array".equals(type) ? "array" : type) + "/" + name;
            if (!into.containsKey(key)) into.put(key, v);
        }
    }

    private static Object value(String type, Element e) {
        String text = e.getTextContent() == null ? "" : e.getTextContent().trim();
        switch (type) {
            case "string": return unescape(text);
            case "string-array":
            case "array": {
                List<String> l = new ArrayList<>();
                NodeList kids = e.getElementsByTagName("item");
                for (int i = 0; i < kids.getLength(); i++) l.add(unescape(kids.item(i).getTextContent().trim()));
                return l.toArray(new String[0]);
            }
            case "color": return parseColor(text);
            case "integer": try { return Integer.decode(text); } catch (NumberFormatException x) { return null; }
            case "bool": return Boolean.valueOf(text);
            case "dimen": return parseDimension(text);
            default: return null;
        }
    }

    /** Android string escapes: surrounding quotes, backslash escapes, and the \\u form. */
    static String unescape(String s) {
        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) s = s.substring(1, s.length() - 1);
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '\\' || i + 1 >= s.length()) { b.append(c); continue; }
            char n = s.charAt(++i);
            switch (n) {
                case 'n': b.append('\n'); break;
                case 't': b.append('\t'); break;
                case 'u':
                    if (i + 4 < s.length()) {
                        b.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16));
                        i += 4;
                    }
                    break;
                default: b.append(n);
            }
        }
        return b.toString();
    }

    private static Integer parseColor(String s) {
        if (!s.startsWith("#")) return null;
        if (s.length() == 4 || s.length() == 5) { // #RGB and #ARGB, which resources allow
            StringBuilder b = new StringBuilder("#");
            for (int i = 1; i < s.length(); i++) b.append(s.charAt(i)).append(s.charAt(i));
            s = b.toString();
        }
        try {
            return android.graphics.Color.parseColor(s);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** A dimension in pixels at density 1 (dp, sp, and px read the same). */
    private static Float parseDimension(String s) {
        String n = s.replaceAll("[a-zA-Z]+$", "");
        try { return Float.parseFloat(n); } catch (NumberFormatException e) { return null; }
    }
}
