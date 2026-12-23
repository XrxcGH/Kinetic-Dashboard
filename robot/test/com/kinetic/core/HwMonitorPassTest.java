package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The hardware monitor pass (HardwareMonitorLoop.monitorPass): the hwMonitor scope, the hub sub-sampling at 2 Hz or less, the
 * slow hub pass every 4th, and Kinetic/MonitorMs at most once a second. Uses its own core, never started.
 */
public class HwMonitorPassTest {
    /** Records every call; implements both platform hooks. */
    static final class FakeMonitor implements HardwareMonitor, HubMonitor {
        final List<Boolean> samples = new ArrayList<Boolean>();
        final List<Long> hubTicks = new ArrayList<Long>();
        final List<Boolean> slow = new ArrayList<Boolean>();
        long tick;

        @Override
        public void sample(KineticCore core, boolean includeCurrent) {
            samples.add(includeCurrent);
        }

        @Override
        public void sampleHubs(KineticCore core, boolean slowPass) {
            hubTicks.add(tick);
            slow.add(slowPass);
        }
    }

    /** A monitor that cannot read hubs (an older platform, or the simulator before its hub model). */
    static final class PlainMonitor implements HardwareMonitor {
        int samples;

        @Override
        public void sample(KineticCore core, boolean includeCurrent) {
            samples++;
        }
    }

    private KineticCore core;
    private FakeMonitor mon;

    @Before
    public void setUp() {
        core = new KineticCore();
        mon = new FakeMonitor();
        core.setHardwareMonitor(mon);
    }

    private void monitor(boolean enabled, Double hz, String scope) {
        Map<String, Object> m = Json.obj("t", "hwMonitor", "enabled", enabled);
        if (hz != null) m.put("hz", hz);
        if (scope != null) m.put("scope", scope);
        core.hwMonitor.handleHwMonitor(m);
    }

    private void run(int ticks) {
        for (long t = 0; t < ticks; t++) {
            mon.tick = t;
            core.hwMonitor.monitorPass(t, t * 100000000L);
        }
    }

    @Test
    public void hubEveryIsCeilOfHalfTheRate() {
        assertEquals(1, HardwareMonitorLoop.hubEvery(1));
        assertEquals(1, HardwareMonitorLoop.hubEvery(2));
        assertEquals(2, HardwareMonitorLoop.hubEvery(3));
        assertEquals(2, HardwareMonitorLoop.hubEvery(4));
        assertEquals(3, HardwareMonitorLoop.hubEvery(5));
        assertEquals(5, HardwareMonitorLoop.hubEvery(10));
        assertEquals(10, HardwareMonitorLoop.hubEvery(20));
    }

    @Test
    public void at5HzHubsOnEveryThirdTick() {
        monitor(true, 5.0, null);
        run(10);
        assertEquals(Arrays.asList(0L, 3L, 6L, 9L), mon.hubTicks);
        assertEquals("every tick samples the devices", 10, mon.samples.size());
        assertTrue("motor current at 5 Hz", mon.samples.get(0));
    }

    @Test
    public void at1HzHubsOnEveryTick() {
        monitor(true, 1.0, null);
        run(5);
        assertEquals(Arrays.asList(0L, 1L, 2L, 3L, 4L), mon.hubTicks);
    }

    @Test
    public void at20HzHubsTwiceASecondAndNoMotorCurrent() {
        monitor(true, 20.0, "all");
        run(41);
        assertEquals(Arrays.asList(0L, 10L, 20L, 30L, 40L), mon.hubTicks);
        assertFalse("no motor current above 5 Hz", mon.samples.get(0));
    }

    @Test
    public void slowOnEveryFourthHubPass() {
        monitor(true, 1.0, null);
        run(9);
        assertEquals(Arrays.asList(true, false, false, false, true, false, false, false, true), mon.slow);
    }

    @Test
    public void scopeHubsNeverSamplesTheDevices() {
        monitor(true, 2.0, "hubs");
        assertTrue(core.hwMonitor.hwHubsOnly());
        run(8);
        assertEquals(0, mon.samples.size());
        assertEquals(8, mon.hubTicks.size());
    }

