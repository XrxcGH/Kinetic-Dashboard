package com.kinetic.desktop;

/**
 * The simulator's clock and yield points, seen from the desktop SDK. The OpMode stand-ins call it wherever FIRST's code
 * would sleep, spin, or wait for the event loop; the host installs a {@link Driver} that decides what a yield means
 * (real time, or one lockstep plant step). With no driver installed it behaves like the SDK on a robot: the wall clock,
 * {@code Thread.yield()} for idle, and a 1 ms sleep between iterative loop calls.
 * <p>
 * The clock also drives FIRST's {@code ElapsedTime} (the desktop SDK's stand-in reads {@link #nanoTime()}), so team
 * timers and the SDK's own (the telemetry transmission interval, {@code Deadline}) follow simulated time. A driver
 * whose clock stands still between yield points should answer {@link Driver#nanoTime()} from the wall clock on threads
 * it does not step (FIRST's background threads wait on {@code Deadline}).
 */
public final class SimTime {
    private SimTime() {
    }

    /** Where FIRST's own code yields. */
    public enum Yield {
        /** {@code LinearOpMode.waitForStart()}, once per check while INIT is held. */
        WAIT_FOR_START,
        /** {@code LinearOpMode.opModeIsActive()} while it returns true. */
        OP_MODE_IS_ACTIVE,
        /** {@code LinearOpMode.opModeInInit()} while it returns true (NextFTC's runner loops on it during INIT). */
        OP_MODE_IN_INIT,
        /** {@code LinearOpMode.idle()}. */
        IDLE,
        /** Between two {@code init_loop()} calls of an iterative OpMode. */
        INIT_LOOP,
        /** Between two {@code loop()} calls of an iterative OpMode. */
        LOOP,
        /**
         * {@code telemetry.update()} called by a LinearOpMode's own code, after the update ran (see {@link SimTelemetry}).
         * The wall clock does nothing here, as on a robot; a lockstep host may count it as a step (FS0's rule).
         */
        TELEMETRY_UPDATE
    }

    /** Installed by the host. Calls come from the OpMode's own thread. */
    public interface Driver {
        /** Simulated time in nanoseconds (any origin, monotonic). */
        long nanoTime();

        /**
         * A yield point. Return true when the driver moved simulated time forward itself (lockstep), so the caller only
         * checks its condition again; return false to let the caller wait the way the SDK does (real time).
         */
        boolean yieldPoint(Yield kind) throws InterruptedException;

        /** {@code LinearOpMode.sleep(ms)}: wait this long in simulated time. */
        void sleep(long milliseconds) throws InterruptedException;
    }

    /** The SDK's own behavior on the wall clock. */
    public static final Driver WALL_CLOCK = new Driver() {
        @Override
        public long nanoTime() {
            return System.nanoTime();
        }

        @Override
        public boolean yieldPoint(Yield kind) throws InterruptedException {
            if (kind == Yield.LOOP || kind == Yield.INIT_LOOP) {
                Thread.sleep(1);
            } else if (kind != Yield.WAIT_FOR_START && kind != Yield.TELEMETRY_UPDATE) {
                Thread.yield();
            }
            return false;
        }

        @Override
        public void sleep(long milliseconds) throws InterruptedException {
            Thread.sleep(milliseconds);
        }
    };

    private static volatile Driver driver = WALL_CLOCK;
    /** Telemetry updates a thread made while a library held a lock around them, taken at its next yield point. */
    private static final ThreadLocal<int[]> deferred = new ThreadLocal<int[]>();

    /** Installs the host's driver (null restores the wall clock). */
    public static void install(Driver d) {
        driver = d == null ? WALL_CLOCK : d;
    }

    public static Driver driver() {
        return driver;
    }

    public static long nanoTime() {
        return driver.nanoTime();
    }

    public static boolean yieldPoint(Yield kind) throws InterruptedException {
        takeDeferred();
        return driver.yieldPoint(kind);
    }

    /** A yield point where the SDK method cannot throw: an interrupt is kept as the thread's interrupt flag. */
    public static boolean yieldQuietly(Yield kind) {
        try {
            takeDeferred();
            return driver.yieldPoint(kind);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    public static void sleep(long milliseconds) throws InterruptedException {
        takeDeferred();
        driver.sleep(milliseconds);
    }

    /**
     * Records a {@link Yield#TELEMETRY_UPDATE} this thread reached where it must not park (a library holds a lock that
     * the event loop thread also takes). The thread takes it at its next yield point, just before that one, or at
     * {@link #flushDeferred()}; each deferred update is still exactly one yield.
     */
    public static void deferTelemetryYield() {
        int[] n = deferred.get();
        if (n == null) deferred.set(new int[]{1});
        else n[0]++;
    }

    /** Takes this thread's deferred yield points, if any (the end of a LinearOpMode's {@code runOpMode()}). */
    public static void flushDeferred() {
        try {
            takeDeferred();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** Forgets this thread's deferred yield points (an OpMode that ended with an exception). */
    public static void clearDeferred() {
        deferred.remove();
    }

    private static void takeDeferred() throws InterruptedException {
        int[] n = deferred.get();
        if (n == null) return;
        deferred.remove();
        for (int i = 0; i < n[0]; i++) driver.yieldPoint(Yield.TELEMETRY_UPDATE);
    }
}
