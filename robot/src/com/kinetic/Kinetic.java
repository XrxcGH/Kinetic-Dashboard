package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import com.kinetic.core.Tunables;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * Kinetic: a live dashboard for FTC robots. Static, thread-safe, and cheap to call from OpMode loops; every method may be
 * called before the server starts, and none of them ever throws into robot code.
 *
 * <pre>
 *   Kinetic.put("Shooter/Velocity", flywheel.getVelocity());
 *   Kinetic.pose("Robot", x, y, heading);
 *   double kP = Kinetic.number("Tuning/kP", 0.02);
 *   String route = Kinetic.chooser("Auto/Route", new String[]{"Near", "Far"}, "Near");
 *   if (Kinetic.button("Shooter/Record row")) { ... }
 *   Kinetic.tunables(MyConstants.class);
 * </pre>
 */
public final class Kinetic {
    private Kinetic() {
    }

    /** Address of the Limelight on the Control Hub's USB network (camera proxy and port forwarding). */
    public static volatile String limelightHost = "172.29.0.1";

    /** Same as {@link TunableListener}, for code that prefers {@code Kinetic.TunableListener}. */
    public interface TunableListener extends com.kinetic.TunableListener {
    }

    private static volatile String fieldFrame = "pedro";
    private static volatile Map<String, Object> frameMeta = Json.obj("frame", "pedro");

