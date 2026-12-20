// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's season pack reader (plan item 10 S52, PRACTICE-MATCH-SPEC §5): the shipped BIOBUZZ pack's values, a
 * synthetic pack with a null tipThreshold (the CELL model off), --season-param overrides, and files it cannot use (one
 * plain line, no pack). The synthetic packs here are made up for the test and name no real team.
 */
public class SeasonPackTest {
    static final String SHIPPED = "app/shared/seasons/ftc-2026-biobuzz.season.json";

    /** The shipped pack, found above the compiled test classes (the repo's app folder). */
    static File shippedPack() throws Exception {
        File classes = new File(SeasonPackTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        for (File d = classes.getAbsoluteFile(); d != null; d = d.getParentFile()) {
            File f = new File(d, SHIPPED);
            if (f.isFile()) return f;
        }
        return null;
    }

    /** A small made-up pack: AUTO 15 s, a preload of 2 "widget", at most 3 held (rule X1), and the two tip params. */
    static String fixture(String tipThreshold, String firstTipLaunches) {
        return "{\"format\": \"kinetic.season/1\", \"id\": \"test-pack\", \"name\": \"TEST\", \"years\": \"2000-01\","
                + " \"periods\": [{\"id\": \"auto\", \"label\": \"AUTO\", \"seconds\": 15},"
                + " {\"id\": \"teleop\", \"label\": \"TELEOP\", \"seconds\": 90}],"
                + " \"staging\": {\"preload\": {\"element\": \"widget\", \"count\": 2, \"rule\": \"X2\"}},"
                + " \"rules\": [{\"id\": \"X0\", \"headline\": \"No check\"},"
                + " {\"id\": \"X1\", \"headline\": \"Hold at most 3\", \"check\": [{\"kind\": \"startBox\"},"
                + " {\"kind\": \"possession\", \"max\": 3, \"elements\": [\"widget\"]}]}],"
                + " \"achievements\": [{\"id\": \"hiveTip\", \"label\": \"TIP\"}],"
                + " \"params\": [{\"id\": \"tipThreshold\", \"default\": " + tipThreshold + "},"
                + " {\"id\": \"firstTipLaunches\", \"default\": " + firstTipLaunches + "},"
                + " {\"id\": \"speed\", \"default\": 1.5}]}";
    }

    static SeasonPack parse(String json, Map<String, String> overrides, List<String> notes) {
        return SeasonPack.parse(json, overrides, notes);
    }

    static Map<String, String> params(String... nameValues) {
        Map<String, String> m = new LinkedHashMap<String, String>();
        for (String nv : nameValues) assertNull(SeasonPack.addParam(nv, m));
        return m;
    }

    @Test
    public void theShippedPackGivesTheBiobuzzValues() throws Exception {
        File f = shippedPack();
        assertNotNull(SHIPPED + " not found above the test classes", f);
        List<String> notes = new ArrayList<String>();
        SeasonPack p = SeasonPack.load(f, null, notes);
        assertNotNull(notes.toString(), p);
        assertTrue(notes.toString(), notes.isEmpty());
        assertEquals("ftc-2026-biobuzz", p.id);
        assertEquals("BIOBUZZ 2026-27", p.title());
        assertEquals(3, p.periods.size());
        assertEquals(30, p.autoSeconds(), 0);
        assertEquals(8, p.period("transition").seconds, 0);
        assertEquals(120, p.period("teleop").seconds, 0);
        assertEquals(4, p.preload);
        assertEquals("pollen", p.preloadElement);
        assertEquals("G304", p.preloadRule);
        assertEquals(2, p.startInZones.size());
        assertEquals("garden.red", p.startInZones.get(0).zone);
        assertEquals("pollen", p.startInZones.get(0).element);
        assertEquals(4, p.startInZones.get(0).count);
        assertEquals(4, p.possessionMax);
        assertEquals("G407", p.possessionRule);
        assertTrue(p.hasAchievement("hiveTip"));
        assertTrue(p.hasAchievement("cellLeftover"));
        // both tip params are "measured on your field": null in the pack, so the CELL model is off by default
        assertTrue(p.params.containsKey(SeasonPack.TIP_THRESHOLD));
        assertNull(p.tipThreshold());
        assertNull(p.firstTipLaunches());
        assertFalse(new SimCellModel(p, 1).cellOn);
        // the Kinetic Auto robot: at most 4 held (G407), and it starts with the 4 preloaded pieces
        assertEquals(4, SimAuto.capacityOf(p));
        assertEquals(4, SimAuto.preloadOf(p));
        assertEquals("Season pack: BIOBUZZ 2026-27 (AUTO 30 s, preload 4 pieces, at most 4 held (G407))", p.summary());
    }

    @Test
    public void seasonParamsOverrideThePack() throws Exception {
        File f = shippedPack();
        assertNotNull(f);
        List<String> notes = new ArrayList<String>();
        SeasonPack p = SeasonPack.load(f, params("tipThreshold=8"), notes);
        assertTrue(notes.toString(), notes.isEmpty());
        assertEquals(Integer.valueOf(8), p.tipThreshold());
        assertEquals("a null firstTipLaunches uses tipThreshold", Integer.valueOf(8), p.firstTipLaunches());
        SimCellModel m = new SimCellModel(p, 1);
        assertTrue(m.cellOn);
        assertEquals(8, m.firstTipLaunches);
        assertEquals(8, m.tipThreshold);

        p = SeasonPack.load(f, params("tipThreshold=8", "firstTipLaunches=5", "tipThreshold=10"), notes);
        assertTrue(notes.toString(), notes.isEmpty());
        assertEquals("a later value wins", Integer.valueOf(10), p.tipThreshold());
        assertEquals(Integer.valueOf(5), p.firstTipLaunches());
    }

    @Test
    public void aNullTipThresholdTurnsTheCellModelOff() {
        List<String> notes = new ArrayList<String>();
        SeasonPack p = parse(fixture("null", "4"), null, notes);
        assertTrue(notes.toString(), notes.isEmpty());
        assertNull(p.tipThreshold());
        assertEquals(Integer.valueOf(4), p.firstTipLaunches());
        assertFalse(new SimCellModel(p, 1).cellOn);
        assertEquals(15, p.autoSeconds(), 0);
        assertEquals("15", SeasonPack.secondsText(p.autoSeconds()));
        assertEquals(3, SimAuto.capacityOf(p));
        assertEquals(2, SimAuto.preloadOf(p));
        assertEquals("X1", p.possessionRule);
        assertEquals(1.5, p.param("speed"), 0);
        // a file saved with a byte order mark reads the same
        assertEquals("X1", parse((char) 0xFEFF + fixture("null", "4"), null, notes).possessionRule);

        // a default turns it on; "null" from --season-param turns it off again
        p = parse(fixture("6", "null"), null, notes);
        assertEquals(Integer.valueOf(6), p.tipThreshold());
        assertEquals(Integer.valueOf(6), p.firstTipLaunches());
        assertTrue(new SimCellModel(p, 1).cellOn);
        p = parse(fixture("6", "null"), params("tipThreshold=null"), notes);
        assertNull(p.tipThreshold());
        assertFalse(new SimCellModel(p, 1).cellOn);
        assertTrue(notes.toString(), notes.isEmpty());
        assertTrue(new SimCellModel(p, 1).summary().startsWith("Demo scoring model: off (the pack's tipThreshold"));

        // a game without the HIVE: the CELL model stays off even with a tipThreshold, and the start line says why
        p = parse(fixture("6", "null").replace("\"id\": \"hiveTip\"", "\"id\": \"goal\""), null, notes);
        assertEquals(Integer.valueOf(6), p.tipThreshold());
        SimCellModel off = new SimCellModel(p, 1);
        assertFalse(off.cellOn);
        assertEquals("Demo scoring model: off (it models the BIOBUZZ HIVE, and this pack has no hiveTip achievement);"
                + " Sim/Held follows the robot", off.summary());
    }

    @Test
    public void badOverridesKeepThePackDefaultWithOneLineEach() {
        List<String> notes = new ArrayList<String>();
        SeasonPack p = parse(fixture("6", "null"),
                params("tipThreshold=abc", "firstTipLaunches=2.5", "nope=3", "speed=fast"), notes);
        assertEquals(Integer.valueOf(6), p.tipThreshold());
        assertEquals(Integer.valueOf(6), p.firstTipLaunches());
        assertEquals(1.5, p.param("speed"), 0);
        assertEquals(notes.toString(), 4, notes.size());
        assertEquals("--season-param tipThreshold needs a whole number of at least 1 or null, got \"abc\", so the"
                + " pack's default is used.", notes.get(0));
        assertTrue(notes.get(1), notes.get(1).startsWith("--season-param firstTipLaunches needs a whole number"));
        assertEquals("--season-param nope: the pack has no param with that id, so it is ignored.", notes.get(2));
        assertTrue(notes.get(3), notes.get(3).startsWith("--season-param speed needs a number or null"));

        notes.clear();
        p = parse(fixture("6", "null"), params("tipThreshold=0"), notes);
        assertEquals(Integer.valueOf(6), p.tipThreshold());
        assertEquals(1, notes.size());
    }

    @Test
    public void addParamNeedsNameEqualsValue() {
        Map<String, String> m = new LinkedHashMap<String, String>();
        assertEquals("--season-param needs name=value (for example tipThreshold=8), got \"tipThreshold\".",
                SeasonPack.addParam("tipThreshold", m));
        assertNotNull(SeasonPack.addParam("=3", m));
        assertNull(SeasonPack.addParam(" tipThreshold = 7 ", m));
        assertEquals("7", m.get("tipThreshold"));
        assertTrue(m.size() == 1);
    }

    @Test
    public void aMissingFileGivesOnePlainLineAndNoPack() {
        List<String> notes = new ArrayList<String>();
        File missing = new File("no-such-folder-for-kinetic-tests/pack.season.json");
        assertNull(SeasonPack.load(missing, null, notes));
        assertEquals(1, notes.size());
        assertEquals("--season: cannot read " + missing.getPath() + " (no such file), so the simulator runs without"
                + " a season pack.", notes.get(0));
    }

    @Test
    public void aBadFileGivesOnePlainLineAndNoPack() throws IOException {
        String[][] cases = {
                {"{ not json", "not valid JSON"},
                {"[1, 2]", "not valid JSON: expected an object"},
                {fixture("6", "null").replace("kinetic.season/1", "kinetic.season/2"),
                        "its format is kinetic.season/2, and the simulator reads kinetic.season/1"},
                {fixture("6", "null").replace("\"id\": \"auto\"", "\"id\": \"opening\""),
                        "it has no period with the id \"auto\""},
                {fixture("6", "null").replace("\"seconds\": 15", "\"seconds\": 0"),
                        "periods[0].seconds must be a number above 0"},
                {fixture("6.5", "null"), "params[0].default must be a whole number of at least 1, or null"},
                {fixture("6", "null").replace("\"max\": 3", "\"max\": 0"), "rules[1].check.max must be at least 1"},
                {fixture("6", "null").replace("\"count\": 2", "\"count\": -1"),
                        "staging.preload.count must be a whole number of at least 0"},
        };
        for (String[] c : cases) {
            File f = File.createTempFile("kinetic-season-", ".json");
            try {
                Files.write(f.toPath(), c[0].getBytes(Charset.forName("UTF-8")));
                List<String> notes = new ArrayList<String>();
                assertNull(c[1], SeasonPack.load(f, null, notes));
                assertEquals(c[1], 1, notes.size());
                String line = notes.get(0);
                assertTrue(line, line.startsWith("--season: " + f.getPath() + " is not a season pack the simulator"
                        + " can use (" + c[1]));
                assertTrue(line, line.endsWith("), so it runs without one."));
            } finally {
                assertTrue(f.delete());
            }
        }
    }

    @Test
    public void withoutAPackTheRobotKeepsItsOldCapacity() {
        assertEquals(SimAuto.CAPACITY, SimAuto.capacityOf(null));
        assertEquals(SimAuto.CAPACITY, SimAuto.preloadOf(null));
        assertEquals(3, SimAuto.CAPACITY);
        assertEquals("30", SeasonPack.secondsText(30.0));
        assertEquals("27.5", SeasonPack.secondsText(27.5));
        // a preload above the possession max starts the robot full, not over the limit
        SeasonPack p = parse(fixture("6", "null").replace("\"count\": 2", "\"count\": 5"), null,
                new ArrayList<String>());
        assertEquals(3, SimAuto.preloadOf(p));
    }
}
