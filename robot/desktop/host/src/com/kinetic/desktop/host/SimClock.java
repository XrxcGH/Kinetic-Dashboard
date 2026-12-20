package com.kinetic.desktop.host;

import com.kinetic.desktop.SimTime;
import com.kinetic.desktop.physics.HubCallCost;
import com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import java.util.function.Supplier;

/**
 * The simulator's clock: the {@link SimTime.Driver} the host installs, so FIRST's OpMode code, the desktop SDK, and the
 * plants all read one time.
 *
 * <p><b>Lockstep</b> (headless runs, spec §4.1): simulated time moves only when the host steps it. The OpMode thread
 * runs until it reaches a yield point ({@code waitForStart}, {@code opModeIsActive}, {@code opModeInInit},
 * {@code idle}, {@code sleep}, {@code telemetry.update}, and the iterative loop boundaries) and then parks; the host
 * runs FIRST's event loop, moves time one step, steps the plants, and lets the OpMode thread go to its next yield
 * point. The OpMode never runs at the same time as the event loop or the plants, so a run is repeatable. Only threads
 * named {@code OpModeThread} (the SDK's OpMode thread) park; any other thread runs on the wall clock, with a notice.
 * When the OpMode thread runs longer than the stall limit without a yield point, the host keeps time in real time
 * until it yields again, with a notice (the spec's fallback).
 *
 * <p><b>Real time</b> (interactive runs, the default): simulated time is the wall clock from the start of the run.
 * Loop yield points are paced, so an OpMode with no hardware cost does not spin a full core: by what the loop's hub
 * calls cost ({@link HubCallCost#takeLoopNanos}, at least {@value #PACE_MICROS} µs) when a {@link #setCost cost model}
 * is set, else a flat {@value #PACE_MICROS} µs. Other yield points wait out what their hub calls cost.
 *
 * <p><b>Hub call cost in lockstep.</b> With a cost model, each step moves time by what the OpMode thread's hub calls
 * since its last yield point cost, at least one step; so a loop that reads every sensor runs fewer times per simulated
 * second, as on a robot. Without hub calls, time moves one step per yield point.
 *
 * <p>Once a stop is requested for the active OpMode, its thread is never parked again, so it can finish.
 */
public final class SimClock implements SimTime.Driver {
    /** Threads FIRST's OpModes run on (the desktop SDK's OpMode executor names them so). */
    public static final String OP_MODE_THREAD = "OpModeThread";
    /** Real-time pacing per OpMode loop, in microseconds (user's answer after FS0: a flat 500 µs until FS4). */
    public static final long PACE_MICROS = 500;
    /** How long the OpMode thread may run without a yield point before lockstep falls back to real time. */
    public static final long DEFAULT_STALL_MILLIS = 250;

    /** Where time comes from. */
    public enum Mode { LOCKSTEP, REAL_TIME }

    /** A yield point's label in the trace: SimTime's kinds plus the one the host adds. */
    public static final String SLEEP = "SLEEP";

    /** Told about things the user should know (a fallback to real time, a thread outside lockstep). */
    public interface Notices {
        void notice(String text);
    }

    private final Object lock = new Object();
    private final long stepNanos;
    private final long stallNanos;
    private volatile Mode mode;
    private volatile boolean released;
    private volatile Supplier<OpMode> activeOpMode = () -> null;
    private volatile Notices notices = text -> { };
    private volatile HubCallCost cost;
    private long owedNanos; // the parked OpMode thread's hub call cost, guarded by lock

    // lockstep time, and the real-time origin (simulated time = wallOrigin offset + wall clock)
    private volatile long now;
    private volatile long realOffset;

    private Thread parked; // the OpMode thread parked at a yield point, guarded by lock
    private final List<String> trace = Collections.synchronizedList(new ArrayList<String>());
    private volatile boolean tracing;
    private volatile Class<?> traceOnly;
    private volatile long yields;
    private boolean stallNoticed, otherThreadNoticed;
    private volatile boolean stalling;

    /**
     * @param mode       lockstep or real time
     * @param stepMillis the lockstep step (1 ms: one plant step per yield point)
     */
    public SimClock(Mode mode, long stepMillis) {
        this(mode, stepMillis, DEFAULT_STALL_MILLIS);
    }

    public SimClock(Mode mode, long stepMillis, long stallMillis) {
        if (stepMillis < 1) throw new IllegalArgumentException("the step must be at least 1 ms");
        this.mode = mode;
        this.stepNanos = TimeUnit.MILLISECONDS.toNanos(stepMillis);
        this.stallNanos = TimeUnit.MILLISECONDS.toNanos(stallMillis);
        this.realOffset = -System.nanoTime();
    }

