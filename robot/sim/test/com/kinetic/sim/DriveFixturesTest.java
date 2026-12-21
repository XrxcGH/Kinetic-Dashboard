// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.physics.FixtureGen;
import com.kinetic.tuning.DriveTests;

import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** FixtureGen's drive section: what it covers, and the shape of one fixture. */
public class DriveFixturesTest {
    @Test
    public void everyPhase1KindEveryLoopPeriodAndEveryVariantIsCovered() {
        List<DriveFixtures.Spec> specs = DriveFixtures.specs(1);
        Set<String> kinds = new HashSet<String>(), variants = new HashSet<String>(), names = new HashSet<String>();
        Set<Double> dts = new HashSet<Double>();
        for (DriveFixtures.Spec s : specs) {
            kinds.add(s.test);
            variants.add(s.variant);
            dts.add(s.dt);
            assertTrue("unique name " + s.name, names.add(s.name));
        }
        Set<String> phase1 = new HashSet<String>(DriveTests.KINDS);
        phase1.removeAll(Arrays.asList("PREDICTIVE_BRAKE", "PIDF_LOOP", "CENTRIPETAL")); // Phase 2 (Pedro 2.x)
        phase1.remove("OCTOQUAD"); // Phase 3: the simulator has no OctoQuad
        assertTrue(kinds.containsAll(phase1));
        for (double dt : FixtureGen.LOOP_DTS) assertTrue(dts.contains(dt));
        for (String v : new String[]{"ideal", "lowres", "realistic", "sag", "tank"}) assertTrue(v, variants.contains(v));
        assertTrue(FixtureGen.SECTIONS.size() >= 2);
        assertEquals("drive", FixtureGen.SECTIONS.get(1).name());
    }

    @Test
    @SuppressWarnings("unchecked")
    public void aFixtureCarriesTheTruthTheSamplesAndTheResult() throws Exception {
        DriveFixtures.Spec spec = null;
        for (DriveFixtures.Spec s : DriveFixtures.specs(1)) if (s.name.equals("drive-vmax-dt50")) spec = s;
        Map<String, Object> f = DriveFixtures.fixture(spec, 1);
        assertEquals("driveTest", f.get("kind"));
        assertEquals(Boolean.TRUE, f.get("synthetic"));
        assertEquals("VMAX", f.get("test"));
        assertEquals(0.05, ((Number) f.get("loopDtS")).doubleValue(), 0);
        Map<String, Object> truth = (Map<String, Object>) f.get("truth");
        assertTrue(truth.containsKey("kVVoltsPerInPerS") && truth.containsKey("coast"));
        List<?> cols = (List<?>) f.get("columns");
        assertEquals("t", cols.get(0));
        List<?> rows = (List<?>) f.get("rows");
        assertTrue(rows.size() > 20);
        for (Object r : rows) assertEquals(cols.size(), ((double[]) r).length);
        Map<String, Object> result = (Map<String, Object>) f.get("result");
        assertEquals(Boolean.TRUE, result.get("ok"));
        assertTrue(((Map<String, Object>) result.get("values")).containsKey("forward"));
        // a second run of the same spec writes the same rows
        Map<String, Object> g = DriveFixtures.fixture(spec, 1);
        List<?> rows2 = (List<?>) g.get("rows");
        assertEquals(rows.size(), rows2.size());
        for (int i = 0; i < rows.size(); i++) {
            assertTrue(java.util.Arrays.equals((double[]) rows.get(i), (double[]) rows2.get(i)));
        }
    }
}
