// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Arrays;

/**
 * OpMode loop timing over one-second windows, for the {@code Robot/Loop*} topics. A tick is one loop: either robot code
 * called {@code Kinetic.loop()} ({@link #SOURCE_CODE}) or the OpMode called {@code telemetry.update()}
 * ({@link #SOURCE_TELEMETRY}). Code ticks win: telemetry ticks are ignored while a code tick arrived in the last 3 s, so a
 * loop that does both is counted once. A switch of source starts a new window, so a window never mixes the two.
 *
 * <p>Periods (the time between two ticks of the same source) are kept in a preallocated buffer of 512; past 512 periods
 * in one window, every 2nd, then every 4th, ... period is kept, so the mean and maximum stay exact (they use every
 * period) and the 95th percentile is read from an even sample. A period over 2 s (a paused or stalled loop, a
 * breakpoint) is dropped. {@link #tick} never allocates.
 *
 * <p>Not thread-safe: the core calls it under a lock.
 */
public final class LoopTimer {
    public static final int SOURCE_TELEMETRY = 1, SOURCE_CODE = 2;

    static final int CAPACITY = 512;
    static final long WINDOW_NANOS = 1000000000L;
    static final long MAX_PERIOD_NANOS = 2000000000L;
    static final long CODE_HOLD_NANOS = 3000000000L;

    private final long[] periods = new long[CAPACITY];
    /** Periods stored in {@link #periods}. */
    private int stored;
    /** Store every stride-th period (1, 2, 4, ...). */
    private int stride = 1;
    /** Every period of the window (stored or not): count, sum, max. */
    private long count;
    private long sumNanos;
    private long maxNanos;
    /** The window opened at windowStart (the first tick after a reset, a source switch, or nextWindow). */
    private boolean windowStarted;
    private long windowStart;

    private boolean hasLast;
    private long lastTick;
    private int lastSource;
    private boolean codeSeen;
    private long lastCodeTick;

    /**
     * One loop at {@code nowNanos} (System.nanoTime) from a source. Returns false when the tick was ignored (a telemetry
     * tick while robot code times the loop, or an unknown source).
     */
    public boolean tick(long nowNanos, int source) {
        if (source != SOURCE_TELEMETRY && source != SOURCE_CODE) return false;
        if (source == SOURCE_TELEMETRY && codeSeen && nowNanos - lastCodeTick < CODE_HOLD_NANOS) return false;
        if (source == SOURCE_CODE) {
            codeSeen = true;
            lastCodeTick = nowNanos;
        }
        if (hasLast && source != lastSource) {
            // the other source takes over: start over, so no period and no window mixes the two
            clearWindow();
            hasLast = false;
        }
        if (!windowStarted) {
            windowStarted = true;
            windowStart = nowNanos;
        }
        if (hasLast) {
            long p = nowNanos - lastTick;
            if (p >= 0 && p <= MAX_PERIOD_NANOS) record(p);
        }
        hasLast = true;
        lastTick = nowNanos;
        lastSource = source;
        return true;
    }

    private void record(long p) {
        count++;
        sumNanos += p;
        if (p > maxNanos) maxNanos = p;
        if ((count - 1) % stride != 0) return;
        if (stored == CAPACITY) {
            // full: keep every other stored period and halve the rate from now on
            for (int i = 0; i < CAPACITY / 2; i++) periods[i] = periods[2 * i];
            stored = CAPACITY / 2;
            stride *= 2;
            if ((count - 1) % stride != 0) return;
        }
        periods[stored++] = p;
    }

    /** True when a one-second window has closed and holds at least one period. */
    public boolean due(long nowNanos) {
        return windowStarted && count > 0 && nowNanos - windowStart >= WINDOW_NANOS;
    }

    /** Mean period of the window in ms (NaN when it holds none). */
    public double meanMs() {
        return count == 0 ? Double.NaN : sumNanos / (double) count / 1e6;
    }

    /** 95th percentile period of the window in ms (NaN when it holds none). Sorts the buffer in place. */
    public double p95Ms() {
        if (stored == 0) return Double.NaN;
        Arrays.sort(periods, 0, stored);
        int i = (int) Math.ceil(0.95 * stored) - 1;
        if (i < 0) i = 0;
        return periods[i] / 1e6;
    }

    /** Longest period of the window in ms (NaN when it holds none). */
    public double maxMs() {
        return count == 0 ? Double.NaN : maxNanos / 1e6;
    }

    /** Loops per second over the window (1000 / mean), NaN when it holds none. */
    public double hz() {
        return count == 0 || sumNanos <= 0 ? Double.NaN : count * 1e9 / sumNanos;
    }

    /** Periods in the window (stored or not). */
    public long count() {
        return count;
    }

    /** Starts the next window at {@code nowNanos}; the tick chain continues (the next period is measured as usual). */
    public void nextWindow(long nowNanos) {
        clearWindow();
        windowStarted = true;
        windowStart = nowNanos;
    }

    /** Forgets everything (on every OpMode state change): the next tick starts a new chain and a new window. */
    public void reset() {
        clearWindow();
        hasLast = false;
        codeSeen = false;
        lastSource = 0;
    }

    private void clearWindow() {
        stored = 0;
        stride = 1;
        count = 0;
        sumNanos = 0;
        maxNanos = 0;
        windowStarted = false;
    }

    /** The buffer itself (tests check that it is never reallocated). */
    long[] buffer() {
        return periods;
    }
}
