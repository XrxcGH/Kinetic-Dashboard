package com.kinetic.core;

/**
 * Nested-object tunables test fixture (INTEROP-SPEC §4.5): a {@code PARAMS}-style object with three object levels and a
 * fourth that is too deep, a cycle, final and null object fields, and fields for {@code registerField}.
 */
public class TunNestedFixture {
    /** A generic drive-parameters object, as a path follower's {@code PARAMS} would be. */
    public static class Params {
        public double inPerTick = 0.5;
        public int lateralTicks = 10;
        public boolean reversed = false;
        public double[] gains = {1, 2};
        public Mode mode = Mode.SLOW;
        public final double fixed = 3; // final leaf: skipped
        public static double SHARED = 4; // static: found by the class walk of Params, not by the object walk
        @SuppressWarnings("unused")
        private double hidden = 5; // private: skipped
        public Inner inner = new Inner();
        public Inner[] many = {new Inner()}; // an array of objects: skipped
        public Object anything = new Object(); // a JDK class: skipped
        public Runnable task = null; // an interface: skipped
    }

    public enum Mode {
        SLOW, FAST
    }

    /** Level 2. */
    public static class Inner {
        public double kP = 0.1;
        public Deep deep = new Deep();
    }

    /** Level 3. */
    public static class Deep {
        public double kD = 0.01;
        public Deeper deeper = new Deeper();
    }

    /** Level 4: deeper than {@link Tunables#MAX_OBJECT_DEPTH}, so never walked. */
    public static class Deeper {
        public double tooDeep = 9;
    }

    /** A linked node: {@code next} is the same class, a cycle the walk skips. */
    public static class Node {
        public double weight = 1;
        public Node next;
    }

    /** A class holding instance gains, for {@code registerField} with an owner. */
    public static class Gains {
        public double kS = 0.05;
        public final double kFixed = 1; // final instance field: read-only when registered one by one
        @SuppressWarnings("unused")
        private double kPrivate = 0.2; // private: allowed through registerField
    }

    public static Params PARAMS = new Params();
    public static final Params FINAL_PARAMS = new Params(); // a final object field: not walked by the class walk
    public static Params NULL_PARAMS = null; // null at registration: nothing to tune
    public static Node HEAD = node();
    public static double plain = 1.0;
    @SuppressWarnings("unused")
    private static double privateGain = 2.0; // not found by the class walk; registerField can add it
    public static Object platform = null; // a JDK class: skipped

    private static Node node() {
        Node n = new Node();
        n.next = new Node();
        n.next.weight = 2;
        return n;
    }

    /** Restores every static field to its code value (tests change them). */
    static void reset() {
        PARAMS = new Params();
        NULL_PARAMS = null;
        HEAD = node();
        plain = 1.0;
        privateGain = 2.0;
        Params.SHARED = 4;
    }

    static double privateGain() {
        return privateGain;
    }
}
