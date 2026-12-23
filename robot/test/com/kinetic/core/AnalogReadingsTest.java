package com.kinetic.core;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * AnalogInput voltage in the hardware monitor (com.kinetic.ftc.FtcPlatform uses AnalogReadings): the topic name and
 * units the Device Tester's servo range finder reads (HW/&lt;name&gt;/voltage, volts), a failed read publishes nothing,
 * and the read rate is at most 5 Hz whatever the monitor's rate. A fake monitor stands in for FtcPlatform's loop (the
 * FTC glue needs the SDK and is not compiled here).
 */
public class AnalogReadingsTest {
    private static final long MS = 1000000L;

    /** A fake analog input: the reading, or a read that throws (an unplugged hub). */
    static final class FakeAnalogInput {
        final String name;
        double volts;
        boolean fails;
        int reads;

        FakeAnalogInput(String name, double volts) {
            this.name = name;
            this.volts = volts;
        }

        double getVoltage() {
            reads++;
            if (fails) throw new IllegalStateException("hub not responding");
            return volts;
        }
    }

    /** FtcPlatform.sample's analog branch over fake inputs. */
    static final class FakeMonitor implements HardwareMonitor {
        final AnalogReadings analog = new AnalogReadings();
        final List<FakeAnalogInput> inputs = new ArrayList<FakeAnalogInput>();
        long nowNanos;

        @Override
        public void sample(KineticCore core, boolean includeCurrent) {
            boolean readAnalog = analog.due(nowNanos);
            for (FakeAnalogInput d : inputs) {
                if (!readAnalog) continue;
                double v;
                try {
                    v = d.getVoltage();
                } catch (Throwable t) {
                    v = Double.NaN;
                }
                AnalogReadings.put(core, d.name, v);
            }
        }
    }

    @Test
    public void topicNameUnitsAndKindMatchTheRangeFinder() {
        KineticCore core = new KineticCore();
        AnalogReadings.put(core, "wristFeedback", 1.23456);
        Topic t = core.topics().get("HW/wristFeedback/voltage");
        assertEquals("HW/wristFeedback/voltage", AnalogReadings.topic("wristFeedback"));
        assertEquals(1.235, (Double) t.value(), 1e-12);
        assertEquals(Topic.DOUBLE, t.type());
        assertEquals("hardware", t.kind());
        assertEquals("V", t.meta().get("units"));
    }

    @Test
    public void aFailedReadPublishesNothingAndNeverThrows() {
        KineticCore core = new KineticCore();
        AnalogReadings.put(core, "a", Double.NaN);
        AnalogReadings.put(core, "b", Double.POSITIVE_INFINITY);
        AnalogReadings.put(core, null, 1.0);
        AnalogReadings.put(null, "c", 1.0);
        assertNull(core.topics().get("HW/a/voltage"));
        assertNull(core.topics().get("HW/b/voltage"));
        assertNull(core.topics().get("HW/c/voltage"));
    }

    @Test
    public void theFirstPassReadsThenAtMostFiveTimesASecond() {
        AnalogReadings a = new AnalogReadings();
        assertTrue(a.due(0));
        assertFalse(a.due(100 * MS));
        assertFalse(a.due(179 * MS));
        assertTrue(a.due(180 * MS));
        assertFalse(a.due(200 * MS));
        assertTrue(a.due(400 * MS));
    }

    /** Analog reads in one second of a monitor at hz (one pass every 1000 / hz ms plus 3 ms for the pass). */
    private static int readsPerSecond(double hz) {
        AnalogReadings a = new AnalogReadings();
        int n = 0;
        long period = (long) (1000 / hz) + 3;
        for (long t = 0; t < 1000; t += period) if (a.due(t * MS)) n++;
        return n;
    }

    @Test
    public void readRateFollowsTheMonitorUpToFiveHz() {
        assertEquals(1, readsPerSecond(1));
        assertEquals(2, readsPerSecond(2));
        assertEquals("every pass at 5 Hz", 5, readsPerSecond(5));
        assertEquals("every other pass at 10 Hz", 5, readsPerSecond(10));
        assertTrue("never more than 5 at 20 Hz", readsPerSecond(20) <= 5);
        assertTrue(readsPerSecond(20) >= 4);
    }

