// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.HubReader;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.TestHandler;
import com.kinetic.tuning.KineticTestRunner;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneLimits;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.HardwareMap;

import java.util.Map;

/**
 * Built-in OpMode for the Kinetic Mechanisms page (MECHANISM-TOOLS-SPEC §3.6, task T6): while it is in INIT or running,
 * the app's mechanism tests ({@code testStart} and the other {@code test*} commands for a {@code mechanism} target) run
 * on this robot. Modeled on {@link KineticDeviceTester} and {@link KineticDriveTuning}. Kinetic must be connected;
 * nothing moves until the app starts a test and holds its Run control, and every test stops when the app's heartbeat
 * stops (250 ms), on STOP, at its time cap, on a power-guard trip, or when this OpMode stops. Refused in competition
 * mode (R704): the handler is not registered while Kinetic is off, and the tests refuse to start. Internal: teams select
 * it on the Driver Station; they do not call it.
 *
 * <p><b>Devices.</b> Each {@code testStart} names its motors (with the direction the team's code uses, leader or
 * follower, and the encoder motor) and an optional limit switch in its {@code params}; the test opens them through
 * {@link FtcTuneIO.Devices} (motors set to RUN_WITHOUT_ENCODER and BRAKE, every setting recorded and put back when the
 * test ends). Any motor and digital device in the active configuration works: no names are built in.
 *
 * <p><b>Threads</b> (as {@link KineticDriveTuning}). The runner ({@link KineticTestRunner}) is stepped on this OpMode's
 * thread. {@code testStart} (which opens the devices and changes their modes), {@code testApply}, and {@code testRead}
 * are moved from the connection thread onto this loop, between steps, through {@link KineticDriveTuning.Inbox}; the
 * connection thread waits for the answer, so the protocol is unchanged. STOP, the heartbeat, sample acknowledgments, and
 * Clear stay on the connection thread, so they never wait for this loop.
 *
 * <p><b>Restore.</b> When this OpMode stops (finally block), the handler is removed (the running test stops and its
 * outputs go to zero), the runner zeroes the last test's motors, and the last devices are put back as they were.
 *
 * <p><b>Solo runs</b> (SOLO-TESTING-SPEC §5 Phase C). While this OpMode runs, the solo stall rule can fall back on each
 * motor's rated top speed from the robot configuration's motor type ({@link MechanismTests#ratedSpeeds}).
 */
@TeleOp(name = KineticCore.MECHANISM_TUNING_OPMODE, group = "Kinetic")
public class KineticMechanismTuning extends LinearOpMode {
    /** Loop sleep while no test runs (commands are picked up within this). */
    static final long IDLE_SLEEP_MS = 10;
    /** The Driver Station line is refreshed at most this often. */
    static final long TELEMETRY_MS = 250;
    /** A queued command that this loop has not picked up in this long is refused. */
    static final long PICKUP_MS = 3000;
    /** A command that started on this loop is waited for this long in all. */
    static final long FINISH_MS = 10000;

    private final KineticDriveTuning.Inbox inbox = new KineticDriveTuning.Inbox();
    private String lastLine;
    private long lastTelemetry;

    @Override
    public void runOpMode() {
        KineticCore core = KineticCore.get();
        inbox.open(Thread.currentThread());
        FtcTuneIO.Devices devices = new FtcTuneIO.Devices(hardwareMap);
        HubReader hubs = KineticHooks.hubs();
        KineticTestRunner runner = KineticTestRunner.forMechanism(devices, KineticCore.MECHANISM_TUNING_OPMODE, hubs);
        Handler handler = new Handler(runner, inbox);
        boolean registered = false;
        MechanismTests.RatedSpeeds rated = ratedSpeeds(hardwareMap);
        MechanismTests.ratedSpeeds(rated);
        try {
            while (!isStopRequested()) {
                boolean off = core.off();
                if (off && registered) {
                    core.removeTestHandler(handler); // stops a running test (outputs zero)
                    registered = false;
                } else if (!off && !registered) {
                    core.setTestHandler(handler);
                    registered = true;
                }
                inbox.runPending();
                runner.step();
                showLine(off, runner, devices);
                if (runner.running()) {
                    Thread.yield();
                } else {
                    sleep(IDLE_SLEEP_MS);
                }
            }
        } finally {
            String reason = "The " + KineticCore.MECHANISM_TUNING_OPMODE + " OpMode stopped.";
            inbox.close(reason);
            if (registered) core.removeTestHandler(handler); // stops the test (outputs zero) and detaches
            runner.stopNow(reason);
            devices.restoreLast(); // a backstop: the test's own restore already ran unless something failed
            MechanismTests.ratedSpeeds(null); // the motors belong to this OpMode's hardware map
        }
    }

