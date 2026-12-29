package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** START never runs another OpMode, however close another INIT, START, or STOP is to it. */
public class OpModeStartRaceTest {
    private static final String MINE = "Sample TeleOp", OTHER = "Sample Auto", THIRD = "Sample Test";

    /** Like the FTC SDK: one queued change, a new INIT or STOP replaces it, and START starts whatever is next. */
    private final class Robot implements OpModeControl {
        String queued, active, running, refuse;
        boolean startNeeded, tells; // tells: the platform can say what is next, as with FTC SDK 12
        String underWay;
        volatile CountDownLatch inInit, goOn;

        @Override
        public List<OpModeInfo> listOpModes() {
            return Collections.emptyList();
        }

        @Override
        public void init(String name) throws Exception {
            if (goOn != null) {
                inInit.countDown();
                goOn.await(5, TimeUnit.SECONDS);
            }
            if (name.equals(refuse)) throw new IllegalStateException("no");
            put(name);
        }

        synchronized void put(String name) {
            queued = name;
            startNeeded = false;
        }

        @Override
        public synchronized String nextOpMode() {
            return !tells ? null : queued != null ? queued : underWay != null ? underWay : active == null ? KineticCore.STOP_OPMODE : active;
        }

        @Override
        public synchronized String start(String name) {
            startNeeded = true;
            return null;
        }

        @Override
        public void stop() {
            put(KineticCore.STOP_OPMODE);
        }

        /** The event loop takes what is queued, and stops the active OpMode first. */
        synchronized void take() {
            underWay = queued;
            queued = null;
            core.setOpModeState(active, "STOPPED");
        }

        /** The OpMode that was taken is there: its INIT, or the idle OpMode after a STOP. */
        synchronized void finish() {
            active = underWay;
            underWay = null;
            core.setOpModeState(active, KineticCore.STOP_OPMODE.equals(active) ? "STOPPED" : "INIT");
        }

        /** One pass of the event loop, then a second one: the SDK starts an OpMode the pass after its INIT. */
        synchronized void loop() {
            if (queued != null) {
                active = queued;
                queued = null;
                running = null;
                core.setOpModeState(active, KineticCore.STOP_OPMODE.equals(active) ? "STOPPED" : "INIT");
            }
            if (startNeeded) {
                startNeeded = false;
                running = active;
                core.setOpModeState(active, "RUNNING");
            }
        }
    }

