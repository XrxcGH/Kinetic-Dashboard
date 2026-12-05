package com.kinetic.core;

import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** PowerGuard: every DIAGNOSTICS-SPEC §7 case (brownout, over-current, stall, hub faults, the one latch, statistics). */
public class PowerGuardTest {
    private static final long MS = 1000000L;
    private static final String HUB = "Expansion Hub 2";
    private static final String MOTOR = "lift";

    private PowerGuard.Settings settings;
    private PowerGuard guard;

    @Before
    public void setUp() {
        settings = new PowerGuard.Settings();
        guard = new PowerGuard(settings);
        guard.start(0);
    }

    /** A synthetic hub reader: names in order, volts per hub, and the current warnings. */
    static final class FakeHubs implements HubReader {
        final Map<String, Double> volts = new LinkedHashMap<String, Double>();
        final List<String> warn = new ArrayList<String>();
        boolean throwOnVolts;
        /** warnings() returns null (unknown: competition mode or a failed read), or throws. */
        boolean warnUnknown, throwOnWarnings;

        @Override
        public List<String> hubNames() {
            return new ArrayList<String>(volts.keySet());
        }

        @Override
        public double inputVolts(String hub) {
            if (throwOnVolts) throw new IllegalStateException("synthetic failure");
            Double v = volts.get(hub);
            return v == null ? Double.NaN : v;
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
            if (throwOnWarnings) throw new IllegalStateException("synthetic failure");
            return warnUnknown ? null : new ArrayList<String>(warn);
        }
    }

    // ------------------------------------------------------------------------------------------------- defaults

    @Test
    public void settingsDefaultToTheConstants() {
        PowerGuard.Settings s = new PowerGuard.Settings();
        assertEquals(PowerGuard.BROWNOUT_VOLTS, s.brownoutVolts, 0);
        assertEquals(9.0, s.brownoutVolts, 0);
        assertEquals(PowerGuard.DEFAULT_MOTOR_AMPS, s.motorAmps, 0);
        assertEquals(8.0, s.motorAmps, 0);
        assertEquals(PowerGuard.DEFAULT_MOTOR_MS, s.motorMs);
        assertEquals(300, s.motorMs);
        assertEquals(2, s.brownoutSamples);
        assertTrue(s.stopOnUnresponsive);
        assertTrue(s.stopOnHubReset);
        assertTrue(s.currentCheck);
        assertEquals(0.5, PowerGuard.NO_BATTERY_VOLTS, 0);
    }

    @Test
    public void nullSettingsUseTheDefaults() {
        PowerGuard g = new PowerGuard(null);
        assertNull(g.hub(HUB, 8.0, false, 0));
        assertNotNull(g.hub(HUB, 8.0, false, 100 * MS));
    }

    // ------------------------------------------------------------------------------------------------- brownout

    @Test
    public void brownoutNeedsTwoConsecutiveSamples() {
        assertNull(guard.hub(HUB, 8.5, false, 0));
        assertNull("a reading above the line resets the count", guard.hub(HUB, 12.1, false, 100 * MS));
        assertNull(guard.hub(HUB, 8.7, false, 200 * MS));
        PowerGuard.Trip t = guard.hub(HUB, 8.9, false, 300 * MS);
        assertNotNull(t);
        assertEquals("brownout", t.kind);
        assertEquals(HUB, t.what);
        assertEquals("the lowest reading of the run", 8.7, t.value, 1e-9);
    }

    @Test
    public void oneDipIsIgnored() {
        for (int i = 0; i < 20; i++) {
            double v = i % 2 == 0 ? 7.0 : 11.5;
            assertNull(guard.hub(HUB, v, false, i * 100 * MS));
        }
        assertNull(guard.tripped());
    }

    @Test
    public void exactlyNineVoltsTrips() {
        assertNull(guard.hub(HUB, 9.0, false, 0));
        PowerGuard.Trip t = guard.hub(HUB, 9.0, false, 100 * MS);
        assertNotNull(t);
        assertEquals("brownout", t.kind);
        assertEquals(9.0, t.value, 0);
    }

