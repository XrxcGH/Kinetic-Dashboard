package com.kinetic.auto;

import com.kinetic.core.Json;

import org.junit.Test;

import java.io.File;
import java.net.URISyntaxException;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * A Choreo trajectory imported as a read-only sampled path (item 11 S3, plan C2) is a plain .kpath to the robot: the
 * reader skips the {@code source} key, every waypoint is locked, and the robot's own sampler and generator follow it
 * within the importer's tolerance of the Choreo samples, without stopping at its waypoints. No library change.
 *
 * <p>Fixtures (synthetic, shared with app/tests/autobuilder/interop/choreo.test.mjs): {@code S Curve.traj} and
 * {@code expected/S Curve.sampled.kpath}, the app importer's output for it, in app/tests/fixtures/interop/choreo
 * (or the folder in the system property {@code kinetic.choreoFixtures}).
 */
public class KineticPathToleranceTest {
    /** The importer's sampled tolerance (choreo.ts SAMPLED_TOLERANCE_IN), inches. */
    private static final double SAMPLED_TOLERANCE_IN = 0.1;
    /** Slack for the sampler's 0.5 in polyline and the 0.0001 in rounding of the file. */
    private static final double SLACK_IN = 0.02;
    private static final double IN_PER_M = 1 / 0.0254;

    static File fixtureDir() {
        String prop = System.getProperty("kinetic.choreoFixtures");
        if (prop != null) return new File(prop);
        try {
            File f = new File(KineticPathToleranceTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            for (; f != null; f = f.getParentFile()) {
                File d = new File(f, "app/tests/fixtures/interop/choreo");
                if (d.isDirectory()) return d;
            }
        } catch (URISyntaxException | RuntimeException ignored) {
            // fall through
        }
        return new File("../app/tests/fixtures/interop/choreo");
    }

    private static String read(String name) throws Exception {
        File f = new File(fixtureDir(), name);
        assertTrue("missing fixture " + f, f.isFile());
        return AutoFixtureGen.read(f);
    }

    private static String sampledText() throws Exception {
        return read("expected/S Curve.sampled.kpath");
    }

    private static double num(Object v) {
        return ((Number) v).doubleValue();
    }

    @Test
    @SuppressWarnings("unchecked")
    public void theSourceKeyIsSkipped() throws Exception {
        String text = sampledText();
        Map<String, Object> raw = Json.parseObject(text);
        Map<String, Object> source = (Map<String, Object>) raw.get("source");
        assertNotNull("the fixture carries source", source);
        assertEquals("choreo", source.get("tool"));
        assertEquals(Boolean.TRUE, source.get("sampled"));

        KineticPath withSource = KineticPath.parse(text, "S Curve", null);
        raw.remove("source");
        KineticPath without = KineticPath.parse(Json.write(raw), "S Curve", null);
        assertEquals(Json.write(without.toJson()), Json.write(withSource.toJson()));
        assertFalse("the robot does not write source back", withSource.toJson().containsKey("source"));
        assertTrue(withSource.waypoints.size() >= 2);
        for (KineticPath.Waypoint w : withSource.waypoints) assertTrue("every waypoint is locked", w.locked);
    }

    @Test
    @SuppressWarnings("unchecked")
    public void theSampledPathStaysWithinTheToleranceOfTheChoreoSamples() throws Exception {
        KineticPath path = KineticPath.parse(sampledText(), "S Curve", null);
        KineticPathSampler s = new KineticPathSampler(path);
        Map<String, Object> traj = Json.parseObject(read("S Curve.traj"));
        List<Object> samples = (List<Object>) ((Map<String, Object>) traj.get("trajectory")).get("samples");
        assertTrue(samples.size() > path.waypoints.size());
        double worst = 0;
        for (Object o : samples) {
            Map<String, Object> m = (Map<String, Object>) o;
            // the fixture uses the pedro frame, a field of the same size, and the red audience corner: inches = meters
            double px = num(m.get("x")) * IN_PER_M;
            double py = num(m.get("y")) * IN_PER_M;
            worst = Math.max(worst, distanceToPolyline(s, px, py));
        }
        assertTrue("worst sample distance " + worst + " in", worst <= SAMPLED_TOLERANCE_IN + SLACK_IN);
        Map<String, Object> first = (Map<String, Object>) samples.get(0);
        Map<String, Object> last = (Map<String, Object>) samples.get(samples.size() - 1);
        assertEquals(num(first.get("x")) * IN_PER_M, s.x(0), 1e-3);
        assertEquals(num(last.get("y")) * IN_PER_M, s.y(s.count() - 1), 1e-3);
    }

    @Test
    public void theRobotFollowsItWithoutStoppingAtItsWaypoints() throws Exception {
        KineticPath path = KineticPath.parse(sampledText(), "S Curve", null);
        KineticTrajectory t = KineticTrajectoryGenerator.generate(path, KineticProject.defaults());
        KineticPathSampler s = t.sampler();
        assertEquals(s.count(), t.size());
        for (int j = 1; j < s.waypointCount() - 1; j++) {
            int k = s.waypointSampleIndex(j);
            assertFalse("waypoint " + (j + 1) + " is a corner", s.cornerAt(k));
            assertTrue("the robot stops at waypoint " + (j + 1), t.state(k).velIn > 1);
        }
        assertTrue(t.totalTimeS() > 0);
        assertEquals(0, t.finalState().velIn, 1e-6);
    }

    /** Distance from (px, py) to the sampler's polyline. */
    private static double distanceToPolyline(KineticPathSampler s, double px, double py) {
        double best = Double.POSITIVE_INFINITY;
        for (int k = 1; k < s.count(); k++) {
            double ax = s.x(k - 1);
            double ay = s.y(k - 1);
            double dx = s.x(k) - ax;
            double dy = s.y(k) - ay;
            double l2 = dx * dx + dy * dy;
            double f = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
            best = Math.min(best, Math.hypot(ax + f * dx - px, ay + f * dy - py));
        }
        return best;
    }
}
