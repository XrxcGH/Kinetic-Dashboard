package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** The robot gamepad monitor in the core, with a fake GamepadSource, a fake client, and a fake clock. */
public class GamepadMonitorTest {
    private static final String PAD1 = "Kinetic/Gamepad1", PAD2 = "Kinetic/Gamepad2";
    private static final String TYPE1 = "Kinetic/Gamepad1/Type";

    /** A source whose slots can be changed, made to throw, or made to have no data. */
    static final class FakeSource implements GamepadSource {
        final double[][] next = {GamepadSnapshot.create(), GamepadSnapshot.create()};
        final String[] type = {"XBOX_360", "SONY_PS4"};
        final int[] calls = new int[2];
        final boolean[] fail = new boolean[2];
        final boolean[] none = new boolean[2];

        FakeSource() {
            GamepadSnapshot.setFlag(next[0], GamepadSnapshot.FLAG_ASSIGNED, true);
            GamepadSnapshot.setFlag(next[1], GamepadSnapshot.FLAG_ASSIGNED, true);
        }

        @Override
        public String sample(int slot, double[] out) {
            calls[slot - 1]++;
            if (fail[slot - 1]) throw new IllegalStateException("reflection failed");
            if (none[slot - 1]) return null;
            System.arraycopy(next[slot - 1], 0, out, 0, GamepadSnapshot.LENGTH);
            return type[slot - 1];
        }

        /** Changes slot 1's left stick x, so the next sample differs. */
        void move(double lx) {
            next[0][GamepadSnapshot.LEFT_STICK_X] = lx;
        }
    }