    @Test
    public void justAboveNineVoltsNeverTrips() {
        for (int i = 0; i < 10; i++) assertNull(guard.hub(HUB, 9.01, false, i * 100 * MS));
    }

    @Test
    public void brownoutCountsPerHub() {
        assertNull(guard.hub("Control Hub", 8.5, false, 0));
        assertNull(guard.hub(HUB, 8.5, false, 0));
        assertNull(guard.hub("Control Hub", 12.0, false, 100 * MS));
        PowerGuard.Trip t = guard.hub(HUB, 8.6, false, 100 * MS);
        assertNotNull(t);
        assertEquals(HUB, t.what);
    }

    @Test
    public void brownoutSampleCountIsASetting() {
        settings.brownoutSamples = 3;
        assertNull(guard.hub(HUB, 8.0, false, 0));
        assertNull(guard.hub(HUB, 8.0, false, 100 * MS));
        assertNotNull(guard.hub(HUB, 8.0, false, 200 * MS));

        PowerGuard g = new PowerGuard(new PowerGuard.Settings());
        g.start(0);
        PowerGuard.Settings one = new PowerGuard.Settings();
        one.brownoutSamples = 0; // treated as 1
        PowerGuard g1 = new PowerGuard(one);
        assertNotNull(g1.hub(HUB, 8.0, false, 0));
        assertNull(g.hub(HUB, 8.0, false, 0));
    }

    @Test
    public void nanVoltsNeverTripsOrResets() {
        assertNull(guard.hub(HUB, Double.NaN, false, 0));
        assertNull(guard.hub(HUB, Double.NaN, false, 100 * MS));
        assertNull(guard.hub(HUB, 8.8, false, 200 * MS));
        assertNull("NaN does not reset the low count", guard.hub(HUB, Double.NaN, false, 300 * MS));
        PowerGuard.Trip t = guard.hub(HUB, 8.8, false, 400 * MS);
        assertNotNull("two low readings with a NaN between still trip", t);
        assertEquals("brownout", t.kind);
    }

    @Test
    public void brownoutMessageNamesTheHubAndEndsWithClear() {
        guard.hub(HUB, 8.7, false, 0);
        PowerGuard.Trip t = guard.hub(HUB, 8.9, false, 100 * MS);
        assertEquals("Stopped: Expansion Hub 2 input fell to 8.7 V (9 V or lower is a brownout sign). Check the battery"
                + " charge and the XT30 plugs, then press Clear.", t.message);
    }

    // --------------------------------------------------------------------------------------------- over-current

    @Test
    public void overCurrentNeeds300MsSustained() {
        assertNull(guard.motor(MOTOR, 9.0, 0));
        assertNull(guard.motor(MOTOR, 11.2, 100 * MS));
        assertNull(guard.motor(MOTOR, 10.0, 200 * MS));
        assertNull(guard.motor(MOTOR, 9.5, 299 * MS));
        PowerGuard.Trip t = guard.motor(MOTOR, 9.1, 300 * MS);
        assertNotNull(t);
        assertEquals("overCurrent", t.kind);
        assertEquals(MOTOR, t.what);
        assertEquals("the peak of the run", 11.2, t.value, 1e-9);
        assertEquals("Stopped lift: above 8.0 A for 0.3 s (peak 11.2 A). Check for binding or a stall, then press"
                + " Clear.", t.message);
    }

    @Test
    public void overCurrentResetsWhenCurrentFalls() {
        assertNull(guard.motor(MOTOR, 9.0, 0));
        assertNull(guard.motor(MOTOR, 9.0, 200 * MS));
        assertNull("at the limit is not above it", guard.motor(MOTOR, 8.0, 250 * MS));
        assertNull(guard.motor(MOTOR, 9.0, 300 * MS));
        assertNull(guard.motor(MOTOR, 9.0, 500 * MS));
        assertNotNull(guard.motor(MOTOR, 9.0, 600 * MS));
    }

