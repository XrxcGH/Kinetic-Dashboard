// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;

/** Tuning tests: the registered handlers, the test commands, and what hello says about them. */
final class TuningTests {
    /** The test* commands (docs/protocol.md, "Tuning tests"). */
    static final Set<String> TEST_COMMANDS = Collections.unmodifiableSet(new HashSet<String>(Arrays.asList("testStart",
            "testStop", "testHeartbeat", "testApply", "testRead", "testRebuild", "testAck", "testResend",
            "testClearFault")));

    private final KineticCore core;
    /** One handler per target kind. */
    final CopyOnWriteArrayList<TestHandler> testHandlers = new CopyOnWriteArrayList<TestHandler>();
    /** The client that started the last test: its samples go there, and the tests stop when it disconnects. */
    volatile WsClient testClient;
    private volatile String lastTestKind;
    /** What the last hello said of the tuning kinds, the simulator, and requireHold. */
    private volatile String tuningAdvertised = "";
    /** Kinetic.tuning.requireHold: hello.features.soloRun.requireHold. */
    volatile boolean soloRequireHold;

    TuningTests(KineticCore core) {
        this.core = core;
    }

    /** Sends a handler's messages: testSamples to the laptop that started the test, everything else to every app. */
    private final class TestSink implements TestHandler.Sink {
        @Override
        public void send(String json, boolean droppable) {
            if (json == null || core.competition.off) return;
            WsClient owner = testClient;
            if (owner != null && !owner.isClosed() && json.startsWith("{\"t\":\"testSamples\"")) {
                core.broadcaster.outbox.add(new Broadcaster.Out(owner, json, false, 0));
            } else {
                core.broadcaster.broadcast(json, droppable);
            }
        }
    }

    /** See {@link KineticCore#setTestHandler}. */
    void setTestHandler(TestHandler h) {
        try {
            if (h == null) {
                for (TestHandler old : testHandlers) dropTestHandler(old, "The tuning OpMode stopped.");
            } else {
                String kind = h.targetKind();
                for (TestHandler old : testHandlers) {
                    if (old != h && kind != null && kind.equals(old.targetKind())) {
                        dropTestHandler(old, "Another tuning handler took over.");
                    }
                }
                if (!testHandlers.contains(h)) {
                    testHandlers.add(h);
                    h.attach(new TestSink());
                }
            }
        } catch (Throwable t) {
            core.logInternal("error", "Cannot register the tuning handler: " + t);
        }
        refreshTuningFeatures();
    }

    /** See {@link KineticCore#removeTestHandler}. */
    void removeTestHandler(TestHandler h) {
        if (h == null) return;
        dropTestHandler(h, "The tuning OpMode stopped.");
        refreshTuningFeatures();
    }

    /** See {@link KineticCore#testHandler}. */
    TestHandler testHandler(String kind) {
        for (TestHandler h : testHandlers) {
            if (kind != null && kind.equals(safeKind(h))) return h;
        }
        return null;
    }

    /** See {@link KineticCore#testHandler}. */
    TestHandler testHandler() {
        TestHandler d = testHandler(TestHandler.KIND_DRIVE);
        if (d != null) return d;
        for (TestHandler h : testHandlers) return h;
        return null;
    }

