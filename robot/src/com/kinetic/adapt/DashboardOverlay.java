// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.KineticRoles;
import com.kinetic.adapt.DashboardAdapter.PacketAccess;
import com.kinetic.adapt.DashboardAdapter.PacketState;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

/** Converts the field drawing of an FTC Dashboard packet into {@code Field/<group>/Overlay}. */
final class DashboardOverlay {
    private DashboardOverlay() {
    }

    /** The field drawing is converted at most this often per prefix (FTC Dashboard's own batching). */
    static final long OVERLAY_PERIOD_NS = 100000000L;
    /** At most this many operations per drawing; the rest are skipped and logged once. */
    static final int OVERLAY_MAX_OPS = 2000;
    /** A fixed clock for the drawing's rate limit (a test seam); {@code Long.MIN_VALUE} = {@code System.nanoTime()}. */
    static volatile long overlayTestNowNs = Long.MIN_VALUE;
    /** Counter seams (tests only read them): non-empty drawings converted, and drawing values published. */
    static volatile int overlayConversions, overlayPublishes;

    private static long overlayNowNs() {
        long t = overlayTestNowNs;
        return t != Long.MIN_VALUE ? t : System.nanoTime();
    }

    /** The operation names and fields FTC Dashboard sends to its page, with prebuilt JSON keys. */
    private static final class DashOps {
        private DashOps() {
        }

        /** The JSON names; an operation's type below is its index here. */
        static final String[] TYPES = {"circle", "polygon", "polyline", "stroke", "fill", "strokeWidth", "alpha",
                "translate", "rotation", "scale", "text", "image", "grid", "spline"};
        static final int ALPHA = 6, IMAGE = 11, GRID = 12;
        static final String[][] FIELDS = {
                {"x", "y", "radius", "stroke"},
                {"xPoints", "yPoints", "stroke"},
                {"xPoints", "yPoints"},
                {"color"},
                {"color"},
                {"width"},
                {"alpha"},
                {"x", "y"},
                {"rotation"},
                {"scaleX", "scaleY"},
                {"text", "x", "y", "font", "theta", "stroke", "usePageFrame"},
                {"path", "x", "y", "width", "height", "theta", "pivotX", "pivotY", "usePageFrame"},
                {"x", "y", "width", "height", "numTicksX", "numTicksY", "theta", "pivotX", "pivotY", "usePageFrame"},
                {"ax", "bx", "cx", "dx", "ex", "fx", "ay", "by", "cy", "dy", "ey", "fy"}};
        /** Field kinds: a number, a boolean, text, or a list of numbers. */
        static final int NUM = 0, BOOL = 1, STR = 2, ARR = 3;
        static final int[][] KINDS = new int[TYPES.length][];
        /** {@code {"type":"circle"} per type and {@code ,"x":} per field. */
        static final String[] HEADS = new String[TYPES.length];
        static final String[][] KEYS = new String[TYPES.length][];

        static {
            for (int t = 0; t < TYPES.length; t++) {
                HEADS[t] = "{\"type\":\"" + TYPES[t] + "\"";
                String[] f = FIELDS[t];
                KINDS[t] = new int[f.length];
                KEYS[t] = new String[f.length];
                for (int j = 0; j < f.length; j++) {
                    KEYS[t][j] = ",\"" + f[j] + "\":";
                    String n = f[j];
                    KINDS[t][j] = n.equals("stroke") || n.equals("usePageFrame") ? BOOL
                            : n.equals("color") || n.equals("text") || n.equals("font") || n.equals("path") ? STR
                            : n.equals("xPoints") || n.equals("yPoints") ? ARR : NUM;
                }
            }
        }

        /** The type whose JSON name is {@code s} exactly, or -1. */
        static int exact(String s) {
            for (int t = 0; t < TYPES.length; t++) {
                if (TYPES[t].equals(s)) return t;
            }
            return -1;
        }

        /** The type whose JSON name matches {@code s} with underscores removed and case ignored, or -1. */
        static int loose(String s) {
            String n = s.replace("_", "");
            for (int t = 0; t < TYPES.length; t++) {
                if (TYPES[t].equalsIgnoreCase(n)) return t;
            }
            return -1;
        }
    }

    /** One operation-type enum: each constant's type by ordinal (-1 = unknown), with its prebuilt log note. */
    private static final class DashEnum {
        final int[] type;
        final String[] noteKey, noteMsg;

        DashEnum(Class<?> ec) {
            Object[] all = ec.getEnumConstants();
            int n = all == null ? 0 : all.length;
            type = new int[n];
            noteKey = new String[n];
            noteMsg = new String[n];
            for (int i = 0; i < n; i++) {
                Enum<?> c = (Enum<?>) all[i];
                type[i] = dashEnumType(ec, c);
                if (type[i] < 0) {
                    noteKey[i] = "dash-type:" + ec.getName() + "." + c.name();
                    noteMsg[i] = "Kinetic.ftcDashboardPacket: field overlay operations of type " + c.name()
                            + " are not supported; they are skipped";
                }
            }
        }
    }