    @Test
    public void overCurrentTimersArePerMotor() {
        assertNull(guard.motor("left", 9.0, 0));
        assertNull(guard.motor("right", 9.0, 200 * MS));
        assertNull(guard.motor("right", 9.0, 400 * MS));
        PowerGuard.Trip t = guard.motor("left", 9.0, 300 * MS);
        assertNotNull(t);
        assertEquals("left", t.what);
    }

    @Test
    public void nanAmpsNeverTripsOrResets() {
        assertNull(guard.motor(MOTOR, 9.0, 0));
        assertNull("NaN does not reset the timer", guard.motor(MOTOR, Double.NaN, 100 * MS));
        assertNull(guard.motor(MOTOR, Double.NaN, 400 * MS));
        assertNotNull(guard.motor(MOTOR, 9.0, 400 * MS));
        PowerGuard g = new PowerGuard(new PowerGuard.Settings());
        for (int i = 0; i < 20; i++) assertNull(g.motor(MOTOR, Double.NaN, i * 100 * MS));
        assertTrue(Double.isNaN(g.peakAmps(MOTOR)));
    }

    @Test
    public void limitAndTimeAreLiveSettings() {
        settings.motorAmps = 1.0;
        settings.motorMs = 0;
        PowerGuard.Trip t = guard.motor(MOTOR, 1.5, 0);
        assertNotNull("a 0 ms window trips on the first reading over the limit", t);
        assertTrue(t.message.contains("above 1.0 A"));
    }

    @Test
    public void currentCheckOffNeverTripsButKeepsStatistics() {
        settings.currentCheck = false;
        for (int i = 0; i <= 10; i++) assertNull(guard.motor(MOTOR, 14.0, i * 100 * MS));
        assertNull(guard.alert(MOTOR, true, 0));
        assertNull(guard.alert(MOTOR, true, 100 * MS));
        assertEquals(14.0, guard.peakAmps(MOTOR), 0);
        assertEquals(14.0, guard.meanAmps(MOTOR), 1e-9);
    }

    @Test
    public void switchingTheCurrentCheckBackOnStartsFresh() {
        assertNull(guard.motor(MOTOR, 9.0, 0));
        assertNull(guard.alert(MOTOR, true, 0));
        settings.currentCheck = false;
        assertNull(guard.motor(MOTOR, 3.0, 100 * MS));
        assertNull(guard.alert(MOTOR, false, 100 * MS));
        settings.currentCheck = true;
        assertNull("the run before the switch does not count", guard.motor(MOTOR, 9.0, 10000 * MS));
        assertNull("one alert after the switch is not a stall", guard.alert(MOTOR, true, 10000 * MS));
        assertNull(guard.motor(MOTOR, 9.0, 10200 * MS));
        PowerGuard.Trip t = guard.motor(MOTOR, 9.0, 10300 * MS);
        assertNotNull(t);
        assertTrue(t.message.contains("for 0.3 s"));
    }

    // ---------------------------------------------------------------------------------------------------- stall

    @Test
    public void stallNeedsTheAlertOnTwoConsecutiveSamples() {
        assertNull(guard.alert(MOTOR, true, 0));
        assertNull(guard.alert(MOTOR, false, 100 * MS));
        assertNull(guard.alert(MOTOR, true, 200 * MS));
        PowerGuard.Trip t = guard.alert(MOTOR, true, 300 * MS);
        assertNotNull(t);
        assertEquals("stall", t.kind);
        assertEquals(MOTOR, t.what);
        assertEquals(8.0, t.value, 0);
        assertEquals("Stopped lift: the hub flagged its current alert (8.0 A). Check for binding or a stall, then press"
                + " Clear.", t.message);
    }

