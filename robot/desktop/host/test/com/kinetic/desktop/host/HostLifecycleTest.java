package com.kinetic.desktop.host;

import com.kinetic.desktop.TestRobot;
import com.kinetic.desktop.host.testcode.HostIterativeOpMode;
import com.kinetic.desktop.host.testcode.HostLinearOpMode;
import com.kinetic.desktop.host.testcode.HostSleepOpMode;
import com.kinetic.desktop.host.testcode.HostStaticInitOpMode;
import com.kinetic.desktop.host.testcode.HostStuckOpMode;
import com.kinetic.desktop.host.testcode.HostThrowingOpMode;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.junit.After;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The OpMode host on the test JVM's simulated robot, stepped in lockstep from the test thread: the lifecycle golden
 * sequences (which yield points each OpMode reaches, in order), STOP during {@code sleep}, an exception in
 * {@code loop}, a stuck OpMode, and discovery ({@code @Disabled} skipped, static initializers not run).
 */
public class HostLifecycleTest {
    private SimHost host;
    private final Recorder events = new Recorder();

    /** Everything the host reported, as "kind: detail" lines. */
    static final class Recorder implements SimHost.Listener {
        final List<String> lines = new CopyOnWriteArrayList<String>();
        final List<Throwable> errors = new CopyOnWriteArrayList<Throwable>();
        volatile StackTraceElement[] stuckStack;
        volatile String stuckMessage;

        @Override public void opModeState(String opMode, String state) { lines.add("state: " + opMode + " " + state); }

        @Override public void opModeError(String opMode, String message, Throwable error) {
            lines.add("error: " + opMode + " " + message);
            errors.add(error);
        }

        @Override public void stuck(String opMode, String message, StackTraceElement[] stack) {
            lines.add("stuck: " + opMode);
            stuckStack = stack;
            stuckMessage = message;
        }

        @Override public void notice(String text) { lines.add("notice: " + text); }

        List<String> starting(String prefix) {
            List<String> out = new ArrayList<String>();
            for (String l : lines) if (l.startsWith(prefix)) out.add(l);
            return out;
        }
    }

    private SimHost start(SimHost.Options o) throws Exception {
        host = new SimHost(o.robot(TestRobot.get()).mode(SimClock.Mode.LOCKSTEP).binder(ConfigBinder.empty())
                .listener(events)).start();
        return host;
    }

    @After public void closeHost() {
        HostStuckOpMode.release = true;
        if (host != null) host.close();
        RobotLog.clearGlobalErrorMsg();
    }

    @Test public void linearGoldenSequence() throws Exception {
        start(new SimHost.Options());
        HostLinearOpMode.calls.clear();
        host.clock().trace(HostLinearOpMode.class);
        host.init("Host: Linear");
        steps(5);
        assertEquals(Arrays.asList("runOpMode"), HostLinearOpMode.calls);
        host.startOpMode();
        stepUntil(() -> HostLinearOpMode.calls.contains("end"), 100);
        host.clock().stopTrace();
        stepUntil(() -> host.activeOpMode() == null, 100);

        assertEquals(Arrays.asList("TELEMETRY_UPDATE", "WAIT_FOR_START x5", "SLEEP x3",
                "OP_MODE_IS_ACTIVE", "IDLE", "OP_MODE_IS_ACTIVE", "IDLE", "OP_MODE_IS_ACTIVE", "IDLE",
                "OP_MODE_IS_ACTIVE", "TELEMETRY_UPDATE"), runs(host.clock().traced()));
        assertEquals(Arrays.asList("runOpMode", "started", "end"), HostLinearOpMode.calls);
        assertEquals("sleep(3) takes 3 ms of simulated time", 0.003, HostLinearOpMode.sleptSeconds, 1e-9);
        assertEquals(Arrays.asList("state: Host: Linear INIT", "state: Host: Linear RUNNING", "state: Host: Linear STOPPED"),
                events.starting("state:"));
    }

