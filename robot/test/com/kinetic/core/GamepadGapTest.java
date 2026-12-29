package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * After the robot let go of a silent laptop gamepad, a stick that is still held never drives again by itself: the sender
 * must be at rest once, or turned off and on. The gamepad thread runs here, and a gap is made by moving lastMs back.
 */
public class GamepadGapTest {
    private static final String HELD = "{\"left_stick_y\":-0.8}", REST = "{\"left_stick_y\":0.04,\"right_trigger\":0.04}";
    private static final String PAUSED = "Virtual gamepad 1 is paused after a gap in its messages. Let go of its sticks,"
            + " triggers, and buttons to drive again, or turn it off and on.";

    private KineticCore core;
    private WsClient first, second;
    private volatile double applied;
    private Thread thread;

    @Before
    public void setUp() throws Exception {
        core = new KineticCore();
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState state) {
                if (slot == 1) applied = state == null ? 0 : state.left_stick_y;
            }
        });
        first = GamepadTestSupport.fakeClient(core, 1);
        second = GamepadTestSupport.fakeClient(core, 2);
        core.running = true;
        thread = new Thread(new Runnable() {
            @Override
            public void run() {
                core.gamepads.gamepadLoop(core.generation);
            }
        });
        thread.setDaemon(true);
        thread.start();
        Thread.sleep(5); // both connected before the first frame
    }

    @After
    public void tearDown() throws Exception {
        core.running = false;
        thread.join(3000);
    }

    private void frame(WsClient c, String state) {
        frame(c, state, "");
    }

    private void frame(WsClient c, String state, String more) {
        core.commands.onClientMessage(c, "{\"t\":\"gamepad\",\"slot\":1,\"enabled\":true,\"state\":" + state + more + "}");
    }

    private void off(WsClient c) {
        core.commands.onClientMessage(c, "{\"t\":\"gamepad\",\"slot\":1,\"enabled\":false}");
    }

    private void gap(long ms) throws Exception {
        GamepadInjector.Slot s = core.gamepads.slots[0];
        synchronized (s) {
            s.lastMs -= ms;
        }
    }

    private void waitForStick(double y) throws Exception {
        for (int i = 0; i < 250 && Math.abs(applied - y) > 1e-6; i++) Thread.sleep(20); // a busy computer is slow
        assertEquals(y, applied, 1e-6);
    }

    private boolean driving() {
        return core.gamepads.slots[0].enabled;
    }

    /** c drives with a held stick, and then the robot times it out. */
    private void timeOut(WsClient c) throws Exception {
        frame(c, HELD);
        waitForStick(-0.8);
        gap(600);
        waitForStick(0);
        assertFalse(driving());
    }

    private void ignored(WsClient c, String state) throws Exception {
        for (int i = 0; i < 4; i++) {
            frame(c, state);
            Thread.sleep(15);
            assertFalse(state, driving());
            assertEquals(state, 0, applied, 0);
        }
    }

    private void drives(WsClient c) {
        frame(c, HELD);
        assertTrue(driving());
        assertEquals(-0.8, core.gamepads.slots[0].state.left_stick_y, 1e-6);
    }

    /** The notifications c alone was sent since the last call. */
    private List<String> told(WsClient c) {
        List<String> out = new ArrayList<String>();
        Broadcaster.Out o;
        while ((o = core.broadcaster.outbox.poll()) != null) if (o.target == c) out.add(o.json);
        return out;
    }

    @Test
    public void aLatchedStickNeverDrivesAgainUntilOneFrameAtRest() throws Exception {
        timeOut(first);
        ignored(first, HELD);
        assertTrue(core.gamepads.gamepadStatusJson().contains("\"slot1\":{\"injecting\":false}"));
        frame(first, REST);
        assertTrue("within 5% is at rest", driving());
        drives(first);
    }

    @Test
    public void everyControlCountsAsHeld() throws Exception {
        timeOut(first);
        for (String c : new String[]{"left_stick_x", "left_stick_y", "right_stick_x", "right_stick_y", "left_trigger",
                "right_trigger"}) {
            frame(first, "{\"" + c + "\":0.06}");
            assertFalse(c, driving());
        }
        for (String c : new String[]{"a", "b", "x", "y", "dpad_up", "dpad_down", "dpad_left", "dpad_right", "left_bumper",
                "right_bumper", "back", "start", "guide", "left_stick_button", "right_stick_button"}) {
            frame(first, "{\"" + c + "\":true}");
            assertFalse(c, driving());
        }
    }

    @Test
    public void itIsToldOncePerTimeout() throws Exception {
        for (int i = 0; i < 2; i++) {
            timeOut(first);
            told(first);
            ignored(first, HELD);
            List<String> told = told(first);
            assertEquals(told.toString(), 1, told.size());
            assertTrue(told.toString(), told.get(0).contains("\"src\":\"notify\"") && told.get(0).contains(PAUSED));
            frame(first, REST);
            assertTrue(told(first).isEmpty());
        }
        timeOut(first);
        frame(first, HELD, ",\"req\":7");
        List<String> told = told(first);
        assertTrue(told.toString(), told.get(0).contains("\"re\":7") && told.get(0).contains(PAUSED));
    }

    @Test
    public void aGapUnderHalfASecondChangesNothing() throws Exception {
        frame(first, HELD);
        gap(300);
        Thread.sleep(60);
        assertTrue(driving());
        drives(first);
        assertTrue(told(first).isEmpty());
    }

    @Test
    public void offAndOnIsTheWayOutForADriftingController() throws Exception {
        timeOut(first);
        ignored(first, "{\"left_stick_y\":-0.8,\"right_stick_x\":0.07}");
        off(first);
        drives(first);
        off(first);
        drives(first); // a proper off needs no rest
    }

    @Test
    public void aReconnectedLaptopMustBeAtRestToo() throws Exception {
        timeOut(first);
        first.close();
        WsClient again = GamepadTestSupport.fakeClient(core, 3);
        ignored(again, HELD);
        assertEquals(1, told(again).size());
        frame(again, REST);
        drives(again);
    }

    @Test
    public void aLaptopThatTakesOverMustBeAtRestAndTheFirstOneStaysOut() throws Exception {
        timeOut(first);
        ignored(second, HELD);
        frame(second, REST);
        drives(second);
        frame(first, HELD); // refused: the second one drives
        assertEquals(second, core.gamepads.slots[0].owner);
        off(second);
        waitForStick(0); // the gamepad thread lets go in its next cycle
        ignored(first, HELD);
        frame(first, REST);
        assertFalse("refused until it is turned off", driving());
        off(first);
        drives(first);
    }

    @Test
    public void aFrozenLaptopWaitsEvenWhenAnotherOneDroveMeanwhile() throws Exception {
        timeOut(first);
        frame(second, REST);
        off(second);
        waitForStick(0); // the gamepad thread lets go in its next cycle
        ignored(first, HELD);
        frame(first, REST);
        drives(first);
    }

    /** The app sends 30 frames a second; how long the OpMode reads 0 after the event, up to maxMs. */
    private long centeredMs(String state, long maxMs) throws Exception {
        long t0 = System.nanoTime();
        while (System.nanoTime() - t0 < maxMs * 1000000L) {
            frame(first, state);
            if (applied != 0) break;
            Thread.sleep(5);
        }
        return (System.nanoTime() - t0) / 1000000L;
    }

    @Test
    public void aStickHeldAtInitOrStartWaitsHalfASecondForTheAppToLetGo() throws Exception {
        for (String s : new String[]{"INIT", "RUNNING"}) {
            frame(first, HELD);
            waitForStick(-0.8);
            core.setOpModeState("Drive", s);
            assertEquals("centered before the OpMode's own code: " + s, 0, applied, 0);
            long ms = centeredMs(HELD, 5000);
            assertTrue(s + ": " + ms + " ms", ms >= 450);
            assertTrue(driving());
            waitForStick(-0.8); // a controller that never rests drives on
        }
        // the app let go: nothing to wait for
        core.setOpModeState("Drive", "INIT");
        assertEquals(0, applied, 0);
        frame(first, REST);
        frame(first, HELD);
        waitForStick(-0.8);
        assertEquals(0, core.gamepads.slots[0].centeredUntil);
        // a gamepad at rest is not held up
        frame(first, REST);
        core.setOpModeState("Drive", "RUNNING");
        assertEquals(0, core.gamepads.slots[0].centeredUntil);
        assertTrue(told(first).isEmpty());
    }

    /** The on-screen and keyboard gamepads say which state they heard of: a slow link must not end the wait. */
    @Test
    public void aLockedStickWaitsUntilTheAppHeardOfTheNewState() throws Exception {
        String before = ",\"stateTs\":" + opModeTs();
        for (String s : new String[]{"INIT", "RUNNING", "INIT"}) {
            frame(first, HELD, before);
            waitForStick(-0.8);
            core.setOpModeState("Drive", s);
            for (long t0 = System.nanoTime(); System.nanoTime() - t0 < 900 * 1000000L; ) { // longer than 500 ms
                frame(first, HELD, before);
                assertEquals(s, 0, applied, 0);
                Thread.sleep(10);
            }
            frame(first, REST, before); // an old frame at rest, and then an old locked one
            frame(first, HELD, before);
            Thread.sleep(60);
            assertEquals(s, 0, applied, 0);
            before = ",\"stateTs\":" + opModeTs(); // the app heard of it: what it holds now, a person pressed again
        }
        // an older app, or a controller, does not say: as before
        frame(first, HELD);
        waitForStick(-0.8);
        assertTrue(told(first).isEmpty());
    }

    private String opModeTs() {
        return String.valueOf(Json.parseObject(core.opMode.opModeStateJson()).get("ts"));
    }

    /** Kinetic lets go just before it sends INIT or START: the OpMode's gamepad may not have that frame yet. */
    @Test
    public void aStickLetGoJustBeforeInitOrStartDoesNotDriveTheFirstLoop() throws Exception {
        for (int i = 0; i < 12; i++) {
            frame(first, HELD);
            waitForStick(-0.8);
            if (i % 4 < 2) frame(first, REST);
            else off(first);
            core.setOpModeState("Drive", i % 2 == 0 ? "INIT" : "RUNNING");
            assertEquals("try " + i, 0, applied, 0.05);
        }
    }

    @Test
    public void anotherLaptopsOffDoesNotEndTheWait() throws Exception {
        timeOut(first);
        off(second);
        waitForStick(0); // the gamepad thread lets go in its next cycle
        ignored(first, HELD);
    }
}
