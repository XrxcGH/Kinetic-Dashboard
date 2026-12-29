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
        boolean startNeeded;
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
        public synchronized String start(String name) {
            startNeeded = true;
            return null;
        }

        @Override
        public void stop() {
            put(KineticCore.STOP_OPMODE);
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
        public String start(String name) {
            return next;
        }

        @Override
        public void stop() {
        }
    }
}