    /**
     * One test* command. testStop and testHeartbeat reach every registered handler and are never refused (nothing to
     * stop is not an error). The others are refused with a readable message in competition mode, with no handler for the
     * target kind, or while the handler's OpMode is not in INIT or running. testStart names its target kind; testApply,
     * testRead, testAck, and testResend go to the handler of the optional {@code targetKind}, else the kind of the last
     * test started, else the drive handler; testRebuild is for the drive handler only; testClearFault clears every
     * handler's latched fault.
     */
    Object handleTest(WsClient c, String t, Map<String, Object> m) throws Exception {
        if ("testStop".equals(t) || "testHeartbeat".equals(t)) {
            if ("testStop".equals(t)) core.stopOrder.stopped(c, m, "test");
            // every handler hears it, even when one of them throws
            Object data = null;
            Exception first = null;
            for (TestHandler h : testHandlers) {
                try {
                    Object d = h.handle(t, m);
                    if (d != null) data = d;
                } catch (Exception e) {
                    if (first == null) first = e;
                }
            }
            if (first != null) throw first;
            return data;
        }
        if (core.competition.off) {
            throw new IllegalStateException("Kinetic competition mode is on: tests never run during competition (R704).");
        }
        if ("testStart".equals(t)) {
            Object tg = m.get("target");
            String kind = tg instanceof Map ? Json.str(castMap(tg), "kind") : null;
            if (!TestHandler.KIND_DRIVE.equals(kind) && !TestHandler.KIND_MECHANISM.equals(kind)) {
                throw new IllegalArgumentException("testStart needs target.kind \"drive\" or \"mechanism\".");
            }
            core.opMode.refuseLate("The test start", "Start the test again.", m);
            core.stopOrder.refuseOlder(c, m, "The test start", "test");
            TestHandler h = activeTestHandler(kind);
            for (TestHandler other : testHandlers) {
                if (other != h && safeRunning(other)) {
                    throw new IllegalStateException("A " + safeKind(other) + " test is running: stop it before starting"
                            + " another.");
                }
            }
            // set before the handler starts the test (its first samples go to c); put back when it refuses, so a
            // refused start from another laptop never takes over a running test's samples or its disconnect stop
            WsClient prevClient = testClient;
            String prevKind = lastTestKind;
            testClient = c;
            lastTestKind = kind;
            try {
                Object data = h.handle(t, m);
                try {
                    core.stopOrder.refuseOlder(c, m, "The test start", "test"); // a stop came meanwhile
                } catch (IllegalStateException e) {
                    h.handle("testStop", Json.obj("t", "testStop", "reason", "A stop arrived during the start."));
                    throw e;
                }
                return data;
            } catch (Exception e) {
                testClient = prevClient;
                lastTestKind = prevKind;
                throw e;
            }
        }
        if ("testClearFault".equals(t)) {
            if (testHandlers.isEmpty()) activeTestHandler(lastTestKind != null ? lastTestKind : TestHandler.KIND_DRIVE);
            for (TestHandler h : testHandlers) h.handle(t, m);
            return null;
        }
        if ("testRebuild".equals(t)) {
            core.opMode.refuseLate("The build command", "Build it again.", m); // the team's constructor can move a servo
            if (testHandler(TestHandler.KIND_DRIVE) == null && testHandler(TestHandler.KIND_MECHANISM) != null) {
                throw new IllegalStateException("testRebuild is for drive targets only: mechanism values take effect at"
                        + " once or at the next INIT.");
            }
            return activeTestHandler(TestHandler.KIND_DRIVE).handle(t, m);
        }
        String[] applyKeys = {};
        boolean stop = false;
        if ("testApply".equals(t)) {
            Object tg = m.get("target");
            String id = tg instanceof Map ? Json.str(castMap(tg), "id") : null;
            String path = tg instanceof Map ? Json.str(castMap(tg), "path") : null;
            List<String> keys = new ArrayList<String>();
            if (id != null) keys.addAll(Arrays.asList("apply/" + id, "tune/" + id));
            if (path != null) keys.addAll(Arrays.asList("tune/" + path, "set/" + path));
            applyKeys = keys.toArray(new String[0]);
            stop = Boolean.FALSE.equals(m.get("value"));
            if (stop) {
                core.stopOrder.stopped(c, m, applyKeys);
            } else {
                core.opMode.refuseLateValue(m);
                core.stopOrder.refuseOlder(c, m, "The value", applyKeys);
            }
        }
        String kind = Json.str(m, "targetKind");
        if (kind == null) kind = lastTestKind;
        if (kind == null || testHandler(kind) == null) {
            kind = testHandler(TestHandler.KIND_DRIVE) != null || testHandler(TestHandler.KIND_MECHANISM) == null
                    ? TestHandler.KIND_DRIVE : TestHandler.KIND_MECHANISM;
        }
        TestHandler h = activeTestHandler(kind);
        if (stop || applyKeys.length == 0) return h.handle(t, m);
        // The handler waits for the OpMode loop, so no lock that a stop needs is held here. A stop that came meanwhile
        // is written again, also when the handler gave up: it can have written the value before.
        // shortcut: a loop that hangs in the write for longer than the handler waits can still write the old value
        // last; check in the loop's own work if that ever happens. STOP still ends the OpMode.
        Object data = null;
        Exception failed = null;
        try {
            data = h.handle(t, m);
        } catch (Exception e) {
            failed = e;
        }
        try {
            core.stopOrder.refuseOlder(c, m, "The value", applyKeys);
        } catch (IllegalStateException e) {
            Map<String, Object> again = new LinkedHashMap<String, Object>(m);
            again.put("value", m.get("value") instanceof Boolean ? (Object) false : (Object) 0);
            try {
                h.handle(t, again);
            } catch (Exception e2) {
                if (failed == null) failed = e2;
            }
            if (failed == null) failed = e;
        }
        if (failed != null) throw failed;
        return data;
    }