    /**
     * The type of one enum constant: the {@code value} of an annotation named {@code SerializedName} on the constant's
     * field when there is one (Gson's, as FTC Dashboard uses), else the constant's name with underscores removed and
     * case ignored.
     */
    private static int dashEnumType(Class<?> ec, Enum<?> c) {
        try {
            Field f = null;
            try {
                f = ec.getDeclaredField(c.name());
            } catch (Throwable ignored) {
            }
            if (f != null) {
                for (java.lang.annotation.Annotation an : f.getAnnotations()) {
                    Class<?> at = an.annotationType();
                    if (!at.getSimpleName().equals("SerializedName")) continue;
                    Method v = at.getMethod("value");
                    try {
                        v.setAccessible(true);
                    } catch (Throwable ignored) {
                    }
                    Object s = v.invoke(an);
                    if (s instanceof String) return DashOps.exact((String) s);
                }
            }
        } catch (Throwable ignored) {
        }
        return DashOps.loose(c.name());
    }

    /** One operation class: its {@code type} field and, per type, its fields in {@link DashOps#FIELDS} order. */
    private static final class DashOpClass {
        final Class<?> c;
        final Field type;
        final Field[][] fields = new Field[DashOps.TYPES.length][];
        final String noTypeKey, noTypeMsg;

        DashOpClass(Class<?> c) {
            this.c = c;
            type = Reflect.field(c, "type");
            noTypeKey = "dash-op:" + c.getName();
            noTypeMsg = "Kinetic.ftcDashboardPacket: part of the field overlay is not converted: operations of class "
                    + c.getSimpleName() + " have no type field";
        }

        /** The fields for type {@code t}, looked up once (a missing one is logged once and sent as its default). */
        Field[] fields(int t) {
            Field[] f = fields[t];
            if (f == null) {
                String[] names = DashOps.FIELDS[t];
                f = new Field[names.length];
                StringBuilder missing = null;
                for (int j = 0; j < names.length; j++) {
                    f[j] = Reflect.field(c, names[j]);
                    if (f[j] == null) {
                        missing = missing == null ? new StringBuilder() : missing.append(", ");
                        missing.append(names[j]);
                    }
                }
                if (missing != null) {
                    Reflect.note("dash-fields:" + c.getName() + "." + t, "Kinetic.ftcDashboardPacket: field overlay "
                            + "operations of class " + c.getName() + " are missing " + missing + "; 0, false, empty "
                            + "text, or an empty list is sent instead");
                }
                fields[t] = f;
            }
            return f;
        }
    }

    private static final ConcurrentHashMap<Class<?>, DashEnum> DASH_ENUMS = new ConcurrentHashMap<Class<?>, DashEnum>();
    private static final ConcurrentHashMap<Class<?>, DashOpClass> DASH_OPS = new ConcurrentHashMap<Class<?>, DashOpClass>();
    /** Canvas class to its {@code ops} field (one element, null when the class has no list named {@code ops}). */
    private static final ConcurrentHashMap<Class<?>, Field[]> DASH_CANVASES = new ConcurrentHashMap<Class<?>, Field[]>();

    private static final String DASH_IMAGE_KEY = "dash-image";
    private static final String DASH_IMAGE_MSG = "Kinetic.ftcDashboardPacket: field overlay images are skipped; they "
            + "point at files FTC Dashboard hosts";

    /** A canvas's private {@code ops} list, or null. */
    private static List<?> dashCanvasOps(Object canvas, String key) {
        if (canvas == null) return null;
        Class<?> cc = canvas.getClass();
        Field[] h = DASH_CANVASES.get(cc);
        if (h == null) {
            Field f = Reflect.field(cc, "ops");
            h = new Field[]{f != null && List.class.isAssignableFrom(f.getType()) ? f : null};
            DASH_CANVASES.putIfAbsent(cc, h);
        }
        Object l = Reflect.get(canvas, h[0], key);
        return l instanceof List ? (List<?>) l : null;
    }

    private static DashOpClass dashOpClass(Class<?> oc) {
        DashOpClass a = DASH_OPS.get(oc);
        if (a == null) {
            a = new DashOpClass(oc);
            DashOpClass prev = DASH_OPS.putIfAbsent(oc, a);
            if (prev != null) a = prev;
        }
        return a;
    }

