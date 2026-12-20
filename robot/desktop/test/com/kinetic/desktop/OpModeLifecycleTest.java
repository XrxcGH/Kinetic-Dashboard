package com.kinetic.desktop;

import com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.junit.After;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** The OpMode lifecycle the host drives: iterative call order, LinearOpMode's waits, stops, failures, and lockstep. */
public class OpModeLifecycleTest {
    @After
    public void wallClock() {
        SimTime.install(SimTime.WALL_CLOCK);
    }

    static final class Iterative extends OpMode {
        final List<String> calls = Collections.synchronizedList(new ArrayList<String>());
        volatile int loops;

        @Override public void init() { calls.add("init"); }
        @Override public void init_loop() { if (!calls.contains("init_loop")) calls.add("init_loop"); }
        @Override public void start() { calls.add("start"); }
        @Override public void loop() { if (loops++ == 0) calls.add("loop"); }
        @Override public void stop() { calls.add("stop"); }
    }

    @Test
    public void iterativeOpModeRunsInTheSdkOrder() throws Exception {
        final Iterative op = new Iterative();
        final TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        host.until("init_loop", 2000, () -> op.calls.contains("init_loop"));
        host.start();
        host.until("loop", 2000, () -> op.loops > 3);
        host.stop();
        assertTrue(KineticOpModeAccess.isThreadFinished(op));
        assertEquals(java.util.Arrays.asList("init", "init_loop", "start", "loop", "stop"), op.calls);
    }

    static final class Linear extends LinearOpMode {
        final List<String> calls = Collections.synchronizedList(new ArrayList<String>());
        volatile int activeLoops;

        @Override
        public void runOpMode() {
            calls.add("init");
            while (opModeInInit()) {
                if (!calls.contains("inInit")) calls.add("inInit");
                idle();
            }
            waitForStart();
            calls.add("started");
            while (opModeIsActive()) {
                activeLoops++;
                sleep(5);
            }
            calls.add("ended");
        }
    }

    @Test
    public void linearOpModeWaitsForStartAndEndsOnStop() throws Exception {
        final Linear op = new Linear();
        final TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        host.until("opModeInInit", 2000, () -> op.calls.contains("inInit"));
        Thread.sleep(20);
        assertFalse("waitForStart returned before START", op.calls.contains("started"));
        host.start();
        host.until("active loops", 2000, () -> op.activeLoops > 2);
        host.stop();
        assertTrue(KineticOpModeAccess.isThreadFinished(op));
        assertEquals(java.util.Arrays.asList("init", "inInit", "started", "ended"), op.calls);
    }

    @Test
    public void stopDuringALongSleepEndsTheOpMode() throws Exception {
        final LinearOpMode op = new LinearOpMode() {
            @Override
            public void runOpMode() {
                waitForStart();
                sleep(60_000);
            }
        };
        TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        host.start();
        host.until("started", 2000, () -> KineticOpModeAccess.isStarted(op));
        long t0 = System.currentTimeMillis();
        host.stop();
        assertTrue("stop took too long", System.currentTimeMillis() - t0 < 2000);
        assertTrue(KineticOpModeAccess.isThreadFinished(op));
    }

    @Test
    public void runOpModeReturningRequestsAStop() throws Exception {
        final LinearOpMode op = new LinearOpMode() {
            @Override
            public void runOpMode() {
                waitForStart();
            }
        };
        final TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        host.start();
        host.until("thread end", 2000, () -> KineticOpModeAccess.isThreadFinished(op));
        assertEquals(1, host.stopRequests);
        host.stop();
    }

    @Test
    public void anExceptionInLoopReachesTheHost() throws Exception {
        final OpMode op = new OpMode() {
            @Override public void init() { }
            @Override public void loop() { throw new IllegalStateException("boom"); }
        };
        final TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        host.start();
        long end = System.currentTimeMillis() + 2000;
        while (KineticOpModeAccess.failure(op) == null && System.currentTimeMillis() < end) Thread.sleep(2);
        assertNotNull(KineticOpModeAccess.failure(op));
        assertEquals("boom", KineticOpModeAccess.failure(op).getMessage());
        try {
            KineticOpModeAccess.throwIfFailed(op);
            throw new AssertionError("throwIfFailed did not rethrow");
        } catch (IllegalStateException expected) {
            // as the SDK's event loop does
        }
        host.stop();
    }

    @Test
    public void getRuntimeFollowsTheSimClock() throws Exception {
        final LockstepDriver driver = new LockstepDriver(10);
        SimTime.install(driver);
        final List<Double> seen = Collections.synchronizedList(new ArrayList<Double>());
        final LinearOpMode op = new LinearOpMode() {
            @Override
            public void runOpMode() {
                resetRuntime();
                waitForStart();
                while (opModeIsActive()) seen.add(getRuntime());
            }
        };
        TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        driver.awaitYield();
        host.start();
        for (int i = 0; i < 5; i++) driver.step();
        List<Double> held = new ArrayList<Double>(seen); // after release() the loop runs free at one time
        driver.release();
        host.stop();
        assertEquals(4, held.size());
        for (int i = 1; i < held.size(); i++) {
            assertEquals("each opModeIsActive call moves one 10 ms step", 0.010, held.get(i) - held.get(i - 1), 1e-9);
        }
    }

    /** The same OpMode under the same lockstep steps makes the same trace, run after run. */
    @Test
    public void lockstepRunsAreRepeatable() throws Exception {
        assertEquals(lockstepTrace(), lockstepTrace());
    }

    private static List<String> lockstepTrace() throws Exception {
        final LockstepDriver driver = new LockstepDriver(5);
        SimTime.install(driver);
        final List<String> trace = Collections.synchronizedList(new ArrayList<String>());
        final LinearOpMode op = new LinearOpMode() {
            @Override
            public void runOpMode() {
                int n = 0;
                while (opModeInInit()) trace.add("init@" + (long) (getRuntime() * 1000) + "#" + n++);
                while (opModeIsActive()) {
                    trace.add("run@" + (long) (getRuntime() * 1000));
                    sleep(12);
                }
            }
        };
        TestHost host = new TestHost(op, new HardwareMap(null, null));
        host.init();
        driver.awaitYield();
        for (int i = 0; i < 4; i++) driver.step();
        host.start();
        for (int i = 0; i < 20; i++) driver.step();
        driver.release();
        host.stop();
        trace.add("yields=" + driver.yields.size());
        return new ArrayList<String>(trace);
    }
}
