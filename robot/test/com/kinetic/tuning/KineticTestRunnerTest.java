package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.TestHandler;
import com.kinetic.tuning.fakes.FakeDriveIO;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import org.junit.Before;
import org.junit.Test;

/**
 * The shared runner (MECHANISM-TOOLS-SPEC §7 "Tuning engine", DRIVE-TUNING-SPEC §8, DIAGNOSTICS-SPEC T14) on fakes with
 * an injected clock: heartbeat, STOP, time cap, hold-to-run, the NaN guard, duplicates, samples, applies, restore, and
 * the PowerGuard hook.
 */
public class KineticTestRunnerTest {
    static final double DT = 0.02;
    static final long MS = 1000000L;

    /** Gains a testApply sets (read through TargetAccess "staticField"). */
    public static final class Gains {
        public static double kV = 0.01;
    }

    /** A hub reader whose readings the test sets. */
    static final class Hubs implements HubReader {
        double volts = 12.6;
        double amps = 2;
        boolean down;
        List<String> warnings = new ArrayList<String>();
        int reads;

        @Override
        public List<String> hubNames() {
            return Arrays.asList("Control Hub", "Expansion Hub 2");
        }

        @Override
        public double inputVolts(String hub) {
            reads++;
            return "Expansion Hub 2".equals(hub) ? volts : 12.6;
        }

        @Override
        public boolean notResponding(String hub) {
            return down;
        }

        @Override
        public double motorAmps(String motor) {
            return amps;
        }

        @Override
        public List<String> warnings() {
            return new ArrayList<String>(warnings);
        }
    }

    /** Collects every message the runner sends. */
    static final class Sink implements TestHandler.Sink {
        final List<Map<String, Object>> msgs = new ArrayList<Map<String, Object>>();
        final List<Boolean> droppable = new ArrayList<Boolean>();

        @Override
        public synchronized void send(String json, boolean drop) {
            msgs.add(Json.parseObject(json));
            droppable.add(drop);
        }

        synchronized List<Map<String, Object>> of(String t) {
            List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
            for (Map<String, Object> m : msgs) if (t.equals(m.get("t"))) out.add(m);
            return out;
        }

        synchronized Map<String, Object> last(String t) {
            List<Map<String, Object>> l = of(t);
            return l.isEmpty() ? null : l.get(l.size() - 1);
        }

        synchronized List<String> states() {
            List<String> out = new ArrayList<String>();
            for (Map<String, Object> m : of("testProgress")) out.add((String) m.get("state"));
            return out;
        }
    }

    FakeDriveIO io;
    Hubs hubs;
    Sink sink;
    KineticTestRunner runner;

    @Before
    public void setUp() {
        io = new FakeDriveIO(4);
        hubs = new Hubs();
        sink = new Sink();
        runner = KineticTestRunner.forDrive(io, null, "Kinetic Drive Tuning", hubs, null);
        runner.attach(sink);
        Gains.kV = 0.01;
    }

    /** VMAX params with a long lane, so the test keeps driving for about 3 s. */
    static Map<String, Object> longLane() {
        return Json.obj("distanceIn", 200.0);
    }

    static Map<String, Object> drive() {
        return Json.obj("kind", "drive", "group", "pedro3");
    }

    static Map<String, Object> startMsg(String test, Map<String, Object> params) {
        return Json.obj("t", "testStart", "test", test, "target", drive(), "params", params);
    }

    void start(String test, Map<String, Object> params) throws Exception {
        runner.handle("testStart", startMsg(test, params));
    }