    /**
     * The type of one operation ({@link DashOps#TYPES} index), or -1 when it has none or an unknown one (logged once
     * per class or type). Allocates nothing once its classes are cached.
     */
    private static int dashTypeOf(Object op, DashOpClass oa, String key) {
        if (oa.type == null) {
            Reflect.note(oa.noTypeKey, oa.noTypeMsg);
            return -1;
        }
        Object tv = Reflect.get(op, oa.type, key);
        if (tv instanceof Enum) {
            Enum<?> e = (Enum<?>) tv;
            Class<?> ec = e.getDeclaringClass();
            DashEnum m = DASH_ENUMS.get(ec);
            if (m == null) {
                m = new DashEnum(ec);
                DashEnum prev = DASH_ENUMS.putIfAbsent(ec, m);
                if (prev != null) m = prev;
            }
            int o = e.ordinal();
            if (o >= m.type.length) return -1;
            if (m.type[o] < 0) Reflect.note(m.noteKey[o], m.noteMsg[o]);
            return m.type[o];
        }
        if (tv instanceof CharSequence) {
            String s = tv.toString();
            int t = DashOps.exact(s);
            if (t < 0) t = DashOps.loose(s);
            if (t < 0) {
                Reflect.note("dash-type:" + s, "Kinetic.ftcDashboardPacket: field overlay operations of type " + s
                        + " are not supported; they are skipped");
            }
            return t;
        }
        Reflect.note(oa.noTypeKey, oa.noTypeMsg);
        return -1;
    }

    /** A numeric field ({@code boolean} as 0 or 1); 0 when the field is missing, NaN when it holds no number. */
    private static double dashNum(Object op, Field f, String key) {
        if (f == null) return 0;
        if (f.getType() == boolean.class) return dashBool(op, f, key) ? 1 : 0;
        return Reflect.getDouble(op, f, key);
    }

    /** A boolean field; false when it is missing or holds no boolean. */
    private static boolean dashBool(Object op, Field f, String key) {
        if (f == null) return false;
        try {
            if (f.getType() == boolean.class) return f.getBoolean(op);
            Object o = f.get(op);
            return o instanceof Boolean && (Boolean) o;
        } catch (Throwable t) {
            Reflect.fail(key, t);
            return false;
        }
    }

    /** Writes a list of numbers (a primitive array, an object array, or a List); [] when there is none. */
    private static void dashNumbers(StringBuilder sb, Object v) {
        sb.append('[');
        if (v instanceof double[]) {
            double[] a = (double[]) v;
            for (int i = 0; i < a.length; i++) {
                if (i > 0) sb.append(',');
                Json.writeDouble(sb, a[i]);
            }
        } else if (v instanceof Object[]) {
            Object[] a = (Object[]) v;
            for (int i = 0; i < a.length; i++) {
                if (i > 0) sb.append(',');
                Json.writeDouble(sb, Reflect.num(a[i]));
            }
        } else if (v != null && v.getClass().isArray()) {
            int n = java.lang.reflect.Array.getLength(v);
            for (int i = 0; i < n; i++) {
                if (i > 0) sb.append(',');
                Json.writeDouble(sb, java.lang.reflect.Array.getDouble(v, i));
            }
        } else if (v instanceof List) {
            List<?> l = (List<?>) v;
            for (int i = 0; i < l.size(); i++) {
                if (i > 0) sb.append(',');
                Json.writeDouble(sb, Reflect.num(l.get(i)));
            }
        }
        sb.append(']');
    }

    /** Writes one operation as {@code {"type":..., <fields>}} with FTC Dashboard's JSON names. */
    private static void dashWrite(StringBuilder sb, Object op, int t, Field[] fs, String key) {
        sb.append(DashOps.HEADS[t]);
        String[] keys = DashOps.KEYS[t];
        int[] kinds = DashOps.KINDS[t];
        for (int j = 0; j < fs.length; j++) {
            sb.append(keys[j]);
            Field f = fs[j];
            switch (kinds[j]) {
                case DashOps.BOOL:
                    sb.append(dashBool(op, f, key) ? "true" : "false");
                    break;
                case DashOps.STR: {
                    Object o = Reflect.get(op, f, key);
                    Json.writeString(sb, o == null ? "" : o.toString());
                    break;
                }
                case DashOps.ARR:
                    dashNumbers(sb, Reflect.get(op, f, key));
                    break;
                default:
                    Json.writeDouble(sb, dashNum(op, f, key));
            }
        }
        sb.append('}');
    }

    /** The {@code k}-th operation of the field canvas followed by the overlay canvas. */
    private static Object dashOpAt(List<?> base, int nb, List<?> over, int k) {
        return k < nb ? base.get(k) : over.get(k - nb);
    }

    /** True when {@code op} is an alpha operation with value {@code v}. */
    private static boolean dashIsAlpha(Object op, double v, String key) {
        if (op == null) return false;
        DashOpClass oa = dashOpClass(op.getClass());
        if (dashTypeOf(op, oa, key) != DashOps.ALPHA) return false;
        return Math.abs(dashNum(op, oa.fields(DashOps.ALPHA)[0], key) - v) < 1e-6;
    }