    @Test
    public void badScopeIsRejectedAndNamesBoth() {
        try {
            monitor(true, 5.0, "motors");
            fail("scope 'motors' accepted");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("\"all\"") && e.getMessage().contains("\"hubs\""));
        }
        assertFalse(core.hwMonitor.hwHubsOnly());
    }

    @Test
    public void scopeResetsWithEnabled() {
        monitor(true, 2.0, "hubs");
        assertTrue(core.hwMonitor.hwHubsOnly());
        monitor(false, null, "hubs");
        assertFalse("the scope never outlives the monitor", core.hwMonitor.hwHubsOnly());
        monitor(true, 2.0, null);
        assertFalse("scope defaults to all", core.hwMonitor.hwHubsOnly());
        run(2);
        assertEquals(2, mon.samples.size());
    }

    @Test
    public void scopeHubsNeedsAHubMonitor() {
        PlainMonitor plain = new PlainMonitor();
        core.setHardwareMonitor(plain);
        try {
            monitor(true, 2.0, "hubs");
            fail("scope hubs accepted without a hub monitor");
        } catch (IllegalStateException expected) {
            // the app checks hello features.diag first
        }
        monitor(true, 2.0, null);
        core.hwMonitor.monitorPass(0, 0);
        assertEquals(1, plain.samples);
    }

    @Test
    public void helloDiagFollowsTheMonitor() {
        assertEquals(Boolean.TRUE, features().get("diag"));
        core.setHardwareMonitor(new PlainMonitor());
        assertEquals(Boolean.FALSE, features().get("diag"));
        core.setHardwareMonitor(null);
        assertEquals(Boolean.FALSE, features().get("diag"));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> features() {
        return (Map<String, Object>) core.helloPayload().get("features");
    }

    @Test
    public void monitorMsAtMostOnceASecond() {
        monitor(true, 10.0, null);
        core.hwMonitor.monitorPass(0, 0);
        Topic t = core.topics().get("Kinetic/MonitorMs");
        assertNotNull("first pass publishes", t);
        assertEquals("ms", t.meta.get("units"));
        core.topics().remove("Kinetic/MonitorMs");
        core.hwMonitor.monitorPass(1, 500000000L);
        core.hwMonitor.monitorPass(2, 999000000L);
        assertNull("not again within the second", core.topics().get("Kinetic/MonitorMs"));
        core.hwMonitor.monitorPass(3, 1000000000L);
        assertNotNull("a second later", core.topics().get("Kinetic/MonitorMs"));
        assertEquals("a plain value, not a device reading", "value", core.topics().get("Kinetic/MonitorMs").kind());
    }

    private WsClient ask(int id, double hz, String scope) {
        WsClient c = GamepadTestSupport.fakeClient(core, id);
        core.hwMonitor.handleHwMonitor(c, Json.obj("t", "hwMonitor", "enabled", true, "hz", hz, "scope", scope));
        return c;
    }

    @Test
    public void theMonitorStopsWhenTheAskingClientCloses() {
        WsClient c = ask(1, 20, "all");
        assertEquals(20, core.hwMonitor.hwMonitorHz(), 0);
        c.close();
        assertEquals(0, core.hwMonitor.hwMonitorHz(), 0);
        // a command still being handled when the client closed starts nothing
        core.hwMonitor.handleHwMonitor(c, Json.obj("t", "hwMonitor", "enabled", true, "hz", 20.0));
        assertEquals(0, core.hwMonitor.hwMonitorHz(), 0);
    }

    @Test
    public void twoClientsAreMergedAndOneCloses() {
        WsClient all = ask(1, 5, "all");
        ask(2, 10, "hubs");
        assertEquals("the highest rate wins", 10, core.hwMonitor.hwMonitorHz(), 0);
        assertFalse("all beats hubs", core.hwMonitor.hwHubsOnly());
        all.close();
        assertEquals(10, core.hwMonitor.hwMonitorHz(), 0);
        assertTrue("only the hubs request is left", core.hwMonitor.hwHubsOnly());
    }

    @Test
    public void oneClientTurningItOffKeepsTheOther() {
        ask(1, 2, "hubs");
        WsClient b = ask(2, 20, "all");
        core.hwMonitor.handleHwMonitor(b, Json.obj("t", "hwMonitor", "enabled", false));
        assertEquals(2, core.hwMonitor.hwMonitorHz(), 0);
        assertTrue(core.hwMonitor.hwHubsOnly());
    }

    @Test
    public void nothingIsReadWithNoClientConnected() throws Exception {
        monitor(true, 20.0, null);
        core.start(0, null);
        try {
            Thread.sleep(500);
            assertEquals(0, mon.samples.size());
        } finally {
            core.stop();
        }
    }

    @Test
    public void nothingIsReadInCompetitionMode() {
        monitor(true, 1.0, null);
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        try {
            assertTrue(core.off());
            run(4);
            assertEquals(0, mon.samples.size());
            assertEquals(0, mon.hubTicks.size());
            assertNull(core.topics().get("Kinetic/MonitorMs"));
        } finally {
            core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        }
        run(1);
        assertEquals(1, mon.samples.size());
    }

    @Test
    public void hardwareTopicsWithMetaAreDeclaredOnce() {
        Map<String, Object> meta = Json.obj("units", "V", "group", "Control Hub");
        core.putHardware("HW/Control Hub/inputV", Topic.DOUBLE, 12.5, meta);
        Topic t = core.topics().get("HW/Control Hub/inputV");
        assertNotNull(t);
        assertEquals("V", t.meta.get("units"));
        assertEquals("Control Hub", t.meta.get("group"));
        assertEquals(12.5, (Double) t.value(), 0);
        core.putHardware("HW/Control Hub/inputV", Topic.DOUBLE, 12.4, Json.obj("units", "V", "group", "Control Hub"));
        assertTrue("same topic object", t == core.topics().get("HW/Control Hub/inputV"));
        assertEquals(12.4, (Double) t.value(), 0);
        core.putHardware("HW/Control Hub/notResponding", Topic.BOOLEAN, Boolean.FALSE, Json.obj("group", "Control Hub"));
        assertEquals(Boolean.FALSE, core.topics().get("HW/Control Hub/notResponding").value());
        core.putHardware("HW/Control Hub/bulkMode", Topic.STRING, "MANUAL", null);
        assertEquals("MANUAL", core.topics().get("HW/Control Hub/bulkMode").value());
        core.putHardware("HW/x", Topic.DOUBLE, null, null); // ignored
        assertNull(core.topics().get("HW/x"));
    }
}