    @Test
    public void stallCountsPerMotor() {
        assertNull(guard.alert("left", true, 0));
        assertNull(guard.alert("right", true, 0));
        assertNull(guard.alert("left", false, 100 * MS));
        assertEquals("right", guard.alert("right", true, 100 * MS).what);
    }

    // ------------------------------------------------------------------------------------------- hub faults

    @Test
    public void unresponsiveHubTripsAtOnce() {
        PowerGuard.Trip t = guard.hub(HUB, Double.NaN, true, 0);
        assertNotNull(t);
        assertEquals("hubUnresponsive", t.kind);
        assertEquals(HUB, t.what);
        assertEquals("Stopped: Expansion Hub 2 stopped responding. Check its power and cable, and the hub LED (Hub LED"
                + " codes on the Hardware page), then press Clear.", t.message);
    }

    @Test
    public void unresponsiveCanBeTurnedOff() {
        settings.stopOnUnresponsive = false;
        assertNull(guard.hub(HUB, 12.0, true, 0));
        assertNull(guard.hub(HUB, 12.0, true, 100 * MS));
    }

    @Test
    public void hubResetOnlyFromANewWarning() {
        List<String> old = Arrays.asList("Expansion Hub 2 was reset earlier");
        assertNull("the first set is the baseline", guard.warnings(old));
        assertNull("still the same warning", guard.warnings(old));
        assertNull("a new warning that is not about a reset", guard.warnings(
                Arrays.asList("Expansion Hub 2 was reset earlier", "Motor 0 is not configured")));
        PowerGuard.Trip t = guard.warnings(Arrays.asList("Expansion Hub 2 was reset earlier",
                "Motor 0 is not configured", "Control Hub reported a power loss"));
        assertNotNull(t);
        assertEquals("hubReset", t.kind);
        assertEquals("Control Hub reported a power loss", t.what);
        assertTrue(Double.isNaN(t.value));
        assertTrue(t.message.startsWith("Stopped: a hub reset during the test, usually a brownout or a loose power"
                + " wire."));
        assertTrue(t.message.endsWith(", then press Clear."));
    }

    @Test
    public void preRunTakesTheWarningBaseline() {
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put(HUB, 12.6);
        hubs.warn.add("Expansion Hub 2 was reset");
        assertNull(guard.preRun(hubs));
        assertNull("a warning from before the test never trips",
                guard.warnings(Arrays.asList("Expansion Hub 2 was reset")));
        assertNotNull(guard.warnings(Arrays.asList("Expansion Hub 2 was reset", "Control Hub lost power")));
    }

    @Test
    public void anUnknownPreRunBaselineStaysUnknown() {
        // FtcHubs returns null in competition mode and on any failed read: that must not become an empty baseline
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put(HUB, 12.6);
        hubs.warnUnknown = true;
        assertNull(guard.preRun(hubs));
        List<String> standing = Collections.singletonList("Expansion Hub 2 was reset");
        assertNull("still unknown", guard.warnings(null));
        assertNull("the first known set is the baseline, not a new reset", guard.warnings(standing));
        assertNull(guard.warnings(standing));
        PowerGuard.Trip t = guard.warnings(Arrays.asList("Expansion Hub 2 was reset", "Control Hub lost power"));
        assertNotNull("a reset after the baseline still trips", t);
        assertEquals("Control Hub lost power", t.what);
    }

    @Test
    public void aThrowingWarningReadInPreRunIsUnknown() {
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put(HUB, 12.6);
        hubs.throwOnWarnings = true;
        assertNull(guard.preRun(hubs));
        assertNull(guard.warnings(Collections.singletonList("Expansion Hub 2 was reset")));
    }

    @Test
    public void anUnknownPreRunDropsAnOlderBaseline() {
        // hold 1: no warnings; between holds a hub resets; hold 2's preRun cannot read the warnings
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put(HUB, 12.6);
        assertNull(guard.preRun(hubs));
        guard.start(0);
        hubs.warnUnknown = true;
        assertNull(guard.preRun(hubs));
        assertNull("a reset from before this hold never trips",
                guard.warnings(Collections.singletonList("Expansion Hub 2 was reset")));
    }

