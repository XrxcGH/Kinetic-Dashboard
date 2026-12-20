// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Action labels for the gamepads, declared by robot code: the app's Controllers page shows them on the controller
 * diagram (badge "From robot") and puts them on the printable controller sheet. Get one with
 * {@link Kinetic#controls(String)}; the same instance is returned for the same name. {@link Kinetic#controls()} (the map
 * named "Default") is shown for every OpMode that has no map of its own.
 *
 * <pre>
 *   Kinetic.controls("TeleOp")
 *       .driver("left_stick", "Drive")
 *       .driver("right_stick_x", "Turn")
 *       .driver("lb+a", "Slow shot").hold()
 *       .operator("dpad_up", "Arm up").note("Hold for manual control")
 *       .operator("cross", "Grab").toggle();
 * </pre>
 *
 * <p><b>Controls.</b> SDK field names ({@code a}, {@code dpad_up}, {@code left_bumper}, {@code left_stick_button},
 * {@code left_stick}, {@code left_stick_x}, {@code touchpad}), PlayStation and Xbox names ({@code cross},
 * {@code options}, {@code view}), and short names ({@code lb}, {@code rt}, {@code ls}, {@code l3}, {@code up}).
 * Case, spaces, {@code -}, and {@code .} do not matter. A combo is written {@code "lb+a"}: the last part is the control,
 * the earlier parts are held first. "x" is always the SDK field {@code x} (Square on PlayStation). An unknown name is
 * kept as written and listed by the app under "Not on the diagram".
 *
 * <p><b>Publishing.</b> Every change publishes the whole map as "Kinetic/Controls/&lt;name&gt;" (role controlMap). These
 * are init-time calls: declaring the same map again (a re-INIT) produces the same value, so nothing is sent, but each
 * call still builds the map's JSON to compare, so declare maps in {@code init()}, not in {@code loop()}. A binding
 * of the same gamepad, control, and held controls replaces the earlier one (with the default mode until its modifiers
 * follow); {@link #clear()} starts over.
 *
 * <p><b>Limits.</b> Action at most 80 characters and note at most 200 (longer text is cut and logged once), at most 64
 * bindings per map and 32 maps (extra ones are logged once and ignored).
 *
 * <p>Thread-safe and never throws into robot code. In competition mode every call returns at once and nothing is
 * published; the next call after competition mode turns off publishes the whole map again.
 */
public final class KineticControls {
    public static final String PRESS = "press", HOLD = "hold", TOGGLE = "toggle", AXIS = "axis", OTHER = "other";

    /** The map name of {@link Kinetic#controls()}. */
    public static final String DEFAULT_NAME = "Default";
    /** Topic prefix of the maps (GAMEPAD_TOPICS.controlsPrefix in the app). */
    public static final String TOPIC_PREFIX = "Kinetic/Controls/";

    static final int MAX_ACTION = 80, MAX_NOTE = 200, MAX_BINDINGS = 64, MAX_MAPS = 32;

    /** Every control id, in the app's CONTROL_IDS order. */
    static final List<String> IDS = Collections.unmodifiableList(Arrays.asList(
            "a", "b", "x", "y", "dpad_up", "dpad_down", "dpad_left", "dpad_right", "left_bumper", "right_bumper",
            "left_trigger", "right_trigger", "back", "start", "guide", "left_stick_button", "right_stick_button",
            "left_stick", "right_stick", "left_stick_x", "left_stick_y", "right_stick_x", "right_stick_y", "touchpad"));

    private static final Set<String> ID_SET = Collections.unmodifiableSet(new HashSet<String>(IDS));
    private static final Set<String> AXIS_IDS = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList(
            "left_stick", "right_stick", "left_stick_x", "left_stick_y", "right_stick_x", "right_stick_y")));
    private static final Set<String> MODES = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList(
            PRESS, HOLD, TOGGLE, AXIS, OTHER)));
    private static final Map<String, String> ALIASES = aliases();

    private static Map<String, String> aliases() {
        HashMap<String, String> m = new HashMap<String, String>();
        // PlayStation names
        m.put("cross", "a");
        m.put("circle", "b");
        m.put("square", "x");
        m.put("triangle", "y");
        m.put("share", "back");
        m.put("create", "back");
        m.put("options", "start");
        m.put("ps", "guide");
        m.put("home", "guide");
        m.put("xbox", "guide");
        m.put("logitech", "guide");
        // short names
        m.put("lb", "left_bumper");
        m.put("l1", "left_bumper");
        m.put("rb", "right_bumper");
        m.put("r1", "right_bumper");
        m.put("lt", "left_trigger");
        m.put("l2", "left_trigger");
        m.put("rt", "right_trigger");
        m.put("r2", "right_trigger");
        m.put("ls", "left_stick");
        m.put("rs", "right_stick");
        m.put("l3", "left_stick_button");
        m.put("lsb", "left_stick_button");
        m.put("r3", "right_stick_button");
        m.put("rsb", "right_stick_button");
        m.put("view", "back");
        m.put("select", "back");
        m.put("minus", "back");
        m.put("menu", "start");
        m.put("plus", "start");
        m.put("up", "dpad_up");
        m.put("down", "dpad_down");
        m.put("left", "dpad_left");
        m.put("right", "dpad_right");
        m.put("dpadup", "dpad_up");
        m.put("dpaddown", "dpad_down");
        m.put("dpadleft", "dpad_left");
        m.put("dpadright", "dpad_right");
        return Collections.unmodifiableMap(m);
    }

    /** One binding; guarded by the owning instance. */
    private static final class Binding {
        final int pad;
        final String control;
        final List<String> with;
        final String key;
        final String action;
        String mode;
        boolean initOnly;
        String note;

        Binding(int pad, String control, List<String> with, String action) {
            this.pad = pad;
            this.control = control;
            this.with = with;
            this.action = action;
            this.mode = AXIS_IDS.contains(control) ? AXIS : PRESS;
            List<String> sorted = new ArrayList<String>(with);
            Collections.sort(sorted);
            this.key = pad + ":" + control + "|" + sorted;
        }
    }

    private final String name;
    private final String topicName;
    private final boolean ignored;
    private final ArrayList<Binding> bindings = new ArrayList<Binding>();
    private String opMode;
    /** The binding the modifiers (press, hold, note, ...) apply to; null after a call that added nothing. */
    private Binding last;
    /** The last driver(), operator(), or bind() call was refused (already logged): its modifiers are dropped quietly. */
    private boolean refused;
    /**
     * A binding was declared again with the same action (a re-INIT): publishing waits, because the replacement starts
     * with the default mode and its modifiers follow in the next calls. A modifier that brings the map back to what was
     * published ends the wait with nothing sent; the next binding, {@link #clear()}, {@link #opMode(String)},
     * {@link Kinetic#controls(String)}, or the broadcaster's next cycle (at most 20 ms later) publishes whatever is left.
     */
    private boolean deferred;
    private String lastJson;

    KineticControls(String name, boolean ignored) {
        this.name = name;
        this.ignored = ignored;
        this.topicName = TOPIC_PREFIX + name.replace('/', KineticCore.DIVISION_SLASH);
    }

    /** The map name ("Default" for null or blank). */
    static String mapName(String name) {
        if (name == null) return DEFAULT_NAME;
        String n = name.trim();
        return n.isEmpty() ? DEFAULT_NAME : n;
    }

    /** The map's name. */
    public String name() {
        return name;
    }

    /** The topic this map is published on: "Kinetic/Controls/&lt;name&gt;". */
    public String topicName() {
        return topicName;
    }

    // ------------------------------------------------------------------------------------------------ bindings

    /**
     * Gamepad 1 (driver). control: an SDK name, a PlayStation or Xbox alias, or a combo "lb+a". Replaces an earlier
     * binding of the same gamepad, control, and held controls.
     */
    public KineticControls driver(String control, String action) {
        return bind(1, control, action);
    }

    /** Gamepad 2 (operator). See {@link #driver(String, String)}. */
    public KineticControls operator(String control, String action) {
        return bind(2, control, action);
    }

    /** Gamepad 1 or 2. See {@link #driver(String, String)}. */
    public synchronized KineticControls bind(int gamepad, String control, String action) {
        if (Kinetic.off()) return this;
        try {
            last = null;
            refused = true;
            if (ignored) return this;
            if (gamepad != 1 && gamepad != 2) {
                fail("bind", new IllegalArgumentException("gamepad must be 1 or 2, not " + gamepad));
                return this;
            }
            String[] parts = parse(control);
            if (parts == null) {
                fail("bind", new IllegalArgumentException("the control is blank"));
                return this;
            }
            String act = action == null ? "" : action.trim();
            if (act.isEmpty()) {
                fail("bind", new IllegalArgumentException("the action of " + control + " is blank"));
                return this;
            }
            if (act.length() > MAX_ACTION) {
                fail("action", new IllegalArgumentException("an action is longer than " + MAX_ACTION
                        + " characters; it is cut: " + act));
                act = act.substring(0, MAX_ACTION).trim();
            }
            for (String p : parts) {
                if (!ID_SET.contains(p)) {
                    Kinetic.logOnce("controls.unknown:" + p, "warn", "Kinetic.controls(\"" + name + "\"): \"" + p
                            + "\" is not a gamepad control; the app lists it under \"Not on the diagram\"");
                }
            }
            List<String> with = parts.length == 1 ? Collections.<String>emptyList()
                    : Collections.unmodifiableList(Arrays.asList(Arrays.copyOf(parts, parts.length - 1)));
            Binding b = new Binding(gamepad, parts[parts.length - 1], with, act);
            int idx = indexOf(b.key);
            if (idx >= 0) {
                Binding old = bindings.set(idx, b);
                last = b;
                refused = false;
                if (old.action.equals(act)) {
                    deferred = true; // its modifiers usually follow; see the field
                    return this;
                }
            } else {
                if (bindings.size() >= MAX_BINDINGS) {
                    fail("bind", new IllegalStateException("more than " + MAX_BINDINGS + " bindings; " + control
                            + " is ignored"));
                    return this;
                }
                bindings.add(b);
                last = b;
                refused = false;
            }
            publish();
        } catch (Throwable t) {
            fail("bind", t);
        }
        return this;
    }

    private int indexOf(String key) {
        for (int i = 0; i < bindings.size(); i++) {
            if (bindings.get(i).key.equals(key)) return i;
        }
        return -1;
    }

    // ------------------------------------------------------------------------------------------------ modifiers

    /** The binding added last acts once per press (the default for buttons and triggers). */
    public KineticControls press() {
        return mode(PRESS);
    }

    /** The binding added last acts while held. */
    public KineticControls hold() {
        return mode(HOLD);
    }

    /** The binding added last turns something on and off. */
    public KineticControls toggle() {
        return mode(TOGGLE);
    }

    /** The binding added last is analog (the default for sticks and stick axes). */
    public KineticControls axis() {
        return mode(AXIS);
    }

    /** The binding added last: press, hold, toggle, axis, or other (anything else counts as other). */
    public synchronized KineticControls mode(String mode) {
        if (Kinetic.off()) return this;
        try {
            Binding b = target("mode");
            if (b == null) return this;
            String m = mode == null ? "" : mode.trim().toLowerCase(Locale.ROOT);
            if (!MODES.contains(m)) {
                fail("mode", new IllegalArgumentException("unknown mode \"" + mode + "\"; it counts as other"));
                m = OTHER;
            }
            b.mode = m;
            modified();
        } catch (Throwable t) {
            fail("mode", t);
        }
        return this;
    }

    /** The binding added last works during INIT only ("INIT: Red alliance"). */
    public synchronized KineticControls initOnly() {
        if (Kinetic.off()) return this;
        try {
            Binding b = target("initOnly");
            if (b == null) return this;
            b.initOnly = true;
            modified();
        } catch (Throwable t) {
            fail("initOnly", t);
        }
        return this;
    }

    /** A note on the binding added last (at most 200 characters); null or blank removes it. */
    public synchronized KineticControls note(String note) {
        if (Kinetic.off()) return this;
        try {
            Binding b = target("note");
            if (b == null) return this;
            String n = note == null ? null : note.trim();
            if (n != null && n.isEmpty()) n = null;
            if (n != null && n.length() > MAX_NOTE) {
                fail("note", new IllegalArgumentException("a note is longer than " + MAX_NOTE
                        + " characters; it is cut"));
                n = n.substring(0, MAX_NOTE).trim();
            }
            b.note = n;
            modified();
        } catch (Throwable t) {
            fail("note", t);
        }
        return this;
    }

    private Binding target(String what) {
        if (last == null && !ignored && !refused) {
            fail(what, new IllegalStateException(what + "() needs a driver(), operator(), or bind() call before it"));
        }
        return last;
    }

    // ------------------------------------------------------------------------------------------------ map

    /** The OpMode this map belongs to, as the Driver Station shows it; defaults to the map name. */
    public synchronized KineticControls opMode(String opModeName) {
        if (Kinetic.off()) return this;
        try {
            if (ignored) return this;
            String o = opModeName == null ? null : opModeName.trim();
            opMode = o == null || o.isEmpty() ? null : o;
            publish();
        } catch (Throwable t) {
            fail("opMode", t);
        }
        return this;
    }

    /** Removes every binding (publishes an empty map). */
    public synchronized KineticControls clear() {
        if (Kinetic.off()) return this;
        try {
            last = null;
            refused = false;
            if (ignored) return this;
            bindings.clear();
            publish();
        } catch (Throwable t) {
            fail("clear", t);
        }
        return this;
    }

    /** Publishes a change that waited for modifiers (Kinetic.controls lookups and the broadcaster's cycle hook). */
    synchronized void flush() {
        if (!deferred || Kinetic.off()) return;
        try {
            publish();
        } catch (Throwable t) {
            fail("publish", t);
        }
    }

    /** The map as the app's ControlMapValue JSON. */
    synchronized String json() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("v", 1);
        m.put("name", name);
        m.put("opMode", opMode == null ? name : opMode);
        List<Object> list = new ArrayList<Object>(bindings.size());
        for (Binding b : bindings) {
            Map<String, Object> o = new LinkedHashMap<String, Object>();
            o.put("pad", b.pad);
            o.put("control", b.control);
            if (!b.with.isEmpty()) o.put("with", b.with);
            o.put("action", b.action);
            o.put("mode", b.mode);
            if (b.initOnly) o.put("initOnly", true);
            if (b.note != null) o.put("note", b.note);
            list.add(o);
        }
        m.put("bindings", list);
        return Json.write(m);
    }

    /** After a modifier: publish, or while a replacement waits, only check whether the map is back in sync. */
    private void modified() {
        if (!deferred) {
            publish();
        } else if (json().equals(lastJson) && Kinetic.store().get(topicName) != null) {
            deferred = false;
        }
    }

    private void publish() {
        deferred = false;
        if (ignored) return;
        String json = json();
        if (json.equals(lastJson) && Kinetic.store().get(topicName) != null) return;
        lastJson = json;
        Kinetic.topic(topicName).role(KineticRoles.CONTROL_MAP).label(name).putJson(json);
    }

    private void fail(String what, Throwable t) {
        Kinetic.failOnce("controls." + what, name, t);
    }

    // ------------------------------------------------------------------------------------------------ names

    /**
     * The control id of an SDK name, alias, or combo: "LB" → "left_bumper", "Cross" → "a", "lb + a" →
     * "left_bumper+a". An unknown name is kept as written (trimmed); null for null or blank.
     */
    public static String normalize(String control) {
        String[] parts = parse(control);
        if (parts == null) return null;
        if (parts.length == 1) return parts[0];
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length; i++) {
            if (i > 0) sb.append('+');
            sb.append(parts[i]);
        }
        return sb.toString();
    }

    /**
     * A control or combo split into normalized parts: the held controls first, the control last. Null for null, blank,
     * or a combo with a blank part ("lb+").
     */
    static String[] parse(String control) {
        if (control == null) return null;
        String c = control.trim();
        if (c.isEmpty()) return null;
        if (c.indexOf('+') < 0) return new String[]{normalizeOne(c)};
        String[] raw = c.split("\\+", -1);
        String[] out = new String[raw.length];
        for (int i = 0; i < raw.length; i++) {
            String p = raw[i].trim();
            if (p.isEmpty()) return null;
            out[i] = normalizeOne(p);
        }
        return out;
    }

    /** One trimmed, non-blank part: its control id, or the part itself when it is not a known name. */
    private static String normalizeOne(String part) {
        String k = part.toLowerCase(Locale.ROOT).replace(' ', '_').replace('-', '_').replace('.', '_');
        while (k.contains("__")) k = k.replace("__", "_");
        int s = 0, e = k.length();
        while (s < e && k.charAt(s) == '_') s++;
        while (e > s && k.charAt(e - 1) == '_') e--;
        k = k.substring(s, e);
        if (ID_SET.contains(k)) return k;
        String a = ALIASES.get(k);
        return a != null ? a : part;
    }
}
