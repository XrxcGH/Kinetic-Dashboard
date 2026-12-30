// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import com.kinetic.core.Json;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The Java-to-TypeScript golden motor fixture ({@code app/tests/fixtures/plants/motor-golden.json}): {@link MotorModel}'s
 * free speed, current, and torque for every motor in the app's catalog ({@code app/shared/motorCatalog.json}) at a sweep
 * of voltages and shaft speeds, plus the drive free speed the app's Drive Tuning page shows. The app's
 * {@code tests/plantGolden.test.mjs} checks {@code app/shared/motorCatalog.ts} against the same file, so the plants and
 * the app's motor math cannot drift apart.
 *
 * <p>This test recomputes every row and compares it with the file. To write the file after a deliberate change to the
 * catalog or the model, run the simulator's tests with the environment variable {@code KINETIC_WRITE_GOLDEN=1}.
 */
public class PlantGoldenTest {
    static final String FIXTURE = "app/tests/fixtures/plants/motor-golden.json";
    static final String CATALOG = "app/shared/motorCatalog.json";
    /** Relative agreement the app test uses too (both sides are double precision with the same formulas). */
    static final double REL_TOL = 1e-9;
    static final double[] VOLTS = {12, 9, 6, 13, -12, 0.2};
    /** Shaft speeds as fractions of the nominal free speed (negative: turning backward). */
    static final double[] SPEED_FRACTIONS = {0, 0.5, 1, -0.25};
    /** The drive rows: a 104 mm wheel (in inches) after a 1.5:1 reduction. */
    static final double WHEEL_IN = 104 / 25.4;
    static final double RATIO = 1.5;
    /** The drive rows' volts; NaN stands for no volts given (the nominal free speed). */
    static final double[] DRIVE_VOLTS = {Double.NaN, 12, 10.5, 7};

    /** The repository these test classes were compiled from (their location first, then the working folder). */
    static File repo() {
        List<File> starts = new ArrayList<File>();
        try {
            starts.add(new File(PlantGoldenTest.class.getProtectionDomain().getCodeSource().getLocation().toURI()));
        } catch (Exception ignored) {
            // the working folder only
        }
        starts.add(new File(System.getProperty("user.dir")).getAbsoluteFile());
        for (File f : starts) {
            for (File d = f; d != null; d = d.getParentFile()) {
                if (new File(d, CATALOG).isFile() && new File(d, "robot/sim/src").isDirectory()) return d;
            }
        }
        throw new AssertionError("the repository root (app/ next to robot/) was not found");
    }

    /** Every row, computed now. */
    static Map<String, Object> compute(MotorModel.Catalog catalog) {
        List<Object> motorRows = new ArrayList<Object>();
        List<Object> driveRows = new ArrayList<Object>();
        for (MotorModel m : catalog.rows()) {
            double free = MotorModel.rpmToRadPerSec(m.freeRpm);
            for (double v : VOLTS) {
                for (double f : SPEED_FRACTIONS) {
                    double w = f * free * Math.signum(v);
                    Map<String, Object> r = new LinkedHashMap<String, Object>();
                    r.put("id", m.id);
                    r.put("volts", v);
                    r.put("shaftRadPerS", w);
                    r.put("freeSpeedRadPerS", m.freeSpeedRadPerSec(v));
                    r.put("currentA", m.currentPerMotorA(v, w));
                    r.put("torqueNm", m.torqueNm(v, w));
                    motorRows.add(r);
                }
            }
            for (double v : DRIVE_VOLTS) {
                double shaft = Double.isNaN(v) ? free : m.freeSpeedRadPerSec(v);
                Map<String, Object> r = new LinkedHashMap<String, Object>();
                r.put("id", m.id);
                r.put("volts", Double.isNaN(v) ? null : (Object) v);
                r.put("wheelDiameterIn", WHEEL_IN);
                r.put("externalRatio", RATIO);
                r.put("freeSpeedInPerS", shaft / RATIO * WHEEL_IN / 2);
                driveRows.add(r);
            }
        }
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("kind", "motorGolden");
        out.put("about", "MotorModel (robot/sim) free speed, current, and torque per motor at the output shaft, for every"
                + " row of app/shared/motorCatalog.json; written by PlantGoldenTest with KINETIC_WRITE_GOLDEN=1.");
        out.put("relTol", REL_TOL);
        out.put("motors", motorRows);
        out.put("drive", driveRows);
        return out;
    }

    @Test
    public void theGoldenFixtureMatchesTheModel() throws IOException {
        File root = repo();
        MotorModel.Catalog catalog = MotorModel.Catalog.load(new File(root, CATALOG));
        assertTrue("the app's catalog loads: " + catalog.warnings(), catalog.warnings().isEmpty());
        Map<String, Object> now = compute(catalog);
        File file = new File(root, FIXTURE);
        if ("1".equals(System.getenv("KINETIC_WRITE_GOLDEN"))) {
            File dir = file.getParentFile();
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create the folder " + dir);
            FixtureGen.writeJson(file, now);
        }
        if (!file.isFile()) {
            fail(FIXTURE + " is missing: run the simulator's tests once with KINETIC_WRITE_GOLDEN=1 to write it.");
        }
        Map<String, Object> saved = Json.parseObject(MotorModel.readUtf8(file));
        compareRows("motors", list(now, "motors"), list(saved, "motors"));
        compareRows("drive", list(now, "drive"), list(saved, "drive"));
    }

    @Test
    public void theSweepCoversEveryCatalogMotorAndEveryRegion() {
        MotorModel.Catalog catalog = MotorModel.Catalog.load(new File(repo(), CATALOG));
        Map<String, Object> now = compute(catalog);
        Set<String> ids = new LinkedHashSet<String>();
        boolean stalled = false, free = false, belowFriction = false, backward = false;
        for (Object o : list(now, "motors")) {
            Map<String, Object> r = asMap(o);
            ids.add((String) r.get("id"));
            double v = Json.num(r, "volts"), w = Json.num(r, "shaftRadPerS");
            if (w == 0 && Math.abs(v) >= 6) stalled = true;
            if (Json.num(r, "freeSpeedRadPerS") == 0) belowFriction = true;
            if (Math.abs(Json.num(r, "currentA")) < 1 && w != 0) free = true;
            if (w * v < 0) backward = true;
        }
        assertEquals(catalog.size(), ids.size());
        assertTrue(stalled && free && belowFriction && backward);
    }

    private static void compareRows(String what, List<Object> now, List<Object> saved) {
        assertEquals(what + ": the row count changed (catalog or sweep); rewrite the fixture with KINETIC_WRITE_GOLDEN=1",
                now.size(), saved.size());
        for (int i = 0; i < now.size(); i++) {
            Map<String, Object> a = asMap(now.get(i)), b = asMap(saved.get(i));
            assertEquals(what + " row " + i, a.get("id"), b.get("id"));
            for (Map.Entry<String, Object> e : a.entrySet()) {
                if (!(e.getValue() instanceof Number)) continue;
                Double want = Json.num(b, e.getKey());
                assertNotNull(what + " row " + i + " has no " + e.getKey(), want);
                double got = ((Number) e.getValue()).doubleValue();
                double tol = REL_TOL * Math.max(1, Math.abs(want));
                assertEquals(what + " row " + i + " (" + a.get("id") + ") " + e.getKey(), want, got, tol);
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Map<String, Object> m, String k) {
        return (List<Object>) m.get(k);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object o) {
        return (Map<String, Object>) o;
    }
}