    @Test
    public void anUnknownPreRunNeverTripsLater() {
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put(HUB, 12.6);
        hubs.warnUnknown = true;
        assertNull(guard.preRun(hubs));
        for (int i = 0; i < 5; i++) assertNull(guard.warnings(null));
        assertNull(guard.warnings(Collections.<String>emptyList()));
        assertNotNull("known empty, then a reset: new", guard.warnings(
                Collections.singletonList("Expansion Hub 2 was reset")));
    }

    @Test
    public void preRunRemembersTheBestInput() {
        FakeHubs hubs = new FakeHubs();
        assertTrue(Double.isNaN(guard.preRunVolts()));
        hubs.volts.put("Control Hub", 11.4);
        hubs.volts.put(HUB, 11.8);
        assertNull(guard.preRun(hubs));
        assertEquals(11.8, guard.preRunVolts(), 0);
        assertNull(guard.preRun(null));
        assertTrue("no reader is unknown", Double.isNaN(guard.preRunVolts()));
    }

    @Test
    public void lowBatteryIsAWarningOnly() {
        assertNull(PowerGuard.lowBatteryWarning(12.0));
        assertNull(PowerGuard.lowBatteryWarning(12.7));
        assertNull("unknown", PowerGuard.lowBatteryWarning(Double.NaN));
        assertNull("no battery is preRun's refusal", PowerGuard.lowBatteryWarning(0.3));
        assertEquals("Battery at 11.8 V, below 12 V: motors may run weak and the hubs may brown out. Charge or swap the"
                + " battery.", PowerGuard.lowBatteryWarning(11.84));
    }

    @Test
    public void currentLimitSetsTheLimitOrTurnsTheChecksOff() {
        settings.currentLimit(2.5);
        assertEquals(2.5, settings.motorAmps, 0);
        assertTrue(settings.currentCheck);
        settings.currentLimit(0);
        assertFalse(settings.currentCheck);
        assertEquals("the limit is kept for the next nonzero value", 2.5, settings.motorAmps, 0);
        settings.currentLimit(0.1);
        assertTrue(settings.currentCheck);
        settings.currentLimit(15);
        assertEquals(15, settings.motorAmps, 0);
        for (double bad : new double[] {0.05, -1, 15.01, Double.NaN, Double.POSITIVE_INFINITY}) {
            try {
                settings.currentLimit(bad);
                throw new AssertionError("accepted " + bad);
            } catch (IllegalArgumentException e) {
                assertEquals("unchanged after " + bad, 15, settings.motorAmps, 0);
                assertTrue(settings.currentCheck);
            }
        }
        try {
            PowerGuard.checkCurrentLimit(20);
            throw new AssertionError();
        } catch (IllegalArgumentException e) {
            assertEquals("The current limit must be 0.1 to 15 A, or 0 to turn the current checks off (got 20 A)",
                    e.getMessage());
        }
    }

    @Test
    public void aWarningThatClearsAndReturnsIsNewAgain() {
        List<String> reset = Collections.singletonList("Expansion Hub 2 was RESET");
        assertNull(guard.warnings(Collections.<String>emptyList()));
        assertNull(guard.warnings(null));
        assertNotNull("matching is case-insensitive", guard.warnings(reset));
        guard.clear();
        assertNull(guard.warnings(reset));
        assertNull(guard.warnings(Collections.<String>emptyList()));
        assertNotNull(guard.warnings(reset));
    }

    @Test
    public void aFailedWarningReadKeepsTheBaseline() {
        List<String> reset = Collections.singletonList("Expansion Hub 2 was reset");
        assertNull("a warning from before the test is the baseline", guard.warnings(reset));
        assertNull("null is unknown, not empty", guard.warnings(null));
        assertNull("so the standing warning is not new", guard.warnings(reset));
    }

