// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

/**
 * A quadrature encoder read through a REV hub (MECHANISM-TOOLS-SPEC §5.1): whole counts, and the hub-style velocity the
 * SDK's {@code getVelocity()} returns: the count change over a fixed window ({@link #DEFAULT_WINDOW_S}, 50 ms) divided by
 * that window, so it moves in steps of one count per window ({@link #DEFAULT_QUANTUM_CPS}, 20 counts/s), sent as a signed
 * 16-bit value that wraps past 32767 counts/s. Window, quantum, and wrap are UNVERIFIED against REV firmware; they are
 * parameters so fixtures can sweep them.
 *
 * <p>Feed it with {@link #update} every physics substep (or every loop: the window then sees the nearest older sample).
 * Java 8, SDK-free; not thread-safe.
 */
public final class EncoderModel {
    public static final double DEFAULT_WINDOW_S = 0.05;
    public static final double DEFAULT_QUANTUM_CPS = 20;
    public static final int DEFAULT_WRAP_BITS = 16;
    /**
     * Time tolerance (s) when a sample is compared with the window edge: a sample time built by adding a substep over
     * and over ({@code t += h}) drifts by rounding, so the sample that sits exactly one window back can read a hair
     * newer than the edge. Without the tolerance the window then reached one sample further back and the velocity read
     * one substep long (about 2% high with 1 ms substeps and the 50 ms window). One microsecond is far below any
     * substep or loop period.
     */
    public static final double TIME_TOLERANCE_S = 1e-6;

    private final double countsPerRev, windowS, quantumCps;
    private final int wrapBits;
    /** Ring of (time, counts) samples covering at least the last window. */
    private double[] times = new double[64];
    private long[] counts = new long[64];
    private int head, size;
    private long offset;

    public EncoderModel(double countsPerRev) {
        this(countsPerRev, DEFAULT_WINDOW_S, DEFAULT_QUANTUM_CPS, DEFAULT_WRAP_BITS);
    }

    /** {@code wrapBits} 0 = no wrap; {@code quantumCps} 0 = no extra quantization. */
    public EncoderModel(double countsPerRev, double windowS, double quantumCps, int wrapBits) {
        if (!(countsPerRev > 0) || Double.isInfinite(countsPerRev)) {
            throw new IllegalArgumentException("Encoder counts per revolution must be more than zero, got " + countsPerRev + ".");
        }
        if (!(windowS > 0) || Double.isInfinite(windowS)) {
            throw new IllegalArgumentException("The velocity window must be more than zero seconds, got " + windowS + ".");
        }
        if (!(quantumCps >= 0) || Double.isInfinite(quantumCps)) {
            throw new IllegalArgumentException("The velocity step must be zero or more counts/s, got " + quantumCps + ".");
        }
        if (wrapBits < 0 || wrapBits > 32) {
            throw new IllegalArgumentException("The velocity wrap must be 0 (none) to 32 bits, got " + wrapBits + ".");
        }
        this.countsPerRev = countsPerRev;
        this.windowS = windowS;
        this.quantumCps = quantumCps;
        this.wrapBits = wrapBits;
    }

    public double countsPerRev() {
        return countsPerRev;
    }

    public double windowS() {
        return windowS;
    }

    /** Whole counts for a shaft angle (rad): floor, so a slow turn steps one count at a time. */
    public long countsAt(double shaftRad) {
        return (long) Math.floor(shaftRad / (2 * Math.PI) * countsPerRev);
    }

    /** Records the shaft angle at {@code timeS} (seconds, nondecreasing). */
    public void update(double timeS, double shaftRad) {
        long c = countsAt(shaftRad);
        if (size > 0) {
            int last = (head + size - 1) % times.length;
            if (timeS < times[last]) {
                throw new IllegalArgumentException("Encoder samples must not go back in time (" + timeS + " s after "
                        + times[last] + " s).");
            }
        }
        if (size == times.length) {
            // drop the oldest only when it is no longer needed for the window; otherwise grow
            double oldestNeeded = timeS - windowS + TIME_TOLERANCE_S;
            int second = (head + 1) % times.length;
            if (times[second] <= oldestNeeded) {
                head = second;
                size--;
            } else {
                grow();
            }
        }
        int idx = (head + size) % times.length;
        times[idx] = timeS;
        counts[idx] = c;
        size++;
        // trim samples older than the one at or before (now - window)
        while (size > 2) {
            int next = (head + 1) % times.length;
            if (times[next] <= timeS - windowS + TIME_TOLERANCE_S) {
                head = next;
                size--;
            } else {
                break;
            }
        }
    }

    private void grow() {
        double[] t2 = new double[times.length * 2];
        long[] c2 = new long[times.length * 2];
        for (int i = 0; i < size; i++) {
            t2[i] = times[(head + i) % times.length];
            c2[i] = counts[(head + i) % times.length];
        }
        times = t2;
        counts = c2;
        head = 0;
    }

    /** Counts at the last update, plus any {@link #reset} offset (what {@code getCurrentPosition()} returns). */
    public long position() {
        if (size == 0) return -offset;
        return counts[(head + size - 1) % times.length] - offset;
    }

    /** Zeroes {@link #position()} (STOP_AND_RESET_ENCODER); the velocity window is unchanged. */
    public void reset() {
        offset = size == 0 ? 0 : counts[(head + size - 1) % times.length];
    }

    /**
     * Velocity before quantization and wrap (counts/s): the count change from the newest sample at or before
     * (now - window), or the oldest sample if none is that old yet, divided by the window. "At or before" allows
     * {@link #TIME_TOLERANCE_S} for rounding in the sample times.
     */
    public double windowVelocity() {
        if (size < 2) return 0;
        int newest = (head + size - 1) % times.length;
        double target = times[newest] - windowS + TIME_TOLERANCE_S;
        int ref = head;
        for (int i = 0; i < size; i++) {
            int idx = (head + i) % times.length;
            if (times[idx] <= target) ref = idx;
            else break;
        }
        return (counts[newest] - counts[ref]) / windowS;
    }

    /** What the hub reports (counts/s): {@link #windowVelocity()} rounded to the quantum, then wrapped. */
    public double hubVelocity() {
        return wrap(quantize(windowVelocity(), quantumCps), wrapBits);
    }

    /** Rounds to a multiple of {@code quantum} (0 = unchanged). */
    public static double quantize(double v, double quantum) {
        if (!(quantum > 0)) return v;
        return Math.round(v / quantum) * quantum;
    }

    /** Wraps a whole value into a signed {@code bits}-bit range (0 = unchanged): 32768 wraps to -32768 for 16 bits. */
    public static double wrap(double v, int bits) {
        if (bits <= 0 || bits >= 64) return v;
        long span = 1L << bits;
        long half = span >> 1;
        long x = Math.round(v);
        long m = ((x + half) % span + span) % span - half;
        return m;
    }
}
