package com.kinetic.desktop;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * A lockstep {@link SimTime.Driver} for tests, the shape FS2's headless host takes: the OpMode thread runs until a
 * yield point, then waits while the host moves simulated time by one step. Threads other than the OpMode thread are
 * never held.
 */
final class LockstepDriver implements SimTime.Driver {
    private final long stepNanos;
    private volatile long now;
    private volatile boolean released;
    private final Semaphore toOpMode = new Semaphore(0);
    private final Semaphore toHost = new Semaphore(0);
    final List<String> yields = Collections.synchronizedList(new ArrayList<String>());

    LockstepDriver(long stepMs) {
        this.stepNanos = TimeUnit.MILLISECONDS.toNanos(stepMs);
    }

    @Override
    public long nanoTime() {
        return now;
    }

    private static boolean onOpModeThread() {
        return Thread.currentThread().getName().equals("OpModeThread");
    }

    @Override
    public boolean yieldPoint(SimTime.Yield kind) throws InterruptedException {
        if (released || !onOpModeThread()) return false;
        yields.add(kind.name());
        toHost.release();
        toOpMode.acquire();
        return !released;
    }

    @Override
    public void sleep(long milliseconds) throws InterruptedException {
        long until = now + TimeUnit.MILLISECONDS.toNanos(milliseconds);
        while (now < until) {
            if (!yieldPoint(SimTime.Yield.IDLE)) {
                Thread.sleep(1);
                if (released) return;
            }
        }
    }

    /** Waits until the OpMode thread reaches a yield point (it is then held there). */
    void awaitYield() throws InterruptedException {
        if (!toHost.tryAcquire(5, TimeUnit.SECONDS)) throw new AssertionError("the OpMode thread never reached a yield point");
    }

    /** Moves time one step and lets the OpMode thread run to its next yield point. */
    void step() throws InterruptedException {
        now += stepNanos;
        toOpMode.release();
        awaitYield();
    }

    long nowMs() {
        return TimeUnit.NANOSECONDS.toMillis(now);
    }

    /** Lets the OpMode thread run freely (before STOP, so it can finish). */
    void release() {
        released = true;
        toOpMode.release(1000);
    }
}
