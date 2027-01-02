// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/** The OpMode list, the current OpMode and its state, and the app's INIT, START, and STOP. */
final class OpModeTracker {
    /**
     * An INIT or START this old is refused. A packet lost twice in a row is sent again within about 0.9 s, and the app's
     * guess of this clock is behind by the link's delay, so a slow link that works stays below it.
     */
    private static final double LATE_MS = 1500;

    private final KineticCore core;
    volatile List<OpModeInfo> opModes = Collections.emptyList();
    volatile String opName;
    volatile String opState = "STOPPED";
    private volatile double opTs;
    /** When the current run began: its INIT, kept when it goes on to RUNNING. */
    private volatile double opRunTs;
    /**
     * The OpMode of an accepted INIT that the platform has not reported yet, else null. Many are never reported: another
     * INIT or a STOP replaced it, its constructor threw, or the robot restarted. See {@link #settleRequest}.
     */
    private final AtomicReference<String> requestedInit = new AtomicReference<String>();
    /** The {@link #requestedInit} during which another OpMode's INIT was reported: one can be under way before it. */
    private volatile String passedBy;
    /** The platform is just getting {@link #requestedInit}, so it may not know of it yet. */
    private volatile boolean sendingInit;
    /** One INIT or START at a time, so that no INIT comes between START's check and START. STOP never waits for it. */
    private final Object initOrStart = new Object();

    /** KineticAuto's reports about one OpMode. They go when the next one starts, or its dashboard shows an old error. */
    private static final String[] AUTO_REPORTS = {"Kinetic/Auto/Status", "Kinetic/Auto/Warnings"};
    /** The write counts of {@link #AUTO_REPORTS} when the last OpMode ended. */
    private final long[] reportsAtEnd = new long[AUTO_REPORTS.length];
    private volatile long inits;

    /** The INITs since the robot app started. */
    long inits() {
        return inits;
    }

    private void noteReports() {
        for (int i = 0; i < AUTO_REPORTS.length; i++) {
            Topic t = core.store.get(AUTO_REPORTS[i]);
            reportsAtEnd[i] = t == null ? 0 : t.writeCount();
        }
    }

    /**
     * Clears the last OpMode's reports. The SDK makes an OpMode before it reports its INIT, so what was written since the
     * last one ended comes from the new one's constructor: it stays, and is sent again with a time after INIT.
     */
    private void clearOldReports() {
        for (int i = 0; i < AUTO_REPORTS.length; i++) {
            Topic t = core.store.get(AUTO_REPORTS[i]);
            if (t == null) continue;
            synchronized (t) {
                Object v = t.value();
                boolean own = t.writeCount() != reportsAtEnd[i];
                core.store.setValue(t, i == 0 ? "idle" : new String[0], KineticCore.now());
                if (own) core.store.setValue(t, v, KineticCore.now());
            }
        }
    }

    OpModeTracker(KineticCore core) {
        this.core = core;
    }

    void setOpModes(List<OpModeInfo> list) {
        this.opModes = Collections.unmodifiableList(new ArrayList<OpModeInfo>(list));
        core.broadcaster.broadcast(opModesJson(), false);
    }

    /** See {@link KineticCore#setOpModeState}. */
    void setOpModeState(String name, String state) {
        if (name != null && (name.isEmpty() || KineticCore.STOP_OPMODE.equals(name))) {
            name = null;
            state = "STOPPED";
        }
        String prevName = opName;
        String prevState = opState;
        if ("INIT".equals(state) && name != null && !name.equals(prevName)) {
            // a different OpMode starts: drop the previous OpMode's telemetry captions
            for (Topic t : core.store.all()) {
                if (t.name.startsWith("Telemetry/")) core.store.remove(t.name);
            }
        }
        if ("STOPPED".equals(state) && name == null && prevName != null) name = prevName;
        if (!"INIT".equals(state)) settleRequest(null);
        if (state.equals(prevState) && (name == null ? prevName == null : name.equals(prevName)) && !"INIT".equals(state)) {
            return; // e.g. postStop followed by the SDK's idle OpMode: nothing changed
        }
        boolean goesOn = "RUNNING".equals(state) && "INIT".equals(prevState) && name != null && name.equals(prevName);
        double ts = KineticCore.now();
        if (!goesOn) opRunTs = ts;
        // before the OpMode's own init() or start(), and before RUNNING locks the whileRunning = false fields
        if ("INIT".equals(state) || "RUNNING".equals(state)) {
            core.tunables.lookAgain("RUNNING".equals(state));
            core.gamepads.opModeChanges(KineticCore.round3(ts));
        } else {
            core.gamepads.opModeStopped(KineticCore.round3(ts));
        }
        boolean wasActive = "INIT".equals(prevState) || "RUNNING".equals(prevState);
        if (wasActive && !goesOn) noteReports();
        if ("INIT".equals(state)) {
            inits++;
            clearOldReports();
        }
        opName = name;
        opState = state;
        opTs = ts;
        if ("INIT".equals(state)) settleRequest(name); // last: until here otherRun must still count it
        core.readings.resetLoopTimer();
        if (!"RUNNING".equals(state) && !"INIT".equals(state) && core.hwSetHandler != null && name != null
                && KineticCore.DEVICE_TESTER_OPMODE.equals(name)) {
            core.hwSetHandler = null;
        }
        if (!"RUNNING".equals(state) && !"INIT".equals(state) && name != null) {
            for (TestHandler h : core.tests.testHandlers) {
                if (name.equals(TuningTests.safeOpMode(h))) {
                    core.tests.dropTestHandler(h, "The " + name + " OpMode stopped.");
                }
            }
        }
        core.tests.refreshTuningFeatures();
        core.broadcaster.broadcast(opModeStateJson(), false);
        publishOpModeTopics();
        if (prevState == null || !prevState.equals(state) || prevName == null || !prevName.equals(name)) {
            if (name != null) core.robotLog.log("info", "opmode", name + ": " + state);
        }
    }

