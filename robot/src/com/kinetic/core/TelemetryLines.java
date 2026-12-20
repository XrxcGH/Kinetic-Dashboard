// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Bare {@code name: number} telemetry lines (INTEROP-SPEC §4.6). Panels' telemetry reaches the FTC SDK only as
 * {@code addLine} text, so a line such as {@code "Lift ticks: 512"} is the only trace of a number Panels graphs. This
 * pure helper recognizes those lines so the FTC glue can publish each one as the numeric topic
 * {@code Telemetry/<name>}.
 *
 * <p>A line matches when it is exactly a name, a colon, and a number: the name is 1 to {@value #MAX_NAME_LENGTH}
 * characters of letters, digits, space, {@code /}, {@code .}, {@code _}, or {@code -} (spaces around it are trimmed),
 * and the number is anything Java's {@code Double.parseDouble} accepts (spaces around it are trimmed too). Nothing else
 * matches: a second colon, an empty name or number, a longer name, or text after the number.
 *
 * <p>{@link #parse} is the plain parser. An instance tracks the names one OpMode has used: {@link #offer} gives each new
 * name a slot, up to {@value #MAX_NAMES} names, and refuses later new names (so a line that puts a counter or a time in
 * its name cannot fill the topic list). Offering a line whose name already has a slot allocates nothing when the number
 * is plain decimal text (digits, a point, and an exponent) with at most 15 significant digits, or {@code NaN} or
 * {@code Infinity}, and when the line is not a number at all. A longer number (such as a full {@code double}
 * printed with 17 digits) is read by {@code Double.parseDouble}, which costs one small String. Not thread-safe: the
 * caller holds its own lock.
 */
public final class TelemetryLines {
    /** How many names one OpMode may publish; later new names are refused. */
    public static final int MAX_NAMES = 64;
    /** The longest name a line may have, in characters. */
    public static final int MAX_NAME_LENGTH = 40;
    /** {@link #offer} result: the line is not a bare {@code name: number} line. */
    public static final int NO_MATCH = -1;
    /** {@link #offer} result: the line matches, but its name is new and {@link #MAX_NAMES} names are in use. */
    public static final int CAPPED = -2;

    /** Exact powers of ten (every one up to 1e22 is exactly a double). */
    private static final double[] POW10 = {1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13,
            1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22};

    /** One parsed line: its name (trimmed) and its number. */
    public static final class Line {
        /** The name before the colon, without the spaces around it. */
        public final String name;
        /** The number after the colon. */
        public final double value;

        Line(String name, double value) {
            this.name = name;
            this.value = value;
        }
    }

    private final String[] names = new String[MAX_NAMES];
    private final double[] number = new double[1];
    private int count;
    private boolean capNoticePending;
    private boolean capNoticeGiven;

    /** An empty tracker (one per OpMode). */
    public TelemetryLines() {
    }

    /**
     * Parses one telemetry line. Never throws.
     *
     * @param line the text of an {@code addLine} call
     * @return the name and number, or null when the line is not a bare {@code name: number} line
     */
    public static Line parse(String line) {
        if (line == null) return null;
        int colon = line.indexOf(':');
        if (colon < 0) return null;
        int ns = nameStart(line, colon);
        int ne = nameEnd(line, colon);
        if (!validName(line, ns, ne)) return null;
        double[] out = new double[1];
        if (!parseNumber(line, colon + 1, line.length(), out)) return null;
        return new Line(line.substring(ns, ne), out[0]);
    }

    /**
     * Offers one line. When it matches, {@link #value()} holds its number and the result is the slot of its name
     * ({@link #name(int)}); a new name takes the next slot. Never throws.
     *
     * @param line the text of an {@code addLine} call
     * @return the name's slot (0 or more), {@link #NO_MATCH}, or {@link #CAPPED}
     */
    public int offer(String line) {
        if (line == null) return NO_MATCH;
        int colon = line.indexOf(':');
        if (colon < 0) return NO_MATCH;
        int ns = nameStart(line, colon);
        int ne = nameEnd(line, colon);
        if (!validName(line, ns, ne)) return NO_MATCH;
        if (!parseNumber(line, colon + 1, line.length(), number)) return NO_MATCH;
        int len = ne - ns;
        for (int i = 0; i < count; i++) {
            String n = names[i];
            if (n.length() == len && line.regionMatches(ns, n, 0, len)) return i;
        }
        if (count >= MAX_NAMES) {
            if (!capNoticeGiven) {
                capNoticeGiven = true;
                capNoticePending = true;
            }
            return CAPPED;
        }
        names[count] = line.substring(ns, ne);
        return count++;
    }

    /** The number of the last line {@link #offer} matched. */
    public double value() {
        return number[0];
    }

    /**
     * The name in a slot {@link #offer} returned (the same String object every time).
     *
     * @param slot a slot from {@link #offer}
     * @return the name, or null for a slot not in use
     */
    public String name(int slot) {
        return slot >= 0 && slot < count ? names[slot] : null;
    }

    /** How many names are in use. */
    public int size() {
        return count;
    }

    /**
     * True exactly once per tracker: the first time {@link #offer} refused a new name because {@link #MAX_NAMES} names
     * were in use (so the caller logs one line).
     */
    public boolean takeCapNotice() {
        boolean p = capNoticePending;
        capNoticePending = false;
        return p;
    }

    /** Forgets every name and the cap notice (a new OpMode). */
    public void reset() {
        for (int i = 0; i < count; i++) names[i] = null;
        count = 0;
        capNoticePending = false;
        capNoticeGiven = false;
    }

    // ------------------------------------------------------------------------------------------------ parsing

    private static int nameStart(String s, int colon) {
        int i = 0;
        while (i < colon && s.charAt(i) == ' ') i++;
        return i;
    }

    private static int nameEnd(String s, int colon) {
        int i = colon;
        while (i > 0 && s.charAt(i - 1) == ' ') i--;
        return i;
    }

    /** True when [from, to) is 1 to MAX_NAME_LENGTH allowed characters. */
    private static boolean validName(String s, int from, int to) {
        int len = to - from;
        if (len < 1 || len > MAX_NAME_LENGTH) return false;
        for (int i = from; i < to; i++) {
            char c = s.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == ' '
                    || c == '/' || c == '.' || c == '_' || c == '-';
            if (!ok) return false;
        }
        return true;
    }

    /**
     * Parses [from, to) of {@code s} with Java's {@code Double} syntax into {@code out[0]}. Plain decimal text with at
     * most 15 significant digits and a small exponent is read exactly here without allocating (one correctly rounded
     * multiply or divide of two exact doubles); {@code NaN} and {@code Infinity} are matched in place; hexadecimal and
     * longer numbers go to {@code Double.parseDouble}. Anything else is refused without allocating.
     */
    static boolean parseNumber(String s, int from, int to, double[] out) {
        while (from < to && s.charAt(from) <= ' ') from++;
        while (to > from && s.charAt(to - 1) <= ' ') to--;
        if (from >= to) return false;
        int i = from;
        boolean neg = false;
        char c = s.charAt(i);
        if (c == '+' || c == '-') {
            neg = c == '-';
            i++;
            if (i >= to) return false;
            c = s.charAt(i);
        }
        if (c == 'N' || c == 'I') { // NaN and Infinity, matched in place so a word such as "Idle" costs nothing
            int n = to - i;
            if (n == 3 && s.regionMatches(i, "NaN", 0, 3)) {
                out[0] = Double.NaN;
                return true;
            }
            if (n == 8 && s.regionMatches(i, "Infinity", 0, 8)) {
                out[0] = neg ? Double.NEGATIVE_INFINITY : Double.POSITIVE_INFINITY;
                return true;
            }
            return false;
        }
        if (c == '0' && i + 1 < to && (s.charAt(i + 1) == 'x' || s.charAt(i + 1) == 'X')) {
            // Java's hexadecimal form needs a binary exponent (p), so text without one is refused without allocating
            for (int k = i + 2; k < to; k++) {
                char h = s.charAt(k);
                if (h == 'p' || h == 'P') return slowParse(s, from, to, out);
            }
            return false;
        }
        long mantissa = 0;
        int significant = 0;
        int digits = 0;
        int scale = 0; // power of ten to apply to the mantissa
        boolean tooLong = false;
        for (; i < to; i++) { // integer part
            c = s.charAt(i);
            if (c < '0' || c > '9') break;
            digits++;
            if (mantissa == 0 && c == '0') continue;
            if (significant < 18) {
                mantissa = mantissa * 10 + (c - '0');
                significant++;
            } else {
                scale++;
                tooLong = true;
            }
        }
        if (i < to && s.charAt(i) == '.') {
            i++;
            for (; i < to; i++) { // fraction
                c = s.charAt(i);
                if (c < '0' || c > '9') break;
                digits++;
                if (mantissa == 0 && c == '0') {
                    scale--;
                    continue;
                }
                if (significant < 18) {
                    mantissa = mantissa * 10 + (c - '0');
                    significant++;
                    scale--;
                } else {
                    tooLong = true;
                }
            }
        }
        if (digits == 0) return false;
        if (i < to && (s.charAt(i) == 'e' || s.charAt(i) == 'E')) {
            i++;
            boolean expNeg = false;
            if (i < to && (s.charAt(i) == '+' || s.charAt(i) == '-')) {
                expNeg = s.charAt(i) == '-';
                i++;
            }
            int expDigits = 0;
            int exp = 0;
            for (; i < to; i++) {
                c = s.charAt(i);
                if (c < '0' || c > '9') break;
                expDigits++;
                if (exp < 100000) exp = exp * 10 + (c - '0');
            }
            if (expDigits == 0) return false;
            scale += expNeg ? -exp : exp;
        }
        if (i < to) {
            c = s.charAt(i);
            if (c == 'f' || c == 'F' || c == 'd' || c == 'D') i++;
        }
        if (i != to) return false;
        if (mantissa == 0) {
            out[0] = neg ? -0.0 : 0.0;
            return true;
        }
        if (tooLong || significant > 15 || scale < -22 || scale > 22) return slowParse(s, from, to, out);
        // both operands are exact doubles, so the one multiply or divide rounds the exact decimal value correctly
        double v = scale >= 0 ? mantissa * POW10[scale] : mantissa / POW10[-scale];
        out[0] = neg ? -v : v;
        return true;
    }

    private static boolean slowParse(String s, int from, int to, double[] out) {
        try {
            out[0] = Double.parseDouble(s.substring(from, to));
            return true;
        } catch (Throwable t) {
            return false;
        }
    }
}