    @Test
    public void monitorPassPublishesEveryInputAndSkipsAFailedOne() {
        KineticCore core = new KineticCore();
        FakeMonitor mon = new FakeMonitor();
        FakeAnalogInput ok = new FakeAnalogInput("feedback", 2.5);
        FakeAnalogInput bad = new FakeAnalogInput("unplugged", 1.0);
        bad.fails = true;
        mon.inputs.add(bad);
        mon.inputs.add(ok);
        core.setHardwareMonitor(mon);
        core.hwMonitor.handleHwMonitor(Json.obj("t", "hwMonitor", "enabled", true, "hz", 10.0));
        mon.nowNanos = 0;
        core.hwMonitor.monitorPass(0, 0);
        assertEquals(2.5, (Double) core.topics().get("HW/feedback/voltage").value(), 1e-12);
        assertNull("a read that throws publishes nothing", core.topics().get("HW/unplugged/voltage"));
        // the next 10 Hz pass skips the analog reads; the one after reads again
        ok.volts = 3.0;
        mon.nowNanos = 100 * MS;
        core.hwMonitor.monitorPass(1, 100 * MS);
        assertEquals(1, ok.reads);
        assertEquals(2.5, (Double) core.topics().get("HW/feedback/voltage").value(), 1e-12);
        mon.nowNanos = 200 * MS;
        core.hwMonitor.monitorPass(2, 200 * MS);
        assertEquals(2, ok.reads);
        assertEquals(3.0, (Double) core.topics().get("HW/feedback/voltage").value(), 1e-12);
        // the hub recovers
        bad.fails = false;
        mon.nowNanos = 400 * MS;
        core.hwMonitor.monitorPass(3, 400 * MS);
        assertEquals(1.0, (Double) core.topics().get("HW/unplugged/voltage").value(), 1e-12);
    }

    /** A monitor that can also read its hubs, so the "hubs" scope is allowed. */
    static final class FakeHubMonitor implements HardwareMonitor, HubMonitor {
        final FakeMonitor devices = new FakeMonitor();
        int hubPasses;

        @Override
        public void sample(KineticCore core, boolean includeCurrent) {
            devices.sample(core, includeCurrent);
        }

        @Override
        public void sampleHubs(KineticCore core, boolean slow) {
            hubPasses++;
        }
    }

    @Test
    public void hubsScopeReadsNoAnalogInput() {
        KineticCore core = new KineticCore();
        FakeHubMonitor mon = new FakeHubMonitor();
        FakeAnalogInput in = new FakeAnalogInput("feedback", 2.5);
        mon.devices.inputs.add(in);
        core.setHardwareMonitor(mon);
        core.hwMonitor.handleHwMonitor(Json.obj("t", "hwMonitor", "enabled", true, "hz", 2.0, "scope", "hubs"));
        core.hwMonitor.monitorPass(0, 0);
        assertEquals("the hub pass ran", 1, mon.hubPasses);
        assertEquals("scope hubs: no per-device read", 0, in.reads);
        assertNull(core.topics().get("HW/feedback/voltage"));
    }

    @Test
    public void competitionModeReadsNothing() {
        KineticCore core = new KineticCore();
        FakeMonitor mon = new FakeMonitor();
        FakeAnalogInput in = new FakeAnalogInput("feedback", 2.5);
        mon.inputs.add(in);
        core.setHardwareMonitor(mon);
        core.hwMonitor.handleHwMonitor(Json.obj("t", "hwMonitor", "enabled", true, "hz", 5.0));
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        try {
            core.hwMonitor.monitorPass(0, 0);
            assertEquals("competition mode: no device read", 0, in.reads);
        } finally {
            core.setCompetitionVote(KineticCore.VOTE_CODE, false);
        }
    }
}
