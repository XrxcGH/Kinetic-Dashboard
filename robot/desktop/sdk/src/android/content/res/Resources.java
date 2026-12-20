package android.content.res;

import com.kinetic.desktop.DesktopEnv;
import com.kinetic.desktop.DesktopValues;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.HashMap;
import java.util.Map;

/**
 * Desktop stand-in for Android's {@code Resources}. Ids come from the app's generated R classes (the normal debug
 * build's R.jar is on the class path). Values come from {@link DesktopValues} (the library AARs the host names);
 * a value no source defines reads as its resource name for strings ({@code "string/lynx_usb_device_name"}), opaque
 * black for colors, and zero or false for numbers.
 */
public class Resources {
    /** The app's own R class holds every library's ids in a non-namespaced build. */
    private static final String[] R_PACKAGES = {
        DesktopEnv.PACKAGE_NAME, "com.qualcomm.ftccommon", "com.qualcomm.robotcore", "com.qualcomm.hardware",
    };
    private static final Object LOCK = new Object();
    private static Map<Integer, String> names;

    public static class NotFoundException extends RuntimeException {
        public NotFoundException() { }

        public NotFoundException(String name) { super(name); }
    }

    public String getString(int id) {
        Object v = value(id);
        return v instanceof String ? (String) v : getResourceName(id);
    }

    public String getString(int id, Object... formatArgs) {
        String s = getString(id);
        try { return String.format(s, formatArgs); } catch (RuntimeException e) { return s; }
    }

    public CharSequence getText(int id) { return getString(id); }

    public String[] getStringArray(int id) {
        Object v = value(id);
        return v instanceof String[] ? ((String[]) v).clone() : new String[0];
    }

    public int getColor(int id) {
        Object v = value(id);
        return v instanceof Integer ? (Integer) v : 0xFF000000;
    }

    public int getColor(int id, Object theme) { return getColor(id); }

    public float getDimension(int id) {
        Object v = value(id);
        return v instanceof Float ? (Float) v : 0f;
    }

    public int getDimensionPixelSize(int id) {
        float f = getDimension(id);
        return f == 0f ? 0 : Math.max(1, Math.round(f));
    }

    public int getInteger(int id) {
        Object v = value(id);
        return v instanceof Integer ? (Integer) v : 0;
    }

    public boolean getBoolean(int id) {
        Object v = value(id);
        return v instanceof Boolean && (Boolean) v;
    }

    /**
     * A parser over the XML resource with this id, from the resource sources the host named. An id that is in the R
     * classes but whose file no source has reads as an empty {@code <resource-unavailable/>} document, so scans that
     * look at every XML resource (FIRST's robot configuration filter) skip it as on a robot they skip non-configs.
     */
    public XmlResourceParser getXml(int id) throws NotFoundException {
        String n = getResourceName(id);
        if (!n.startsWith("xml/")) throw new NotFoundException("not an XML resource: " + n);
        java.io.InputStream in = DesktopValues.openXml(n.substring(4));
        if (in == null) {
            in = new java.io.ByteArrayInputStream("<resource-unavailable/>".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        try {
            return com.kinetic.desktop.DesktopXmlPullParser.of(in, n);
        } catch (org.xmlpull.v1.XmlPullParserException e) {
            throw new NotFoundException(n + ": " + e.getMessage());
        } finally {
            try { in.close(); } catch (java.io.IOException ignored) { }
        }
    }

    /** The entry name of a resource id ("defaultOpModeName" for R.string.defaultOpModeName). */
    public String getResourceEntryName(int id) throws NotFoundException {
        String n = getResourceName(id);
        int slash = n.indexOf('/');
        if (slash < 0) throw new NotFoundException(n);
        return n.substring(slash + 1);
    }

    public String getResourceTypeName(int id) throws NotFoundException {
        String n = getResourceName(id);
        int slash = n.indexOf('/');
        if (slash < 0) throw new NotFoundException(n);
        return n.substring(0, slash);
    }

    private Object value(int id) {
        String n = getResourceName(id);
        int slash = n.indexOf('/');
        return slash < 0 ? null : DesktopValues.get(n.substring(0, slash), n.substring(slash + 1));
    }

    /** Looks the id up in the app's R classes; 0 when absent, as on Android. */
    public int getIdentifier(String name, String defType, String defPackage) {
        String type = defType;
        String n = name;
        int slash = name.indexOf('/');
        if (slash >= 0) { type = name.substring(0, slash).replaceFirst("^.*:", ""); n = name.substring(slash + 1); }
        if (type == null) return 0;
        for (String p : R_PACKAGES) {
            try {
                Field f = Class.forName(p + ".R$" + type, false, Resources.class.getClassLoader()).getField(n);
                return f.getInt(null);
            } catch (ReflectiveOperationException | LinkageError e) {
                // not in this package's R
            }
        }
        return 0;
    }

    /** "type/name" for an id from the app's R classes, or the id in hex when it is not one. */
    public String getResourceName(int id) {
        synchronized (LOCK) {
            if (names == null) names = loadNames();
        }
        String n = names.get(id);
        return n != null ? n : "0x" + Integer.toHexString(id);
    }

    private static Map<Integer, String> loadNames() {
        Map<Integer, String> m = new HashMap<>();
        try {
            Class<?> r = Class.forName(DesktopEnv.PACKAGE_NAME + ".R", false, Resources.class.getClassLoader());
            for (Class<?> t : r.getClasses()) {
                for (Field f : t.getFields()) {
                    if (f.getType() == int.class && Modifier.isStatic(f.getModifiers())) {
                        m.putIfAbsent(f.getInt(null), t.getSimpleName() + "/" + f.getName());
                    }
                }
            }
        } catch (ReflectiveOperationException | LinkageError e) {
            // no R classes on the class path: names read as hex ids
        }
        return m;
    }
}
