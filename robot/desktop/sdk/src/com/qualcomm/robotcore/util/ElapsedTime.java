package com.qualcomm.robotcore.util;

import com.kinetic.desktop.SimTime;

import java.util.concurrent.TimeUnit;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code ElapsedTime}: every member and behavior of FIRST's class, with
 * time read from the simulator's clock ({@link SimTime#nanoTime()}) instead of {@code System.nanoTime()}. With no host
 * driver installed the simulator's clock is the wall clock, so this behaves exactly as on a robot; in a lockstep run a
 * team's timers (and FIRST's own, such as the telemetry transmission interval) advance with simulated time.
 */
public class ElapsedTime {
    public static final long SECOND_IN_NANO = 1000000000L;
    public static final long MILLIS_IN_NANO = 1000000L;

    protected volatile long nsStartTime;
    protected final double resolution;

    /** The units {@link #time()} and {@link #startTime()} report. */
    public enum Resolution {
        SECONDS,
        MILLISECONDS
    }

    public ElapsedTime() {
        reset();
        this.resolution = SECOND_IN_NANO;
    }

    /** A timer started at {@code startTime}, in nanoseconds of the clock {@link #nsNow()} reads. */
    public ElapsedTime(long startTime) {
        this.nsStartTime = startTime;
        this.resolution = SECOND_IN_NANO;
    }

    public ElapsedTime(Resolution resolution) {
        reset();
        this.resolution = resolution == Resolution.MILLISECONDS ? MILLIS_IN_NANO : SECOND_IN_NANO;
    }

    /** Now, in nanoseconds: the simulator's clock (FIRST's reads {@code System.nanoTime()}). */
    protected long nsNow() {
        return SimTime.nanoTime();
    }

    public long now(TimeUnit unit) {
        return unit.convert(nsNow(), TimeUnit.NANOSECONDS);
    }

    public void reset() {
        nsStartTime = nsNow();
    }

    public double startTime() {
        return nsStartTime / resolution;
    }

    public long startTimeNanoseconds() {
        return nsStartTime;
    }

    public double time() {
        return (nsNow() - nsStartTime) / resolution;
    }

    public long time(TimeUnit unit) {
        return unit.convert(nanoseconds(), TimeUnit.NANOSECONDS);
    }

    public double seconds() {
        return nanoseconds() / (double) SECOND_IN_NANO;
    }

    public double milliseconds() {
        return seconds() * 1000.0;
    }

    public long nanoseconds() {
        return nsNow() - nsStartTime;
    }

    public Resolution getResolution() {
        return resolution == MILLIS_IN_NANO ? Resolution.MILLISECONDS : Resolution.SECONDS;
    }

    private String resolutionStr() {
        if (resolution == SECOND_IN_NANO) return "seconds";
        if (resolution == MILLIS_IN_NANO) return "milliseconds";
        return "unknown units";
    }

    public void log(String label) {
        RobotLog.v(String.format("TIMER: %20s - %1.3f %s", label, time(), resolutionStr()));
    }

    @Override
    public String toString() {
        return String.format("%1.4f %s", time(), resolutionStr());
    }
}