    /** The handler for {@code kind}, or a readable refusal when there is none or its OpMode is not in INIT or running. */
    private TestHandler activeTestHandler(String kind) {
        TestHandler h = testHandler(kind);
        String opMode = TestHandler.KIND_MECHANISM.equals(kind)
                ? KineticCore.MECHANISM_TUNING_OPMODE : KineticCore.DRIVE_TUNING_OPMODE;
        if (h == null) {
            throw new IllegalStateException("No " + kind + " tests are available: select the \"" + opMode + "\" OpMode on"
                    + " the Driver Station (INIT is enough) or in Kinetic first.");
        }
        String name = safeOpMode(h);
        if (name != null && !(name.equals(core.opMode.opName)
                && ("INIT".equals(core.opMode.opState) || "RUNNING".equals(core.opMode.opState)))) {
            throw new IllegalStateException("Tests are accepted only while the \"" + name + "\" OpMode is in INIT or"
                    + " running; select it on the Driver Station or in Kinetic first.");
        }
        return h;
    }

    /** Stops every registered handler's test now (competition mode, the laptop that started it disconnected). */
    void stopAllTests(String reason) {
        for (TestHandler h : testHandlers) {
            try {
                h.stopNow(reason);
            } catch (Throwable t) {
                // stopNow never throws
            }
        }
    }

    void dropTestHandler(TestHandler h, String reason) {
        if (!testHandlers.remove(h)) return;
        try {
            h.stopNow(reason);
        } catch (Throwable ignored) {
            // stopNow never throws
        }
        try {
            h.attach(null);
        } catch (Throwable ignored) {
            // a handler must not stop the unregistration
        }
    }

    /** See {@link KineticCore#setSoloRequireHold}. */
    void setSoloRequireHold(boolean on) {
        if (soloRequireHold == on) return;
        soloRequireHold = on;
        refreshTuningFeatures();
    }

    /** {@code hello.features.tuning}: the kinds whose handler accepts commands right now, drive first. */
    List<String> tuningKinds() {
        List<String> out = new ArrayList<String>();
        for (String k : new String[] {TestHandler.KIND_DRIVE, TestHandler.KIND_MECHANISM}) {
            TestHandler h = testHandler(k);
            if (h == null) continue;
            String name = safeOpMode(h);
            if (name == null || (name.equals(core.opMode.opName)
                    && ("INIT".equals(core.opMode.opState) || "RUNNING".equals(core.opMode.opState)))) {
                out.add(k);
            }
        }
        return out;
    }

    /**
     * Sends a fresh hello (with the initial-sync state, so the app's lists stay whole) to every synced client when
     * {@code hello.features.tuning}, the simulator features, or {@code hello.features.soloRun} changed since the last
     * advertisement.
     */
    void refreshTuningFeatures() {
        SimHandler sh = core.simHandler;
        String sig = KineticCore.joinList(tuningKinds()) + (sh == null ? "" : "|sim") + (soloRequireHold ? "|hold" : "");
        if (sig.equals(tuningAdvertised)) return;
        tuningAdvertised = sig;
        if (!core.running) return;
        for (WsClient c : core.connections.clients) {
            if (c.synced && !c.isClosed()) core.broadcaster.outbox.add(new Broadcaster.Out(c, null, false, 1));
        }
    }

    private static String safeKind(TestHandler h) {
        try {
            return h.targetKind();
        } catch (Throwable t) {
            return null;
        }
    }

    static String safeOpMode(TestHandler h) {
        try {
            return h.opModeName();
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean safeRunning(TestHandler h) {
        try {
            return h.running();
        } catch (Throwable t) {
            return false;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> castMap(Object o) {
        return (Map<String, Object>) o;
    }
}
