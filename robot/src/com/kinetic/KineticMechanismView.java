// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * A Mechanism2d-style drawing of a mechanism for the app's mechanism view widget: roots placed on a canvas, ligaments
 * (straight segments) chained from them, and wheels. Get one with {@link Kinetic#mechanismView(String, double, double)};
 * build the tree once, then set the live lengths and angles each loop and {@link #send()}:
 *
 * <pre>
 *   KineticMechanismView v = Kinetic.mechanismView("Lift", 24, 40);        // canvas in inches, origin bottom left
 *   KineticMechanismView.Ligament stage = v.root("Base", 12, 2).ligament("Stage", 6, 90).weight(6);
 *   KineticMechanismView.Ligament wrist = stage.ligament("Wrist", 8, -90);
 *   // every loop:
 *   stage.length(liftIn).targetLength(liftTargetIn);
 *   wrist.angle(wristDeg).targetAngle(wristTargetDeg);
 *   v.send();
 * </pre>
 *
 * <p>Semantics follow WPILib's Mechanism2d: a root sits at (x, y) on the canvas; a ligament starts at the end of its
 * parent and points at its angle in degrees counterclockwise relative to the parent's direction (relative to the
 * canvas's +x axis for a ligament on a root); a wheel sits at the end of its parent. Lengths, positions, and radii are
 * in the canvas units ({@link #units(String)}, inches by default).
 *
 * <p><b>Wire format.</b> One topic, "&lt;name&gt;/State" (role {@link KineticRoles#MECHANISM_VIEW},
 * {@code meta.group = name}, {@code meta.kind = "mechanism2d"}). The structure rides once on its {@code meta.mech}
 * ({@code {w, h, units, nodes: [{name, parent, len, ang, color, weight, type, x, y}]}}), rebuilt only when the tree
 * changes. The value is a {@code double[]} with four slots per ligament and wheel, in the order they were added (roots
 * have none): {@code [length, angle, targetLength, targetAngle]} for a ligament and {@code [speed, NaN, targetSpeed,
 * NaN]} for a wheel. NaN means not set: the app then draws the length and angle given when the node was added, and no
 * target.
 *
 * <p>Live values stay until changed (set a target to NaN to hide it). Calling {@link #root}, {@link Node#ligament}, or
 * {@link Node#wheel} again with a name already in the view returns that node (updating its position, length, or angle
 * from the new arguments), so an OpMode can build the view in every init. Node names are unique in a view.
 *
 * <p>One instance per name, used from one thread. The per-loop setters and {@link #send()} allocate nothing when the
 * values are unchanged (a changed array is copied once). Never throws; a no-op in competition mode.
 */
public final class KineticMechanismView {
    /** {@code meta.kind} of the State topic. */
    static final String META_KIND = "mechanism2d";
    /** The meta key that carries the structure. */
    static final String META_MECH = "mech";
    /** The State topic's leaf name. */
    static final String STATE_LEAF = "State";
    /** Slots per ligament or wheel in the State array. */
    static final int SLOTS = 4;
    /** Canvas size until a valid one is given (the FTC starting size limit, 18 in). */
    static final double DEFAULT_SIZE = 18;

    private static final ConcurrentHashMap<String, KineticMechanismView> VIEWS =
            new ConcurrentHashMap<String, KineticMechanismView>();

    private final String name;
    private final KineticTopic handle;
    private double w = DEFAULT_SIZE, h = DEFAULT_SIZE;
    private String units = "in";
    /** Every attached node in the order added (Root, Ligament, or Wheel). */
    private final ArrayList<Object> nodes = new ArrayList<Object>();
    private final HashMap<String, Object> byName = new HashMap<String, Object>();
    /** The live values, SLOTS per ligament and wheel; slots is the used length. */
    private double[] state = new double[0];
    private int slots;
    /** The structure changed since the meta was last built. */
    private boolean dirty = true;

    private KineticMechanismView(String name) {
        this.name = name;
        this.handle = name == null ? null : Kinetic.topic(name + "/" + STATE_LEAF).role(KineticRoles.MECHANISM_VIEW)
                .group(name).meta("kind", META_KIND);
    }

    /** The cached view for a name (Kinetic.mechanismView), with the canvas size applied. */
    static KineticMechanismView forName(String name, double width, double height) {
        String key = name == null ? "" : name;
        KineticMechanismView v = VIEWS.get(key);
        if (v == null) {
            KineticMechanismView n = new KineticMechanismView(name);
            v = VIEWS.putIfAbsent(key, n);
            if (v == null) v = n;
        }
        return v.size(width, height);
    }

    /** The name given to {@link Kinetic#mechanismView(String, double, double)}. */
    public String name() {
        return name;
    }

    /**
     * The canvas size in the canvas units, origin bottom left. A size that is not a positive finite number is logged once
     * and ignored (the canvas keeps its size; 18 by 18 until a valid one is given). Configuration: not for every loop.
     */
    public KineticMechanismView size(double width, double height) {
        if (!(width > 0) || !(height > 0) || Double.isInfinite(width) || Double.isInfinite(height)) {
            Kinetic.logOnce("mechanismView-size:" + name, "warn", "Kinetic.mechanismView(" + name
                    + "): the canvas size must be positive (got " + width + " by " + height + "); ignored");
            return this;
        }
        if (Kinetic.sameBits(width, w) && Kinetic.sameBits(height, h)) return this;
        w = width;
        h = height;
        dirty = true;
        return this;
    }

    /**
     * The units of the canvas size, positions, lengths, and radii ("in" by default; "cm" or "mm" for a metric robot).
     * Null or empty restores "in". Configuration: not for every loop.
     */
    public KineticMechanismView units(String units) {
        String u = units == null || units.trim().isEmpty() ? "in" : units.trim();
        if (u.equals(this.units)) return this;
        this.units = u;
        dirty = true;
        return this;
    }

    /**
     * A root: a fixed point at (x, y) on the canvas that ligaments and wheels hang from. Calling it again with the same
     * name returns the same root, moved to the new position.
     *
     * @param nodeName unique in this view
     * @param x        from the canvas's left edge, in the canvas units
     * @param y        from the canvas's bottom edge, in the canvas units
     */
    public Root root(String nodeName, double x, double y) {
        Object o = nodeName == null ? null : byName.get(nodeName);
        if (o instanceof Root && ((Root) o).attached) {
            Root r = (Root) o;
            if (!Kinetic.sameBits(x, r.x) || !Kinetic.sameBits(y, r.y)) {
                r.x = x;
                r.y = y;
                dirty = true;
            }
            return r;
        }
        Root r = new Root(this, nodeName, x, y);
        if (attach(r, nodeName, o)) r.attached = true;
        return r;
    }

    /** Publishes the live values (and the structure, once after it changed). */
    public void send() {
        if (handle == null || Kinetic.off()) return;
        try {
            if (dirty) {
                handle.metaObject(META_MECH, buildMech());
                dirty = false;
            }
            handle.putDoubles(state, slots);
        } catch (Throwable t) {
            Kinetic.failOnce("mechanismView.send", name, t);
        }
    }

    // ------------------------------------------------------------------------------------------------ internals

    /**
     * Adds a node to the tree when its name is free and valid; logs once and returns false otherwise (the caller then
     * hands back a detached node whose calls do nothing).
     */
    private boolean attach(Object node, String nodeName, Object existing) {
        if (nodeName == null || nodeName.isEmpty()) {
            Kinetic.logOnce("mechanismView-name:" + name, "warn", "Kinetic.mechanismView(" + name
                    + "): a node needs a name; this one is not drawn");
            return false;
        }
        if (existing != null) {
            Kinetic.logOnce("mechanismView-dup:" + name + ":" + nodeName, "warn", "Kinetic.mechanismView(" + name
                    + "): the name '" + nodeName + "' is already used by another node; this one is not drawn");
            return false;
        }
        nodes.add(node);
        byName.put(nodeName, node);
        dirty = true;
        return true;
    }

    /** Reserves the next SLOTS live values (all NaN) and returns the first index. */
    private int reserveSlots() {
        int base = slots;
        if (state.length < base + SLOTS) {
            int old = state.length;
            state = Arrays.copyOf(state, Math.max(base + SLOTS, old * 2));
            Arrays.fill(state, old, state.length, Double.NaN);
        }
        slots = base + SLOTS;
        return base;
    }

    private Ligament addLigament(Node parent, String nodeName, double length, double angleDeg) {
        Object o = nodeName == null ? null : byName.get(nodeName);
        if (o instanceof Ligament && ((Ligament) o).parent == parent) {
            Ligament l = (Ligament) o;
            if (!Kinetic.sameBits(length, l.len) || !Kinetic.sameBits(angleDeg, l.ang)) {
                l.len = length;
                l.ang = angleDeg;
                dirty = true;
            }
            return l;
        }
        Ligament l = new Ligament(this, nodeName, parent, length, angleDeg);
        if (parent.attached && attach(l, nodeName, o)) {
            l.attached = true;
            l.slot = reserveSlots();
        }
        return l;
    }

    private Wheel addWheel(Node parent, String nodeName, double radius) {
        Object o = nodeName == null ? null : byName.get(nodeName);
        if (o instanceof Wheel && ((Wheel) o).parent == parent) {
            Wheel wh = (Wheel) o;
            if (!Kinetic.sameBits(radius, wh.radius)) {
                wh.radius = radius;
                dirty = true;
            }
            return wh;
        }
        Wheel wh = new Wheel(this, nodeName, parent, radius);
        if (parent.attached && attach(wh, nodeName, o)) wh.slot = reserveSlots();
        return wh;
    }

    /** meta.mech: {w, h, units, nodes} (MechanismViewMeta in app/shared/protocol.ts). */
    private Map<String, Object> buildMech() {
        List<Object> list = new ArrayList<Object>(nodes.size());
        for (Object o : nodes) {
            LinkedHashMap<String, Object> n = new LinkedHashMap<String, Object>();
            if (o instanceof Root) {
                Root r = (Root) o;
                n.put("name", r.name);
                n.put("parent", null);
                n.put("len", 0.0);
                n.put("ang", 0.0);
                n.put("type", "root");
                n.put("x", finite(r.x));
                n.put("y", finite(r.y));
            } else if (o instanceof Ligament) {
                Ligament l = (Ligament) o;
                n.put("name", l.name);
                n.put("parent", l.parent.name);
                n.put("len", finite(l.clamp(l.len)));
                n.put("ang", finite(l.ang));
                style(n, l.color, l.weight);
                n.put("type", "ligament");
            } else {
                Wheel wh = (Wheel) o;
                n.put("name", wh.name);
                n.put("parent", wh.parent.name);
                n.put("len", finite(wh.radius));
                n.put("ang", 0.0);
                style(n, wh.color, wh.weight);
                n.put("type", "wheel");
            }
            list.add(Collections.unmodifiableMap(n));
        }
        LinkedHashMap<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("w", w);
        m.put("h", h);
        m.put("units", units);
        m.put("nodes", Collections.unmodifiableList(list));
        return m;
    }

    private static void style(Map<String, Object> n, String color, double weight) {
        if (color != null) n.put("color", color);
        if (!Double.isNaN(weight)) n.put("weight", weight);
    }

    /** A number for the structure (a NaN or infinite value is drawn as 0). */
    private static Double finite(double v) {
        return Double.valueOf(Double.isNaN(v) || Double.isInfinite(v) ? 0 : v);
    }

    /** "#RRGGBB" in upper case, or null with a warning logged once. */
    String color(String nodeName, String c) {
        if (c != null && c.length() == 7 && c.charAt(0) == '#') {
            boolean hex = true;
            for (int i = 1; i < 7 && hex; i++) hex = Character.digit(c.charAt(i), 16) >= 0;
            if (hex) return c.toUpperCase(Locale.ROOT);
        }
        Kinetic.logOnce("mechanismView-color:" + name + ":" + nodeName, "warn", "Kinetic.mechanismView(" + name
                + "): color '" + c + "' on '" + nodeName + "' is not #RRGGBB; ignored");
        return null;
    }

    /** True when w is a usable line width; logs once otherwise. */
    boolean weightOk(String nodeName, double weight) {
        if (weight > 0 && !Double.isInfinite(weight)) return true;
        Kinetic.logOnce("mechanismView-weight:" + name + ":" + nodeName, "warn", "Kinetic.mechanismView(" + name
                + "): weight " + weight + " on '" + nodeName + "' must be a positive width in pixels; ignored");
        return false;
    }

    @Override
    public String toString() {
        return "KineticMechanismView(" + name + ")";
    }

    // ------------------------------------------------------------------------------------------------ nodes

    /**
     * A node that ligaments and wheels can hang from: a {@link Root} or a {@link Ligament}. Get one from
     * {@link KineticMechanismView#root(String, double, double)} or {@link #ligament(String, double, double)}.
     */
    public abstract static class Node {
        final KineticMechanismView view;
        final String name;
        /** In the view's tree (false for a node refused for its name: its calls do nothing). */
        boolean attached;

        Node(KineticMechanismView view, String name) {
            this.view = view;
            this.name = name;
        }

        /** The node's name. */
        public String name() {
            return name;
        }

        /**
         * A ligament (a straight segment) starting at the end of this node. Calling it again with the same name on the
         * same parent returns the same ligament with the new length and angle.
         *
         * @param nodeName unique in this view
         * @param length   drawn length while {@link Ligament#length(double)} is not set, in the canvas units
         * @param angleDeg drawn angle while {@link Ligament#angle(double)} is not set: degrees counterclockwise relative
         *                 to this node's direction (to the canvas's +x axis on a root)
         */
        public Ligament ligament(String nodeName, double length, double angleDeg) {
            return view.addLigament(this, nodeName, length, angleDeg);
        }

        /**
         * A wheel (a roller, intake, or flywheel) centered at the end of this node, drawn with its speed. Calling it
         * again with the same name on the same parent returns the same wheel with the new radius.
         *
         * @param nodeName unique in this view
         * @param radius   in the canvas units
         */
        public Wheel wheel(String nodeName, double radius) {
            return view.addWheel(this, nodeName, radius);
        }
    }

    /** A fixed point on the canvas; see {@link KineticMechanismView#root(String, double, double)}. */
    public static final class Root extends Node {
        double x, y;

        Root(KineticMechanismView view, String name, double x, double y) {
            super(view, name);
            this.x = x;
            this.y = y;
        }

        @Override
        public String toString() {
            return "Root(" + name + ")";
        }
    }

    /**
     * A straight segment from the end of its parent. Configure it once ({@link #minLength(double)},
     * {@link #color(String)}, {@link #weight(double)}); set {@link #length(double)}, {@link #angle(double)}, and their
     * targets each loop.
     */
    public static final class Ligament extends Node {
        final Node parent;
        double len, ang;
        double minLength = Double.NaN;
        String color;
        double weight = Double.NaN;
        /** First State index, or -1 when detached. */
        int slot = -1;

        Ligament(KineticMechanismView view, String name, Node parent, double len, double ang) {
            super(view, name);
            this.parent = parent;
            this.len = len;
            this.ang = ang;
        }

        double clamp(double v) {
            return Double.isNaN(v) || Double.isNaN(minLength) || v >= minLength ? v : minLength;
        }

        private Ligament set(int i, double v) {
            if (slot >= 0) view.state[slot + i] = v;
            return this;
        }

        /** The measured length this loop, in the canvas units (raised to {@link #minLength(double)}; NaN = not set). */
        public Ligament length(double v) {
            return set(0, clamp(v));
        }

        /** The measured angle this loop: degrees counterclockwise relative to the parent (NaN = not set). */
        public Ligament angle(double deg) {
            return set(1, deg);
        }

        /** The length the controller is driving to, drawn as a ghost (raised to the minimum length; NaN hides it). */
        public Ligament targetLength(double v) {
            return set(2, clamp(v));
        }

        /** The angle the controller is driving to, drawn as a ghost (NaN hides it). */
        public Ligament targetAngle(double deg) {
            return set(3, deg);
        }

        /**
         * The shortest length drawn (a lift stage's retracted length): lengths and targets below it, and the starting
         * length, are drawn at it. NaN removes the minimum; an infinite one is logged once and ignored. Configuration:
         * not for every loop.
         */
        public Ligament minLength(double v) {
            if (Double.isInfinite(v)) {
                Kinetic.logOnce("mechanismView-min:" + view.name + ":" + name, "warn", "Kinetic.mechanismView("
                        + view.name + "): minLength " + v + " on '" + name + "' must be a finite length; ignored");
                return this;
            }
            if (Kinetic.sameBits(v, minLength)) return this;
            minLength = v;
            if (slot >= 0) {
                view.state[slot] = clamp(view.state[slot]);
                view.state[slot + 2] = clamp(view.state[slot + 2]);
                view.dirty = true;
            }
            return this;
        }

        /** The line color as "#RRGGBB" (null restores the app's default). Configuration: not for every loop. */
        public Ligament color(String rgb) {
            String c = rgb == null ? null : view.color(name, rgb);
            if (rgb != null && c == null) return this;
            if (KineticTopic.same(c, color)) return this;
            color = c;
            if (slot >= 0) view.dirty = true;
            return this;
        }

        /** The line width in pixels (NaN restores the app's default). Configuration: not for every loop. */
        public Ligament weight(double px) {
            if (!Double.isNaN(px) && !view.weightOk(name, px)) return this;
            if (Kinetic.sameBits(px, weight)) return this;
            weight = px;
            if (slot >= 0) view.dirty = true;
            return this;
        }

        @Override
        public String toString() {
            return "Ligament(" + name + ")";
        }
    }

    /**
     * A wheel centered at the end of its parent, drawn with its speed and target speed (in any units you choose, such
     * as RPM or ticks/s, used the same for both). Get one from {@link Node#wheel(String, double)}.
     */
    public static final class Wheel {
        final KineticMechanismView view;
        final String name;
        final Node parent;
        double radius;
        String color;
        double weight = Double.NaN;
        /** First State index, or -1 when detached. */
        int slot = -1;

        Wheel(KineticMechanismView view, String name, Node parent, double radius) {
            this.view = view;
            this.name = name;
            this.parent = parent;
            this.radius = radius;
        }

        /** The wheel's name. */
        public String name() {
            return name;
        }

        private Wheel set(int i, double v) {
            if (slot >= 0) view.state[slot + i] = v;
            return this;
        }

        /** The measured speed this loop; the sign gives the direction, positive counterclockwise (NaN = not set). */
        public Wheel speed(double v) {
            return set(0, v);
        }

        /** The speed the controller is driving to (NaN hides it). */
        public Wheel targetSpeed(double v) {
            return set(2, v);
        }

        /** The line color as "#RRGGBB" (null restores the app's default). Configuration: not for every loop. */
        public Wheel color(String rgb) {
            String c = rgb == null ? null : view.color(name, rgb);
            if (rgb != null && c == null) return this;
            if (KineticTopic.same(c, color)) return this;
            color = c;
            if (slot >= 0) view.dirty = true;
            return this;
        }

        /** The line width in pixels (NaN restores the app's default). Configuration: not for every loop. */
        public Wheel weight(double px) {
            if (!Double.isNaN(px) && !view.weightOk(name, px)) return this;
            if (Kinetic.sameBits(px, weight)) return this;
            weight = px;
            if (slot >= 0) view.dirty = true;
            return this;
        }

        @Override
        public String toString() {
            return "Wheel(" + name + ")";
        }
    }
}