    @Test public void iterativeGoldenSequence() throws Exception {
        start(new SimHost.Options());
        HostIterativeOpMode.calls.clear();
        host.clock().trace(HostIterativeOpMode.class);
        host.init("Host: Iterative");
        steps(4);
        host.startOpMode();
        steps(4);
        host.stopOpMode();
        stepUntil(() -> HostIterativeOpMode.calls.contains("stop"), 100);
        host.clock().stopTrace();
        stepUntil(() -> host.activeOpMode() == null, 100);

        // one init_loop() right after init() and one per step; START's step runs start() and the first loop(); an
        // iterative OpMode's telemetry.update() is not a yield point (its loop() runs to the end, as on a robot)
        assertEquals(Arrays.asList("init", "init_loop x5", "start", "loop x4", "stop"), runs(HostIterativeOpMode.calls));
        assertEquals(Arrays.asList("INIT_LOOP x5", "LOOP x4"), runs(host.clock().traced()));
        assertEquals(Arrays.asList("state: Host: Iterative INIT", "state: Host: Iterative RUNNING",
                "state: Host: Iterative STOPPED"), events.starting("state:"));
    }

    @Test public void lockstepTimeMovesOneStepPerCycle() throws Exception {
        start(new SimHost.Options().stepMillis(2));
        long t0 = host.clock().nanoTime();
        steps(10);
        assertEquals(20_000_000L, host.clock().nanoTime() - t0);
    }

    @Test public void realTimePacesTheOpModeThreadAndHoldsTheTimer() throws Exception {
        host = new SimHost(new SimHost.Options().robot(TestRobot.get()).mode(SimClock.Mode.REAL_TIME)
                .binder(ConfigBinder.empty()).listener(events)).start();
        if (System.getProperty("os.name", "").startsWith("Windows")) assertTrue(TimerHold.held());
        HostIterativeOpMode.calls.clear();
        host.run();
        host.init("Host: Iterative");
        long end = System.nanoTime() + 2_000_000_000L;
        while (!HostIterativeOpMode.calls.contains("init") && System.nanoTime() < end) Thread.sleep(5);
        host.startOpMode();
        while (!HostIterativeOpMode.calls.contains("loop") && System.nanoTime() < end) Thread.sleep(5);
        int before = count(HostIterativeOpMode.calls, "loop");
        Thread.sleep(500);
        int loops = count(HostIterativeOpMode.calls, "loop") - before;
        // paced at 500 µs a loop: at most about 1,000 loops in 500 ms (a free-running loop makes millions)
        assertTrue(loops + " loops in 500 ms", loops > 20 && loops < 1500);
        host.close();
        assertTrue(HostIterativeOpMode.calls.toString(), HostIterativeOpMode.calls.contains("stop"));
    }

    private static int count(List<String> l, String what) {
        int n = 0;
        for (String s : l) if (s.equals(what)) n++;
        return n;
    }

    @Test public void stopDuringSleepEndsTheSleepAtOnce() throws Exception {
        start(new SimHost.Options());
        HostSleepOpMode.calls.clear();
        host.init("Host: Sleep");
        steps(3);
        host.startOpMode();
        stepUntil(() -> HostSleepOpMode.calls.contains("sleeping"), 50);
        steps(5);
        long simBefore = host.clock().nanoTime();
        long wallBefore = System.nanoTime();
        host.stopOpMode();
        stepUntil(() -> host.activeOpMode() == null, 2000);
        assertEquals(Arrays.asList("sleeping", "woke, stop requested: true"), HostSleepOpMode.calls);
        assertTrue("STOP took " + (host.clock().nanoTime() - simBefore) / 1e6 + " ms of simulated time",
                host.clock().nanoTime() - simBefore < 100_000_000L);
        assertTrue("STOP took " + (System.nanoTime() - wallBefore) / 1e6 + " ms on the wall clock",
                System.nanoTime() - wallBefore < 3_000_000_000L);
        assertTrue(events.starting("error:").isEmpty());
    }

    @Test public void exceptionInLoopIsReportedAndTheSimulatorKeepsRunning() throws Exception {
        start(new SimHost.Options());
        HostThrowingOpMode.loops = 0;
        host.init("Host: Throws");
        steps(3);
        host.startOpMode();
        stepUntil(() -> HostThrowingOpMode.loops >= 3 && host.activeOpMode() == null, 200);

        List<String> errors = events.starting("error:");
        assertEquals(events.lines.toString(), 1, errors.size());
        assertTrue(errors.get(0), errors.get(0).startsWith("error: Host: Throws " + HostLog.USER_CODE_EXCEPTION));
        Throwable t = events.errors.get(0);
        assertNotNull(t);
        boolean found = false;
        for (Throwable c = t; c != null; c = c.getCause()) found |= HostThrowingOpMode.MESSAGE.equals(c.getMessage());
        assertTrue(String.valueOf(t), found);

        // the run goes on: another OpMode starts on the same host
        HostIterativeOpMode.calls.clear();
        host.init("Host: Iterative");
        stepUntil(() -> HostIterativeOpMode.calls.contains("init_loop"), 50);
        assertTrue(host.isRunning());
        host.stopOpMode();
        stepUntil(() -> host.activeOpMode() == null, 100);
    }

