package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Two laptops on the same gamepad number: the first one keeps it, and the second one is told, not mixed in. */
public class GamepadOwnerTest {
    private static final String REFUSED = "Another laptop or Kinetic window is driving gamepad 1. Turn its virtual gamepad"
            + " off, then turn yours off and on again.";

    private KineticCore core;
    private WsClient first, second;

    @Before
    public void setUp() throws Exception {
        core = new KineticCore();
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState state) {
            }
        });
        first = GamepadTestSupport.fakeClient(core, 1);
        second = GamepadTestSupport.fakeClient(core, 2);
        Thread.sleep(5); // both connected before the first frame
    }

    private void frame(WsClient c, double stick, String more) {
        core.commands.onClientMessage(c, "{\"t\":\"gamepad\",\"slot\":1,\"enabled\":true,\"state\":{\"left_stick_y\":"
                + stick + "}" + more + "}");
    }

    private void off(WsClient c) {
        core.commands.onClientMessage(c, "{\"t\":\"gamepad\",\"slot\":1,\"enabled\":false}");
    }

    private boolean driving() {
        return core.gamepads.slots[0].enabled;
    }

    private double stick() {
        return core.gamepads.slots[0].state.left_stick_y;
    }

    /** What c alone was sent since the last call. */
    private List<String> sent(WsClient c) {
        List<String> out = new ArrayList<String>();
        Broadcaster.Out o;
        while ((o = core.broadcaster.outbox.poll()) != null) if (o.target == c) out.add(o.json);
        return out;
    }

    @Test
    public void theSecondLaptopIsRefusedAndToldOnce() {
        frame(first, 0.5, "");
        for (int i = 0; i < 5; i++) frame(second, -1, "");
        assertEquals(0.5, stick(), 0);
        List<String> told = sent(second);
        assertEquals(told.toString(), 1, told.size());
        assertTrue(told.toString(), told.get(0).contains("\"src\":\"notify\"") && told.get(0).contains(REFUSED));
        frame(second, -1, ",\"req\":7");
        told = sent(second);
        assertEquals(told.toString(), 1, told.size());
        assertTrue(told.toString(), told.get(0).contains("\"re\":7") && told.get(0).contains(REFUSED));
        off(second);
        assertTrue("the first laptop drives on", driving());
        assertEquals(0.5, stick(), 0);
    }

    @Test
    public void aRefusedLaptopDrivesOnlyAfterItWasTurnedOffAndOn() {
        frame(first, 0.5, "");
        frame(second, -1, "");
        off(first);
        frame(second, -1, "");
        assertFalse("a stick held since the refusal does not start to drive", driving());
        off(second);
        frame(second, -1, "");
        assertTrue(driving());
        assertEquals(-1, stick(), 0);
    }

    @Test
    public void theOtherGamepadIsFree() {
        frame(first, 0.5, "");
        frame(second, -1, "");
        core.commands.onClientMessage(second, "{\"t\":\"gamepad\",\"slot\":2,\"enabled\":true,\"state\":{\"a\":true}}");
        assertTrue(core.gamepads.slots[1].enabled);
    }

    @Test
    public void aLaptopThatIsGoneFreesTheSlotAtOnce() {
        frame(first, 0.5, "");
        first.close();
        frame(second, -1, "");
        assertEquals(-1, stick(), 0);
        assertTrue(sent(second).isEmpty());
    }

    @Test
    public void aReconnectedLaptopTakesItsSlotBackAtOnce() throws Exception {
        frame(first, 0.5, "");
        Thread.sleep(5);
        WsClient again = GamepadTestSupport.fakeClient(core, 3); // the robot still has the dead connection
        frame(again, -1, "");
        assertEquals(-1, stick(), 0);
        assertTrue(sent(again).isEmpty());
        off(again);
        assertFalse(driving());
    }

    @Test
    public void aReconnectedLaptopCanAlsoTurnItOff() throws Exception {
        frame(first, 0.5, "");
        Thread.sleep(5);
        off(GamepadTestSupport.fakeClient(core, 3));
        assertFalse(driving());
    }
}
