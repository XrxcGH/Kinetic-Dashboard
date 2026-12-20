// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** MotorModel physics identities and the motor catalog loader (MECHANISM-TOOLS-SPEC §3.9, §5.1). */
public class MotorModelTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private static MotorModel m312() {
        return MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    private static final String ROW_A = "{\"id\":\"a\",\"vendor\":\"V\",\"model\":\"A\",\"freeRpm\":100,"
            + "\"stallTorqueNm\":2,\"stallCurrentA\":10,\"freeCurrentA\":0.5,\"nominalVolts\":12,"
            + "\"encoderCountsPerRev\":100,\"source\":\"https://example.com/a\",\"provenance\":\"datasheet\"}";

    @Test
    public void builtInRowIsTheSpecMotorTaggedEstimate() {
        MotorModel m = m312();
        assertEquals("gobilda-5203-312", m.id);
        assertEquals(MotorModel.ESTIMATE, m.provenance);
        assertEquals(312, m.freeRpm, 0);
        assertEquals(24.3 * 0.0980665, m.stallTorqueNm, 1e-9);
        assertEquals(9.2, m.stallCurrentA, 0);
        assertEquals(0.25, m.freeCurrentA, 0);
        assertTrue(m.source.startsWith("https://www.gobilda.com/"));
    }

    @Test
    public void stallAndFreeMatchTheDatasheetAtNominalVolts() {
        MotorModel m = m312();
        assertEquals(m.stallTorqueNm, m.torqueNm(12, 0), 1e-9);
        assertEquals(m.stallCurrentA, m.currentA(12, 0), 1e-9);
        double wFree = MotorModel.rpmToRadPerSec(312);
        assertEquals(wFree, m.freeSpeedRadPerSec(12), 1e-9);
        assertEquals(0, m.torqueNm(12, wFree), 1e-9);
        assertEquals(m.freeCurrentA, m.currentA(12, wFree), 1e-9);
        assertEquals(12 / 9.2, m.resistanceOhm, 1e-12);
    }

    @Test
    public void torqueScalesWithBatteryVolts() {
        MotorModel m = m312();
        double full = m.torqueNm(MotorModel.volts(1, 12), 0);
        double sagged = m.torqueNm(MotorModel.volts(1, 9), 0);
        assertEquals(0.75, sagged / full, 1e-9);
        assertEquals(6, MotorModel.volts(0.5, 12), 0);
        assertEquals(-12, MotorModel.volts(-3, 12), 0);
        assertEquals(0, MotorModel.volts(Double.NaN, 12), 0);
        assertTrue(m.freeSpeedRadPerSec(9) < m.freeSpeedRadPerSec(12));
    }

    @Test
    public void countAndGearingScaleTorqueSpeedAndCurrent() {
        MotorModel one = m312();
        MotorModel two = one.withCount(2);
        assertEquals(2 * one.torqueNm(12, 0), two.torqueNm(12, 0), 1e-9);
        assertEquals(2 * one.currentA(12, 0), two.currentA(12, 0), 1e-9);
        MotorModel geared = one.withGearing(3);
        assertEquals(3 * one.torqueNm(12, 0), geared.torqueNm(12, 0), 1e-9);
        assertEquals(one.freeSpeedRadPerSec(12) / 3, geared.freeSpeedRadPerSec(12), 1e-9);
        assertEquals(0, geared.torqueNm(12, geared.freeSpeedRadPerSec(12)), 1e-9);
        assertEquals(3 * one.encoderCountsPerRev, geared.countsPerShaftRev(), 1e-9);
    }

    @Test
    public void frictionOpposesMotion() {
        MotorModel m = m312();
        assertTrue(m.torqueNm(0, 5) < 0);
        assertTrue(m.torqueNm(0, -5) > 0);
        assertEquals(0, m.torqueNm(0, 0), 0);
    }

    @Test
    public void validationGivesPlainReasons() {
        expectMessage("free current", new Runnable() {
            public void run() {
                new MotorModel("x", "", "", 100, 1, 1, 2, 12, 28, "", "", 1, 1);
            }
        });
        expectMessage("stall torque", new Runnable() {
            public void run() {
                new MotorModel("x", "", "", 100, 0, 5, 0.1, 12, 28, "", "", 1, 1);
            }
        });
        expectMessage("motor count", new Runnable() {
            public void run() {
                m312().withCount(0);
            }
        });
        expectMessage("gearing", new Runnable() {
            public void run() {
                m312().withGearing(-1);
            }
        });
    }