    private KineticCore core;
    private Robot robot;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
        robot = new Robot();
        core.setOpModeControl(robot);
        send("init", MINE);
        robot.loop();
    }

    private void send(String action, String name) {
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1), "{\"t\":\"opmode\",\"action\":\"" + action
                + "\"" + (name == null ? "" : ",\"name\":\"" + name + "\"") + "}");
    }

    private void assertLogged(String text) {
        assertTrue(logs.toString(), logs.toString().contains(text));
    }

    @Test
    public void startAfterAnotherInitIsRefused() {
        send("init", OTHER);
        send("start", MINE);
        robot.loop();
        assertNull(robot.running);
        assertEquals(OTHER, robot.active);
        assertLogged(OTHER + " is about to replace " + MINE + ", so the robot ignored START. Press INIT again.");
    }

    @Test
    public void startWithoutANameIsRefusedToo() {
        send("init", OTHER);
        send("start", null);
        robot.loop();
        assertNull(robot.running);
    }

    @Test
    public void anInitThatWasUnderWayDoesNotHideTheNextOne() {
        send("init", OTHER);
        robot.put(OTHER);
        String queued = robot.queued;
        robot.queued = null; // the event loop has taken it
        send("init", THIRD);
        core.setOpModeState(queued, "INIT"); // and reports it only now
        send("start", OTHER);
        robot.loop();
        assertNull(robot.running);
        assertEquals(THIRD, robot.active);
        send("start", THIRD);
        robot.loop();
        assertEquals(THIRD, robot.running);
    }

    @Test
    public void anInitThatTheDriverStationReplacedIsForgotten() {
        send("init", OTHER);
        robot.put(THIRD);
        robot.loop();
        send("init", THIRD);
        robot.loop();
        send("start", THIRD);
        robot.loop();
        assertEquals(THIRD, robot.running);
    }

    @Test
    public void anInitAfterStartWins() {
        send("start", MINE);
        send("init", OTHER);
        robot.loop();
        assertNull(robot.running);
        assertEquals(OTHER, robot.active);
    }

    @Test
    public void initAndStartOfTheSameOpModeInQuickSuccessionRunIt() {
        send("init", MINE);
        send("init", MINE);
        send("start", MINE);
        robot.loop();
        assertEquals(MINE, robot.running);
    }

    @Test
    public void aFailedInitDoesNotBlockStart() {
        robot.refuse = OTHER;
        send("init", OTHER);
        send("start", MINE);
        robot.loop();
        assertEquals(MINE, robot.running);
    }

    @Test
    public void stopWorksWhateverIsPending() {
        send("init", OTHER);
        send("stop", MINE);
        robot.loop();
        assertEquals("STOPPED", core.opMode.opState);
        send("init", MINE);
        robot.loop();
        send("start", MINE);
        send("stop", null);
        robot.loop();
        assertNull(robot.running);
        assertEquals("STOPPED", core.opMode.opState);
    }

    @Test
    public void whatThePlatformSeesIsRefusedWithAReason() {
        core.setOpModeControl(new Platform(OTHER));
        send("start", MINE);
        assertLogged(OTHER + " is about to replace " + MINE + ", so the robot ignored START. Press INIT again.");
        core.setOpModeControl(new Platform(KineticCore.STOP_OPMODE));
        send("start", MINE);
        assertLogged(MINE + " is stopping, so the robot ignored START. Press INIT again.");
    }

    @Test
    public void startWaitsForAnInitThatIsBeingSent() throws Exception {
        Thread init = blockedInit();
        Thread start = sender("start", MINE);
        start.join(100);
        robot.goOn.countDown();
        init.join(5000);
        start.join(5000);
        robot.loop();
        assertNull(robot.running);
    }

    @Test
    public void stopNeverWaitsForAnInit() throws Exception {
        blockedInit();
        Thread stop = sender("stop", null);
        stop.join(4000);
        assertFalse(stop.isAlive());
        assertEquals(KineticCore.STOP_OPMODE, robot.queued);
        robot.goOn.countDown();
    }

    /** THIRD, which the Driver Station started, is in INIT: START runs it, and nothing for the dead OTHER stops it. */
    private void assertOtherIsForgotten(Robot r) {
        assertEquals(THIRD, core.opModeName());
        assertEquals("INIT", core.opModeState());
        autoStop(OTHER);
        assertNull("an automatic STOP for " + OTHER + " leaves " + THIRD + " alone", r.queued);
        send("start", THIRD);
        r.loop();
        assertEquals(logs.toString(), THIRD, r.running);
    }

    private void autoStop(String run) {
        core.commands.onClientMessage(GamepadTestSupport.fakeClient(core, 1),
                "{\"t\":\"opmode\",\"action\":\"stop\",\"run\":{\"name\":\"" + run + "\"}}");
    }

    @Test
    public void aConstructorThatThrowsAndARobotRestartLeaveNothing() {
        send("init", OTHER);
        robot.queued = null; // its constructor throws: no report, and the event loop ends
        Robot next = new Robot(); // also when the platform cannot tell what is next
        core.setOpModeControl(next);
        next.put(THIRD);
        next.loop();
        assertOtherIsForgotten(next);
    }

    @Test
    public void aRestartWhileAnInitIsBeingSentLeavesNothing() throws Exception {
        Thread init = blockedInit();
        Robot next = new Robot();
        core.setOpModeControl(next);
        robot.goOn.countDown();
        init.join(5000);
        next.put(THIRD);
        next.loop();
        assertOtherIsForgotten(next);
    }

    @Test
    public void anOpModeThatCannotBeMadeIsForgotten() {
        robot.tells = true;
        send("init", OTHER);
        robot.take();
        robot.underWay = KineticCore.STOP_OPMODE; // the SDK goes to its idle OpMode instead
        robot.finish();
        robot.put(THIRD);
        robot.loop();
        assertOtherIsForgotten(robot);
    }

    @Test
    public void aDriverStationInitThatReplacesAnAppInitDuringASlowStopWins() {
        robot.tells = true;
        robot.put(KineticCore.STOP_OPMODE);
        robot.underWay = robot.queued; // MINE takes a while to stop
        robot.queued = null;
        send("init", OTHER);
        robot.put(THIRD);
        core.setOpModeState(MINE, "STOPPED");
        robot.finish();
        robot.loop();
        assertOtherIsForgotten(robot);
    }

    @Test
    public void aDriverStationInitThatReplacesAnAppInitIsNamedAndWins() {
        robot.tells = true;
        send("init", OTHER);
        robot.put(THIRD);
        send("start", MINE);
        assertLogged(THIRD + " is about to replace " + MINE);
        robot.loop();
        assertNull(robot.running);
        assertOtherIsForgotten(robot);
    }

    @Test
    public void aDriverStationStopThatReplacesAnAppInitIsNamedAndWins() {
        robot.tells = true;
        send("init", OTHER);
        robot.put(KineticCore.STOP_OPMODE);
        send("start", MINE);
        assertLogged(MINE + " is stopping, so the robot ignored START.");
        robot.loop();
        robot.put(THIRD);
        robot.loop();
        assertOtherIsForgotten(robot);
    }

    @Test
    public void anInitThatIsStillComingIsKept() {
        robot.tells = true;
        send("init", OTHER);
        robot.take(); // reports MINE as stopped
        send("init", THIRD); // queued behind it
        robot.finish(); // reports OTHER
        send("start", OTHER);
        robot.loop();
        assertNull(robot.running);
        assertEquals(THIRD, robot.active);
    }

    @Test
    public void anAutomaticStopStopsAnInitThatIsStillComing() throws Exception {
        robot.tells = true;
        send("init", OTHER);
        autoStop(OTHER);
        assertEquals(KineticCore.STOP_OPMODE, robot.queued);
        robot.loop();
        robot.put(THIRD);
        robot.loop();
        blockedInit(); // the platform does not know of it yet
        core.setOpModeState(THIRD, "INIT");
        autoStop(OTHER);
        assertEquals(KineticCore.STOP_OPMODE, robot.queued);
        robot.goOn.countDown();
    }

    private Thread blockedInit() throws Exception {
        robot.goOn = new CountDownLatch(1);
        robot.inInit = new CountDownLatch(1);
        Thread init = sender("init", OTHER);
        assertTrue(robot.inInit.await(5, TimeUnit.SECONDS));
        return init;
    }

    private Thread sender(final String action, final String name) {
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                send(action, name);
            }
        });
        t.setDaemon(true);
        t.start();
        return t;
    }

    /** A platform that knows of an OpMode that core has not heard of. */
    private static final class Platform implements OpModeControl {
        private final String next;

        Platform(String next) {
            this.next = next;
        }

        @Override
        public List<OpModeInfo> listOpModes() {
            return Collections.emptyList();
        }

        @Override
        public void init(String name) {
        }

        @Override
        public String nextOpMode() {
            return next;
        }

        @Override
        public String start(String name) {
            return next;
        }

        @Override
        public void stop() {
        }
    }
}