    /** The host tells the clock which OpMode is active (its stop request frees a parked thread). */
    void setActiveOpMode(Supplier<OpMode> active) {
        this.activeOpMode = active == null ? () -> null : active;
    }

    void setNotices(Notices n) {
        this.notices = n == null ? text -> { } : n;
    }

    public Mode mode() {
        return mode;
    }

    public long stepNanos() {
        return stepNanos;
    }

    /** Yield points the OpMode thread reached so far. */
    public long yields() {
        return yields;
    }

    /**
     * Starts recording the yield labels the OpMode thread reaches while the active OpMode is of this class (null: any
     * OpMode); clears the record.
     */
    public void trace(Class<?> opModeClass) {
        trace.clear();
        traceOnly = opModeClass;
        tracing = true;
    }

    /** Stops recording (the record stays). */
    public void stopTrace() {
        tracing = false;
    }

    /** The recorded yield labels, oldest first. */
    public List<String> traced() {
        synchronized (trace) {
            return new ArrayList<String>(trace);
        }
    }

    // ------------------------------------------------------------------------------------------------ SimTime.Driver

    @Override
    public long nanoTime() {
        return mode == Mode.LOCKSTEP ? now : System.nanoTime() + realOffset;
    }

    /** Simulated time in milliseconds since the run began. */
    public long millis() {
        return TimeUnit.NANOSECONDS.toMillis(nanoTime());
    }

    @Override
    public boolean yieldPoint(SimTime.Yield kind) throws InterruptedException {
        return yieldAt(kind.name(), kind == SimTime.Yield.WAIT_FOR_START);
    }

    @Override
    public void sleep(long milliseconds) throws InterruptedException {
        if (milliseconds <= 0) return;
        if (mode != Mode.LOCKSTEP || released || !onOpModeThread()) {
            if (mode == Mode.LOCKSTEP && !released) otherThread("slept");
            Thread.sleep(milliseconds);
            return;
        }
        long until = now + TimeUnit.MILLISECONDS.toNanos(milliseconds);
        while (now < until) {
            if (!yieldAt(SLEEP, false)) {
                // no longer in lockstep (stop requested, released, or a fallback): sleep what is left on the wall clock
                long left = TimeUnit.NANOSECONDS.toMillis(until - nanoTime());
                if (left > 0) Thread.sleep(left);
                return;
            }
        }
    }

    private boolean yieldAt(String label, boolean waitForStart) throws InterruptedException {
        if (mode != Mode.LOCKSTEP || released) return pace(label, waitForStart);
        if (!onOpModeThread()) {
            otherThread("reached a yield point");
            return pace(label, waitForStart);
        }
        if (stopRequested()) return pace(label, waitForStart);
        yields++;
        if (tracing && traced(traceOnly)) trace.add(label);
        Thread me = Thread.currentThread();
        HubCallCost c = cost;
        long owed = c == null ? 0 : c.takeOwedNanos();
        synchronized (lock) {
            owedNanos += owed;
            parked = me;
            lock.notifyAll();
            try {
                while (parked == me) {
                    lock.wait(2);
                    if (released || mode != Mode.LOCKSTEP || stopRequested()) {
                        if (parked == me) parked = null;
                        lock.notifyAll();
                        return false;
                    }
                }
            } catch (InterruptedException e) {
                if (parked == me) parked = null;
                lock.notifyAll();
                throw e;
            }
        }
        return true;
    }

    /** Real time: the SDK's own wait, paced at loop yield points; returns false (time was not moved here). */
    private boolean pace(String label, boolean waitForStart) throws InterruptedException {
        if (waitForStart) return false; // LinearOpMode waits on its start notifier, as on a robot
        HubCallCost c = cost;
        if (label.equals("OP_MODE_IS_ACTIVE") || label.equals("OP_MODE_IN_INIT") || label.equals("LOOP")
                || label.equals("INIT_LOOP")) {
            LockSupport.parkNanos(c != null ? c.takeLoopNanos() : TimeUnit.MICROSECONDS.toNanos(PACE_MICROS));
            if (Thread.interrupted()) throw new InterruptedException();
        } else {
            long owed = c == null ? 0 : c.takeOwedNanos();
            if (owed > 0) {
                LockSupport.parkNanos(owed);
                if (Thread.interrupted()) throw new InterruptedException();
            } else if (label.equals("IDLE")) {
                Thread.yield();
            }
        }
        return false;
    }

    /** Owed hub call time the OpMode thread pays as it goes in real time, so a loop with no yield point is paced too. */
    static final long PAY_AS_YOU_GO_NANOS = 1000000L;