    @Test public void stuckOpModeIsReportedAndEndsTheRun() throws Exception {
        start(new SimHost.Options().stuckGraceMillis(300));
        holdStuckOpMode();
        host.init("Host: Stuck");
        stepUntil(() -> HostStuckOpMode.spinning, 20);
        steps(2);
        host.stopOpMode();
        Thread stepper = new Thread(() -> {
            try {
                host.step();
            } catch (InterruptedException ignored) {
                // the watchdog ends the step
            }
        }, "test stepper");
        stepper.start();
        stepper.join(10_000);
        assertFalse("the stuck stop did not end", stepper.isAlive());
        assertEquals("stuck", host.stopReason());
        assertFalse(host.isRunning());
        assertEquals(Arrays.asList("stuck: Host: Stuck"), events.starting("stuck:"));
        assertTrue(HostStuckOpMode.spinning);
        boolean inOpMode = false;
        for (StackTraceElement e : events.stuckStack) inOpMode |= e.getClassName().equals(HostStuckOpMode.class.getName());
        assertTrue(Arrays.toString(events.stuckStack), inOpMode);
        assertTrue("FIRST's stuck-code monitor reports it, not the fallback: " + events.stuckMessage,
                events.stuckMessage.contains("FIRST's stuck-code check gave up on it"));
    }

    @Test public void closingWhileAnOpModeIgnoresStopReportsItAndReturns() throws Exception {
        // a stop limit past two seconds: closing must wait for the watchdog, not give up and leave the loop stuck
        host = new SimHost(new SimHost.Options().robot(TestRobot.get()).mode(SimClock.Mode.REAL_TIME)
                .binder(ConfigBinder.empty()).listener(events).stuckGraceMillis(2400)).start();
        holdStuckOpMode();
        host.run();
        host.init("Host: Stuck");
        long end = System.nanoTime() + 5_000_000_000L;
        while (!HostStuckOpMode.spinning && System.nanoTime() < end) Thread.sleep(5);
        assertTrue(HostStuckOpMode.spinning);
        Thread closer = new Thread(host::close, "test closer");
        closer.start();
        closer.join(15_000);
        assertFalse("close() did not return", closer.isAlive());
        assertEquals("stuck", host.stopReason());
        assertEquals(Arrays.asList("stuck: Host: Stuck"), events.starting("stuck:"));
    }

    @Test public void discoverySkipsDisabledAndRunsNoStaticInitializer() throws Exception {
        start(new SimHost.Options());
        List<String> names = new ArrayList<String>();
        for (OpModeMeta m : host.opModes()) names.add(m.name);
        assertTrue(names.toString(), names.containsAll(Arrays.asList("Host: Linear", "Host: Iterative", "Host: Static Init")));
        assertFalse(names.toString(), names.contains("Host: Disabled"));
        assertNull("discovery ran a static initializer", System.getProperty(HostStaticInitOpMode.PROPERTY));
    }

    // ------------------------------------------------------------------------------------------------ helpers

    /** Lets a stuck OpMode left by an earlier test finish, then makes the next one ignore STOP. */
    private static void holdStuckOpMode() throws InterruptedException {
        long end = System.nanoTime() + 5_000_000_000L;
        while (HostStuckOpMode.spinning && System.nanoTime() < end) Thread.sleep(5);
        assertFalse("an earlier stuck OpMode is still running", HostStuckOpMode.spinning);
        HostStuckOpMode.release = false;
    }

    private void steps(int n) throws InterruptedException {
        for (int i = 0; i < n; i++) host.step();
    }

    private void stepUntil(BooleanSupplier done, int maxSteps) throws InterruptedException {
        for (int i = 0; i < maxSteps && !done.getAsBoolean(); i++) host.step();
        assertTrue("not reached in " + maxSteps + " steps; events " + events.lines, done.getAsBoolean());
    }

    /** Runs of one label as "LABEL xN" (N above 1). */
    static List<String> runs(List<String> labels) {
        List<String> out = new ArrayList<String>();
        for (int i = 0; i < labels.size(); ) {
            int j = i;
            while (j < labels.size() && labels.get(j).equals(labels.get(i))) j++;
            out.add(j - i == 1 ? labels.get(i) : labels.get(i) + " x" + (j - i));
            i = j;
        }
        return out;
    }
}
