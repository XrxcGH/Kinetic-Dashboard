package com.kinetic.auto;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class KineticCollisionTest {
    private static final double[] SQUARE = {0, 0, 10, 0, 10, 10, 0, 10};

    @Test
    public void geometryPrimitives() {
        assertTrue(KineticCollision.pointInPolygon(5, 5, SQUARE));
        assertFalse(KineticCollision.pointInPolygon(15, 5, SQUARE));
        assertEquals(5, KineticCollision.segDist(5, 5, 0, 0, 10, 0), 1e-12);
        assertEquals(Math.sqrt(2), KineticCollision.segDist(-1, -1, 0, 0, 10, 0), 1e-12);
        assertEquals(Math.sqrt(2), KineticCollision.segDist(1, 1, 0, 0, 0, 0), 1e-12); // degenerate segment
        assertEquals(0, KineticCollision.segSegDist(0, 0, 10, 10, 0, 10, 10, 0), 0);  // crossing
        assertEquals(0, KineticCollision.segSegDist(0, 0, 10, 0, 5, 0, 15, 0), 0);    // collinear overlap
        assertEquals(0, KineticCollision.segSegDist(0, 0, 10, 0, 10, 0, 10, 5), 0);   // touching
        assertEquals(2, KineticCollision.segSegDist(0, 0, 10, 0, 0, 2, 10, 2), 1e-12);
        // a = (4.97, 6.67) lies exactly on cd (zero cross product) but segDist(a, c, d) rounds to 8.9e-16: touching
        // must still be exactly 0 (design 2.14), so a margin-0 keep-out counts it (TS segSegDist gives 0 too)
        assertEquals(0, KineticCollision.segSegDist(4.97, 6.67, 2.97, 9.67, 1.4, 4, 13.3, 12.9), 0);
        double[] far = {20, 0, 30, 0, 30, 10, 20, 10};
        assertEquals(10, KineticCollision.polyPolyDist(SQUARE, far), 1e-12);
        double[] inside = {2, 2, 3, 2, 3, 3};
        assertEquals(0, KineticCollision.polyPolyDist(SQUARE, inside), 0);
        assertEquals(0, KineticCollision.polyPolyDist(inside, SQUARE), 0);
        assertEquals(3, KineticCollision.circlePolyDist(15, 5, 2, SQUARE), 1e-12);
        assertEquals(0, KineticCollision.circlePolyDist(5, 5, 2, SQUARE), 0);
        assertTrue(KineticCollision.hits(0, 0));
        assertTrue(KineticCollision.hits(0.5, 1));
        assertFalse(KineticCollision.hits(1, 1));
    }

    @Test
    public void footprintCornersCcwFromFrontLeft() {
        KineticRobotConfig r = KineticRobotConfig.defaults();
        double[] f = KineticCollision.footprint(r, 50, 50, 0);
        assertEquals(59, f[0], 1e-12);
        assertEquals(59, f[1], 1e-12);
        assertEquals(41, f[2], 1e-12);
        assertEquals(41, f[5], 1e-12);
        double[] g = KineticCollision.footprint(r, 50, 50, 90);
        assertEquals(41, g[0], 1e-9); // front-left now points to −x
        assertEquals(59, g[1], 1e-9);
    }

    @Test
    public void collidePathHitsEveryObstacleKind() throws Exception {
        KineticProject p = KineticModelTest.project();
        List<KineticCollision.Issue> issues = KineticCollision.checkPath(KineticModelTest.path("collide"), p);
        StringBuilder ids = new StringBuilder();
        for (KineticCollision.Issue i : issues) ids.append(i.alliance).append(':').append(i.obstacleId).append(' ');
        assertEquals("red:post red:hive red:ramp red:wall blue:hive blue:wall ", ids.toString());
        KineticCollision.Issue hive = issues.get(1);
        assertTrue(hive.t1S > hive.t0S);
        assertTrue(hive.tEnd > hive.tStart);
        assertEquals("collide enters “HIVE” for 2.0 s near (74, 72)", hive.message);
        assertTrue(issues.get(5).message.endsWith(" on the blue alliance"));
        assertTrue(issues.get(3).message.startsWith("collide leaves the field for "));
        for (int k = 1; k < 4; k++) assertTrue(issues.get(k).t0S >= issues.get(k - 1).t0S);
    }

    @Test
    public void clearPathsHaveNoIssuesAndScopesApply() throws Exception {
        KineticProject p = KineticModelTest.project();
        assertTrue(KineticCollision.checkPath(KineticModelTest.path("end-velocity"), p).isEmpty());
        KineticTrajectory t = KineticTrajectoryGenerator.generate(KineticModelTest.path("collide"), p);
        // the disabled "blue-half" keep-out never reports
        for (KineticCollision.Issue i : KineticCollision.check(t, "collide", p, "red")) {
            assertFalse("blue-half".equals(i.obstacleId));
        }
        // a flip of none checks only the default alliance
        List<KineticCollision.Issue> none = KineticCollision.checkPath(KineticModelTest.path("collide"),
                p.withAllianceFlip("none"));
        for (KineticCollision.Issue i : none) assertEquals("red", i.alliance);
        assertTrue(KineticCollision.check(null, "x", p, "red").isEmpty());
    }

    @Test
    public void durationsUseHalfUpLikeToFixed() {
        assertEquals("p enters “A” for 0.1 s near (1, -2)",
                KineticCollision.message("p", false, "A", 0.06, 0.5, -2.4, "red", "red"));
        assertEquals("p leaves the field for 1.0 s near (0, 0) on the blue alliance",
                KineticCollision.message("p", true, "", 1.0, -0.2, 0.2, "blue", "red"));
    }
}
