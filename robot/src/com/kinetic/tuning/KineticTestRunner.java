// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.TestHandler;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The shared tuning engine: one active {@link TestProcedure}, stepped from the OpMode loop, and the {@link TestHandler}
 * that the tuning OpMode (or the simulator) registers with {@code KineticCore}. Internal: not a team API. Java 8, no
 * lambdas.
 *
 * <p><b>Use.</b> Build one with {@link #forDrive} or {@link #forMechanism}, register it with
 * {@code KineticCore.setTestHandler} while the OpMode is in INIT or running, call {@link #step()} once per loop (INIT and
 * RUN), and call {@link #stopNow} and unregister it when the OpMode ends.
 *
 * <p><b>Guards, every step, in this order</b> (none waits on anything): STOP (always wins: a {@code testStop} stops the
 * test at once, and a stop request seen by a step ends it before anything is driven); the heartbeat (no
 * {@code testHeartbeat} for 250 ms zeroes every output, "Connection lost"); hold-to-run (a powered test stops when the
 * app's Run control is released); the runner's own time cap (the test's {@code limits.timeoutS} plus a grace, a backstop
 * behind the procedure's own cap); the {@link PowerGuard}; and a NaN or infinity guard on every motor power (a non-finite
 * power is replaced by zero, never sent, and stops the test).
 *
 * <p><b>Solo runs</b> (a testStart whose params carry {@code run}, which the app sends only
 * to a robot with {@code hello.features.soloRun}): each test gets a {@link KineticTestGuard} (the class teams use in
 * their own OpModes), armed at the start with the test's time cap and {@code limits.powerCap}, refused in competition
 * mode. Every step, after the runner's time cap, the guard stops the test on X, B, or BACK on either Driver Station
 * gamepad (other keys stay free for the procedures, which read A, Y, and the D-pad; FF_CHECK's B resume moves to A in
 * a solo run), and, for a procedure that reports its power and speed
 * ({@link GuardFeed}), on power above the cap and on a stall. With
 * {@code Kinetic.tuning.requireHold(true)}, a powered test the app starts any other way than the hold-to-run control is
 * refused, and so is a powered test from an app that sends no {@code run} (it cannot say how the test was started).
 * Rumble and light cues ({@link GamepadFeedback}) mark the start and the end of a powered solo run.
 *
 * <p><b>Output cap note.</b> When {@code limits.powerCap} is above the team's output cap ({@code Kinetic.tuning.maxPower},
 * 0.6 by default), the test runs at the team's cap, and the start note says so (after a battery warning).
 *
 * <p><b>Power guard.</b> One {@link PowerGuard} per test: {@code start} and {@code preRun} (no battery refuses the test)
 * at the start, then every {@link #GUARD_EVERY}th loop the input of every hub the {@link HubReader} names, the current
 * of every driven motor when the current check is on ({@code limits.currentCheck}, opt-in), and the hub warnings about
 * once a second. A trip stops the test through the STOP path with the trip's message, carries {@code fault} in
 * {@code testProgress} and {@code testResult}, and stays latched: new tests are refused until {@code testClearFault}. A
 * null reader reads nothing and never trips. The runner never disables a motor (only the Device Tester does).
 *
 * <p><b>Battery.</b> A powered test is refused below {@link TuneLimits#BATTERY_BLOCK_VOLTS} and starts with a warning
 * below {@link TuneLimits#BATTERY_WARN_VOLTS}; an unknown reading neither blocks nor warns.
 *
 * <p><b>Threads.</b> {@link #handle} runs on the connection thread and {@link #step()} on the OpMode thread; both take
 * the runner's lock, so a command and a loop never interleave ({@code testRebuild} builds the team's follower outside
 * the lock so the loop keeps running, and new tests are refused until it ends). Messages go out through the attached
 * {@link Sink}.
 */
public final class KineticTestRunner implements TestHandler {
    /** The power guard is fed every this many loops (the battery-read rate). */
    public static final int GUARD_EVERY = 5;
    /** No heartbeat for this long stops the test (protocol.ts {@code TEST_HEARTBEAT_TIMEOUT_MS}). */
    public static final long HEARTBEAT_TIMEOUT_NANOS = 250L * 1000000L;
    /** Routine progress at most this often (state changes are always sent). */
    public static final long PROGRESS_NANOS = 200L * 1000000L;
    /** Hub warnings are read at most this often. */
    public static final long WARNINGS_NANOS = 1000L * 1000000L;
    /** A sample chunk is cut every this many loops, or sooner when {@link #CHUNK_ROWS} rows wait. */
    public static final int CHUNK_EVERY = 5;
    public static final int CHUNK_ROWS = 50;

    /** testProgress states (protocol.ts {@code TestRunState}). */
    public static final String STARTING = "starting", RUNNING = "running", DONE = "done", STOPPED = "stopped",
            FAULT = "fault";

    /** The stop reason when the app's heartbeat stops. */
    public static final String CONNECTION_LOST = "Connection lost: no heartbeat from the app for 250 ms, so the motors"
            + " were stopped.";
    /** The stop reason when the hold-to-run control is released. */
    public static final String RELEASED = "The Run control was released, so the test stopped.";
    /** The refusal of a powered solo run that does not use the hold-to-run control when the team's code requires it. */
    public static final String HOLD_REQUIRED = "This robot's code requires holding the button for powered tests"
            + " (Kinetic.tuning.requireHold).";
    /**
     * The same refusal for an app that sends no {@code params.run} (older than the solo rules), which cannot show that the
     * test is held.
     */
    public static final String HOLD_REQUIRED_UPDATE = "This robot's code requires holding the button for powered tests"
            + " (Kinetic.tuning.requireHold): update the Kinetic app to run them.";

    /** The robot side's clock for one family (the IO's clock: System.nanoTime on a robot, simulated time in the sim). */
    public interface Clock {
        long nanoTime();
    }

    private final Object lock = new Object();
    private final TestFamily family;
    private final String opModeName;
    private final HubReader hubs;
    private final PowerGuard.Settings baseSettings = new PowerGuard.Settings();
    private final SampleBuffer samples = new SampleBuffer();
    private final double[] row = new double[SampleBuffer.MAX_COLUMNS];
    private volatile Sink sink;

    // the running test (guarded by lock)
    private TestProcedure proc;
    private String test;
    private Map<String, Object> target;
    private long startNanos;
    private double capS;
    private boolean powered;
    private final List<String> motors = new ArrayList<String>();
    private PowerGuard guard;
    private PowerGuard.Trip fault;
    private long loops;
    private long lastProgress;
    private long lastWarnings;
    private boolean sentRunning;
    private String startNote;
    private Map<String, Object> lastTarget;
    private boolean rebuilding;
    private volatile long lastBeat;
    private volatile boolean held;
    private volatile String stopRequest;
    /** The running test's solo guard (null unless its testStart carried params.run). Guarded by lock. */
    private KineticTestGuard soloGuard;
    /**
     * A cue to play at the next step (set at a solo start and end), or by {@link #stopNow} when the OpMode ends and no
     * step follows. Taken with getAndSet, so it plays once.
     */
    private final AtomicReference<GamepadFeedback.Cue> pendingCue = new AtomicReference<GamepadFeedback.Cue>();

    KineticTestRunner(TestFamily family, String opModeName, HubReader hubs) {
        if (family == null) throw new IllegalArgumentException("KineticTestRunner needs a test family");
        this.family = family;
        this.opModeName = opModeName;
        this.hubs = hubs;
        baseSettings.currentCheck = false; // opt-in (limits.currentCheck)
    }

    /**
     * The drive tests over {@code io}. {@code gamepad} (gamepad1, may be null) drives
     * LOCALIZATION and the FF_CHECK reposition; {@code opModeName} is the registering OpMode ({@code "Kinetic Drive
     * Tuning"}, or null in the simulator); {@code hubs} feeds the power guard (null: no trips); {@code hardwareMap} (the
     * SDK's, as an Object, may be null) builds the team's follower on {@code testRebuild}.
     */
    public static KineticTestRunner forDrive(DriveIO io, GamepadSource gamepad, String opModeName, HubReader hubs,
            Object hardwareMap) {
        if (io == null) throw new IllegalArgumentException("forDrive needs a DriveIO");
        return new KineticTestRunner(new DriveFamily(io, gamepad, hardwareMap), opModeName, hubs);
    }

    /**
     * The mechanism tests over {@code devices}: each test binds a {@link TuneIO} over the
     * devices its params name ({@link MechanismTests.Channels}). {@code opModeName} is the registering OpMode
     * ({@code "Kinetic Mechanism Tuning"}, or null in the simulator); {@code hubs} feeds the power guard (null: no trips).
     */
    public static KineticTestRunner forMechanism(MechanismTests.Devices devices, String opModeName, HubReader hubs) {
        if (devices == null) throw new IllegalArgumentException("forMechanism needs the mechanism devices");
        return new KineticTestRunner(new MechanismFamily(devices), opModeName, hubs);
    }

    // ------------------------------------------------------------------------------------------------ TestHandler

    @Override
    public String targetKind() {
        return family.kind();
    }

    @Override
    public String opModeName() {
        return opModeName;
    }

    @Override
    public HubReader hubReader() {
        return hubs;
    }

    @Override
    public boolean running() {
        synchronized (lock) {
            return proc != null;
        }
    }

    @Override
    public void attach(Sink s) {
        sink = s;
    }

    @Override
    public Object handle(String type, Map<String, Object> msg) throws Exception {
        Map<String, Object> m = msg == null ? Collections.<String, Object>emptyMap() : msg;
        if ("testStart".equals(type)) {
            start(Json.str(m, "test"), map(m.get("target")), map(m.get("params")));
            return Json.obj("test", Json.str(m, "test"));
        } else if ("testStop".equals(type)) {
            String reason = Json.str(m, "reason");
            stopRequest = reason == null || reason.isEmpty() ? "Stopped from the app." : reason;
            stop(stopRequest);
            return null;
        } else if ("testHeartbeat".equals(type)) {
            heartbeat(Json.bool(m, "held", false));
            return null;
        } else if ("testApply".equals(type)) {
            Map<String, Object> a;
            synchronized (lock) { // a test cannot start between the family's running check and the write
                a = family.apply(map(m.get("target")), m.get("value"));
            }
            sendApply(a);
            return a;
        } else if ("testRead".equals(type)) {
            Map<String, Object> a;
            synchronized (lock) {
                a = family.read(map(m.get("target")));
            }
            sendApply(a);
            return a;
        } else if ("testRebuild".equals(type)) {
            return rebuild(Json.str(m, "factory"));
        } else if ("testAck".equals(type)) {
            Double seq = Json.num(m, "seq");
            if (seq == null) throw new IllegalArgumentException("testAck needs a seq");
            samples.ack((int) Math.floor(seq));
            return null;
        } else if ("testResend".equals(type)) {
            resend(m.get("seqs"));
            return null;
        } else if ("testClearFault".equals(type)) {
            clearFault();
            return null;
        }
        throw new IllegalArgumentException("Unknown test command '" + type + "'");
    }

    @Override
    public void stopNow(String reason) {
        try {
            stop(reason == null ? "Stopped." : reason);
        } catch (Throwable ignored) {
            // never throws
        }
        try {
            family.stopDirect();
        } catch (Throwable ignored) {
            // never throws
        }
        playPendingCue(); // the OpMode may never step again: the end cue must not leave the green "running" light on
    }

    /** Plays the pending cue, if any, on both Driver Station gamepads (an event: never per loop). Never throws. */
    private void playPendingCue() {
        GamepadFeedback.Cue cue = pendingCue.getAndSet(null);
        if (cue != null) GamepadFeedback.cueBoth(cue);
    }

    // ------------------------------------------------------------------------------------------------ engine

    /**
     * Starts {@code test} for {@code target} ({@code {kind, group}}) with the testStart {@code params}. Throws with a
     * readable message to refuse: a test already running, a latched fault, an unknown kind, the wrong target kind, no
     * battery (latches a fault), a battery below 12.0 V for a powered test, or the procedure's own refusal.
     */
    public void start(String testKind, Map<String, Object> tgt, Map<String, Object> params) throws Exception {
        synchronized (lock) {
            if (proc != null) {
                throw new IllegalStateException("A " + test + " test is already running: stop it before starting another.");
            }
            if (rebuilding) throw new IllegalStateException("The drive is being rebuilt: start the test when that ends.");
            if (fault != null) {
                throw new IllegalStateException("A fault stopped the last test and is still latched. " + fault.message);
            }
            if (testKind == null || testKind.isEmpty()) throw new IllegalArgumentException("testStart needs a test kind.");
            Map<String, Object> t = testTarget(tgt);
            String kind = Json.str(t, "kind");
            if (!family.kind().equals(kind)) {
                throw new IllegalArgumentException("This tuning OpMode runs " + family.kind() + " tests, not " + kind
                        + " tests.");
            }
            Map<String, Object> p = params == null ? Collections.<String, Object>emptyMap() : params;
            Map<String, Object> limits = TuneLimits.limits(p);
            long now = family.nanoTime();

            PowerGuard.Settings s = settingsFor(limits);
            PowerGuard g = new PowerGuard(s);
            g.start(now);
            PowerGuard.Trip pre = hubs == null ? null : g.preRun(hubs);
            if (pre != null) {
                fault = pre;
                guard = g;
                lastTarget = t;
                send(progressJson(testKind, t, FAULT, 0, pre.message, null), false);
                throw new IllegalStateException(pre.message);
            }

            TestProcedure p0 = family.create(testKind);
            p0.start(p, now); // throws to refuse (the procedure restores what it touched)
            boolean pw = powered(p0);
            double volts = family.batteryVolts();
            String note = null;
            String[] cols = p0.columns();
            double cap = TuneLimits.timeCapS(limits, family.defaultTimeCapS());
            Map<String, Object> run = p.get("run") instanceof Map ? map(p.get("run")) : null;
            KineticTestGuard sg;
            try {
                if (pw && TuneLimits.batteryBlocks(volts)) {
                    throw new IllegalStateException(TuneLimits.batteryBlockMessage(volts));
                }
                if (pw && KineticCore.get().soloRequireHold()) {
                    if (run == null) throw new IllegalStateException(HOLD_REQUIRED_UPDATE);
                    if (!"hold".equals(Json.str(run, "attend"))) throw new IllegalStateException(HOLD_REQUIRED);
                }
                sg = SoloGuards.soloGuard(family, run, p0, limits, cap);
                samples.begin(cols);
            } catch (RuntimeException e) {
                safeStop(p0);
                throw e;
            }
            if (pw && TuneLimits.batteryWarns(volts)) note = TuneLimits.batteryWarnMessage(volts);
            String capNote = pw ? TuneLimits.capNote(limits, SoloGuards.exemptFromDefaultCap(p0)) : null;
            if (capNote != null) note = note == null ? capNote : note + " " + capNote;

            proc = p0;
            test = testKind;
            target = t;
            lastTarget = t;
            startNanos = now;
            capS = cap;
            powered = pw;
            soloGuard = sg;
            if (sg != null && pw) pendingCue.set(GamepadFeedback.Cue.RUNNING);
            motors.clear();
            family.drivenMotors(p, motors);
            guard = g;
            loops = 0;
            lastProgress = now;
            lastWarnings = now;
            sentRunning = false;
            startNote = note;
            lastBeat = now;
            held = true; // testStart is sent while the Run control is pressed
            stopRequest = null;
            family.takeNonFinite();
            send(progressJson(test, target, STARTING, 0, note, null), false);
        }
    }

    /** One loop on the OpMode thread, with the family's clock. Never throws. */
    public void step() {
        long now;
        try {
            now = family.nanoTime();
        } catch (Throwable e) {
            now = System.nanoTime();
        }
        step(now);
    }

    /** One loop at {@code nowNanos} (the family's clock). Never throws. */
    void step(long nowNanos) {
        playPendingCue(); // on the OpMode thread; a cue is an event, never per loop
        synchronized (lock) {
            if (proc == null) return;
            try {
                double elapsed = (nowNanos - startNanos) / 1e9;
                String req = stopRequest;
                if (req != null) {
                    end(STOPPED, req, null, nowNanos);
                    return;
                }
                if (nowNanos - lastBeat >= HEARTBEAT_TIMEOUT_NANOS) {
                    end(STOPPED, CONNECTION_LOST, null, nowNanos);
                    return;
                }
                if (powered && !held) {
                    end(STOPPED, RELEASED, null, nowNanos);
                    return;
                }
                if (elapsed >= capS) {
                    end(FAULT, "The time cap (" + Math.round(capS) + " s) was reached; the test stopped.", null,
                            nowNanos);
                    return;
                }
                KineticTestGuard sg = soloGuard;
                if (sg != null) {
                    double gp = 0, gs = Double.NaN, gt = Double.NaN;
                    if (proc instanceof GuardFeed) {
                        GuardFeed f = (GuardFeed) proc;
                        gp = f.guardPower();
                        gs = f.guardSpeed();
                        gt = f.guardTurnRate();
                    }
                    if (sg.mustStop(GamepadFeedback.pad(1), GamepadFeedback.pad(2), gp, gs, gt)) {
                        end(STOPPED, sg.reason(), null, nowNanos);
                        return;
                    }
                }
                if (loops % GUARD_EVERY == 0) {
                    PowerGuard.Trip trip = feedGuard(nowNanos);
                    if (trip != null) {
                        fault = trip;
                        end(FAULT, trip.message, trip, nowNanos);
                        return;
                    }
                }
                int r = proc.step(nowNanos);
                String bad = family.takeNonFinite();
                int n = row(proc, row);
                if (n > 0) samples.add(row, n);
                loops++;
                if (bad != null) {
                    end(FAULT, bad, null, nowNanos);
                    return;
                }
                if (r != TestProcedure.RUNNING) {
                    end(r == TestProcedure.DONE ? DONE : FAULT, null, null, nowNanos);
                    return;
                }
                if (loops % CHUNK_EVERY == 0 || samples.pendingRows() >= CHUNK_ROWS) flush(CHUNK_ROWS);
                if (!sentRunning) {
                    sentRunning = true;
                    lastProgress = nowNanos;
                    send(progressJson(test, target, RUNNING, elapsed, startNote, progress(proc)), false);
                } else if (nowNanos - lastProgress >= PROGRESS_NANOS) {
                    lastProgress = nowNanos;
                    send(progressJson(test, target, RUNNING, elapsed, null, progress(proc)), true);
                }
            } catch (Throwable e) {
                try {
                    end(FAULT, "The test stopped on an error: " + e, null, nowNanos);
                } catch (Throwable ignored) {
                    proc = null;
                }
            }
        }
    }

    /** Stops the running test now with {@code reason} (state "stopped"); outputs are zero on return. No-op when idle. */
    public void stop(String reason) {
        synchronized (lock) {
            if (proc == null) return;
            long now;
            try {
                now = family.nanoTime();
            } catch (Throwable e) {
                now = startNanos;
            }
            end(STOPPED, reason == null ? "Stopped." : reason, null, now);
        }
    }

    /** {@code testHeartbeat}: the app is there; {@code isHeld} = the hold-to-run control is held. */
    public void heartbeat(boolean isHeld) {
        long now;
        try {
            now = family.nanoTime();
        } catch (Throwable e) {
            now = System.nanoTime();
        }
        lastBeat = now;
        held = isHeld;
        if (!isHeld) {
            synchronized (lock) {
                if (proc != null && powered) end(STOPPED, RELEASED, null, now);
            }
        }
    }

    /** {@code testClearFault}: the student pressed Clear; new tests may start again. */
    public void clearFault() {
        synchronized (lock) {
            if (guard != null) guard.clear();
            fault = null;
        }
    }

    /** The latched power-guard trip, or null. */
    public PowerGuard.Trip fault() {
        synchronized (lock) {
            return fault;
        }
    }

    /**
     * Limits shared by every test of this runner; {@code currentCheck} is off unless a test's {@code limits.currentCheck}
     * turns it on (or the OpMode sets it here). Read at each test start.
     */
    public PowerGuard.Settings powerSettings() {
        return baseSettings;
    }

    /** The running test's kind, or null. */
    public String runningTest() {
        synchronized (lock) {
            return proc == null ? null : test;
        }
    }

    SampleBuffer samples() {
        return samples;
    }

    // ------------------------------------------------------------------------------------------------ internals

    private Map<String, Object> rebuild(String factory) {
        if (!family.canRebuild()) {
            throw new IllegalStateException("testRebuild is for drive targets only: mechanism values take effect at once"
                    + " or at the next INIT.");
        }
        if (factory == null || factory.isEmpty()) throw new IllegalArgumentException("testRebuild needs a factory.");
        synchronized (lock) {
            if (proc != null) throw new IllegalStateException("Stop the running test before rebuilding the drive.");
            if (rebuilding) throw new IllegalStateException("The drive is already being rebuilt.");
            rebuilding = true; // start() refuses until the rebuild ends; the lock is not held while the team code runs
        }
        Map<String, Object> r;
        try {
            r = family.rebuild(factory);
        } finally {
            synchronized (lock) {
                rebuilding = false;
            }
        }
        Object err = r == null ? "The drive could not be rebuilt." : r.get("error");
        if (err != null) throw new IllegalStateException(String.valueOf(err));
        return r;
    }

    private void resend(Object seqs) {
        if (!(seqs instanceof List)) throw new IllegalArgumentException("testResend needs seqs (a list of numbers)");
        for (Object o : (List<?>) seqs) {
            if (!(o instanceof Number)) continue;
            String json = samples.chunkJson(((Number) o).intValue());
            if (json != null) send(json, false);
        }
    }

    /** Ends the running test: zero, restore, last samples, final progress, and the result. Lock held. */
    private void end(String state, String reason, PowerGuard.Trip trip, long nowNanos) {
        TestProcedure p = proc;
        if (p == null) return;
        String endedTest = test;
        Map<String, Object> endedTarget = target;
        double elapsed = Math.max(0, (nowNanos - startNanos) / 1e9);
        proc = null;
        stopRequest = null;
        KineticTestGuard sg = soloGuard;
        soloGuard = null;
        if (sg != null) {
            sg.disarm();
            if (powered) pendingCue.set(DONE.equals(state) ? GamepadFeedback.Cue.DONE : GamepadFeedback.Cue.STOPPED);
        }
        safeStop(p);
        if (!DONE.equals(state)) {
            try {
                family.stopDirect();
            } catch (Throwable ignored) {
                // a broken IO must not stop the report
            }
        }
        family.takeNonFinite();
        try {
            int n = row(p, row);
            if (n > 0) samples.add(row, n);
        } catch (Throwable ignored) {
            // no last row
        }
        flush(Integer.MAX_VALUE);
        Map<String, Object> values;
        try {
            values = p.result();
        } catch (Throwable e) {
            values = Json.obj("resultError", String.valueOf(e));
        }
        String message = reason;
        if (message == null && values != null) {
            Object e = values.get("error");
            if (e == null) e = values.get("note");
            if (e != null) message = String.valueOf(e);
        }
        Map<String, Object> f = trip == null ? null : TestMessages.faultJson(trip);
        send(TestMessages.progressJson(endedTest, endedTarget, state, elapsed, message, null, f), false);
        Map<String, Object> res = Json.obj("t", "testResult", "test", endedTest, "target", endedTarget, "ok",
                DONE.equals(state));
        if (message != null) res.put("message", message);
        res.put("values", values);
        if (f != null) res.put("fault", f);
        send(Json.write(res), false);
    }

    private static void safeStop(TestProcedure p) {
        try {
            p.stopOutputs();
        } catch (Throwable ignored) {
            // stopOutputs never throws
        }
    }

    /** Feeds the power guard once; returns a trip or null. Lock held. */
    private PowerGuard.Trip feedGuard(long now) {
        PowerGuard g = guard;
        HubReader r = hubs;
        if (g == null || r == null) return null;
        PowerGuard.Trip t = null;
        List<String> names = null;
        try {
            names = r.hubNames();
        } catch (Throwable ignored) {
            // unknown: nothing to feed
        }
        if (names != null) {
            for (int i = 0; i < names.size(); i++) {
                String h = names.get(i);
                double v = Double.NaN;
                boolean down = false;
                try {
                    v = r.inputVolts(h);
                    down = r.notResponding(h);
                } catch (Throwable ignored) {
                    // unknown reading
                }
                t = g.hub(h, v, down, now);
            }
        }
        if (g.tripped() == null && motors.size() > 0) {
            for (int i = 0; i < motors.size(); i++) {
                String m = motors.get(i);
                double a = Double.NaN;
                try {
                    a = r.motorAmps(m);
                } catch (Throwable ignored) {
                    // unknown reading
                }
                t = g.motor(m, a, now);
            }
        }
        if (g.tripped() == null && now - lastWarnings >= WARNINGS_NANOS) {
            lastWarnings = now;
            List<String> w = null;
            try {
                w = r.warnings();
            } catch (Throwable ignored) {
                // unknown: changes nothing
            }
            t = g.warnings(w);
        }
        return t != null ? t : g.tripped();
    }

    private PowerGuard.Settings settingsFor(Map<String, Object> limits) {
        PowerGuard.Settings s = new PowerGuard.Settings();
        s.brownoutVolts = baseSettings.brownoutVolts;
        s.motorAmps = baseSettings.motorAmps;
        s.motorMs = baseSettings.motorMs;
        s.brownoutSamples = baseSettings.brownoutSamples;
        s.stopOnUnresponsive = baseSettings.stopOnUnresponsive;
        s.stopOnHubReset = baseSettings.stopOnHubReset;
        s.currentCheck = baseSettings.currentCheck;
        Object cc = limits.get("currentCheck");
        if (cc instanceof Boolean) s.currentCheck = (Boolean) cc;
        double amps = TuneLimits.number(limits, "currentLimitA", Double.NaN);
        if (TuneLimits.finite(amps)) {
            if (amps < 0.1 || amps > 15) throw new IllegalArgumentException("limits.currentLimitA must be 0.1 to 15 A.");
            s.motorAmps = amps;
        }
        return s;
    }

    /** Cuts and sends up to {@code maxRows} pending rows, {@link #CHUNK_ROWS} per chunk. Lock held. */
    private void flush(int maxRows) {
        int left = maxRows;
        while (left > 0) {
            int n = Math.min(CHUNK_ROWS, left);
            int seq = samples.cut(n);
            if (seq < 0) return;
            String json = samples.chunkJson(seq);
            if (json != null) send(json, false);
            left -= n;
        }
    }

    private void sendApply(Map<String, Object> a) {
        Map<String, Object> tgt;
        synchronized (lock) {
            tgt = lastTarget != null ? lastTarget : Json.obj("kind", family.kind(), "group", "");
        }
        Object err = a == null ? null : a.get("error");
        Map<String, Object> res = Json.obj("t", "testResult", "test", null, "target", tgt, "ok", err == null);
        if (err != null) res.put("message", String.valueOf(err));
        res.put("apply", a);
        send(Json.write(res), false);
    }

    private void send(String json, boolean droppable) {
        Sink s = sink;
        if (s == null || json == null) return;
        try {
            s.send(json, droppable);
        } catch (Throwable ignored) {
            // the sink never throws into the loop
        }
    }

    private String progressJson(String t, Map<String, Object> tgt, String state, double elapsedS, String message,
            Map<String, Object> live) {
        Map<String, Object> f = fault == null || !FAULT.equals(state) ? null : TestMessages.faultJson(fault);
        return TestMessages.progressJson(t, tgt, state, elapsedS, message, live, f);
    }

    /** {@code {kind, group}} from the testStart target; kind defaults to the family's, group to "". */
    private Map<String, Object> testTarget(Map<String, Object> tgt) {
        String kind = tgt == null ? null : Json.str(tgt, "kind");
        String group = tgt == null ? null : Json.str(tgt, "group");
        return Json.obj("kind", kind == null ? family.kind() : kind, "group", group == null ? "" : group);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return o instanceof Map ? (Map<String, Object>) o : Collections.<String, Object>emptyMap();
    }

    // ------------------------------------------------------------------------------------------------ procedure probes

    /** Copies the procedure's newest row; the column count, or 0 when none is new (or the procedure failed). */
    static int row(TestProcedure p, double[] dst) {
        try {
            return p.row(dst);
        } catch (Throwable e) {
            return 0;
        }
    }

    /** The procedure's live readouts, or null. */
    static Map<String, Object> progress(TestProcedure p) {
        try {
            return p.progress();
        } catch (Throwable e) {
            return null;
        }
    }

    /** True when the procedure drives outputs (hold-to-run and the battery block apply); true when it cannot say. */
    static boolean powered(TestProcedure p) {
        try {
            return p.powered();
        } catch (Throwable e) {
            return true;
        }
    }
}