    /**
     * The rated top encoder speed of each configured motor (ticks/s, from its motor type in the robot configuration), for
     * the solo stall rule; NaN when the motor is missing or its type gives none. Read on this OpMode's thread (testStart
     * runs on its loop); never throws.
     */
    static MechanismTests.RatedSpeeds ratedSpeeds(final HardwareMap hw) {
        return new MechanismTests.RatedSpeeds() {
            @Override
            public double ratedTicksPerSecond(String motor) {
                try {
                    DcMotor m = motor == null ? null : hw.tryGet(DcMotor.class, motor);
                    if (m == null || m.getMotorType() == null) return Double.NaN;
                    double v = m.getMotorType().getAchieveableMaxTicksPerSecond();
                    return v > 0 && !Double.isInfinite(v) ? v : Double.NaN;
                } catch (Throwable t) {
                    return Double.NaN; // an SDK without motor types: the run needs the app's top speed
                }
            }
        };
    }

    /**
     * The Driver Station lines: what the robot is doing, or why it refuses, and under it the output cap every test runs
     * within ("Output cap 0.8", or "Output cap 0.6 (Kinetic default)" when the team's code sets no
     * {@code Kinetic.tuning.maxPower}; SOLO-TESTING-SPEC §5 Phase C). Max speed skips the Kinetic default (a cap the
     * team's code sets still applies), and its start note says so. Competition mode shows only its own line.
     */
    private void showLine(boolean off, KineticTestRunner runner, FtcTuneIO.Devices devices) {
        long now = System.currentTimeMillis();
        if (now - lastTelemetry < TELEMETRY_MS) return;
        lastTelemetry = now;
        String line;
        if (off) {
            line = "Kinetic competition mode is on: mechanism tests are off (R704).";
        } else {
            String test = runner.running() ? runner.runningTest() : null;
            PowerGuard.Trip fault = runner.fault();
            if (test != null) {
                String what = devices.summary();
                line = "Running " + test + (what == null || what.isEmpty() ? "" : " on " + what)
                        + ". STOP on the Driver Station or in Kinetic stops it.";
            } else if (fault != null) {
                line = "Stopped by a fault: " + fault.message;
            } else {
                line = "Ready (" + (isStarted() ? "running" : "INIT") + "): start a test on Kinetic's Mechanisms page.";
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
     * The mechanism {@link TestHandler} KineticCore sees: the runner, with {@code testStart}, {@code testApply}, and
     * {@code testRead} moved onto the OpMode loop through the {@link KineticDriveTuning.Inbox}.
     */
    static final class Handler implements TestHandler {
        final KineticTestRunner runner;
        final KineticDriveTuning.Inbox inbox;

        Handler(KineticTestRunner runner, KineticDriveTuning.Inbox inbox) {
            this.runner = runner;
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
            try {
                return inbox.call(new KineticDriveTuning.Inbox.Work() {
                    @Override
                    public Object run() throws Exception {
                        return runner.handle(type, msg);
                    }
                }, PICKUP_MS, FINISH_MS);
            } catch (IllegalStateException e) {
                throw renamed(e);
            }
        }

        @Override
        public void stopNow(String reason) {
            runner.stopNow(reason);
        }

        /** The commands that run on the OpMode loop (the rest answer on the connection thread at once). */
        static boolean onOpModeThread(String type) {
            return "testStart".equals(type) || "testApply".equals(type) || "testRead".equals(type);
        }

        /** The inbox's pickup refusal names the drive OpMode; this OpMode's name replaces it. */
        static IllegalStateException renamed(IllegalStateException e) {
            String m = e.getMessage();
            String drive = "The " + KineticCore.DRIVE_TUNING_OPMODE + " OpMode did not pick up";
            if (m == null || !m.startsWith(drive)) return e;
            return new IllegalStateException("The " + KineticCore.MECHANISM_TUNING_OPMODE + " OpMode did not pick up"
                    + m.substring(drive.length()));
        }
    }
}