    /**
     * Forgets {@link #requestedInit} when it is done ({@code init}, the OpMode whose INIT is reported now, else null) or
     * will never come. The platform knows that: this is its own thread, so it is not just taking an INIT from its queue.
     * When it cannot tell, the second INIT of other OpModes that goes by ends the wait.
     */
    private void settleRequest(String init) {
        String asked = requestedInit.get(); // first, then sendingInit, then the platform: init sets them the other way
        if (asked == null) return;
        boolean done = asked.equals(init);
        if (!done && !sendingInit) {
            OpModeControl ctl = core.opModeControl;
            String next = ctl == null ? null : ctl.nextOpMode();
            done = next != null ? !next.equals(asked) : init != null && asked == passedBy;
        }
        if (done) requestedInit.compareAndSet(asked, null);
        if (init != null) passedBy = asked;
    }

    /** The platform is another one now (the robot restarted), or none: what the old one was asked for never comes. */
    void controlChanged() {
        requestedInit.set(null);
    }

    void publishOpModeTopics() {
        String n = opName;
        core.store.put("Robot/OpMode", Topic.STRING, n == null ? "" : n);
        core.store.put("Robot/OpModeState", Topic.STRING, opState);
    }

    String opModesJson() {
        return Json.write(Json.obj("t", "opmodes", "list", opModes));
    }

    String opModeStateJson() {
        return Json.write(Json.obj("t", "opmodeState", "name", opName, "state", opState, "ts", KineticCore.round3(opTs)));
    }

