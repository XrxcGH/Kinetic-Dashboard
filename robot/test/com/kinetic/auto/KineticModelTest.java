package com.kinetic.auto;

import com.kinetic.core.Json;

import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class KineticModelTest {
    static String fixture(String name) throws Exception {
        return AutoFixtureGen.read(new File(AutoFixturesTest.fixtureDir(), name));
    }

    static KineticProject project() throws Exception {
        return KineticProject.parse(fixture("project.json"));
    }

    static KineticPath path(String name) throws Exception {
        return KineticPath.parse(fixture(name + ".kpath"), name, null);
    }

    private static void assertError(String json, String message, int kind) {
        try {
            if (kind == 0) KineticPath.parse(json);
            else if (kind == 1) KineticProject.parse(json);
            else KineticAutoFile.parse(json);
            fail("expected: " + message);
        } catch (IllegalArgumentException e) {
            assertEquals(message, e.getMessage());
        }
    }

    @Test
    public void defaultsMatchTheDesign() {
        KineticProject p = KineticProject.defaults();
        assertEquals("pedro", p.frame);
        assertEquals(141.348, p.fieldSizeIn, 0);
        assertEquals(312.0 / 60 * Math.PI * 4.094, p.robot.maxWheelSpeedIn, 1e-12);
        assertEquals(66.8813, p.physicalVelIn(), 1e-3);
        assertEquals(7 + 6.5, p.effectiveRadiusIn(), 1e-12); // mecanum: omega·(trackWidth/2 + wheelbase/2)
        assertEquals(Math.sqrt(7 * 7 + 6.5 * 6.5), KineticProject.parse(
                "{ \"version\": 1, \"robot\": { \"drivetrain\": \"swerve\" } }").effectiveRadiusIn(), 1e-12);
        assertEquals(7, KineticProject.parse(
                "{ \"version\": 1, \"robot\": { \"drivetrain\": \"tank\" } }").effectiveRadiusIn(), 1e-12);
        assertEquals(p.physicalVelIn() / p.effectiveRadiusIn() * 180 / Math.PI, p.physicalAngVelDeg(), 1e-9);
        assertEquals(40, p.defaultConstraints.maxVelIn, 0);
        assertEquals(40, p.defaultConstraints.decelIn(), 0);
        assertEquals("mirrorX", p.allianceFlip);
        assertEquals("red", p.defaultAlliance);
        assertEquals(3, p.controller.translationKP, 0);
    }

    @Test
    public void projectFixtureParsesAndRoundTrips() throws Exception {
        KineticProject p = project();
        assertEquals(0.75, p.robot.bumperIn, 0);
        assertEquals(1, p.robot.trackingOffsetXIn, 0);
        assertEquals(180, p.mechanism("shooter").headingDeg, 0);
        assertNull(p.mechanism("nope"));
        assertEquals(4, p.keepOut.size());
        assertEquals("rect", p.keepOut.get(0).type);
        assertEquals("circle", p.keepOut.get(1).type);
        assertEquals(6, p.keepOut.get(2).points.length);
        assertEquals(1.0, p.namedCommands.get("score").previewSeconds, 0);
        assertEquals(3, p.activeKeepOuts("red", true).size());
        assertEquals(3, p.activeKeepOuts("blue", true).size());
        assertTrue(p.flipsFor("blue"));
        assertFalse(p.flipsFor("red"));
        String once = Json.write(p.toJson());
        String twice = Json.write(KineticProject.parse(once).toJson());
        assertEquals(once, twice);
    }

    @Test
    public void pathAndAutoFixturesRoundTrip() throws Exception {
        for (String name : AutoFixtureGen.PATHS) {
            KineticPath p = path(name);
            assertEquals(name, p.name);
            String once = Json.write(p.toJson());
            assertEquals(name, once, Json.write(KineticPath.parse(once).toJson()));
        }
        KineticPath et = path("end-velocity");
        assertEquals(2, et.eventMarkers.size());
        assertTrue(Double.isNaN(et.eventMarkers.get(0).endT));
        assertEquals(0.8, et.eventMarkers.get(1).endT, 0);
        assertEquals("named", et.eventMarkers.get(1).command.type);
        assertEquals(Boolean.FALSE, path("reversed-tank").holonomic);
        assertNull(path("straight").holonomic);
        assertEquals(20, path("constraint-zones").globalConstraints.decelIn(), 0);

        KineticAutoFile a = KineticAutoFile.parse(fixture("demo.kauto"), "demo", null);
        assertEquals(5, a.command.children.size());
        assertEquals("[straight, s-curve, corner]", a.pathNames().toString());
        assertNull(a.startingPose);
        assertTrue(a.resetPose);
        String once = Json.write(a.toJson());
        assertEquals(once, Json.write(KineticAutoFile.parse(once).toJson()));
    }

    @Test
    public void parseErrorsNameTheField() {
        String wp = "{\"anchor\":{\"x\":0,\"y\":0}}";
        assertError("{\"version\":2,\"waypoints\":[]}", "version must be 1", 0);
        assertError("{\"version\":1,\"waypoints\":[" + wp + "]}", "waypoints needs at least 2 waypoints", 0);
        assertError("{\"version\":1,\"waypoints\":[" + wp + ",{\"anchor\":{\"x\":\"a\",\"y\":0}}]}",
                "waypoints[1].anchor.x is not a number", 0);
        assertError("{\"version\":1,\"waypoints\":[" + wp + "," + wp + "],\"globalConstraints\":{\"maxVelIn\":0}}",
                "globalConstraints.maxVelIn must be greater than 0", 0);
        assertError("{\"version\":1,\"waypoints\":[" + wp + "," + wp + "],\"goalEndState\":{\"velocityIn\":-1}}",
                "goalEndState.velocityIn must not be negative", 0);
        assertError("[1]", "The file is not an object", 0);
        try {
            KineticPath.parse("{");
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().startsWith("Not valid JSON: "));
        }
        assertError("{\"version\":1,\"robot\":{\"bumperIn\":-1}}", "robot.bumperIn must not be negative", 1);
        assertError("{\"version\":1,\"keepOut\":[{\"shape\":{\"type\":\"star\"}}]}",
                "keepOut[0].shape.type must be rect, circle, or polygon", 1);
        assertError("{\"version\":1,\"keepOut\":[{\"shape\":{\"type\":\"polygon\",\"points\":[{\"x\":0,\"y\":0}]}}]}",
                "keepOut[0].shape.points needs at least 3 points", 1);
        assertError("{\"version\":1,\"command\":{\"type\":\"sequential\",\"children\":[{\"type\":\"jump\"}]}}",
                "command.children[0].type is not a command type", 2);
        assertError("{\"version\":1,\"command\":{\"type\":\"wait\",\"seconds\":-1}}", "command.seconds must not be negative", 2);
    }

    @Test
    public void tolerantDefaultsAndWarnings() {
        String wp = "{\"anchor\":{\"x\":0,\"y\":0},\"prevControl\":{\"x\":5,\"y\":5},\"nextControl\":{\"x\":1,\"y\":1}}";
        List<String> warnings = new ArrayList<String>();
        KineticPath p = KineticPath.parse("{\"version\":1,\"name\":\"inside\",\"frame\":\"weird\",\"waypoints\":[" + wp + ","
                + wp + "],\"extra\":1}", "outside", warnings);
        assertEquals("outside", p.name);
        assertEquals("pedro", p.frame);
        assertNull(p.waypoints.get(0).prev);
        assertNull(p.waypoints.get(1).next);
        assertTrue(p.useDefaultConstraints);
        assertEquals(1, warnings.size());

        warnings.clear();
        KineticAutoFile a = KineticAutoFile.parse("{\"version\":1,\"command\":{\"type\":\"path\",\"path\":\"x\"}}", "a",
                warnings);
        assertEquals("sequential", a.command.type);
        assertEquals("x", a.command.children.get(0).path);
        assertEquals(1, warnings.size());

        warnings.clear();
        KineticProject pr = KineticProject.parse("{\"version\":1,\"batteryScale\":0.2,\"robot\":{\"drivetrain\":\"tank\"},"
                + "\"keepOut\":[{\"id\":\"a\",\"shape\":{\"type\":\"circle\",\"cx\":1,\"cy\":1,\"r\":1}},"
                + "{\"id\":\"a\",\"shape\":{\"type\":\"circle\",\"cx\":1,\"cy\":1,\"r\":1}}]}", warnings);
        assertEquals(0.5, pr.batteryScale, 0);
        assertFalse(pr.holonomic);
        assertNull(pr.robot.toJson().get("motor"));
        assertEquals("a-2", pr.keepOut.get(1).id);
        assertEquals(1, warnings.size());
        Map<String, Object> j = pr.toJson();
        assertFalse(j.containsKey("namedCommands"));
    }

    // ------------------------------------------------------------------------------------------------ lossless (T2, S3)

    /** Same key order and values as the file (Json.write of the parsed text and of toJson). */
    private static void assertSameJson(String where, String text, Map<String, Object> json) {
        assertEquals(where, Json.write(Json.parse(text)), Json.write(json));
    }

    @Test
    public void extrasFixtureRoundTripsLosslessly() throws Exception {
        // the shared fixture (app/tests/autobuilder/lossless.test.mjs checks the same file byte for byte)
        String text = fixture("project-extras.json");
        KineticProject p = KineticProject.parse(text);
        assertSameJson("project-extras.json", text, p.toJson());
        assertSameJson("twice", text, KineticProject.parse(Json.write(p.toJson())).toJson());
        assertEquals(1.18, p.robot.strafeMultiplier, 0);
        assertEquals(1.18, p.robot.strafeMultiplierOrDefault(), 0);
        assertEquals("measured", p.robot.provenance("maxWheelSpeedIn"));
        assertEquals("datasheet", p.robot.provenance("wheelDiameterIn"));
        assertNull(p.robot.provenance("widthIn"));
        assertEquals("[maxWheelSpeedIn, massLb, trackWidthIn, wheelDiameterIn]", p.robot.provenance.keySet().toString());
        assertTrue(p.controller.isVolts());
        assertEquals("volts", p.controller.feedforwardUnits);
        assertEquals("2026-12-05", p.controller.extras.get("tunedAt"));
        assertEquals("[season, teamNotes]", p.extras.keySet().toString());
        assertEquals("ftc-2026-biobuzz", p.extras.get("season"));
        assertEquals("[envelope]", p.robot.extras.keySet().toString());
        KineticRobotConfig.Mechanism lift = p.mechanism("Lift");
        assertEquals("lift", lift.kinetic.get("type"));
        assertEquals("#3366ff", lift.extras.get("color"));
        assertNull(p.mechanism("Camera").kinetic);
        assertEquals("[mount]", p.mechanism("Camera").extras.keySet().toString());
        // a copy with another flip keeps the unknown keys
        assertEquals(p.extras, p.withAllianceFlip("none").extras);
    }

    @Test
    public void oldProjectFilesSaveUnchanged() throws Exception {
        File sim = new File(AutoFixturesTest.fixtureDir(), "../../../sim/assets/kinetic/kinetic.project.json");
        String[] texts = {fixture("project.json"), AutoFixtureGen.read(sim)};
        for (String text : texts) {
            KineticProject p = KineticProject.parse(text);
            assertSameJson("old file", text, p.toJson());
            assertTrue(p.extras.isEmpty());
            assertEquals(text == texts[0] ? "[]" : "[envelope]", p.robot.extras.keySet().toString()); // sim: S56's envelope
            assertTrue(p.controller.extras.isEmpty());
            assertNull(p.robot.provenance);
            assertTrue(Double.isNaN(p.robot.strafeMultiplier));
            assertFalse(p.controller.isVolts());
        }
        String d = Json.write(KineticProject.defaults().toJson());
        for (String k : new String[]{"strafeMultiplier", "provenance", "units", "kinetic"}) {
            assertFalse(k, d.contains("\"" + k + "\""));
        }
        assertEquals(1, KineticProject.defaults().toJson().get("version"));
    }

    @Test
    public void optionalFieldsAndUnknownValues() {
        // power is the default and is not written; other units read as power
        for (String units : new String[]{"\"power\"", "\"amps\"", "3"}) {
            KineticProject p = KineticProject.parse("{\"version\":1,\"controller\":{\"feedforward\":{\"kV\":0.01,"
                    + "\"units\":" + units + "}}}");
            assertFalse(units, p.controller.isVolts());
            assertEquals("{\"kV\":0.01,\"kA\":0,\"kStatic\":0}",
                    Json.write(((Map<?, ?>) p.toJson().get("controller")).get("feedforward")));
        }
        assertTrue(Double.isNaN(KineticProject.parse("{\"version\":1,\"robot\":{\"strafeMultiplier\":null}}")
                .robot.strafeMultiplier));
        assertError("{\"version\":1,\"robot\":{\"strafeMultiplier\":0}}", "robot.strafeMultiplier must be greater than 0", 1);
        KineticProject pv = KineticProject.parse("{\"version\":1,\"robot\":{\"provenance\":{\"massLb\":\"typed\","
                + "\"widthIn\":\"guess\",\"lengthIn\":3}}}");
        assertEquals("{massLb=typed}", pv.robot.provenance.toString());
        KineticProject empty = KineticProject.parse("{\"version\":1,\"robot\":{\"provenance\":{}}}");
        assertEquals("{}", Json.write(empty.robot.toJson().get("provenance")));
        // a kinetic value that is not an object is an unknown key (emitted after the known ones, as in model.ts)
        KineticProject k = KineticProject.parse("{\"version\":1,\"robot\":{\"mechanisms\":[{\"name\":\"A\","
                + "\"kinetic\":\"v2\",\"xIn\":1}]}}");
        assertNull(k.mechanism("A").kinetic);
        assertEquals("{\"name\":\"A\",\"xIn\":1,\"yIn\":0,\"headingDeg\":0,\"kinetic\":\"v2\"}",
                Json.write(k.mechanism("A").toJson()));
    }

    @Test
    public void practiceKeysLoadWithNoWarning() {
        // item 10 S49 (PRACTICE-MATCH-SPEC 4.11 and 4.14): the app's TypeScript-only keys, named-command pieces, scores,
        // and mechanismGoal, robot.preload, and robot.envelope, load with no warning (app/tests/autobuilder/
        // practiceKeys.test.mjs has the same synthetic keys).  The robot reads previewSeconds and description only.
        String json = "{\"version\":1,"
                + "\"robot\":{\"mechanisms\":[{\"name\":\"Lift\",\"xIn\":0,\"yIn\":0,\"headingDeg\":0}],\"preload\":3,"
                + "\"envelope\":{\"longAxis\":\"length\",\"heightIn\":16,\"extensions\":["
                + "{\"name\":\"Lift\",\"side\":\"up\",\"mechanism\":\"Lift\",\"inPerUnit\":1,\"baseIn\":16},"
                + "{\"name\":\"Intake\",\"side\":\"front\",\"mechanicalMaxIn\":6,\"softwareMaxIn\":5}]}},"
                + "\"namedCommands\":{"
                + "\"intake\":{\"previewSeconds\":1.5,\"description\":\"Runs the intake\","
                + "\"pieces\":{\"in\":\"fill\",\"element\":\"pieceA\"}},"
                + "\"score\":{\"previewSeconds\":0.8,\"pieces\":{\"out\":2},"
                + "\"scores\":{\"achievement\":\"goalTip\",\"target\":\"goal\"},"
                + "\"mechanismGoal\":{\"mechanism\":\"Lift\",\"goal\":{\"kind\":\"preset\",\"preset\":\"HIGH\"},"
                + "\"waitAtGoal\":true}},"
                + "\"spinUp\":{\"mechanismGoal\":{\"mechanism\":\"Lift\",\"goal\":{\"kind\":\"velocity\",\"value\":1800,"
                + "\"units\":\"ticks/s\"},\"waitAtGoal\":false}}}}";
        List<String> warnings = new ArrayList<String>();
        KineticProject p = KineticProject.parse(json, warnings);
        assertTrue(warnings.toString(), warnings.isEmpty());
        assertEquals(1.5, p.namedCommands.get("intake").previewSeconds, 0);
        assertEquals("Runs the intake", p.namedCommands.get("intake").description);
        assertEquals(0.8, p.namedCommands.get("score").previewSeconds, 0);
        assertTrue(Double.isNaN(p.namedCommands.get("spinUp").previewSeconds));
        assertEquals("[intake, score, spinUp]", p.namedCommands.keySet().toString());
        // robot.preload and robot.envelope ride along as unknown robot keys
        assertEquals("[preload, envelope]", p.robot.extras.keySet().toString());
        assertEquals(3L, ((Number) p.robot.extras.get("preload")).longValue());
        assertEquals(1, p.robot.mechanisms.size());
        assertEquals(KineticProject.defaults().physicalVelIn(), p.physicalVelIn(), 1e-12);
    }

    @Test
    @SuppressWarnings("unchecked")
    public void unknownKeysAreCopies() {
        Map<String, Object> raw = Json.parseObject("{\"version\":1,\"extra\":{\"a\":[1]},"
                + "\"robot\":{\"mechanisms\":[{\"name\":\"Arm\",\"kinetic\":{\"gains\":{\"kP\":1}}}]}}");
        KineticProject p = KineticProject.fromJson(raw, null);
        ((List<Object>) ((Map<String, Object>) raw.get("extra")).get("a")).add(2L);
        Map<String, Object> mech = (Map<String, Object>) ((List<Object>) ((Map<String, Object>) raw.get("robot"))
                .get("mechanisms")).get(0);
        ((Map<String, Object>) ((Map<String, Object>) mech.get("kinetic")).get("gains")).put("kP", 9L);
        assertEquals("{\"a\":[1]}", Json.write(p.extras.get("extra")));
        assertEquals("{\"gains\":{\"kP\":1}}", Json.write(p.mechanism("Arm").kinetic));
        // toJson hands out copies too
        ((List<Object>) ((Map<String, Object>) p.toJson().get("extra")).get("a")).add(3L);
        assertEquals("{\"a\":[1]}", Json.write(p.extras.get("extra")));
        try {
            p.extras.put("x", 1);
            fail("extras must be unmodifiable");
        } catch (UnsupportedOperationException expected) {
            // ok
        }
    }
}
