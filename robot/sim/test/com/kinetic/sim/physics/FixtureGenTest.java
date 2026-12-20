// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import com.kinetic.core.Json;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** FixtureGen: seeded jittered loop times, the motor-step section, and deterministic JSON out (the drive section too). */
public class FixtureGenTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void loopTimesAreSeededAndJitteredWithinBounds() {
        for (double dt : FixtureGen.LOOP_DTS) {
            double[] a = FixtureGen.loopTimes(4, dt, 0.2, 2);
            assertArrayEquals(a, FixtureGen.loopTimes(4, dt, 0.2, 2), 0);
            assertFalse(Arrays.equals(a, FixtureGen.loopTimes(5, dt, 0.2, 2)));
            assertEquals(0, a[0], 0);
            for (int i = 1; i < a.length; i++) {
                double d = a[i] - a[i - 1];
                assertTrue(d >= dt * 0.8 - 1e-12 && d <= dt * 1.2 + 1e-12);
            }
            assertEquals(2 / dt, a.length, 2 / dt * 0.1);
        }
        double[] even = FixtureGen.loopTimes(1, 0.02, 0, 0.1);
        assertArrayEquals(new double[]{0, 0.02, 0.04, 0.06, 0.08, 0.1}, even, 1e-12);
    }

    @Test
    @SuppressWarnings("unchecked")
    public void motorStepApproachesTheSaggedFreeSpeed() {
        MotorModel m = MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
        BatteryModel b = new BatteryModel();
        Map<String, Object> f = FixtureGen.motorStep(m, b, 0.01, 1.0, 2.0, 0.02, 0.2, 9);
        List<Object> rows = (List<Object>) f.get("rows");
        double[] last = (double[]) rows.get(rows.size() - 1);
        double volts = last[2];
        assertTrue(volts < BatteryModel.DEFAULT_OPEN_CIRCUIT_VOLTS);
        double freeCps = m.freeSpeedRadPerSec(volts) * m.countsPerShaftRev() / (2 * Math.PI);
        assertEquals(freeCps, last[5], freeCps * 0.01);
        // the hub reading is a quantized, windowed copy of the true speed
        assertEquals(last[5], last[4], 40);
        assertEquals(0, last[4] % 20, 0);
        double[] first = (double[]) rows.get(0);
        assertEquals(0, first[3], 0);
        assertEquals(0, first[4], 0);
        assertEquals("motorStep", f.get("kind"));
        assertEquals(Boolean.TRUE, f.get("synthetic"));
    }

    @Test
    public void generateWritesTheSameFilesForTheSameSeed() throws Exception {
        File a = tmp.newFolder("a"), b = tmp.newFolder("b");
        List<String> names = FixtureGen.generate(a, 3);
        FixtureGen.generate(b, 3);
        assertEquals(Arrays.asList("motor-step-dt5.json", "motor-step-dt20.json", "motor-step-dt50.json"),
                names.subList(0, 3));
        assertEquals("drive-index.json", names.get(names.size() - 1)); // the drive section comes next
        for (String n : names) assertEquals(n, MotorModel.readUtf8(new File(a, n)), MotorModel.readUtf8(new File(b, n)));
        for (String n : names.subList(0, 3)) {
            Map<String, Object> parsed = Json.parseObject(MotorModel.readUtf8(new File(a, n)).trim());
            assertEquals(3L + names.indexOf(n), parsed.get("seed"));
            assertTrue(((List<?>) parsed.get("rows")).size() > 10);
        }
    }
}