    @Test
    public void hubResetCanBeTurnedOff() {
        settings.stopOnHubReset = false;
        assertNull(guard.warnings(Collections.<String>emptyList()));
        assertNull(guard.warnings(Arrays.asList("Expansion Hub 2 was reset")));
    }

    @Test
    public void resetWordsAreRecognized() {
        assertTrue(PowerGuard.mentionsReset("The hub was Reset"));
        assertTrue(PowerGuard.mentionsReset("power loss detected"));
        assertTrue(PowerGuard.mentionsReset("hub lost power"));
        assertTrue(PowerGuard.mentionsReset("loss of power on Expansion Hub 2"));
        assertFalse(PowerGuard.mentionsReset("Motor 0 is not configured"));
        assertFalse(PowerGuard.mentionsReset(null));
    }

    // ------------------------------------------------------------------------------------------------ noBattery

    @Test
    public void noBatteryWhenNoHubReadsAboveHalfAVolt() {
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put("Control Hub", 0.2);
        hubs.volts.put(HUB, 0.5);
        PowerGuard.Trip t = guard.preRun(hubs);
        assertNotNull(t);
        assertEquals("noBattery", t.kind);
        assertEquals(0.5, t.value, 0);
        assertEquals("No 12 V battery reading: motors will not move. Connect and switch on the battery, then press"
                + " Clear.", t.message);
    }

    @Test
    public void oneHubAboveHalfAVoltIsABattery() {
        FakeHubs hubs = new FakeHubs();
        hubs.volts.put("Control Hub", 0.0);
        hubs.volts.put(HUB, 0.51);
        assertNull(guard.preRun(hubs));
    }

    @Test
    public void unknownReadingsNeverMeanNoBattery() {
        FakeHubs hubs = new FakeHubs();
        assertNull("no hubs", guard.preRun(hubs));
        hubs.volts.put(HUB, Double.NaN);
        assertNull("NaN only", guard.preRun(hubs));
        hubs.volts.put("Control Hub", 12.4);
        assertNull(guard.preRun(hubs));
        hubs.throwOnVolts = true;
        assertNull("a failing reader", guard.preRun(hubs));
        assertNull(guard.preRun(null));
    }

    // ---------------------------------------------------------------------------------------------- the latch

    @Test
    public void oneLatchForEveryKind() {
        PowerGuard.Trip first = guard.hub(HUB, Double.NaN, true, 0);
        assertEquals("hubUnresponsive", first.kind);
        guard.hub(HUB, 8.0, false, 100 * MS);
        assertSame(guard.tripped(), guard.hub(HUB, 8.0, false, 200 * MS));
        for (int i = 0; i <= 5; i++) assertSame(first, guard.motor(MOTOR, 12.0, i * 100 * MS));
        assertSame(first, guard.alert(MOTOR, true, 0));
        assertSame(first, guard.alert(MOTOR, true, 100 * MS));
        guard.warnings(Collections.<String>emptyList());
        assertSame(first, guard.warnings(Arrays.asList("hub reset")));
        FakeHubs dead = new FakeHubs();
        dead.volts.put(HUB, 0.0);
        assertSame(first, guard.preRun(dead));
        assertSame("the first trip stays the latched one", first, guard.tripped());
    }

    @Test
    public void everyKindLatchesUntilClear() {
        String[] kinds = {"brownout", "overCurrent", "stall", "hubUnresponsive", "hubReset", "noBattery"};
        for (String kind : kinds) {
            PowerGuard g = new PowerGuard(new PowerGuard.Settings());
            g.start(0);
            PowerGuard.Trip t = tripOnce(g, kind);
            assertNotNull(kind, t);
            assertEquals(kind, t.kind);
            assertTrue(kind + " message ends with Clear", t.message.endsWith(", then press Clear."));
            assertSame(kind + " stays latched", t, g.tripped());
            assertSame(kind + " stays latched after a normal reading", t, g.hub(HUB, 12.5, false, 10000 * MS));
            g.clear();
            assertNull(kind + " cleared", g.tripped());
        }
    }