    private static void expectMessage(String part, Runnable r) {
        try {
            r.run();
            fail("expected a refusal mentioning " + part);
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains(part));
        }
    }

    @Test
    public void catalogReadsAnArrayOrAnObjectWithMotors() {
        MotorModel.Catalog a = MotorModel.Catalog.parse("[" + ROW_A + "]", "test", null);
        assertEquals(1, a.size());
        assertEquals(MotorModel.DATASHEET, a.get("a").provenance);
        assertTrue(a.warnings().isEmpty());
        MotorModel.Catalog b = MotorModel.Catalog.parse("{\"version\":1,\"motors\":[" + ROW_A + "]}", "test", null);
        assertEquals(1, b.size());
        assertEquals("test", b.origin);
        assertTrue(b.summary().contains("1 motor from test (1 from datasheets, 0 estimates)"));
    }

    @Test
    public void badRowsAreSkippedWithAReason() {
        String bad = "{\"id\":\"b\",\"freeRpm\":100}";
        String worse = "{\"id\":\"c\",\"freeRpm\":100,\"stallTorqueNm\":2,\"stallCurrentA\":1,\"freeCurrentA\":3,"
                + "\"encoderCountsPerRev\":28}";
        List<String> warnings = new ArrayList<String>();
        MotorModel.Catalog c = MotorModel.Catalog.parse("[" + ROW_A + "," + bad + "," + worse + ", 7]", "t", warnings);
        assertEquals(1, c.size());
        assertEquals(3, c.warnings().size());
        assertTrue(c.warnings().get(0).contains("stallTorqueNm"));
        assertTrue(c.warnings().get(1).contains("free current"));
        assertTrue(c.warnings().get(2).contains("not an object"));
        // a missing provenance is an estimate; nominalVolts defaults to 12
        MotorModel.Catalog d = MotorModel.Catalog.parse("[{\"id\":\"d\",\"freeRpm\":100,\"stallTorqueNm\":2,"
                + "\"stallCurrentA\":10,\"freeCurrentA\":0.5,\"encoderCountsPerRev\":28}]", "t", null);
        assertEquals(MotorModel.ESTIMATE, d.get("d").provenance);
        assertEquals(12, d.get("d").nominalVolts, 0);
    }

    @Test
    public void missingOrBrokenCatalogFallsBackToBuiltInEstimates() throws IOException {
        MotorModel.Catalog none = MotorModel.Catalog.load(new File(tmp.getRoot(), "nope.json"));
        assertEquals("built-in", none.origin);
        assertEquals(1, none.warnings().size());
        assertTrue(none.warnings().get(0).contains("could not be read"));
        assertEquals(MotorModel.ESTIMATE, none.get(MotorModel.FALLBACK_ID).provenance);
        assertEquals("Motor catalog: 1 motor from built-in (0 from datasheets, 1 estimate)", none.summary());

        File broken = tmp.newFile("broken.json");
        write(broken, "[{");
        MotorModel.Catalog b = MotorModel.Catalog.load(broken);
        assertEquals("built-in", b.origin);
        assertTrue(b.warnings().get(0).contains("not valid JSON"));

        File empty = tmp.newFile("empty.json");
        write(empty, "{\"motors\": []}");
        assertTrue(MotorModel.Catalog.load(empty).warnings().get(0).contains("no usable rows"));

        assertTrue(MotorModel.Catalog.load(null).warnings().isEmpty());
    }

    @Test
    public void catalogFileWithBomLoads() throws IOException {
        File f = tmp.newFile("bom.json");
        write(f, (char) 0xFEFF + "[" + ROW_A + "]");
        MotorModel.Catalog c = MotorModel.Catalog.load(f);
        assertEquals(f.getPath(), c.origin);
        assertEquals(100, c.get("a").freeRpm, 0);
    }

    @Test
    public void unknownIdFallsBackToAnEstimateUnderTheAskedId() {
        MotorModel.Catalog c = MotorModel.Catalog.parse("[" + ROW_A + "]", "t", null);
        assertNull(c.find("rev-hd-hex"));
        MotorModel m = c.get("rev-hd-hex");
        assertEquals("rev-hd-hex", m.id);
        assertEquals(MotorModel.ESTIMATE, m.provenance);
        assertEquals(312, m.freeRpm, 0);
        assertFalse(c.rows().contains(m));
    }

    @Test
    public void duplicateIdsKeepTheFirstRow() {
        String a2 = ROW_A.replace("\"freeRpm\":100", "\"freeRpm\":200");
        MotorModel.Catalog c = MotorModel.Catalog.parse("[" + ROW_A + "," + a2 + "]", "t", null);
        assertEquals(1, c.size());
        assertEquals(100, c.get("a").freeRpm, 0);
        assertTrue(c.warnings().get(0).contains("listed twice"));
    }

    @Test
    public void batteryCouplingSagsUnderStall() {
        MotorModel m = m312().withCount(2);
        BatteryModel b = new BatteryModel(13, 0.05);
        double v = b.solve(new MotorModel[]{m}, new double[]{1}, new double[]{0}, 0);
        // fixed point: v = 13 - 0.05 * 2 * v / R
        double expected = 13 / (1 + 0.05 * 2 / m.resistanceOhm);
        assertEquals(expected, v, 1e-6);
        assertEquals(2 * v / m.resistanceOhm, b.loadA(), 1e-5);
    }

    private static void write(File f, String s) throws IOException {
        FileOutputStream out = new FileOutputStream(f);
        try {
            out.write(s.getBytes("UTF-8"));
        } finally {
            out.close();
        }
    }
}
