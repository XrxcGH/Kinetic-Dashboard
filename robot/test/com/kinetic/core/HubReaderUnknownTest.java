package com.kinetic.core;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The HubReader "unknown" contract that the FTC reader ({@code ftc/FtcHubs}) relies on: in competition mode, before a
 * hardware map exists, or when a read fails, it reports no hub names, NaN volts and amps, not-responding false, and
 * null warnings. A guard fed only unknowns never trips and keeps no statistics. (A null warnings read after the
 * baseline is covered by {@code PowerGuardTest.aFailedWarningReadKeepsTheBaseline}.)
 */
public class HubReaderUnknownTest {
    private static final long MS = 1000000L;

    /** What FtcHubs returns from every method while off() is true (and the shape of a failed read). */
    static final class UnknownHubs implements HubReader {
        @Override
        public List<String> hubNames() {
            return Collections.emptyList();
        }

        @Override
        public double inputVolts(String hub) {
            return Double.NaN;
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
            return null;
        }
    }

    @Test
    public void unknownReadingsNeverTrip() {
        UnknownHubs r = new UnknownHubs();
        PowerGuard guard = new PowerGuard(null);
        guard.start(0);
        assertNull("no hubs and no warnings is not noBattery", guard.preRun(r));
        // 2 s of samples every 100 ms on two hubs and one motor
        for (int i = 0; i < 20; i++) {
            long now = i * 100 * MS;
            for (String hub : Arrays.asList("Control Hub", "Expansion Hub 2")) {
                assertNull(guard.hub(hub, r.inputVolts(hub), r.notResponding(hub), now));
            }
            assertNull(guard.motor("lift", r.motorAmps("lift"), now));
            assertNull(guard.warnings(r.warnings()));
        }
        assertNull(guard.tripped());
        assertTrue(Double.isNaN(guard.minVolts()));
        assertTrue(Double.isNaN(guard.peakAmps("lift")));
        assertTrue(Double.isNaN(guard.meanAmps("lift")));
    }
}