    private static PowerGuard.Trip tripOnce(PowerGuard g, String kind) {
        if (kind.equals("brownout")) {
            g.hub(HUB, 8.0, false, 0);
            return g.hub(HUB, 8.0, false, 100 * MS);
        }
        if (kind.equals("overCurrent")) {
            g.motor(MOTOR, 10.0, 0);
            return g.motor(MOTOR, 10.0, 300 * MS);
        }
        if (kind.equals("stall")) {
            g.alert(MOTOR, true, 0);
            return g.alert(MOTOR, true, 100 * MS);
        }
        if (kind.equals("hubUnresponsive")) return g.hub(HUB, 12.0, true, 0);
        if (kind.equals("hubReset")) {
            g.warnings(Collections.<String>emptyList());
            return g.warnings(Collections.singletonList("Expansion Hub 2 was reset"));
        }
        FakeHubs dead = new FakeHubs();
        dead.volts.put(HUB, 0.1);
        return g.preRun(dead);
    }

    @Test
    public void latchSurvivesStartUntilClear() {
        guard.hub(HUB, 8.0, false, 0);
        PowerGuard.Trip t = guard.hub(HUB, 8.0, false, 100 * MS);
        assertNotNull(t);
        guard.start(200 * MS);
        assertSame("start() keeps the latch", t, guard.tripped());
        assertSame(t, guard.hub(HUB, 12.0, false, 300 * MS));
        guard.clear();
        assertNull(guard.tripped());
        assertNull(guard.hub(HUB, 12.0, false, 400 * MS));
    }

    @Test
    public void clearResetsCountersSoAStaleRunDoesNotRetrip() {
        guard.hub(HUB, 8.0, false, 0);
        assertNotNull(guard.hub(HUB, 8.0, false, 100 * MS));
        guard.clear();
        assertNull("one new low reading after Clear is not a brownout", guard.hub(HUB, 8.0, false, 200 * MS));
        assertNotNull(guard.hub(HUB, 8.0, false, 300 * MS));
    }

    @Test
    public void startClearsCountersAndTimers() {
        guard.hub(HUB, 8.0, false, 0);
        guard.motor(MOTOR, 10.0, 0);
        guard.alert(MOTOR, true, 0);
        guard.start(100 * MS);
        assertNull(guard.hub(HUB, 8.0, false, 200 * MS));
        assertNull(guard.motor(MOTOR, 10.0, 400 * MS));
        assertNull(guard.alert(MOTOR, true, 400 * MS));
        assertNull(guard.tripped());
    }

    // ------------------------------------------------------------------------------------------------ statistics

    @Test
    public void minPeakAndMeanStatistics() {
        assertTrue(Double.isNaN(guard.minVolts()));
        assertTrue(Double.isNaN(guard.peakAmps(MOTOR)));
        assertTrue(Double.isNaN(guard.meanAmps(MOTOR)));

        guard.hub("Control Hub", 12.4, false, 0);
        guard.hub(HUB, 11.8, false, 0);
        guard.hub(HUB, Double.NaN, false, 100 * MS);
        guard.hub("Control Hub", 12.1, false, 100 * MS);
        assertEquals(11.8, guard.minVolts(), 1e-9);

        guard.motor(MOTOR, 2.0, 0);
        guard.motor(MOTOR, Double.NaN, 100 * MS);
        guard.motor(MOTOR, 6.0, 200 * MS);
        guard.motor(MOTOR, 4.0, 300 * MS);
        guard.motor("intake", 1.0, 300 * MS);
        assertEquals(6.0, guard.peakAmps(MOTOR), 1e-9);
        assertEquals(4.0, guard.meanAmps(MOTOR), 1e-9);
        assertEquals(1.0, guard.peakAmps("intake"), 1e-9);
        assertTrue(Double.isNaN(guard.peakAmps("unknown")));

        guard.start(400 * MS);
        assertTrue("start clears the statistics", Double.isNaN(guard.minVolts()));
        assertTrue(Double.isNaN(guard.peakAmps(MOTOR)));
        assertTrue(Double.isNaN(guard.meanAmps(MOTOR)));
    }