    /**
     * After each hub call ({@link SimHost} wraps the cost model's listener): in real time (and in a lockstep stall),
     * the OpMode thread waits out its owed hub time once it reaches {@link #PAY_AS_YOU_GO_NANOS}, as a call blocks on a
     * robot. In lockstep the owed time moves the clock at the next yield point instead.
     */
    void hubCalled() {
        HubCallCost c = cost;
        if (c == null || !onOpModeThread()) return;
        if (mode == Mode.LOCKSTEP && !released && !stalling) return;
        if (c.owedNanos() < PAY_AS_YOU_GO_NANOS) return;
        LockSupport.parkNanos(c.takeOwedNanos());
    }

    /** The hub call cost model that paces the OpMode (null: none, a flat pace and one step per yield point). */
    public void setCost(HubCallCost c) {
        cost = c;
        synchronized (lock) {
            owedNanos = 0;
        }
    }

    private boolean traced(Class<?> only) {
        if (only == null) return true;
        try {
            return only.isInstance(activeOpMode.get());
        } catch (RuntimeException e) {
            return false;
        }
    }

    private boolean stopRequested() {
        try {
            OpMode a = activeOpMode.get();
            return a != null && KineticOpModeAccess.isStopRequested(a);
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static boolean onOpModeThread() {
        return OP_MODE_THREAD.equals(Thread.currentThread().getName());
    }

    private void otherThread(String what) {
        boolean first;
        synchronized (lock) {
            first = !otherThreadNoticed;
            otherThreadNoticed = true;
        }
        if (first) {
            notices.notice("The thread \"" + Thread.currentThread().getName() + "\" " + what + " outside the OpMode thread;"
                    + " it runs on the laptop's clock, so this run may not repeat exactly.");
        }
    }

    // ------------------------------------------------------------------------------------------------ host side

    /** Moves lockstep time one step (the host's loop thread, while the OpMode thread is parked or absent). */
    void advance() {
        if (mode != Mode.LOCKSTEP) return;
        long owed;
        synchronized (lock) {
            owed = owedNanos;
            owedNanos = 0;
        }
        now += Math.max(stepNanos, owed);
    }

    /**
     * Lockstep: lets a parked OpMode thread run to its next yield point and waits for it, or for the active OpMode's
     * thread (just started by INIT) to reach its first one. Returns at once when no OpMode thread is running. When the
     * thread runs past the stall limit without a yield point, simulated time follows the wall clock until it parks
     * again (with one notice); the caller keeps stepping.
     */
    void resumeOpMode() throws InterruptedException {
        awaitOpMode(true);
    }

    /**
     * Lockstep: waits until the OpMode thread is parked at a yield point (one that INIT just started runs to its
     * first one), without letting a parked thread go. Same stall rule as {@link #resumeOpMode()}.
     */
    void awaitOpMode() throws InterruptedException {
        awaitOpMode(false);
    }

    private void awaitOpMode(boolean release) throws InterruptedException {
        if (mode != Mode.LOCKSTEP || released) return;
        // while the OpMode runs without yielding, each step waits about one step of wall time (real time)
        long deadline = System.nanoTime() + (stalling ? stepNanos : stallNanos);
        synchronized (lock) {
            if (release && parked != null) {
                parked = null;
                lock.notifyAll();
            }
            while (parked == null) {
                if (!opModeThreadRunning()) return;
                long left = deadline - System.nanoTime();
                if (left <= 0) {
                    stalled();
                    return;
                }
                lock.wait(Math.max(1, Math.min(2, TimeUnit.NANOSECONDS.toMillis(left))));
            }
            stalling = false;
        }
    }

    /** True while the active OpMode's thread is alive and not stopping (so lockstep waits for it). */
    private boolean opModeThreadRunning() {
        OpMode a;
        try {
            a = activeOpMode.get();
        } catch (RuntimeException e) {
            return false;
        }
        // FIRST's runActiveOpMode starts the thread in the same call that makes an OpMode active
        return a != null && !KineticOpModeAccess.isThreadFinished(a) && !KineticOpModeAccess.isStopRequested(a);
    }

    /** The OpMode thread did not yield in time: catch simulated time up with the wall clock while it runs. */
    private void stalled() {
        stalling = true;
        boolean first = !stallNoticed;
        stallNoticed = true;
        if (first) {
            notices.notice("The OpMode ran " + TimeUnit.NANOSECONDS.toMillis(stallNanos) + " ms without reaching a yield"
                    + " point (opModeIsActive, sleep, idle, telemetry.update), so the simulator kept time in real time"
                    + " until it did. This run may not repeat exactly.");
        }
    }

    /** Ends lockstep for good (the run is ending): a parked thread goes free and later yields run on the wall clock. */
    void release() {
        long t = nanoTime();
        realOffset = t - System.nanoTime();
        released = true;
        mode = Mode.REAL_TIME;
        synchronized (lock) {
            parked = null;
            lock.notifyAll();
        }
    }
}