    private static KineticCore core() {
        return KineticCore.get();
    }

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static void fail(String what, Throwable t) {
        try {
            core().logInternal("error", what + " failed: " + t);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------------------------------------ values

    public static void put(String name, double v) {
        try {
            store().put(name, Topic.DOUBLE, v);
        } catch (Throwable t) {
            fail("put(" + name + ")", t);
        }
    }

    public static void put(String name, boolean v) {
        try {
            store().put(name, Topic.BOOLEAN, v);
        } catch (Throwable t) {
            fail("put(" + name + ")", t);
        }
    }

    public static void put(String name, String v) {
        try {
            store().put(name, Topic.STRING, v == null ? "" : v);
        } catch (Throwable t) {
            fail("put(" + name + ")", t);
        }
    }

    public static void put(String name, double[] v) {
        try {
            store().put(name, Topic.DOUBLE_ARR, v == null ? new double[0] : v.clone());
        } catch (Throwable t) {
            fail("put(" + name + ")", t);
        }
    }

    public static void put(String name, String[] v) {
        try {
            store().put(name, Topic.STRING_ARR, v == null ? new String[0] : v.clone());
        } catch (Throwable t) {
            fail("put(" + name + ")", t);
        }
    }

    /** Publishes a JSON value (must be valid JSON; invalid JSON is logged and ignored). */
    public static void putJson(String name, String json) {
        try {
            Json.parse(json);
            store().put(name, Topic.JSON, new Json.Raw(json));
        } catch (Throwable t) {
            fail("putJson(" + name + ")", t);
        }
    }

    // ------------------------------------------------------------------------------------------------ field

    /** Field frame for pose/path/field topics: "pedro" (default, 0..144 in) or "ftc" (-72..72 in, origin at center). */
    public static void setFieldFrame(String frame) {
        String f = "ftc".equalsIgnoreCase(frame) ? "ftc" : "pedro";
        fieldFrame = f;
        frameMeta = Json.obj("frame", f);
    }

    public static String fieldFrame() {
        return fieldFrame;
    }

    private static Topic fieldTopic(String name, String type, String kind) {
        String full = "Field/" + name;
        TopicStore s = store();
        Topic t = s.get(full);
        Map<String, Object> meta = frameMeta;
        if (t == null || !type.equals(t.type()) || !kind.equals(t.kind()) || !metaMatches(t, meta)) {
            t = s.define(full, type, kind, false, meta, null);
        }
        return t;
    }

    private static boolean metaMatches(Topic t, Map<String, Object> meta) {
        Map<String, Object> m = t.meta();
        if (m == meta) return true;
        return m != null && m.size() == meta.size() && String.valueOf(meta.get("frame")).equals(String.valueOf(m.get("frame")));
    }

    private static Map<String, Object> metaOf(Topic t) {
        return t.meta();
    }

    /** Robot pose on the field: topic "Field/&lt;name&gt;" = [x, y, headingRad] (inches). */
    public static void pose(String name, double xIn, double yIn, double headingRad) {
        try {
            Topic t = fieldTopic(name, Topic.DOUBLE_ARR, "pose");
            store().setValue(t, new double[]{xIn, yIn, headingRad}, KineticCore.now());
        } catch (Throwable e) {
            fail("pose(" + name + ")", e);
        }
    }

    /** Path on the field: topic "Field/&lt;name&gt;" = [x0, y0, x1, y1, ...] (inches). */
    public static void path(String name, double[] xyIn) {
        try {
            Topic t = fieldTopic(name, Topic.DOUBLE_ARR, "path");
            store().setValue(t, xyIn == null ? new double[0] : xyIn.clone(), KineticCore.now());
        } catch (Throwable e) {
            fail("path(" + name + ")", e);
        }
    }

    /** Same as {@link #path(String, double[])} with a list of {x, y} points. */
    public static void pathPoints(String name, List<double[]> xyPoints) {
        try {
            int n = xyPoints == null ? 0 : xyPoints.size();
            double[] flat = new double[n * 2];
            for (int i = 0; i < n; i++) {
                double[] p = xyPoints.get(i);
                flat[2 * i] = p != null && p.length > 0 ? p[0] : 0;
                flat[2 * i + 1] = p != null && p.length > 1 ? p[1] : 0;
            }
            path(name, flat);
        } catch (Throwable e) {
            fail("pathPoints(" + name + ")", e);
        }
    }

    /** Starts a field overlay drawing; call {@link FieldDraw#send()} to publish it as topic "Field/&lt;name&gt;". */
    public static FieldDraw field(String name) {
        return new FieldDraw(name);
    }

    static void sendField(String name, String json) {
        try {
            Topic t = fieldTopic(name, Topic.JSON, "field");
            store().setValue(t, new Json.Raw(json), KineticCore.now());
        } catch (Throwable e) {
            fail("field(" + name + ").send", e);
        }
    }

    // ------------------------------------------------------------------------------------------------ inputs

    private static Topic input(String name, String type, String kind, Object def, Map<String, Object> meta) {
        TopicStore s = store();
        Topic t = s.get(name);
        if (t != null && t.writable() && kind.equals(t.kind()) && type.equals(t.type())
                && (meta == null || metaMatches(t, meta))) {
            return t;
        }
        return s.define(name, type, kind, true, meta, def);
    }

    /** A number the dashboard can edit; returns the current value (def until changed). */
    public static double number(String name, double def) {
        try {
            Topic t = input(name, Topic.DOUBLE, "number", def, null);
            Object v = t.value();
            return v instanceof Double ? (Double) v : def;
        } catch (Throwable e) {
            fail("number(" + name + ")", e);
            return def;
        }
    }

    /** An on/off switch the dashboard can flip. */
    public static boolean toggle(String name, boolean def) {
        try {
            Topic t = input(name, Topic.BOOLEAN, "toggle", def, null);
            Object v = t.value();
            return v instanceof Boolean ? (Boolean) v : def;
        } catch (Throwable e) {
            fail("toggle(" + name + ")", e);
            return def;
        }
    }

    /** A text field the dashboard can edit. */
    public static String text(String name, String def) {
        try {
            Topic t = input(name, Topic.STRING, "text", def == null ? "" : def, null);
            Object v = t.value();
            return v instanceof String ? (String) v : def;
        } catch (Throwable e) {
            fail("text(" + name + ")", e);
            return def;
        }
    }

    /** A drop-down chooser (like FRC's SendableChooser); returns the selected option. */
    public static String chooser(String name, String[] options, String def) {
        try {
            String[] opts = options == null ? new String[0] : options.clone();
            String d = def != null ? def : (opts.length > 0 ? opts[0] : "");
            Topic t = store().get(name);
            boolean ok = t != null && t.writable() && "chooser".equals(t.kind()) && Topic.STRING.equals(t.type());
            if (ok) {
                Object cur = metaOf(t) == null ? null : metaOf(t).get("options");
                ok = cur instanceof String[] && Arrays.equals((String[]) cur, opts);
            }
            if (!ok) t = store().define(name, Topic.STRING, "chooser", true, Json.obj("options", opts, "default", d), d);
            Object v = t.value();
            return v instanceof String ? (String) v : d;
        } catch (Throwable e) {
            fail("chooser(" + name + ")", e);
            return def;
        }
    }

    /** True once per dashboard press (the topic is reset to false when this returns true). */
    public static boolean button(String name) {
        try {
            Topic t = input(name, Topic.BOOLEAN, "button", Boolean.FALSE, null);
            return store().consumeButton(t);
        } catch (Throwable e) {
            fail("button(" + name + ")", e);
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ tunables

    /** Registers classes (and their nested classes) for live tuning; saved overrides are applied now. */
    public static void tunables(Class<?>... classes) {
        try {
            core().tunables().register(classes);
        } catch (Throwable e) {
            fail("tunables", e);
        }
    }

    public static void addTunableListener(final com.kinetic.TunableListener l) {
        if (l == null) return;
        core().addTunableListener(new Tunables.Listener() {
            @Override
            public void onChanged(String id, Object value) {
                l.onTunableChanged(id, value);
            }
        });
    }

    // ------------------------------------------------------------------------------------------------ misc

    public static void log(String msg) {
        core().log("info", "robot", msg);
    }

    /** level: debug, info, warn, or error. src: a short tag shown in the dashboard log. */
    public static void log(String level, String src, String msg) {
        core().log(level, src, msg);
    }

    /** Shows a toast notification on the dashboard (level = color: info, warn, or error). */
    public static void notify(String level, String title, String body) {
        core().log(level, "notify", (title == null ? "" : title) + "\n" + (body == null ? "" : body));
    }

    /** Switches the dashboard to the tab with this name (case-insensitive). */
    public static void selectTab(String tabName) {
        core().log("info", "selectTab", tabName == null ? "" : tabName);
    }

    public static boolean isDashboardConnected() {
        try {
            return core().isDashboardConnected();
        } catch (Throwable t) {
            return false;
        }
    }

    /** Registers an MJPEG camera; it is proxied at /camera/&lt;lowercase name&gt; on the Kinetic port. */
    public static void camera(String name, String upstreamMjpegUrl) {
        try {
            core().camera(name, upstreamMjpegUrl);
        } catch (Throwable e) {
            fail("camera(" + name + ")", e);
        }
    }
}