    /** n loops of DT with a held heartbeat before each step. */
    void loops(int n) {
        for (int i = 0; i < n; i++) {
            runner.heartbeat(true);
            runner.step();
            io.step(DT);
        }
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    // ------------------------------------------------------------------------------------------------ guards

    @Test
    public void noHeartbeatFor250MsZeroesTheOutputs() throws Exception {
        start("VMAX", longLane());
        loops(10);
        assertTrue(io.maxAbsPower() > 0.5);
        runner.heartbeat(true);
        io.nanos += 249 * MS;
        runner.step();
        assertTrue(runner.running());
        io.nanos += MS; // 250 ms after the last heartbeat
        runner.step();
        assertFalse(runner.running());
        assertEquals(0, io.maxAbsPower(), 0);
        Map<String, Object> res = sink.last("testResult");
        assertEquals(KineticTestRunner.CONNECTION_LOST, res.get("message"));
        assertEquals(Boolean.FALSE, res.get("ok"));
        assertEquals(KineticTestRunner.STOPPED, sink.last("testProgress").get("state"));
        assertEquals(1, io.restoreCalls);
    }

    @Test
    public void stopWinsAtOnceAndBeforeAnyLaterStep() throws Exception {
        start("VMAX", Json.obj());
        loops(5);
        int calls = io.setPowersCalls;
        runner.handle("testStop", Json.obj("t", "testStop", "reason", "Esc"));
        assertFalse(runner.running());
        assertEquals(0, io.maxAbsPower(), 0);
        assertEquals("Esc", sink.last("testResult").get("message"));
        int after = io.setPowersCalls;
        assertTrue(after > calls);
        loops(3); // later loops drive nothing
        assertEquals(after, io.setPowersCalls);
        assertEquals(0, io.maxAbsPower(), 0);
        // a stop request seen by a step ends the test before the procedure runs
        start("VMAX", Json.obj());
        loops(2);
        java.lang.reflect.Field f = KineticTestRunner.class.getDeclaredField("stopRequest");
        f.setAccessible(true);
        f.set(runner, "Stopped from the app.");
        int before = io.setPowersCalls;
        runner.heartbeat(true);
        runner.step();
        assertFalse(runner.running());
        for (int i = before; i < io.history.size(); i++) {
            for (double p : io.history.get(i)) assertEquals(0, p, 0);
        }
    }

    @Test
    public void releasingTheRunControlStopsAPoweredTestButNotAHandTest() throws Exception {
        start("VMAX", Json.obj());
        loops(5);
        runner.heartbeat(false);
        assertFalse(runner.running());
        assertEquals(KineticTestRunner.RELEASED, sink.last("testResult").get("message"));
        assertEquals(0, io.maxAbsPower(), 0);
        // a hand push keeps the motors at zero and needs no hold
        start("PUSH_FORWARD", Json.obj());
        for (int i = 0; i < 20; i++) {
            runner.heartbeat(false);
            runner.step();
            io.step(DT);
        }
        assertTrue(runner.running());
        runner.stop("done here");
    }

    @Test
    public void theRunnersTimeCapBacksUpTheProcedure() throws Exception {
        FakeFamily fam = new FakeFamily("mechanism");
        KineticTestRunner r = new KineticTestRunner(fam, null, null);
        r.attach(sink);
        r.start("FOREVER", Json.obj("kind", "mechanism", "group", "lift"), Json.obj("limits", Json.obj("timeoutS", 1)));
        long t0 = fam.now;
        for (int i = 0; i < 200 && r.running(); i++) {
            fam.now = t0 + i * 20 * MS;
            r.heartbeat(true);
            r.step(fam.now);
        }
        assertFalse(r.running());
        long ranMs = (fam.now - t0) / MS;
        assertTrue("ran " + ranMs, ranMs >= 3000 && ranMs < 3100); // 1 s + the 2 s grace
        Map<String, Object> res = sink.last("testResult");
        assertTrue(String.valueOf(res.get("message")).contains("time cap"));
        assertEquals(KineticTestRunner.FAULT, sink.last("testProgress").get("state"));
        assertTrue(fam.last.stopped);
    }

    @Test
    public void aNonFinitePowerIsNeverSentAndStopsTheTest() throws Exception {
        FakeFamily fam = new FakeFamily("drive");
        fam.guarded = new KineticTestRunner.GuardedDriveIO(io);
        KineticTestRunner r = new KineticTestRunner(fam, null, null);
        r.attach(sink);
        r.start("NAN", drive(), Json.obj());
        fam.now = io.nanoTime();
        r.heartbeat(true);
        r.step(fam.now);
        assertTrue(r.running());
        fam.last.nanNext = true;
        r.heartbeat(true);
        r.step(fam.now + 20 * MS);
        assertFalse(r.running());
        assertEquals(0, io.nonFiniteSent);
        assertEquals(0, io.maxAbsPower(), 0);
        assertTrue(String.valueOf(sink.last("testResult").get("message")).contains("not a finite number"));
    }

    @Test
    public void aSecondTestIsRefusedWhileOneRuns() throws Exception {
        start("VMAX", Json.obj());
        loops(2);
        try {
            start("DECEL", Json.obj());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("already running"));
        }
        assertTrue(runner.running());
        assertEquals("VMAX", runner.runningTest());
        runner.stop("x");
        try {
            runner.start("VMAX", Json.obj("kind", "mechanism", "group", "lift"), Json.obj());
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("not mechanism"));
        }
        try {
            start("NOT_A_TEST", Json.obj());
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("not a drive test"));
        }
    }

    @Test
    public void motorModeIsSetAndRestoredOnEveryEnd() throws Exception {
        start("VMAX", Json.obj());
        loops(3);
        assertEquals(1, io.prepareCalls);
        runner.stopNow("The OpMode stopped.");
        assertEquals(1, io.restoreCalls);
        assertEquals(0, io.maxAbsPower(), 0);
        assertFalse(runner.running());
        // a test that finishes on its own restores once too
        start("DIRECTIONS", Json.obj());
        for (int i = 0; i < 2000 && runner.running(); i++) loops(1);
        assertFalse(runner.running());
        assertEquals(2, io.prepareCalls);
        assertEquals(2, io.restoreCalls);
        assertEquals(Boolean.TRUE, sink.last("testResult").get("ok"));
        assertEquals(KineticTestRunner.DONE, sink.last("testProgress").get("state"));
    }

    // ------------------------------------------------------------------------------------------------ battery

    @Test
    public void aLowBatteryBlocksPoweredTestsAndWarnsBelow12_5() throws Exception {
        io.battery = 11.8;
        try {
            start("VMAX", Json.obj());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("11.8 V"));
        }
        assertFalse(runner.running());
        assertEquals(io.prepareCalls, io.restoreCalls);
        start("PUSH_FORWARD", Json.obj()); // hand test: allowed
        runner.stop("x");
        io.battery = 12.3;
        start("VMAX", Json.obj());
        assertTrue(String.valueOf(sink.last("testProgress").get("message")).contains("12.3 V"));
        assertEquals(KineticTestRunner.STARTING, sink.last("testProgress").get("state"));
        runner.stop("x");
    }

    // ------------------------------------------------------------------------------------------------ power guard

    @Test
    public void aBrownoutStopsADriveTestWithAFaultLatchedUntilClear() throws Exception {
        start("VMAX", Json.obj());
        loops(20);
        hubs.volts = 8.6;
        for (int i = 0; i < 40 && runner.running(); i++) loops(1);
        assertFalse(runner.running());
        assertEquals(0, io.maxAbsPower(), 0);
        assertEquals(1, io.restoreCalls);
        Map<String, Object> res = sink.last("testResult");
        Map<String, Object> f = map(res.get("fault"));
        assertEquals("brownout", f.get("kind"));
        assertEquals("Expansion Hub 2", f.get("what"));
        assertEquals(8.6, ((Number) f.get("value")).doubleValue(), 1e-9);
        assertTrue(String.valueOf(f.get("message")).endsWith("then press Clear."));
        assertEquals(f.get("message"), res.get("message"));
        Map<String, Object> prog = sink.last("testProgress");
        assertEquals(KineticTestRunner.FAULT, prog.get("state"));
        assertEquals("brownout", map(prog.get("fault")).get("kind"));
        // latched: refused until Clear
        hubs.volts = 12.6;
        try {
            start("VMAX", Json.obj());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("latched"));
        }
        assertNotNull(runner.fault());
        runner.handle("testClearFault", Json.obj("t", "testClearFault"));
        assertNull(runner.fault());
        start("VMAX", Json.obj());
        assertTrue(runner.running());
        runner.stop("x");
    }

    @Test
    public void noBatteryRefusesTheStartAndLatches() throws Exception {
        hubs.volts = 0.2;
        KineticTestRunner r = KineticTestRunner.forDrive(io, null, null, new HubReader() {
            @Override
            public List<String> hubNames() {
                return Collections.singletonList("Control Hub");
            }

            @Override
            public double inputVolts(String hub) {
                return 0.2;
            }

            @Override
            public boolean notResponding(String hub) {
                return false;
            }

            @Override
            public double motorAmps(String motor) {
                return Double.NaN;
            }

            @Override
            public List<String> warnings() {
                return null;
            }
        }, null);
        r.attach(sink);
        try {
            r.start("VMAX", drive(), Json.obj());
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("No 12 V battery"));
        }
        assertEquals(0, io.prepareCalls); // nothing was touched
        assertEquals("noBattery", r.fault().kind);
        assertEquals("noBattery", map(sink.last("testProgress").get("fault")).get("kind"));
    }

    @Test
    public void overCurrentTripsOnlyWhenTheCurrentCheckIsOn() throws Exception {
        hubs.amps = 12;
        start("VMAX", Json.obj("distanceIn", 200.0, "motors", Json.obj("fl", Json.obj("name", "fl"), "fr", Json.obj("name", "fr"),
                "bl", Json.obj("name", "bl"), "br", Json.obj("name", "br"))));
        loops(60);
        assertTrue(runner.running()); // off by default (opt-in)
        runner.stop("x");
        start("VMAX", Json.obj("limits", Json.obj("currentCheck", true), "motors", Json.obj("fl", Json.obj("name",
                "fl"))));
        for (int i = 0; i < 60 && runner.running(); i++) loops(1);
        assertFalse(runner.running());
        assertEquals("overCurrent", runner.fault().kind);
        assertEquals("fl", runner.fault().what);
    }

    @Test
    public void aNullReaderNeverTrips() throws Exception {
        KineticTestRunner r = KineticTestRunner.forDrive(io, null, null, null, null);
        r.attach(sink);
        assertNull(r.hubReader());
        r.start("VMAX", drive(), Json.obj());
        for (int i = 0; i < 100; i++) {
            r.heartbeat(true);
            r.step();
            io.step(DT);
        }
        assertNull(r.fault());
        r.stop("x");
    }

    @Test
    public void theGuardIsFedEveryFifthLoop() throws Exception {
        start("VMAX", longLane());
        int before = hubs.reads;
        loops(50);
        assertEquals(10 * 2, hubs.reads - before); // two hubs, 10 feeds
        runner.stop("x");
    }

    // ------------------------------------------------------------------------------------------------ samples

    @Test
    public void samplesStreamInChunksWithColumnsFirst() throws Exception {
        start("VMAX", Json.obj());
        loops(23);
        runner.stop("x");
        List<Map<String, Object>> chunks = sink.of("testSamples");
        assertTrue(chunks.size() >= 4);
        List<?> cols = (List<?>) chunks.get(0).get("columns");
        assertEquals("t", cols.get(0));
        int rows = 0;
        for (int i = 0; i < chunks.size(); i++) {
            assertEquals(i, ((Number) chunks.get(i).get("seq")).intValue());
            if (i > 0) assertFalse(chunks.get(i).containsKey("columns"));
            for (Object r : (List<?>) chunks.get(i).get("rows")) assertEquals(cols.size(), ((List<?>) r).size());
            rows += ((List<?>) chunks.get(i).get("rows")).size();
        }
        assertEquals(23, rows);
        // the result comes after the last chunk
        int lastChunk = sink.msgs.lastIndexOf(chunks.get(chunks.size() - 1));
        assertTrue(lastChunk < sink.msgs.indexOf(sink.last("testResult")));
        // resend and ack after the end
        int n = sink.msgs.size();
        runner.handle("testResend", Json.obj("t", "testResend", "seqs", Arrays.asList(1.0, 99.0)));
        assertEquals(n + 1, sink.msgs.size());
        assertEquals(1, ((Number) sink.last("testSamples").get("seq")).intValue());
        runner.handle("testAck", Json.obj("t", "testAck", "seq", 2.0));
        runner.handle("testResend", Json.obj("t", "testResend", "seqs", Arrays.asList(0.0)));
        assertEquals(SampleBuffer.LOST, sink.last("testSamples").get("error"));
    }

    @Test
    public void thirtyTwoColumnRowsStreamThroughTheRunner() throws Exception {
        FakeFamily fam = new FakeFamily("mechanism");
        fam.columns = 32;
        KineticTestRunner r = new KineticTestRunner(fam, null, null);
        r.attach(sink);
        r.start("ROWS", Json.obj("kind", "mechanism", "group", "lift"), Json.obj());
        for (int i = 0; i < 120; i++) {
            fam.now += 20 * MS;
            r.heartbeat(true);
            r.step(fam.now);
        }
        r.stop("x");
        int rows = 0;
        for (Map<String, Object> c : sink.of("testSamples")) {
            for (Object row : (List<?>) c.get("rows")) {
                assertEquals(32, ((List<?>) row).size());
                rows++;
            }
        }
        assertEquals(120, rows);
        assertEquals(3000, r.samples().rowCapacity());
        // progress readouts from the procedure's progress() (TestProcedure declares it)
        boolean sawValues = false;
        for (Map<String, Object> p : sink.of("testProgress")) {
            if (p.get("values") != null) sawValues = map(p.get("values")).containsKey("speed");
            if (sawValues) break;
        }
        assertTrue(sawValues);
    }

    // ------------------------------------------------------------------------------------------------ apply, read, rebuild

    @Test
    public void eachAppliesValueIsCarriedInTheResult() throws Exception {
        String path = "com.kinetic.tuning.KineticTestRunnerTest.Gains.kV";
        double v = 0.02;
        for (String applies : Arrays.asList("immediate", "nextInit", "rebuild", "deploy")) {
            Map<String, Object> tgt = Json.obj("id", "kV", "path", path, "kind", "staticField", "applies", applies);
            Object data = runner.handle("testApply", Json.obj("t", "testApply", "target", tgt, "value", v));
            Map<String, Object> res = sink.last("testResult");
            assertNull(res.get("test"));
            assertEquals(Boolean.TRUE, res.get("ok"));
            Map<String, Object> a = map(res.get("apply"));
            assertEquals(applies, a.get("applies"));
            assertEquals(v, ((Number) a.get("readBack")).doubleValue(), 1e-12);
            assertEquals(applies, map(data).get("applies"));
            v += 0.01;
        }
        assertEquals(0.05, Gains.kV, 1e-12);
        runner.handle("testRead", Json.obj("t", "testRead", "target", Json.obj("id", "kV", "path", path, "kind",
                "staticField", "applies", "immediate")));
        Map<String, Object> read = map(sink.last("testResult").get("apply"));
        assertEquals(0.05, ((Number) read.get("before")).doubleValue(), 1e-12);
        // refused while a test runs
        start("VMAX", Json.obj());
        runner.handle("testApply", Json.obj("t", "testApply", "target", Json.obj("id", "kV", "path", path, "kind",
                "staticField", "applies", "immediate"), "value", 1.0));
        Map<String, Object> res = sink.last("testResult");
        assertEquals(Boolean.FALSE, res.get("ok"));
        assertTrue(String.valueOf(res.get("message")).contains("Stop the running test"));
        assertEquals(0.05, Gains.kV, 1e-12);
        runner.stop("x");
    }

    @Test
    public void rebuildIsRefusedWhileRunningAndForMechanisms() throws Exception {
        start("VMAX", Json.obj());
        try {
            runner.handle("testRebuild", Json.obj("t", "testRebuild", "factory", "a.B#c"));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("Stop the running test"));
        }
        runner.stop("x");
        try {
            runner.handle("testRebuild", Json.obj("t", "testRebuild", "factory", "no.such.Factory#make"));
            fail();
        } catch (IllegalStateException e) {
            assertNotNull(e.getMessage());
        }
        KineticTestRunner mech = new KineticTestRunner(new FakeFamily("mechanism"), null, null);
        try {
            mech.handle("testRebuild", Json.obj("t", "testRebuild", "factory", "a.B#c"));
            fail();
        } catch (IllegalStateException e) {
            assertTrue(e.getMessage().contains("drive targets only"));
        }
    }

    @Test
    public void aTestCannotStartWhileTheDriveIsBeingRebuilt() throws Exception {
        final FakeFamily fam = new FakeFamily("drive");
        final KineticTestRunner r = new KineticTestRunner(fam, null, null);
        r.attach(sink);
        final String[] refusal = new String[1];
        fam.duringRebuild = new Runnable() {
            @Override
            public void run() {
                try {
                    r.start("ROWS", drive(), Json.obj());
                } catch (Exception e) {
                    refusal[0] = e.getMessage();
                }
            }
        };
        r.handle("testRebuild", Json.obj("t", "testRebuild", "factory", "a.B#c"));
        assertNotNull(refusal[0]);
        assertTrue(refusal[0].contains("being rebuilt"));
        assertFalse(r.running());
        // once the rebuild ends, tests start again
        r.start("ROWS", drive(), Json.obj());
        assertTrue(r.running());
        r.stop("x");
    }

    @Test
    public void progressIsThrottledAndStateChangesAreNotDroppable() throws Exception {
        start("VMAX", longLane());
        loops(50); // one second
        runner.stop("x");
        List<String> states = sink.states();
        assertEquals(KineticTestRunner.STARTING, states.get(0));
        assertEquals(KineticTestRunner.RUNNING, states.get(1));
        assertEquals(KineticTestRunner.STOPPED, states.get(states.size() - 1));
        assertTrue(states.size() >= 5 && states.size() <= 9); // about 5 a second
        for (int i = 0; i < sink.msgs.size(); i++) {
            Map<String, Object> m = sink.msgs.get(i);
            boolean change = "testProgress".equals(m.get("t")) && !KineticTestRunner.RUNNING.equals(m.get("state"));
            if (change || !"testProgress".equals(m.get("t"))) assertFalse(sink.droppable.get(i));
        }
        Map<String, Object> target = map(sink.last("testResult").get("target"));
        assertEquals("drive", target.get("kind"));
        assertEquals("pedro3", target.get("group"));
    }

    // ------------------------------------------------------------------------------------------------ fakes

    /** A test family whose procedures the test controls. */
    static final class FakeFamily implements KineticTestRunner.Family {
        final String kind;
        long now = 1000 * MS;
        int columns = 8;
        KineticTestRunner.GuardedDriveIO guarded;
        FakeProc last;
        /** When set, testRebuild is allowed and runs this while "building the follower". */
        Runnable duringRebuild;

        FakeFamily(String kind) {
            this.kind = kind;
        }

        @Override
        public long nanoTime() {
            return now;
        }

        @Override
        public String kind() {
            return kind;
        }

        @Override
        public TestProcedure create(String test) {
            last = new FakeProc(columns, guarded);
            return last;
        }

        @Override
        public Map<String, Object> apply(Map<String, Object> target, Object value) {
            return Json.obj("target", target, "error", null);
        }

        @Override
        public Map<String, Object> read(Map<String, Object> target) {
            return Json.obj("target", target, "error", null);
        }

        @Override
        public boolean canRebuild() {
            return duringRebuild != null;
        }

        @Override
        public Map<String, Object> rebuild(String factory) {
            duringRebuild.run();
            return Json.obj("factory", factory, "ok", true, "error", null);
        }

        @Override
        public void stopDirect() {
        }

        @Override
        public void drivenMotors(Map<String, Object> params, List<String> out) {
        }

        @Override
        public double batteryVolts() {
            return 12.8;
        }

        @Override
        public double defaultTimeCapS() {
            return TuneLimits.DEFAULT_TIME_CAP_S;
        }

        @Override
        public String takeNonFinite() {
            return guarded == null ? null : guarded.take();
        }
    }

    /** Never ends by itself; one row per step; optional NaN power through a guarded drive IO. */
    static final class FakeProc implements TestProcedure {
        final String[] cols;
        final KineticTestRunner.GuardedDriveIO io;
        boolean nanNext, stopped, fresh;
        int steps;
        double t0 = Double.NaN;
        double t;

        FakeProc(int n, KineticTestRunner.GuardedDriveIO io) {
            cols = new String[n];
            cols[0] = "t";
            for (int i = 1; i < n; i++) cols[i] = "c" + i;
            this.io = io;
        }

        @Override
        public String[] columns() {
            return cols;
        }

        @Override
        public void start(Map<String, Object> params, long nowNanos) {
            t0 = nowNanos;
        }

        @Override
        public int step(long nowNanos) {
            steps++;
            t = (nowNanos - t0) / 1e9;
            if (io != null) io.setPowers(nanNext ? new double[] {Double.NaN, 0, 0, 0} : new double[] {0.2, 0.2, 0.2, 0.2});
            fresh = true;
            return RUNNING;
        }

        @Override
        public void stopOutputs() {
            stopped = true;
            if (io != null) io.setPowers(new double[4]);
        }

        @Override
        public Map<String, Object> result() {
            return Json.obj("steps", (double) steps);
        }

        public int row(double[] dst) {
            if (!fresh) return 0;
            fresh = false;
            dst[0] = t;
            for (int i = 1; i < cols.length; i++) dst[i] = i;
            return cols.length;
        }

        public Map<String, Object> progress() {
            return Json.obj("message", "holding", "speed", 1.5);
        }

        public boolean powered() {
            return true;
        }
    }
}