    /** The answer's data: null, or {@code otherRun} for an automatic STOP that was ignored. */
    @SuppressWarnings("unchecked")
    Map<String, Object> handleOpMode(WsClient c, Map<String, Object> m) throws Exception {
        OpModeControl ctl = core.opModeControl;
        if (ctl == null) throw new IllegalStateException("OpMode control is not available on this robot");
        String action = Json.str(m, "action");
        if ("init".equals(action)) {
            String name = Json.str(m, "name");
            if (name == null || name.isEmpty()) throw new IllegalArgumentException("init needs an OpMode name");
            List<OpModeInfo> list = opModes;
            if (!list.isEmpty()) {
                boolean found = false;
                for (OpModeInfo i : list) if (i.name.equals(name)) found = true;
                if (!found) throw new IllegalArgumentException("Unknown OpMode '" + name + "'");
            }
            refuseLate("INIT", "Press INIT again.", m);
            refuseBeforeStop(c, "INIT", name, m);
            core.logInternal("info", "Dashboard: INIT " + name);
            synchronized (initOrStart) {
                sendingInit = true;
                requestedInit.set(name);
                try {
                    ctl.init(name);
                } catch (Exception e) {
                    requestedInit.compareAndSet(name, null);
                    throw e;
                } finally {
                    sendingInit = false;
                }
                if (core.opModeControl != ctl) requestedInit.compareAndSet(name, null); // see controlChanged
                undoBeforeStop(ctl, c, "INIT", name, m);
            }
        } else if ("start".equals(action)) {
            synchronized (initOrStart) {
                if (!"INIT".equals(opState)) throw new IllegalStateException("No OpMode is in INIT; press INIT first");
                String name = Json.str(m, "name"); // the app's Drive Station sends it; no name starts what is in INIT
                String inInit = opName;
                if (name != null && !name.isEmpty() && !name.equals(inInit)) {
                    throw new IllegalStateException(inInit + " is in INIT, not " + name + ". Press INIT again.");
                }
                refuseLate("START", "Press INIT again.", m);
                refuseBeforeStop(c, "START", inInit, m);
                String next = requestedInit.get();
                if (next == null || next.equals(inInit)) {
                    core.logInternal("info", "Dashboard: START " + inInit);
                    next = ctl.start(inInit);
                } else {
                    String seen = ctl.nextOpMode(); // another INIT or a STOP can have replaced that one
                    if (seen != null && !seen.equals(inInit)) next = seen;
                }
                if (next != null && !next.equals(inInit)) {
                    throw new IllegalStateException(KineticCore.STOP_OPMODE.equals(next)
                            ? inInit + " is stopping, so the robot ignored START. Press INIT again."
                            : next + " is about to replace " + inInit + ", so the robot ignored START. Press INIT again.");
                }
                undoBeforeStop(ctl, c, "START", inInit, m);
            }
        } else if ("stop".equals(action)) {
            Object run = m.get("run");
            String other = run instanceof Map ? otherRun((Map<String, Object>) run) : null;
            if (other != null) {
                core.logInternal("info", "Dashboard: automatic STOP ignored: it was for another run, and "
                        + other + " is active");
                return Json.obj("otherRun", other);
            }
            core.logInternal("info", "Dashboard: STOP " + (opName == null ? "" : opName));
            String only = run instanceof Map ? Json.str((Map<String, Object>) run, "name") : null;
            // before the stop itself: see undoBeforeStop
            core.stopOrder.stopped(c, m, only == null ? "opmode" : "opmode/" + only, "hw", "test");
            String asked = requestedInit.get();
            ctl.stop();
            requestedInit.compareAndSet(asked, null);
        } else {
            throw new IllegalArgumentException("Unknown OpMode action '" + action + "'");
        }
        return null;
    }

    /**
     * Refuses a command that moves something (INIT, START, a Device Tester command, a test start) after it waited in a
     * paused connection: nobody expects the robot to move any more. {@code sentTs} is this clock ({@link
     * KineticCore#now()}) as the app knew it when it sent the command. The app's guess can only be behind by the
     * network's delay, so a clock that restarted, or no time at all, never makes a command late.
     */
    void refuseLate(String what, String next, Map<String, Object> m) {
        Double sentTs = Json.num(m, "sentTs");
        double late = sentTs == null ? 0 : KineticCore.now() - sentTs;
        if (!(late > LATE_MS)) return;
        String text = String.format(Locale.US, "%s arrived %.1f s late, so the robot ignored it. %s", what,
                late / 1000, next);
        // the app may have stopped waiting for this answer; without req, the failure is logged already
        if (m.get("req") != null) core.logInternal("warn", text);
        throw new IllegalStateException(text);
    }

    /** An INIT or START that the app sent before a STOP that is already here. A STOP for one run is only about that one. */
    private void refuseBeforeStop(WsClient c, String what, String name, Map<String, Object> m) {
        core.stopOrder.refuseOlder(c, m, what, "opmode", "opmode/" + name);
    }

    /**
     * STOP never waits for an INIT or START, so one can come between the check and the INIT or START itself, and stop
     * nothing yet: then this stops what just began.
     */
    private void undoBeforeStop(OpModeControl ctl, WsClient c, String what, String name, Map<String, Object> m)
            throws Exception {
        try {
            refuseBeforeStop(c, what, name, m);
        } catch (IllegalStateException e) {
            ctl.stop();
            requestedInit.compareAndSet(name, null);
            throw e;
        }
    }

    /** {@link #refuseLate} for a value that does not only stop something: a late target or gain can move a mechanism. */
    void refuseLateValue(Map<String, Object> m) {
        refuseLate("The value", "Try again. To stop the robot, press STOP on the Driver Station.", m);
    }

    /**
     * The OpMode in INIT or running when it is certainly not the run that an automatic STOP is for ({@code name}, and
     * {@code ts}, the opmodeState.ts the app last saw, when it knows one), else null: in doubt, STOP stops.
     */
    private String otherRun(Map<String, Object> run) {
        String name = Json.str(run, "name");
        String current = opName;
        if (name == null || name.isEmpty() || current == null || "STOPPED".equals(opState)) return null;
        if (name.equals(requestedInit.get())) return null; // its INIT is about to take the place of the current one
        if (!name.equals(current)) return current;
        Double ts = Json.num(run, "ts");
        return ts != null && ts < KineticCore.round3(opRunTs) ? current : null;
    }
}
