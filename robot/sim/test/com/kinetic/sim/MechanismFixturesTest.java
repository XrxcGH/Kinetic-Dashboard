// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.sim.physics.FixtureGen;

import org.junit.AfterClass;
import org.junit.BeforeClass;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * FixtureGen's mechanism section (plan item 10 S21): it reruns byte-identical with the same seed, and its Phase 2
 * fixtures carry what the app's flywheel tools and Measure automatically read: BURST with game pieces (and a feed jam),
 * a first-order STEP held to steady speed, MAX_SPEED, COAST, EXERCISE, and the lift and arm in both directions, run back
 * to back the way the panel runs them.
 */
public class MechanismFixturesTest {
    static final long SEED = 1;
    static File dirA, dirB;
    static List<String> names;

    @BeforeClass
    public static void writeTwice() throws IOException {
        dirA = tempDir("a");
        dirB = tempDir("b");
        names = FixtureGen.MECHANISMS.write(dirA, SEED);
        FixtureGen.MECHANISMS.write(dirB, SEED);
    }

    @AfterClass
    public static void cleanUp() {
        for (File d : new File[]{dirA, dirB}) {
            if (d == null) continue;
            File[] files = d.listFiles();
            if (files != null) for (File f : files) f.delete();
            d.delete();
        }
    }

    static File tempDir(String tag) throws IOException {
        File f = File.createTempFile("kinetic-mech-fixtures-" + tag, "");
        if (!f.delete() || !f.mkdirs()) throw new IOException("Cannot make the folder " + f);
        return f;
    }

    static Map<String, Object> read(String file) throws IOException {
        return Json.parseObject(new String(bytes(new File(dirA, file)), Charset.forName("UTF-8")).trim());
    }

    static byte[] bytes(File f) throws IOException {
        return Files.readAllBytes(f.toPath());
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Map<String, Object> m, String key) {
        return (Map<String, Object>) m.get(key);
    }

    static double num(Map<String, Object> m, String key) {
        Object o = m.get(key);
        return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
    }

    static Map<String, Object> values(Map<String, Object> f) {
        return obj(obj(f, "result"), "values");
    }

    @SuppressWarnings("unchecked")
    static List<List<Object>> rows(Map<String, Object> f) {
        return (List<List<Object>>) f.get("rows");
    }

    static int col(Map<String, Object> f, String name) {
        return ((List<?>) f.get("columns")).indexOf(name);
    }

    static double cell(List<Object> row, int i) {
        Object o = row.get(i);
        return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
    }

    @Test
    public void theSectionRerunsByteIdenticalWithTheSameSeed() throws Exception {
        assertTrue(names.size() > 40);
        for (String n : names) {
            assertTrue(n, Arrays.equals(bytes(new File(dirA, n)), bytes(new File(dirB, n))));
        }
    }

    @Test
    public void theIndexListsEveryPhaseTwoFixture() throws Exception {
        Map<String, Object> index = read("characterize-index.json");
        Set<String> files = new HashSet<String>();
        for (Object o : (List<?>) index.get("fixtures")) {
            @SuppressWarnings("unchecked")
            Map<String, Object> e = (Map<String, Object>) o;
            files.add((String) e.get("file"));
            assertEquals(e.get("file") + " passed", Boolean.TRUE, e.get("ok"));
        }
        for (String f : new String[]{"flywheel-step-first-order-dt20.json", "flywheel-max-speed-dt20.json",
                "flywheel-coast-dt20.json", "flywheel-exercise-dt20.json", "flywheel-burst-dt5.json",
                "flywheel-burst-dt20.json", "flywheel-burst-dt50.json", "flywheel-burst-feed-jam-dt20.json",
                "lift-measure-ramp-dt20.json", "lift-measure-step-forward-dt20.json",
                "lift-measure-step-reverse-dt20.json", "arm-measure-ramp-dt20.json",
                "arm-measure-step-forward-dt20.json", "arm-measure-step-reverse-dt20.json"}) {
            assertTrue(f, files.contains(f));
            assertTrue(f, names.contains(f));
        }
    }

    @Test
    public void burstFeedsTheLoadAndEachBallDipsTheWheel() throws Exception {
        for (String dt : new String[]{"dt20", "dt50"}) {
            Map<String, Object> f = read("flywheel-burst-" + dt + ".json");
            Map<String, Object> v = values(f), truth = obj(f, "truth");
            assertEquals(dt, 3.0, num(v, "fed"), 0);
            assertEquals(dt + ": one dip per ball", 3.0, num(v, "counted"), 0);
            assertEquals(dt, 3.0, num(truth, "ballsLaunched"), 0);
            assertEquals(dt, 0.0, num(truth, "ballsJammed"), 0);
            // the worst dip the encoder saw is near the exchange's drop at the shot speed (the hub reads 20 ticks/s steps)
            double expected = num(truth, "dipAtSetpointFrac") * 100;
            assertEquals(dt, expected, num(v, "worstDipPct"), 3);
            assertTrue(obj(truth, "load").containsKey("massKg"));
        }
        // at 5 ms the loop outruns the hub's velocity window: the speed re-crosses the band edge just after a recovery,
        // so the raw dip count is high (what BURST's refractory time calibration is for); every ball still went in
        Map<String, Object> fast = read("flywheel-burst-dt5.json");
        assertEquals(3.0, num(values(fast), "fed"), 0);
        assertTrue(num(values(fast), "counted") >= 3);
        assertEquals(3.0, num(obj(fast, "truth"), "ballsLaunched"), 0);
    }

