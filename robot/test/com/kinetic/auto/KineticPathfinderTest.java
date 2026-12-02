package com.kinetic.auto;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class KineticPathfinderTest {
    @Test
    public void gridInflatesWallsAndKeepOuts() throws Exception {
        KineticProject p = KineticModelTest.project();
        KineticPathfinder.Grid g = KineticPathfinder.buildGrid(p, "red", true);
        assertEquals(71, g.cols);
        assertEquals(71, g.rows);
        double r = Math.sqrt(10.75 * 10.75 + 9.75 * 9.75) + 1;
        assertEquals(r, g.inflateIn, 1e-12);
        assertTrue(!g.freeAt(5, 70));              // wall
        assertTrue(!g.freeAt(70.674, 70.674));     // HIVE
        assertTrue(g.freeAt(20, 70));
        assertTrue(!g.freeAt(-1, 70));             // outside the grid
    }

    @Test
    public void routesAroundTheHive() throws Exception {
        KineticProject p = KineticModelTest.project();
        KineticPathfinder.Result r = KineticPathfinder.find(20, 70, 0, 125, 70, 180, p, "red", true);
        assertNull(r.error);
        assertNull(r.warning);
        KineticPath path = r.path;
        assertNotNull(path);
        assertEquals("Pathfind", path.name);
        assertEquals(20, path.waypoints.get(0).ax, 0);
        assertEquals(125, path.waypoints.get(path.waypoints.size() - 1).ax, 0);
        assertEquals(180, path.endRotationDeg, 0);
        assertTrue(path.useDefaultConstraints);
        // the robot following it does not enter the HIVE
        KineticTrajectory t = KineticTrajectoryGenerator.generate(path, p);
        List<KineticCollision.Issue> issues = KineticCollision.check(t, path.name, p, "red");
        for (KineticCollision.Issue i : issues) assertTrue(i.message, !"hive".equals(i.obstacleId));
    }

    @Test
    public void blockedStartMovesToTheNearestFreeCell() throws Exception {
        KineticProject p = KineticModelTest.project();
        KineticPathfinder.Result r = KineticPathfinder.find("Route", 45, 70, 90, 100, 120, 0, p, "red", true);
        assertNull(r.error);
        assertEquals("Route", r.path.name);
        assertEquals(45, r.path.waypoints.get(0).ax, 0);
        assertEquals(29, r.path.waypoints.get(1).ax, 0); // the free column left of the inflated HIVE
    }

    @Test
    public void aKeepOutWallAcrossTheFieldGivesNoRoute() throws Exception {
        KineticProject p = KineticProject.parse("{ \"version\": 1, \"frame\": \"pedro\", \"fieldSizeIn\": 141.348,"
                + " \"keepOut\": [{ \"id\": \"w\", \"name\": \"W\", \"shape\": { \"type\": \"rect\", \"cx\": 70, \"cy\": 70,"
                + " \"w\": 4, \"h\": 200, \"rotationDeg\": 0 }, \"marginIn\": 0, \"alliance\": \"both\", \"autoOnly\": false,"
                + " \"enabled\": true }] }");
        KineticPathfinder.Result r = KineticPathfinder.find(30, 70, 0, 110, 70, 0, p, "red", true);
        assertEquals("No route around the no-go areas", r.error);
        assertEquals(null, r.path);
    }

    @Test
    public void errorsNeverThrow() throws Exception {
        KineticProject p = KineticModelTest.project();
        assertEquals(KineticPathfinder.ERR_GOAL,
                KineticPathfinder.find(20, 70, 0, 70.674, 70.674, 0, p, "red", true).error);
        assertEquals(KineticPathfinder.ERR_START,
                KineticPathfinder.find(70.674, 70.674, 0, 20, 70, 0, p, "red", true).error);
        // same messages as TS pathfind.ts (app/tests/autobuilder-fixtures.test.mjs pins them too)
        assertEquals("The start or the goal is not a number",
                KineticPathfinder.find(Double.NaN, 70, 0, 20, 70, 0, p, "red", true).error);
        assertEquals("The start or the goal is not a number",
                KineticPathfinder.find(20, 70, 0, 125, 70, Double.POSITIVE_INFINITY, p, "red", true).error);
        assertEquals("The start and goal are too close together",
                KineticPathfinder.find(20, 70, 0, 20.05, 70, 0, p, "red", true).error);
        assertEquals(KineticPathfinder.ERR_TOO_CLOSE, KineticPathfinder.find(20, 70, 0, 20, 70, 0, p, "red", true).error);
        // too close wins over a blocked start (checked before the grid, as in TS)
        assertEquals(KineticPathfinder.ERR_TOO_CLOSE,
                KineticPathfinder.find(70.674, 70.674, 0, 70.7, 70.674, 0, p, "red", true).error);
        assertNotNull(KineticPathfinder.find(20, 70, 0, 125, 70, 0, null, "red", true).error);
    }

    @Test
    public void worksInTheFtcFrame() throws Exception {
        KineticProject pedro = KineticModelTest.project();
        java.util.Map<String, Object> j = pedro.toJson();
        j.put("frame", "ftc");
        // the same keep-outs expressed in ftc coordinates
        java.util.List<Object> ks = new java.util.ArrayList<Object>();
        double S = pedro.fieldSizeIn;
        for (KineticKeepOut k : pedro.keepOut) {
            if (!k.isCircle()) continue;
            double[] c = KineticFrames.fromPedro("ftc", S, k.cx, k.cy);
            ks.add(KineticKeepOut.circle(k.id, k.name, c[0], c[1], k.r, k.marginIn).toJson());
        }
        j.put("keepOut", ks);
        KineticProject ftc = KineticProject.fromJson(j, null);
        double[] s = KineticFrames.fromPedro("ftc", S, 20, 40);
        double[] g = KineticFrames.fromPedro("ftc", S, 120, 40);
        KineticPathfinder.Result r = KineticPathfinder.find(s[0], s[1], 0, g[0], g[1], 0, ftc, "red", true);
        assertNull(r.error);
        assertEquals("ftc", r.path.frame);
        assertEquals(g[0], r.path.waypoints.get(r.path.waypoints.size() - 1).ax, 1e-12);
    }
}
