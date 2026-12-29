package com.kinetic.ftc;

import java.util.ArrayList;
import java.util.List;

/**
 * The clock of Kinetic's gamepad code in these checks: compile-ftc.ps1 puts it in place of System.nanoTime(),
 * KineticCore.monoMs(), and Thread.sleep() there. It is the real time until {@link #step()}. After that, time passes only
 * in {@link #pass}, on the caller's thread: one thread runs at a time, and each gets all the real time it needs before the
 * clock goes on. So a check sees the same on a slow computer.
 */
public final class LoopClock {
    /** A thread that does not come back within this real time hangs. */
    private static final long LIMIT_MS = 30000;
    private static final Object LOCK = new Object();
    private static final List<Sleeper> SLEEPERS = new ArrayList<Sleeper>();
    private static final List<Task> TASKS = new ArrayList<Task>();
    private static boolean stepped;
    private static long now;

    private static final class Sleeper {
        final Thread thread = Thread.currentThread();
        long until;
        boolean awake;
    }

    private static final class Task {
        long everyNanos, next;
        GamepadLoopCheck.Rig.Step step;
    }

    interface Condition {
        boolean met();
    }

    /** From now on, time passes only in {@link #pass}. */
    static void step() {
        synchronized (LOCK) {
            now = System.nanoTime();
            stepped = true;
        }
    }

    public static long nanoTime() {
        synchronized (LOCK) {
            return stepped ? now : System.nanoTime();
        }
    }

    public static long ms() {
        return nanoTime() / 1000000L;
    }

    public static void sleep(long ms) throws InterruptedException {
        synchronized (LOCK) {
            if (stepped) {
                Sleeper s = new Sleeper();
                s.until = now + ms * 1000000L;
                SLEEPERS.add(s);
                LOCK.notifyAll();
                try {
                    while (!s.awake) LOCK.wait();
                } finally {
                    SLEEPERS.remove(s);
                }
                return;
            }
        }
        Thread.sleep(ms);
    }

    /** Runs step now and then every ms of this clock, on the thread that lets time pass. */
    static void every(int ms, GamepadLoopCheck.Rig.Step step) {
        Task t = new Task();
        t.everyNanos = ms * 1000000L;
        t.next = nanoTime();
        t.step = step;
        TASKS.add(t);
    }



    /** Lets time pass: runs each step and wakes each sleeping thread at its time, one after the other. */
    static void pass(long ms) throws Exception {
        long end = nanoTime() + ms * 1000000L;
        while (true) {
            Task task = null;
            for (Task t : TASKS) if (t.next <= end && (task == null || t.next < task.next)) task = t;
            Thread woken = null;
            synchronized (LOCK) {
                Sleeper first = null;
                for (Sleeper s : SLEEPERS) if (!s.awake && s.until <= end && (first == null || s.until < first.until)) first = s;
                if (first != null && (task == null || first.until < task.next)) {
                    now = Math.max(now, first.until);
                    first.awake = true;
                    LOCK.notifyAll();
                    woken = first.thread;
                } else {
                    now = task == null ? end : Math.max(now, task.next);
                }
            }
            if (woken != null) {
                awaitAsleep(woken);
            } else if (task != null) {
                task.next += task.everyNanos;
                task.step.run();
            } else {
                return;
            }
        }
    }

    /** Ends the thread's sleep without letting time pass. */
    static void wake(Thread thread) {
        synchronized (LOCK) {
            for (Sleeper s : SLEEPERS) if (s.thread == thread) s.awake = true;
            LOCK.notifyAll();
        }
    }

    static boolean asleep(Thread thread) {
        synchronized (LOCK) {
            for (Sleeper s : SLEEPERS) if (s.thread == thread && !s.awake) return true;
            return false;
        }
    }

    static int sleeping() {
        synchronized (LOCK) {
            return SLEEPERS.size();
        }
    }

    private static void awaitAsleep(final Thread thread) throws InterruptedException {
        await(thread.getName() + " sleeps or ends", new Condition() {
            @Override
            public boolean met() {
                return asleep(thread) || !thread.isAlive();
            }
        });
    }

    /** Waits in real time, without letting this clock go on. */
    static void await(String what, Condition c) throws InterruptedException {
        long end = System.nanoTime() + LIMIT_MS * 1000000L;
        synchronized (LOCK) {
            while (!c.met()) {
                if (System.nanoTime() > end) throw new AssertionError("not within " + LIMIT_MS / 1000 + " s: " + what);
                LOCK.wait(1);
            }
        }
    }

    private LoopClock() {
    }
}