    @Test
    public void aFeedJamLetsOneBallInAndKineticCountsOneDip() throws Exception {
        Map<String, Object> f = read("flywheel-burst-feed-jam-dt20.json");
        assertEquals("faulted", f.get("variant"));
        assertEquals("feedJam", ((List<?>) f.get("faults")).get(0));
        assertEquals(3.0, num(values(f), "fed"), 0);
        assertEquals(1.0, num(values(f), "counted"), 0);
        assertEquals(1.0, num(obj(f, "truth"), "ballsLaunched"), 0);
        assertEquals(2.0, num(obj(f, "truth"), "ballsJammed"), 0);
    }

    @Test
    public void theFirstOrderStepReachesItsSteadySpeed() throws Exception {
        Map<String, Object> f = read("flywheel-step-first-order-dt20.json");
        Map<String, Object> first = obj(obj(f, "truth"), "firstOrder");
        double tpr = num(obj(f, "truth"), "ticksPerUnit");
        double volts = num(values(f), "volts");
        double steady = (volts - num(first, "kS")) * num(first, "K") * tpr;
        assertTrue("held about five time constants", num(obj(f, "params"), "durationS")
                >= 4.5 * num(first, "tauS"));
        // the last row of the step (aux1 1) is within 2% of the model's steady speed (battery sag aside)
        int phase = col(f, "aux1"), vel = col(f, "velocity");
        double last = Double.NaN;
        for (List<Object> r : rows(f)) if (cell(r, phase) == 1) last = cell(r, vel);
        assertEquals(steady, last, steady * 0.02);
    }

    @Test
    public void maxSpeedCoastAndExerciseFinish() throws Exception {
        Map<String, Object> max = values(read("flywheel-max-speed-dt20.json"));
        assertEquals(Boolean.TRUE, max.get("reachedSteady"));
        Map<String, Object> coastF = read("flywheel-coast-dt20.json");
        Map<String, Object> coast = values(coastF);
        assertEquals(Boolean.TRUE, coast.get("stopped"));
        assertTrue(obj(obj(coastF, "truth"), "coast").containsKey("viscousPerS"));
        Map<String, Object> ex = values(read("flywheel-exercise-dt20.json"));
        List<?> steps = (List<?>) ex.get("steps");
        assertEquals(7, steps.size());
        for (Object o : steps) {
            @SuppressWarnings("unchecked")
            Map<String, Object> s = (Map<String, Object>) o;
            assertEquals(String.valueOf(s), Boolean.TRUE, s.get("reached"));
        }
    }

    @Test
    public void measureAutomaticallyRunsBothDirectionsBackToBack() throws Exception {
        for (String m : new String[]{"lift", "arm"}) {
            Map<String, Object> ramp = read(m + "-measure-ramp-dt20.json");
            Map<String, Object> fwd = read(m + "-measure-step-forward-dt20.json");
            Map<String, Object> rev = read(m + "-measure-step-reverse-dt20.json");
            String id = m + "-measure-dt20";
            assertEquals(id, obj(ramp, "session").get("id"));
            assertEquals(1.0, num(obj(ramp, "session"), "run"), 0);
            assertEquals(2.0, num(obj(fwd, "session"), "run"), 0);
            assertEquals(3.0, num(obj(rev, "session"), "run"), 0);
            // each run starts where the last left the mechanism
            assertEquals(m, num(values(ramp), "endTicks"), num(values(fwd), "startTicks"), 0);
            assertEquals(m, num(values(fwd), "endTicks"), num(values(rev), "startTicks"), 0);
            assertTrue(m, values(ramp).containsKey("reverse"));
            assertEquals(m, 1.0, num(values(fwd), "direction"), 0);
            assertEquals(m, -1.0, num(values(rev), "direction"), 0);
            assertTrue(m + " stepped up", num(values(fwd), "endTicks") > num(values(fwd), "startTicks"));
            assertTrue(m + " stepped down", num(values(rev), "endTicks") < num(values(rev), "startTicks"));
            // the reverse step's volts are negative and it moves down while they act
            int phase = col(rev, "aux1"), volts = col(rev, "appliedVolts"), vel = col(rev, "velocity");
            int stepRows = 0;
            for (List<Object> r : rows(rev)) {
                if (cell(r, phase) != 1) continue;
                stepRows++;
                assertTrue(m + " volts " + r, cell(r, volts) < 0);
            }
            assertTrue(m + ": " + stepRows + " rows of the reverse step", stepRows >= 15);
            assertFalse(m, Boolean.FALSE.equals(obj(rev, "result").get("ok")));
            double minVel = 0;
            for (List<Object> r : rows(rev)) if (cell(r, phase) == 1) minVel = Math.min(minVel, cell(r, vel));
            assertTrue(m + " moved down", minVel < -100);
        }
    }
}