    @Test
    public void statisticsKeepUpdatingWhileLatchedAndAfterClear() {
        guard.hub(HUB, Double.NaN, true, 0);
        guard.motor(MOTOR, 3.0, 0);
        guard.hub(HUB, 10.5, false, 0);
        assertEquals(3.0, guard.peakAmps(MOTOR), 0);
        assertEquals(10.5, guard.minVolts(), 0);
        guard.clear();
        assertEquals("Clear keeps the statistics", 3.0, guard.peakAmps(MOTOR), 0);
        assertEquals(10.5, guard.minVolts(), 0);
    }

    // ------------------------------------------------------------------------------------------------- messages

    @Test
    public void messagesNameTheHubOrMotor() {
        PowerGuard g = new PowerGuard(new PowerGuard.Settings());
        g.hub("Control Hub", 8.0, false, 0);
        assertTrue(g.hub("Control Hub", 8.4, false, 100 * MS).message.contains("Control Hub input fell to 8.0 V"));

        g = new PowerGuard(new PowerGuard.Settings());
        assertTrue(g.hub("Servo Hub", 12.0, true, 0).message.contains("Servo Hub stopped responding"));

        g = new PowerGuard(new PowerGuard.Settings());
        g.motor("frontLeft", 9.0, 0);
        assertTrue(g.motor("frontLeft", 9.0, 400 * MS).message.startsWith("Stopped frontLeft: above 8.0 A for 0.4 s"));

        g = new PowerGuard(new PowerGuard.Settings());
        g.alert("arm", true, 0);
        assertTrue(g.alert("arm", true, 100 * MS).message.startsWith("Stopped arm: the hub flagged"));
    }

    @Test
    public void numbersUseAPeriodInEveryLocale() {
        java.util.Locale before = java.util.Locale.getDefault();
        try {
            java.util.Locale.setDefault(java.util.Locale.GERMANY);
            PowerGuard g = new PowerGuard(new PowerGuard.Settings());
            g.hub(HUB, 8.7, false, 0);
            assertTrue(g.hub(HUB, 8.7, false, 100 * MS).message.contains("8.7 V"));
        } finally {
            java.util.Locale.setDefault(before);
        }
        assertEquals("9", PowerGuard.trim(9.0));
        assertEquals("8.5", PowerGuard.trim(8.5));
    }

    @Test
    public void nullNamesDoNotThrow() {
        assertNull(guard.motor(null, 1.0, 0));
        assertEquals(1.0, guard.peakAmps(null), 0);
        assertNull(guard.alert(null, false, 0));
        assertNull(guard.hub(null, 12.0, false, 0));
        assertEquals("", guard.hub(null, 12.0, true, 0).what);
    }

    @Test
    public void emptyNamesReadWellInMessages() {
        PowerGuard g = new PowerGuard(new PowerGuard.Settings());
        assertEquals("Stopped: a hub stopped responding. Check its power and cable, and the hub LED (Hub LED codes on"
                + " the Hardware page), then press Clear.", g.hub("", Double.NaN, true, 0).message);

        g = new PowerGuard(new PowerGuard.Settings());
        g.hub(null, 8.0, false, 0);
        assertTrue(g.hub(null, 8.0, false, 100 * MS).message.startsWith("Stopped: a hub input fell to 8.0 V"));

        g = new PowerGuard(new PowerGuard.Settings());
        g.motor(null, 9.0, 0);
        assertTrue(g.motor(null, 9.0, 300 * MS).message.startsWith("Stopped a motor: above 8.0 A"));

        g = new PowerGuard(new PowerGuard.Settings());
        g.alert("", true, 0);
        assertTrue(g.alert("", true, 100 * MS).message.startsWith("Stopped a motor: the hub flagged"));
    }
}
