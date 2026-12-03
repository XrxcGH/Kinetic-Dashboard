package com.kinetic.tuning;

import com.kinetic.core.GamepadSource;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.PowerGuard;
import com.kinetic.core.TestHandler;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The shared tuning engine (MECHANISM-TOOLS-SPEC §3.6, DRIVE-TUNING-SPEC §4, DIAGNOSTICS-SPEC §3.4): one active
 * {@link TestProcedure}, stepped from the OpMode loop, and the {@link TestHandler} that the tuning OpMode (or the
 * simulator) registers with {@code KineticCore}. Internal: not a team API. Java 8, no lambdas.
 *
 * <p><b>Use.</b> Build one with {@link #forDrive} or {@link #forMechanism}, register it with {@code KineticCore.setTestHandler} while the OpMode is
 * in INIT or running, call {@link #step()} once per loop (INIT and RUN), and call {@link #stopNow} and unregister it when
 * the OpMode ends.
 *
 * <p><b>Guards, every step, in this order</b> (none waits on anything): STOP (always wins: a {@code testStop} stops the
 * test at once, and a stop request seen by a step ends it before anything is driven); the heartbeat (no
 * {@code testHeartbeat} for 250 ms zeroes every output, "Connection lost"); hold-to-run (a powered test stops when the
 * app's Run control is released); the runner's own time cap (the test's {@code limits.timeoutS} plus a grace, a backstop
 * behind the procedure's own cap); the {@link PowerGuard}; and a NaN or infinity guard on every motor power (a non-finite
 * power is replaced by zero, never sent, and stops the test).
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

    /** The robot side's clock for one family (the IO's clock: System.nanoTime on a robot, simulated time in the sim). */
    public interface Clock {
        long nanoTime();
    }

    /**
     * One target kind's tests. Package-private: the drive tests ({@link #forDrive}) and the mechanism tests
     * ({@link #forMechanism}).
     * Implementations never throw from the methods that return maps or {@code void}.
     */
    interface Family extends Clock {
        /** {@link TestHandler#KIND_DRIVE} or {@link TestHandler#KIND_MECHANISM}. */
        String kind();

        /** A new procedure; throws with a readable message for an unknown or reserved kind. */
        TestProcedure create(String test) throws Exception;

        /** {@code testApply}: {@code {target, before, after, readBack, applies, error}}. */
        Map<String, Object> apply(Map<String, Object> target, Object value);

        /** {@code testRead}: like {@link #apply}, with before = after = readBack. */
        Map<String, Object> read(Map<String, Object> target);

        /** True when {@code testRebuild} applies to this kind (drive only). */
        boolean canRebuild();

        /** {@code testRebuild}: {@code {factory, ok, className, error}}. */
        Map<String, Object> rebuild(String factory);

        /** Zero every output directly (never only through a team follower). */
        void stopDirect();

        /** Names of the motors the test drives, from its params (for the current check). */
        void drivenMotors(Map<String, Object> params, List<String> out);

        /** Battery volts, or NaN when unknown. */
        double batteryVolts();

        /** The time cap (s) when the params give none; the procedure's own default is at most this. */
        double defaultTimeCapS();

        /** A message when a non-finite output was replaced by zero since the last call (then cleared), else null. */
        String takeNonFinite();
    }

    private final Object lock = new Object();
    private final Family family;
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

    KineticTestRunner(Family family, String opModeName, HubReader hubs) {
        if (family == null) throw new IllegalArgumentException("KineticTestRunner needs a test family");
        this.family = family;
        this.opModeName = opModeName;
        this.hubs = hubs;
        baseSettings.currentCheck = false; // opt-in (limits.currentCheck)
    }

    /**
     * The drive tests over {@code io} (DRIVE-TUNING-SPEC §3.5). {@code gamepad} (gamepad1, may be null) drives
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
     * The mechanism tests over {@code devices} (MECHANISM-TOOLS-SPEC §3.6): each test binds a {@link TuneIO} over the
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
            try {
                if (pw && TuneLimits.batteryBlocks(volts)) {
                    throw new IllegalStateException(TuneLimits.batteryBlockMessage(volts));
                }
                samples.begin(cols);
            } catch (RuntimeException e) {
                safeStop(p0);
                throw e;
            }
            if (pw && TuneLimits.batteryWarns(volts)) note = TuneLimits.batteryWarnMessage(volts);

            proc = p0;
            test = testKind;
            target = t;
            lastTarget = t;
            startNanos = now;
            capS = TuneLimits.timeCapS(limits, family.defaultTimeCapS());
            powered = pw;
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
        Map<String, Object> f = trip == null ? null : faultJson(trip);
        send(progressJson(endedTest, endedTarget, state, elapsed, message, null, f), false);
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
        Map<String, Object> f = fault == null || !FAULT.equals(state) ? null : faultJson(fault);
        return progressJson(t, tgt, state, elapsedS, message, live, f);
    }

    private static String progressJson(String t, Map<String, Object> tgt, String state, double elapsedS, String message,
            Map<String, Object> live, Map<String, Object> f) {
        Map<String, Object> m = Json.obj("t", "testProgress", "test", t, "target", tgt, "state", state, "elapsedS",
                Math.round(elapsedS * 1000) / 1000.0);
        String msg = message;
        if (live != null) {
            Map<String, Object> values = new HashMap<String, Object>();
            for (Map.Entry<String, Object> e : live.entrySet()) {
                Object v = e.getValue();
                if ("message".equals(e.getKey())) {
                    if (msg == null && v != null) msg = String.valueOf(v);
                } else if (v instanceof Number && TuneLimits.finite(((Number) v).doubleValue())) {
                    values.put(e.getKey(), ((Number) v).doubleValue());
                }
            }
            if (!values.isEmpty()) m.put("values", values);
        }
        if (msg != null) m.put("message", msg);
        if (f != null) m.put("fault", f);
        return Json.write(m);
    }

    /** {@code {kind, what, value, message}} (protocol.ts {@code TestFault}); value 0 when the trip has none. */
    static Map<String, Object> faultJson(PowerGuard.Trip t) {
        double v = TuneLimits.finite(t.value) ? Math.round(t.value * 100) / 100.0 : 0;
        return Json.obj("kind", t.kind, "what", t.what, "value", v, "message", t.message);
    }

    /** {@code {kind, group}} from the testStart target; kind defaults to the family's, group to "". */
    private Map<String, Object> testTarget(Map<String, Object> tgt) {
        String kind = tgt == null ? null : Json.str(tgt, "kind");
        String group = tgt == null ? null : Json.str(tgt, "group");
        return Json.obj("kind", kind == null ? family.kind() : kind, "group", group == null ? "" : group);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object o) {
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

    // ------------------------------------------------------------------------------------------------ output guards

    /**
     * A {@link DriveIO} that never sends a non-finite power: when any power in a call is NaN or infinite, every motor
     * gets zero instead and the runner stops the test at the end of the step. No allocation per call.
     */
    static final class GuardedDriveIO implements DriveIO {
        final DriveIO io;
        private double[] zeros;
        private volatile String nonFinite;

        GuardedDriveIO(DriveIO io) {
            this.io = io;
            int n = io.motorCount();
            zeros = new double[Math.max(n, 0)];
        }

        String take() {
            String s = nonFinite;
            nonFinite = null;
            return s;
        }

        @Override
        public int motorCount() {
            return io.motorCount();
        }

        @Override
        public void setPowers(double[] powers) {
            if (powers == null) return;
            for (int i = 0; i < powers.length; i++) {
                if (!TuneLimits.finite(powers[i])) {
                    if (zeros.length != powers.length) zeros = new double[powers.length];
                    io.setPowers(zeros);
                    nonFinite = "A motor power was not a finite number (" + powers[i] + "); the motors were stopped.";
                    return;
                }
            }
            io.setPowers(powers);
        }

        @Override
        public void zeroPowerBrake(boolean brake) {
            io.zeroPowerBrake(brake);
        }

        @Override
        public void wheelPositions(double[] out) {
            io.wheelPositions(out);
        }

        @Override
        public void wheelVelocities(double[] out) {
            io.wheelVelocities(out);
        }

        @Override
        public boolean pose(double[] out) {
            return io.pose(out);
        }

        @Override
        public boolean robotVelocity(double[] out) {
            return io.robotVelocity(out);
        }

        @Override
        public int pods(double[] posOut, double[] velOut) {
            return io.pods(posOut, velOut);
        }

        @Override
        public boolean imuRates(double[] out) {
            return io.imuRates(out);
        }

        @Override
        public double batteryVolts() {
            return io.batteryVolts();
        }

        @Override
        public long nanoTime() {
            return io.nanoTime();
        }

        @Override
        public void prepareForTest() {
            io.prepareForTest();
        }

        @Override
        public void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) {
            io.configureLocalizerForTest(zeroOffsets, forwardDirections);
        }

        @Override
        public void restore() {
            io.restore();
        }
    }

    // ------------------------------------------------------------------------------------------------ drive family

    /** The drive tests ({@link DriveTests}) over a guarded {@link DriveIO}. */
    static final class DriveFamily implements Family {
        final DriveIO raw;
        final GuardedDriveIO io;
        final DriveTests tests;
        final Object hardwareMap;

        DriveFamily(DriveIO io, GamepadSource gamepad, Object hardwareMap) {
            this.raw = io;
            this.io = new GuardedDriveIO(io);
            this.tests = new DriveTests(this.io, gamepad);
            this.hardwareMap = hardwareMap;
        }

        @Override
        public String kind() {
            return KIND_DRIVE;
        }

        @Override
        public TestProcedure create(String test) throws Exception {
            return tests.create(test);
        }

        @Override
        public Map<String, Object> apply(Map<String, Object> target, Object value) {
            return tests.apply(target, value);
        }

        @Override
        public Map<String, Object> read(Map<String, Object> target) {
            return tests.read(target);
        }

        @Override
        public boolean canRebuild() {
            return true;
        }

        @Override
        public Map<String, Object> rebuild(String factory) {
            return tests.rebuild(factory, hardwareMap);
        }

        @Override
        public void stopDirect() {
            FollowerBridge.stopDirect(raw);
        }

        @Override
        public void drivenMotors(Map<String, Object> params, List<String> out) {
            Map<String, Object> m = map(params == null ? null : params.get("motors"));
            for (String k : Arrays.asList("fl", "fr", "bl", "br")) addName(m.get(k), out);
            for (String k : Arrays.asList("left", "right")) {
                Object side = m.get(k);
                if (side instanceof List) {
                    for (Object o : (List<?>) side) addName(o, out);
                } else {
                    addName(side, out);
                }
            }
        }

        private static void addName(Object spec, List<String> out) {
            Object name = spec instanceof Map ? ((Map<?, ?>) spec).get("name") : spec;
            if (name instanceof String && !((String) name).isEmpty() && !out.contains(name)) out.add((String) name);
        }

        @Override
        public double batteryVolts() {
            try {
                return raw.batteryVolts();
            } catch (Throwable e) {
                return Double.NaN;
            }
        }

        @Override
        public long nanoTime() {
            return raw.nanoTime();
        }

        @Override
        public double defaultTimeCapS() {
            return 300; // the longest drive default (LOCALIZATION); each procedure's own cap is shorter or equal
        }

        @Override
        public String takeNonFinite() {
            return io.take();
        }
    }

    // ------------------------------------------------------------------------------------------------ mechanism family

    /**
     * A {@link TuneIO} that never sends a non-finite power: a NaN or infinite power becomes zero on that channel, every
     * other channel this test drives is zeroed too, and the runner stops the test at the end of the step. No allocation
     * per call.
     */
    static final class GuardedTuneIO implements TuneIO {
        final TuneIO io;
        final int channels;
        private volatile String nonFinite;

        GuardedTuneIO(TuneIO io, int channels) {
            this.io = io;
            this.channels = Math.max(channels, 0);
        }

        String take() {
            String s = nonFinite;
            nonFinite = null;
            return s;
        }

        @Override
        public void setPower(int ch, double power) {
            if (!TuneLimits.finite(power)) {
                for (int i = 0; i < channels; i++) io.setPower(i, 0);
                if (ch >= channels) io.setPower(ch, 0);
                nonFinite = "A motor power was not a finite number (" + power + "); the motors were stopped.";
                return;
            }
            io.setPower(ch, power);
        }

        @Override
        public double position(int ch) {
            return io.position(ch);
        }

        @Override
        public double velocity(int ch) {
            return io.velocity(ch);
        }

        @Override
        public double batteryVolts() {
            return io.batteryVolts();
        }

        @Override
        public boolean digital(int ch) {
            return io.digital(ch);
        }

        @Override
        public long nanoTime() {
            return io.nanoTime();
        }

        @Override
        public void prepareForTest(int ch) {
            io.prepareForTest(ch);
        }

        @Override
        public void setFloat(int ch, boolean on) {
            io.setFloat(ch, on);
        }

        @Override
        public String previousRunMode(int ch) {
            return io.previousRunMode(ch);
        }

        @Override
        public void restore() {
            io.restore();
        }
    }

    /** Binds every test's {@link TuneIO} through a {@link GuardedTuneIO}, and reports what the last one replaced. */
    static final class GuardedDevices implements MechanismTests.Devices {
        final MechanismTests.Devices devices;
        volatile GuardedTuneIO last;

        GuardedDevices(MechanismTests.Devices devices) {
            this.devices = devices;
        }

        @Override
        public TuneIO bind(MechanismTests.Channels channels) throws Exception {
            TuneIO io = devices.bind(channels);
            if (io == null) throw new IllegalStateException("The mechanism's devices could not be opened.");
            GuardedTuneIO g = new GuardedTuneIO(io, channels == null ? 0 : channels.motorCount());
            last = g;
            return g;
        }

        @Override
        public long nanoTime() {
            return devices.nanoTime();
        }

        @Override
        public double batteryVolts() {
            return devices.batteryVolts();
        }

        String take() {
            GuardedTuneIO g = last;
            return g == null ? null : g.take();
        }
    }

    /** The mechanism tests ({@link MechanismTests}) over guarded devices. */
    static final class MechanismFamily implements Family {
        final MechanismTests.Devices raw;
        final GuardedDevices devices;
        final MechanismTests tests;

        MechanismFamily(MechanismTests.Devices devices) {
            this.raw = devices;
            this.devices = new GuardedDevices(devices);
            this.tests = new MechanismTests(this.devices);
        }

        @Override
        public String kind() {
            return KIND_MECHANISM;
        }

        @Override
        public TestProcedure create(String test) throws Exception {
            return tests.create(test);
        }

        @Override
        public Map<String, Object> apply(Map<String, Object> target, Object value) {
            return tests.apply(target, value);
        }

        @Override
        public Map<String, Object> read(Map<String, Object> target) {
            return tests.read(target);
        }

        @Override
        public boolean canRebuild() {
            return false;
        }

        @Override
        public Map<String, Object> rebuild(String factory) {
            return Json.obj("factory", factory, "ok", false, "className", null, "error",
                    "testRebuild is for drive targets only.");
        }

        @Override
        public void stopDirect() {
            tests.stopDirect();
        }

        @Override
        public void drivenMotors(Map<String, Object> params, List<String> out) {
            MechanismTests.motorNames(params, out);
        }

        @Override
        public double batteryVolts() {
            try {
                return raw.batteryVolts();
            } catch (Throwable e) {
                return Double.NaN;
            }
        }

        @Override
        public long nanoTime() {
            return raw.nanoTime();
        }

        @Override
        public double defaultTimeCapS() {
            return MechanismTests.LONGEST_DEFAULT_TIMEOUT_S; // SWEEP; each procedure's own cap is shorter or equal
        }

        @Override
        public String takeNonFinite() {
            return devices.take();
        }
    }
}