    /**
     * 4 when the drawing starts with FTC Dashboard's {@code DEFAULT_FIELD} (alpha 0.4, the season image, alpha 1.0,
     * and the 7 by 7 grid), else 0. Kinetic draws its own field, so those four are dropped.
     */
    private static int dashDefaultField(List<?> base, int nb, List<?> over, int n, String key) {
        if (n < 4) return 0;
        if (!dashIsAlpha(dashOpAt(base, nb, over, 0), 0.4, key)) return 0;
        Object img = dashOpAt(base, nb, over, 1);
        if (img == null || dashTypeOf(img, dashOpClass(img.getClass()), key) != DashOps.IMAGE) return 0;
        if (!dashIsAlpha(dashOpAt(base, nb, over, 2), 1.0, key)) return 0;
        Object grid = dashOpAt(base, nb, over, 3);
        if (grid == null) return 0;
        DashOpClass ga = dashOpClass(grid.getClass());
        if (dashTypeOf(grid, ga, key) != DashOps.GRID) return 0;
        Field[] gf = ga.fields(DashOps.GRID);
        return dashNum(grid, gf[4], key) == 7 && dashNum(grid, gf[5], key) == 7 ? 4 : 0;
    }

    /** "ftc" or "pedro" (null and any other value: "ftc", the second logged once). */
    private static String dashFrame(String frame) {
        if (frame == null || frame.equalsIgnoreCase("ftc")) return "ftc";
        if (frame.equalsIgnoreCase("pedro")) return "pedro";
        Reflect.note("dash-frame", "Kinetic.ftcDashboardPacket: the frame must be \"ftc\" or \"pedro\"; \"ftc\" is used");
        return "ftc";
    }

    /**
     * Converts the packet's field drawing into {@code Field/<group>/Overlay}: at most every
     * {@link #OVERLAY_PERIOD_NS} per prefix, only when it is not empty, at most {@link #OVERLAY_MAX_OPS} operations.
     * The JSON is built into the prefix's reused builder and published only when it differs from the last value.
     */
    static void publish(Object packet, PacketAccess a, PacketState st, String frame) {
        long now = overlayNowNs();
        if (st.overlayDone && now - st.overlayAtNs < OVERLAY_PERIOD_NS) return;
        List<?> base = dashCanvasOps(Reflect.get(packet, a.fieldCanvas, a.key), a.key);
        List<?> over = dashCanvasOps(Reflect.get(packet, a.overlay, a.key), a.key);
        int nb = base == null ? 0 : base.size();
        int n = nb + (over == null ? 0 : over.size());
        if (n == 0) return;

        StringBuilder sb = st.overlayJson;
        sb.setLength(0);
        sb.append("{\"frame\":\"").append(dashFrame(frame)).append("\",\"ops\":[],\"canvas\":[");
        int written = 0;
        boolean capped = false;
        for (int k = dashDefaultField(base, nb, over, n, a.key); k < n; k++) {
            Object op = dashOpAt(base, nb, over, k);
            if (op == null) continue;
            DashOpClass oa = dashOpClass(op.getClass());
            int t = dashTypeOf(op, oa, a.key);
            if (t < 0) continue;
            if (t == DashOps.IMAGE) {
                Reflect.note(DASH_IMAGE_KEY, DASH_IMAGE_MSG);
                continue;
            }
            if (written == OVERLAY_MAX_OPS) {
                capped = true;
                break;
            }
            if (written > 0) sb.append(',');
            dashWrite(sb, op, t, oa.fields(t), a.key);
            written++;
        }
        if (written == 0) return; // empty: ignored, so the last drawing stays up
        sb.append("]}");
        if (capped) {
            Reflect.note("dash-cap:" + st.group, "Kinetic.ftcDashboardPacket: the field overlay for " + st.group
                    + " has more than 2,000 operations; the rest are skipped");
        }
        st.overlayAtNs = now;
        st.overlayDone = true;
        overlayConversions++;

        Out.Slot slot = st.overlaySlot;
        if (slot == null) {
            slot = new Out.Slot(Out.FIELD_PREFIX + st.group + "/Overlay", Topic.JSON, "field",
                    Out.meta("role", KineticRoles.FIELD_OVERLAY, "group", st.group));
            st.overlaySlot = slot;
        }
        Topic tp = slot.topic();
        Json.Raw last = st.overlayLast;
        if (last != null && tp.value() == last && last.json.contentEquals(sb)) return;
        Json.Raw r = new Json.Raw(sb.toString());
        Out.store().setValue(tp, r, KineticCore.now());
        st.overlayLast = r;
        overlayPublishes++;
    }
}