    private KineticCore core;
    private FakeSource src;
    private WsClient client;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String s, String msg) {
                logs.add(level + " " + msg);
            }
        });
        src = new FakeSource();
        core.setGamepadSource(src);
        client = GamepadTestSupport.fakeClient(core, 1);
        GamepadTestSupport.connect(core, client);
    }

    @After
    public void tearDown() {
        core.setCompetitionVote(KineticCore.VOTE_CODE | KineticCore.VOTE_FILE | KineticCore.VOTE_APP, false);
        core.stop();
    }

    private void monitor(WsClient c, boolean enabled, double hz, long now) {
        core.padMonitor.handleGamepadMonitor(c, Json.obj("t", "gamepadMonitor", "enabled", enabled, "hz", hz), now);
    }

    private Map<String, Object> drain() {
        return GamepadTestSupport.drainValues(core.topics());
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> features() {
        return (Map<String, Object>) core.helloPayload().get("features");
    }

    @Test
    public void helloFeaturesWithAFakeSource() {
        assertEquals(Boolean.TRUE, features().get("gamepadMonitor"));
        assertEquals(Boolean.TRUE, features().get("controls"));
        core.setGamepadSource(null);
        assertEquals(Boolean.FALSE, features().get("gamepadMonitor"));
        assertEquals(Boolean.TRUE, features().get("controls"));
    }

    @Test
    public void offByDefault() {
        for (int i = 0; i < 5; i++) core.padMonitor.gamepadMonitorTick(1000 + i * 20);
        assertEquals(0, src.calls[0]);
        assertNull(core.topics().get(PAD1));
        assertFalse(core.padMonitor.isGamepadMonitorOn());
    }

    @Test
    public void onAfterTheCommandWithRolesAndGroups() {
        core.commands.onClientMessage(client, "{\"t\":\"gamepadMonitor\",\"enabled\":true,\"hz\":25}");
        core.padMonitor.gamepadMonitorTick(KineticCore.monoMs());
        assertTrue(core.padMonitor.isGamepadMonitorOn());
        Topic p1 = core.topics().get(PAD1), p2 = core.topics().get(PAD2), t1 = core.topics().get(TYPE1);
        assertNotNull(p1);
        assertNotNull(p2);
        assertNotNull(t1);
        assertEquals(Topic.DOUBLE_ARR, p1.type());
        assertEquals("gamepad", p1.meta().get("role"));
        assertEquals("gamepad1", p1.meta().get("group"));
        assertEquals("gamepad2", p2.meta().get("group"));
        assertEquals(Topic.STRING, t1.type());
        assertEquals("gamepadType", t1.meta().get("role"));
        assertEquals("XBOX_360", t1.value());
        assertEquals("SONY_PS4", core.topics().get("Kinetic/Gamepad2/Type").value());
        assertArrayEquals(src.next[0], (double[]) p1.value(), 0);
    }

    @Test
    public void commandWithoutASourceFails() {
        core.setGamepadSource(null);
        try {
            monitor(client, true, 25, 0);
            throw new AssertionError("expected IllegalStateException");
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("not available"));
        }
        monitor(client, false, 25, 0); // stopping always works, so the app can leave the page without an error
        core.padMonitor.gamepadMonitorTick(20);
        assertFalse(core.padMonitor.isGamepadMonitorOn());
    }

    @Test
    public void stopClearsTheMonitorState() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        assertTrue(core.padMonitor.isGamepadMonitorOn());
        core.stop();
        assertFalse(core.padMonitor.isGamepadMonitorOn());
    }

    @Test
    public void rateFollowsHzAndIsClamped() {
        monitor(client, true, 25, 0);
        for (int i = 0; i < 10; i++) core.padMonitor.gamepadMonitorTick(i * 20);
        assertEquals("25 Hz samples every 2nd tick", 5, src.calls[0]);
        assertEquals(5, src.calls[1]);

        monitor(client, true, 50, 200);
        src.calls[0] = 0;
        for (int i = 0; i < 10; i++) core.padMonitor.gamepadMonitorTick(200 + i * 20);
        assertEquals("50 Hz samples every tick", 10, src.calls[0]);

        monitor(client, true, 500, 400);
        src.calls[0] = 0;
        for (int i = 0; i < 10; i++) core.padMonitor.gamepadMonitorTick(400 + i * 20);
        assertEquals("clamped to 50 Hz", 10, src.calls[0]);

        monitor(client, true, 1, 600);
        src.calls[0] = 0;
        for (int i = 0; i < 20; i++) core.padMonitor.gamepadMonitorTick(600 + i * 20);
        assertEquals("clamped to 5 Hz: every 10th tick", 2, src.calls[0]);
    }

    @Test
    public void severalClientsTakeTheHighestRate() {
        WsClient other = GamepadTestSupport.fakeClient(core, 2);
        GamepadTestSupport.connect(core, other);
        monitor(client, true, 10, 0);
        monitor(other, true, 50, 0);
        for (int i = 0; i < 10; i++) core.padMonitor.gamepadMonitorTick(i * 20);
        assertEquals(10, src.calls[0]);
        other.close();
        src.calls[0] = 0;
        for (int i = 0; i < 10; i++) core.padMonitor.gamepadMonitorTick(200 + i * 20);
        assertEquals("back to 10 Hz: every 5th tick", 2, src.calls[0]);
    }

    @Test
    public void twoDifferentSamplesGiveTwoValuesAndTwoEqualSamplesGiveOne() {
        monitor(client, true, 50, 0);
        src.move(0.25);
        core.padMonitor.gamepadMonitorTick(0);
        Map<String, Object> first = drain();
        assertTrue(first.containsKey(PAD1));
        double[] a = (double[]) first.get(PAD1);
        assertEquals(0.25, a[GamepadSnapshot.LEFT_STICK_X], 0);

        src.move(-0.5);
        core.padMonitor.gamepadMonitorTick(20);
        Map<String, Object> second = drain();
        assertTrue("a changed sample is published again", second.containsKey(PAD1));
        double[] b = (double[]) second.get(PAD1);
        assertNotSame("the store never holds the reused buffer", a, b);
        assertEquals(-0.5, b[GamepadSnapshot.LEFT_STICK_X], 0);
        assertEquals("the first value was not changed afterwards", 0.25, a[GamepadSnapshot.LEFT_STICK_X], 0);

        core.padMonitor.gamepadMonitorTick(40);
        Map<String, Object> third = drain();
        assertFalse("an equal sample is not published", third.containsKey(PAD1));
        assertFalse(third.containsKey(PAD2));
    }

    @Test
    public void aRestartSendsTheFirstSampleEvenWhenItIsUnchanged() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        drain();
        monitor(client, false, 50, 10);
        core.padMonitor.gamepadMonitorTick(20);
        monitor(client, true, 50, 40);
        core.padMonitor.gamepadMonitorTick(40);
        Map<String, Object> v = drain();
        assertTrue("the first sample after a restart goes out", v.containsKey(PAD1));
        core.padMonitor.gamepadMonitorTick(60);
        assertFalse("then an equal sample is not sent again", drain().containsKey(PAD1));
    }

    @Test
    public void unchangedSnapshotIsSentAgainAfterTheKeepalive() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        drain();
        core.padMonitor.gamepadMonitorTick(KineticCore.GAMEPAD_MONITOR_KEEPALIVE_MS - 20);
        assertFalse(drain().containsKey(PAD1));
        core.padMonitor.gamepadMonitorTick(KineticCore.GAMEPAD_MONITOR_KEEPALIVE_MS);
        Map<String, Object> v = drain();
        assertTrue("idle pads are sent once a second", v.containsKey(PAD1));
        assertTrue(v.containsKey(PAD2));
        assertFalse("the type is not sent again", v.containsKey(TYPE1));
        assertArrayEquals(src.next[0], (double[]) v.get(PAD1), 0);
    }

    @Test
    public void typeIsPublishedOnlyOnChange() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        assertTrue(drain().containsKey(TYPE1));
        src.move(0.1);
        core.padMonitor.gamepadMonitorTick(20);
        Map<String, Object> v = drain();
        assertTrue(v.containsKey(PAD1));
        assertFalse(v.containsKey(TYPE1));
        src.type[0] = "SONY_PS4_SUPPORTED_BY_KERNEL";
        core.padMonitor.gamepadMonitorTick(40);
        v = drain();
        assertEquals("SONY_PS4_SUPPORTED_BY_KERNEL", v.get(TYPE1));
        assertFalse("the snapshot itself did not change", v.containsKey(PAD1));
    }

    @Test
    public void stopsWhenTheClientCloses() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        assertEquals(1, src.calls[0]);
        client.close();
        core.padMonitor.gamepadMonitorTick(20);
        assertEquals(1, src.calls[0]);
        assertFalse(core.padMonitor.isGamepadMonitorOn());
    }

    @Test
    public void stopsOnEnabledFalse() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        monitor(client, false, 50, 10);
        core.padMonitor.gamepadMonitorTick(20);
        assertEquals(1, src.calls[0]);
        assertFalse(core.padMonitor.isGamepadMonitorOn());
        assertNotNull("the last value stays in the store", core.topics().get(PAD1).value());
    }

    @Test
    public void leaseLapsesWithoutRenewal() {
        long lease = KineticCore.GAMEPAD_MONITOR_LEASE_MS;
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(lease - 1000);
        assertEquals(1, src.calls[0]);
        monitor(client, true, 50, lease - 1000); // renewal
        core.padMonitor.gamepadMonitorTick(lease + 1000);
        assertEquals("a renewal extends the lease", 2, src.calls[0]);
        core.padMonitor.gamepadMonitorTick(2 * lease - 1000);
        assertEquals(3, src.calls[0]);
        core.padMonitor.gamepadMonitorTick(2 * lease);
        assertEquals("lapsed 5 s after the last renewal", 3, src.calls[0]);
        assertFalse(core.padMonitor.isGamepadMonitorOn());
        boolean logged = false;
        for (String l : logs) logged |= l.equals("info Gamepad monitor off: the app stopped renewing it");
        assertTrue("a lapse stays at info: " + logs, logged);
        assertTrue("turning it on is debug: " + logs, logs.contains("debug Gamepad monitor on at 50 Hz"));
        monitor(client, true, 50, 2 * lease + 20);
        core.padMonitor.gamepadMonitorTick(2 * lease + 20);
        assertEquals("a new request starts it again", 4, src.calls[0]);
    }

    @Test
    public void notSampledInCompetitionMode() {
        monitor(client, true, 50, 0);
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertTrue(core.off());
        // a running server also stops (and drops its clients); here it is not running, so only off() stops sampling
        core.padMonitor.gamepadMonitorTick(0);
        core.padMonitor.gamepadMonitorTick(20);
        assertEquals(0, src.calls[0]);
        assertNull(core.topics().get(PAD1));
        core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        core.padMonitor.gamepadMonitorTick(40);
        assertEquals(1, src.calls[0]);
    }

    @Test
    public void notSampledWithoutAConnectedDashboard() {
        client.synced = false;
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        assertEquals(0, src.calls[0]);
        client.synced = true;
        core.padMonitor.gamepadMonitorTick(20);
        assertEquals(1, src.calls[0]);
    }

    @Test
    public void injectedFlagComesFromTheVirtualGamepad() {
        core.setGamepadSink(new GamepadSink() {
            @Override
            public void apply(int slot, GamepadState state) {
            }
        });
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        Map<String, Object> v = drain();
        assertEquals(GamepadSnapshot.FLAG_ASSIGNED, GamepadSnapshot.flags((double[]) v.get(PAD1)));
        core.commands.onClientMessage(client, "{\"t\":\"gamepad\",\"slot\":1,\"enabled\":true,\"state\":{\"a\":true}}");
        core.padMonitor.gamepadMonitorTick(20);
        v = drain();
        double[] p1 = (double[]) v.get(PAD1);
        assertEquals(GamepadSnapshot.FLAG_ASSIGNED | GamepadSnapshot.FLAG_INJECTED, GamepadSnapshot.flags(p1));
        assertFalse("slot 2 is not injected", v.containsKey(PAD2));
        core.stopGamepads();
        core.padMonitor.gamepadMonitorTick(40);
        assertEquals(GamepadSnapshot.FLAG_ASSIGNED, GamepadSnapshot.flags((double[]) drain().get(PAD1)));
    }

    @Test
    public void aSourceThatThrowsForSlotOneStillLetsSlotTwoPublish() {
        src.fail[0] = true;
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        Map<String, Object> v = drain();
        assertFalse(v.containsKey(PAD1));
        assertTrue(v.containsKey(PAD2));
        core.padMonitor.gamepadMonitorTick(20);
        assertEquals(2, src.calls[1]);
        int failures = 0;
        for (String l : logs) if (l.contains("gamepadMonitor(slot 1) failed")) failures++;
        assertEquals("logged once, not every tick", 1, failures);
        src.fail[0] = false;
        core.padMonitor.gamepadMonitorTick(40);
        assertTrue(drain().containsKey(PAD1));
    }

    @Test
    public void aSlotWithoutDataPublishesNothing() {
        src.none[1] = true;
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        assertNotNull(core.topics().get(PAD1));
        assertNull(core.topics().get(PAD2));
    }

    @Test
    public void republishesAfterTheTopicWasRemoved() {
        monitor(client, true, 50, 0);
        core.padMonitor.gamepadMonitorTick(0);
        CoreTestAccess.clear(core.topics());
        core.padMonitor.gamepadMonitorTick(20);
        assertNotNull("declared again", core.topics().get(PAD1));
        assertEquals("XBOX_360", core.topics().get(TYPE1).value());
    }
}
