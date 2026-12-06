package com.kinetic.auto.fakes.foreign;

import java.util.ArrayList;
import java.util.List;

/**
 * An FTCLib-shaped command scheduler, written from scratch: {@code schedule} initializes a command, {@code run}
 * executes the scheduled ones and finishes those that are done, {@code cancel} ends one as interrupted. Like FTCLib,
 * scheduling a command that belongs to a group throws.
 */
public final class FakeScheduler {
    private static FakeScheduler instance = new FakeScheduler();

    public static FakeScheduler getInstance() {
        return instance;
    }

    /** A fresh scheduler (tests). */
    public static void reset() {
        instance = new FakeScheduler();
    }

    private final List<FtcShapedCommand> scheduled = new ArrayList<FtcShapedCommand>();
    public int schedules;

    public void schedule(FtcShapedCommand c) {
        if (c.grouped) throw new IllegalArgumentException("Commands in a group cannot be scheduled on their own");
        schedules++;
        if (scheduled.contains(c)) return;
        scheduled.add(c);
        c.initialize();
    }

    public boolean isScheduled(FtcShapedCommand c) {
        return scheduled.contains(c);
    }

    public void cancel(FtcShapedCommand c) {
        if (scheduled.remove(c)) c.end(true);
    }

    public void run() {
        for (FtcShapedCommand c : new ArrayList<FtcShapedCommand>(scheduled)) {
            c.execute();
            if (c.isFinished()) {
                scheduled.remove(c);
                c.end(false);
            }
        }
    }
}
