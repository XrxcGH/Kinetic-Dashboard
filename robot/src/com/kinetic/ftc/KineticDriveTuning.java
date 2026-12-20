// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.HubReader;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.TestHandler;
import com.kinetic.tuning.KineticTestRunner;
import com.kinetic.tuning.TargetAccess;
import com.kinetic.tuning.TuneLimits;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.Gamepad;

import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Built-in OpMode for the Kinetic Drive Tuning page (DRIVE-TUNING-SPEC §4.2): while it is in INIT or running, the app's
 * drive tests ({@code testStart} and the other {@code test*} commands) run on this robot. Modeled on
 * {@link KineticDeviceTester}. Kinetic must be connected; nothing moves until the app starts a test and holds its Run
 * control, and every test stops when the app's heartbeat stops (250 ms), on STOP, at its time cap, or when this OpMode
 * stops. Refused in competition mode (R704): the handler is not registered while Kinetic is off. Internal: teams select
 * it on the Driver Station; they do not call it.
 *
 * <p><b>Threads</b> (DRIVE-TUNING-SPEC §4.6). The runner ({@link KineticTestRunner}) is stepped on this OpMode's
 * thread. The commands that touch the team's code or the hardware setup ({@code testStart} with its motor, localizer, and
 * IMU binding, {@code testApply} and {@code testRead} through {@code TargetAccess}, and {@code testRebuild} through
 * {@code FollowerBridge.create}) are moved from the connection thread onto this OpMode's loop, between steps: the team's
 * follower is built and its fields are set on the same thread as the SDK's OpMode life cycle, never while a step reads
 * the same devices, and a slow build (an IMU or a Pinpoint initializing) pauses this loop, not the connection's
 * heartbeats. The connection thread waits for the answer, so the protocol is unchanged. STOP, the heartbeat, sample
 * acknowledgments, and Clear stay on the connection thread, so they never wait for the OpMode loop (only a laptop's own
 * moved command, which runs while no test does or between two steps, can delay that laptop's next message).
 */
@TeleOp(name = KineticCore.DRIVE_TUNING_OPMODE, group = "Kinetic")
public class KineticDriveTuning extends LinearOpMode {
    /** Loop sleep while no test runs (commands are picked up within this). */
    static final long IDLE_SLEEP_MS = 10;
    /** The Driver Station line is refreshed at most this often. */
    static final long TELEMETRY_MS = 250;
    /** A queued command that this loop has not picked up in this long is refused. */
    static final long PICKUP_MS = 3000;
    /** A command that started on this loop is waited for this long in all (rebuilds and IMU setup can be slow). */
    static final long FINISH_MS = 20000;

    private final Inbox inbox = new Inbox();
    private String lastLine;
    private long lastTelemetry;

    @Override
    public void runOpMode() {
        KineticCore core = KineticCore.get();
        inbox.open(Thread.currentThread());
        FtcDriveIO io = new FtcDriveIO(hardwareMap);
        HubReader hubs = KineticHooks.hubs();
        KineticTestRunner runner = KineticTestRunner.forDrive(io, new Pads(), KineticCore.DRIVE_TUNING_OPMODE, hubs,
                hardwareMap);
        Handler handler = new Handler(runner, io, inbox);
        boolean registered = false;
        try {
            while (!isStopRequested()) {
                boolean off = core.off();
                if (off && registered) {
                    core.removeTestHandler(handler);
                    registered = false;
                } else if (!off && !registered) {
                    core.setTestHandler(handler);
                    registered = true;
                }
                inbox.runPending();
                runner.step();
                showLine(off, runner, io);
                if (runner.running()) {
                    Thread.yield();
                } else {
                    sleep(IDLE_SLEEP_MS);
                }
            }
        } finally {
            inbox.close("The " + KineticCore.DRIVE_TUNING_OPMODE + " OpMode stopped.");
            if (registered) core.removeTestHandler(handler); // stops the test (outputs zero) and detaches
            runner.stopNow("The " + KineticCore.DRIVE_TUNING_OPMODE + " OpMode stopped.");
            io.restore();
            TargetAccess.bindRoot(TargetAccess.FOLLOWER_ROOT, null); // the follower belongs to this OpMode's hardware
        }
    }

    /**
     * The Driver Station lines: what the robot is doing, or why it refuses, and under it the output cap every test runs
     * within ("Output cap 0.8", or "Output cap 0.6 (Kinetic default)" when the team's code sets no
     * {@code Kinetic.tuning.maxPower}; SOLO-TESTING-SPEC §5 Phase C). Competition mode shows only its own line.
     */
    private void showLine(boolean off, KineticTestRunner runner, FtcDriveIO io) {
        long now = System.currentTimeMillis();
        if (now - lastTelemetry < TELEMETRY_MS) return;
        lastTelemetry = now;
        String line;
        if (off) {
            line = "Kinetic competition mode is on: drive tests are off (R704).";
        } else {
            String test = runner.running() ? runner.runningTest() : null;
            PowerGuard.Trip fault = runner.fault();
            if (test != null) {
                line = "Running " + test + ". STOP on the Driver Station or in Kinetic stops it.";
            } else if (fault != null) {
                line = "Stopped by a fault: " + fault.message;
            } else {
                line = "Ready (" + (isStarted() ? "running" : "INIT") + "): start a test on Kinetic's Drive Tuning page ("
                        + io.summary() + ").";
            }
        }
        String cap = off ? null : TuneLimits.outputCapLine();
        String shown = cap == null ? line : line + "\n" + cap;
        if (shown.equals(lastLine)) return;
        lastLine = shown;
        telemetry.addLine(line);
        if (cap != null) telemetry.addLine(cap);
        telemetry.update();
    }

    // ------------------------------------------------------------------------------------------------ handler

    /**
     * The drive {@link TestHandler} KineticCore sees: the runner, with {@code testStart}, {@code testApply},
     * {@code testRead}, and {@code testRebuild} moved onto the OpMode loop through the {@link Inbox}, and
     * {@code testStart} binding the motors, localizer, and IMU its params name first.
     */
    static final class Handler implements TestHandler {
        final KineticTestRunner runner;
        final FtcDriveIO io;
        final Inbox inbox;

        Handler(KineticTestRunner runner, FtcDriveIO io, Inbox inbox) {
            this.runner = runner;
            this.io = io;
            this.inbox = inbox;
        }

        @Override
        public String targetKind() {
            return runner.targetKind();
        }

        @Override
        public String opModeName() {
            return runner.opModeName();
        }

        @Override
        public HubReader hubReader() {
            return runner.hubReader();
        }

        @Override
        public boolean running() {
            return runner.running();
        }

        @Override
        public void attach(Sink sink) {
            runner.attach(sink);
        }

        @Override
        public Object handle(final String type, final Map<String, Object> msg) throws Exception {
            if (!onOpModeThread(type)) return runner.handle(type, msg);
            return inbox.call(new Inbox.Work() {
                @Override
                public Object run() throws Exception {
                    if ("testStart".equals(type) && !runner.running()) io.configure(params(msg));
                    return runner.handle(type, msg);
                }
            }, PICKUP_MS, FINISH_MS);
        }

        @Override
        public void stopNow(String reason) {
            runner.stopNow(reason);
        }

        /** The commands that run on the OpMode loop (the rest answer on the connection thread at once). */
        static boolean onOpModeThread(String type) {
            return "testStart".equals(type) || "testApply".equals(type) || "testRead".equals(type)
                    || "testRebuild".equals(type);
        }

        @SuppressWarnings("unchecked")
        private static Map<String, Object> params(Map<String, Object> msg) {
            Object p = msg == null ? null : msg.get("params");
            return p instanceof Map ? (Map<String, Object>) p : Collections.<String, Object>emptyMap();
        }
    }

    // ------------------------------------------------------------------------------------------------ inbox

    /**
     * Work handed from another thread to the OpMode loop, which runs it between steps ({@link #runPending}); the caller
     * waits for the answer. Work not picked up within the pickup time is withdrawn and refused; work that started is
     * waited for up to the finish time. Work from the OpMode thread itself runs at once. After {@link #close}, every
     * waiting and new call is refused with the close reason. No SDK classes (testable on a laptop).
     */
    static final class Inbox {
        interface Work {
            Object run() throws Exception;
        }

        static final int PENDING = 0, RUNNING = 1, DONE = 2, WITHDRAWN = 3;

        static final class Task {
            final Work work;
            int state = PENDING;
            Object result;
            Exception error;

            Task(Work work) {
                this.work = work;
            }
        }

        private final ConcurrentLinkedQueue<Task> queue = new ConcurrentLinkedQueue<Task>();
        private volatile Thread owner;
        private volatile String closed;

        void open(Thread opModeThread) {
            owner = opModeThread;
            closed = null;
        }

        /** Runs {@code w} on the OpMode loop and returns its answer; throws its exception, or a refusal. */
        Object call(Work w, long pickupMs, long finishMs) throws Exception {
            if (Thread.currentThread() == owner) return w.run();
            String c = closed;
            if (c != null || owner == null) throw new IllegalStateException(c != null ? c : "The tuning OpMode is not running.");
            Task t = new Task(w);
            queue.add(t);
            if (closed != null) withdraw(t, closed);
            long start = System.nanoTime();
            synchronized (t) {
                while (t.state == PENDING || t.state == RUNNING) {
                    long waited = (System.nanoTime() - start) / 1000000L;
                    long limit = t.state == PENDING ? pickupMs : finishMs;
                    if (waited >= limit) {
                        if (t.state == PENDING) {
                            t.state = WITHDRAWN;
                            t.error = new IllegalStateException("The " + KineticCore.DRIVE_TUNING_OPMODE + " OpMode did"
                                    + " not pick up the command in " + (pickupMs / 1000) + " s: it may be stopping.");
                        } else {
                            throw new IllegalStateException("The command is still running on the robot after "
                                    + (finishMs / 1000) + " s; its result is sent when it ends.");
                        }
                        break;
                    }
                    try {
                        t.wait(Math.max(1, Math.min(limit - waited, 50)));
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        if (t.state == PENDING) t.state = WITHDRAWN;
                        throw new IllegalStateException("Interrupted while waiting for the robot.");
                    }
                }
                if (t.error != null) throw t.error;
                return t.result;
            }
        }

        /** On the OpMode thread: runs every queued call in order. Never throws. Returns how many ran. */
        int runPending() {
            int n = 0;
            Task t;
            while ((t = queue.poll()) != null) {
                synchronized (t) {
                    if (t.state != PENDING) continue;
                    t.state = RUNNING;
                }
                Object r = null;
                Exception err = null;
                try {
                    r = t.work.run();
                } catch (Exception e) {
                    err = e;
                } catch (Throwable e) {
                    err = new IllegalStateException("The command failed on the robot: " + e);
                }
                synchronized (t) {
                    t.result = r;
                    t.error = err;
                    t.state = DONE;
                    t.notifyAll();
                }
                n++;
            }
            return n;
        }

        /** Refuses every waiting and future call with {@code reason}. */
        void close(String reason) {
            closed = reason == null ? "Closed." : reason;
            Task t;
            while ((t = queue.poll()) != null) withdraw(t, closed);
        }

        private static void withdraw(Task t, String reason) {
            synchronized (t) {
                if (t.state != PENDING) return;
                t.state = WITHDRAWN;
                t.error = new IllegalStateException(reason);
                t.notifyAll();
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ gamepads

    /**
     * This OpMode's own {@code gamepad1} and {@code gamepad2} for LOCALIZATION and the FF_CHECK reposition (a Kinetic
     * virtual gamepad arrives here too). Sticks, triggers, and buttons; no touchpad, type, or id.
     */
    final class Pads implements GamepadSource {
        @Override
        public String sample(int slot, double[] out) {
            Gamepad g = slot == 2 ? gamepad2 : gamepad1;
            if (g == null || out == null || out.length < GamepadSnapshot.LENGTH) return null;
            int b = 0;
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_A, g.a);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_B, g.b);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_X, g.x);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_Y, g.y);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_UP, g.dpad_up);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_DOWN, g.dpad_down);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_LEFT, g.dpad_left);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_RIGHT, g.dpad_right);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_BUMPER, g.left_bumper);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_BUMPER, g.right_bumper);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_BACK, g.back);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_START, g.start);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_GUIDE, g.guide);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_STICK_BUTTON, g.left_stick_button);
            b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_STICK_BUTTON, g.right_stick_button);
            GamepadSnapshot.pack(out, g.left_stick_x, g.left_stick_y, g.right_stick_x, g.right_stick_y, g.left_trigger,
                    g.right_trigger, b, 0, 0, 0, 0, 0);
            return "";
        }
    }
}
