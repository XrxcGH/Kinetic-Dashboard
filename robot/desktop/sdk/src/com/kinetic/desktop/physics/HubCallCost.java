package com.kinetic.desktop.physics;

import com.kinetic.desktop.hardware.SimHub;

import java.util.Collections;
import java.util.Map;
import java.util.WeakHashMap;

/**
 * The time a robot's hub calls take (spec §4.3 "Hub timing"; the user's answer after FS0: loop periods match a real
 * robot in lockstep and paced runs). Every hub transaction the desktop SDK makes (a read, a write, or a bulk read;
 * {@link SimHub.CallListener}) costs the calling thread the time it would block on a robot, by how the hub is reached
 * ({@link Link}). The host takes what the OpMode thread owes at each yield point ({@link #takeOwedNanos}): in lockstep
 * it moves simulated time by that much, and paced it waits that long, so a loop that makes twelve separate encoder
 * reads runs as slowly as on the robot and bulk caching speeds it up the same way.
 *
 * <p>{@link #MIN_LOOP_NANOS} keeps the flat pacing the FS0 answer set (500 µs) as the floor of a loop that makes no hub
 * call, so a lockstep loop always moves time forward.
 *
 * <p>The costs are estimates (UNVERIFIED against a measured hub; FIRST and REV publish no figures): a Control Hub's own
 * module answers over its internal link; an Expansion Hub behind a Control Hub answers over RS-485, slower; an
 * Expansion Hub on a phone's USB sits between. They are parameters ({@link #setCost}) so measurements from a real
 * robot's loop-time page can replace them. Thread-safe.
 */
public final class HubCallCost implements SimHub.CallListener {
    /** How a hub is reached from the Robot Controller. */
    public enum Link { EMBEDDED, RS485, USB }

    /** The floor of one loop (ns): the FS0 answer's flat pacing. */
    public static final long MIN_LOOP_NANOS = 500000L;

    /** Estimated costs (µs) by link: a read, a write, and a bulk read. */
    static final double[][] DEFAULT_COST_US = {
            {1300, 1300, 1500}, // EMBEDDED
            {2500, 2500, 3000}, // RS485
            {2000, 2000, 2400}, // USB
    };

    private final double[][] costUs = new double[3][];
    private final Map<SimHub, Link> links = Collections.synchronizedMap(new WeakHashMap<SimHub, Link>());
    private final ThreadLocal<long[]> owed = new ThreadLocal<long[]>() {
        @Override
        protected long[] initialValue() {
            return new long[1];
        }
    };
    private volatile long reads, writes, bulkReads, totalNanos;

    public HubCallCost() {
        for (int i = 0; i < 3; i++) costUs[i] = DEFAULT_COST_US[i].clone();
    }

    /** Makes this the desktop SDK's hub call listener. */
    public HubCallCost install() {
        SimHub.setCallListener(this);
        return this;
    }

    /** Removes the listener (calls cost nothing again). */
    public static void uninstall() {
        SimHub.setCallListener(null);
    }

    /** How {@code hub} is reached (by default a hub whose USB text says "embedded" is EMBEDDED, others RS485). */
    public void setLink(SimHub hub, Link link) {
        links.put(hub, link);
    }

    public Link link(SimHub hub) {
        Link l = links.get(hub);
        if (l != null) return l;
        String usb = hub.usbConnection();
        return usb != null && usb.toLowerCase(java.util.Locale.ROOT).contains("embedded") ? Link.EMBEDDED : Link.RS485;
    }

    /** Sets the costs of one link (µs, zero or more each). */
    public synchronized void setCost(Link link, double readUs, double writeUs, double bulkReadUs) {
        if (!(readUs >= 0) || !(writeUs >= 0) || !(bulkReadUs >= 0)) {
            throw new IllegalArgumentException("Hub call costs must be zero or more microseconds.");
        }
        costUs[link.ordinal()] = new double[]{readUs, writeUs, bulkReadUs};
    }

    /** The cost of one call of {@code what} ("read", "write", or "bulk read") on {@code hub} (ns). */
    public long costNanos(SimHub hub, String what) {
        double[] c;
        synchronized (this) {
            c = costUs[link(hub).ordinal()];
        }
        int i = "write".equals(what) ? 1 : "bulk read".equals(what) ? 2 : 0;
        return Math.round(c[i] * 1000.0);
    }

    @Override
    public void onHubCall(SimHub hub, String what) {
        long ns = costNanos(hub, what);
        owed.get()[0] += ns;
        synchronized (this) {
            totalNanos += ns;
            if ("write".equals(what)) writes++;
            else if ("bulk read".equals(what)) bulkReads++;
            else reads++;
        }
    }

    /** What the calling thread's hub calls cost since its last take (ns). */
    public long owedNanos() {
        return owed.get()[0];
    }

    /** Takes what the calling thread owes (ns) and starts its count again. */
    public long takeOwedNanos() {
        long[] o = owed.get();
        long n = o[0];
        o[0] = 0;
        return n;
    }

    /** One loop's time for the calling thread: what it owes, at least {@link #MIN_LOOP_NANOS}; starts the count again. */
    public long takeLoopNanos() {
        return Math.max(MIN_LOOP_NANOS, takeOwedNanos());
    }

    public long reads() {
        return reads;
    }

    public long writes() {
        return writes;
    }

    public long bulkReads() {
        return bulkReads;
    }

    /** Every call's cost, all threads (ns). */
    public long totalNanos() {
        return totalNanos;
    }
}
