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
}
