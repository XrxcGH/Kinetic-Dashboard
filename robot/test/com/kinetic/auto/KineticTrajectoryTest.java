package com.kinetic.auto;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class KineticTrajectoryTest {
    private static KineticTrajectory gen(String name) throws Exception {
        return KineticTrajectoryGenerator.generate(KineticModelTest.path(name), KineticModelTest.project());
    }

    private static double maxVel(KineticTrajectory t) {
        double m = 0;
        for (KineticTrajectory.State s : t.states()) m = Math.max(m, s.velIn);
        return m;
    }

    /** Profile invariants every trajectory must satisfy. */
    private static void checkInvariants(String name, KineticTrajectory t, double maxAcc, double maxDec) {
        List<KineticTrajectory.State> st = t.states();
        for (int k = 1; k < st.size(); k++) {
            KineticTrajectory.State a = st.get(k - 1);
            KineticTrajectory.State b = st.get(k);
            assertTrue(name + " time increases", b.timeS >= a.timeS);
            assertTrue(name + " distance increases", b.distIn > a.distIn - 1e-12);
            assertTrue(name + " v >= 0", b.velIn >= 0);
            double ds = b.distIn - a.distIn;
            if (ds > 1e-9) {
                double acc = (b.velIn * b.velIn - a.velIn * a.velIn) / (2 * ds);
                assertTrue(name + " acceleration " + acc + " at " + k, acc <= maxAcc + 1e-6);
                assertTrue(name + " deceleration " + acc + " at " + k, acc >= -maxDec - 1e-6);
            }
        }
        assertEquals(name, t.lengthIn(), st.get(st.size() - 1).distIn, 1e-9);
        assertEquals(name, t.totalTimeS(), st.get(st.size() - 1).timeS, 0);
    }

    @Test
    public void straightTrapezoid() throws Exception {
        KineticTrajectory t = gen("straight");
        assertEquals(72, t.lengthIn(), 1e-9);
        assertEquals(145, t.size());
        assertEquals(2.8, t.totalTimeS(), 1e-9); // 1 s up to 40 in/s, 0.8 s cruise, 1 s down
        assertEquals(40, maxVel(t), 1e-9);
        assertEquals(0, t.initialState().velIn, 0);
        assertEquals(0, t.finalState().velIn, 0);
        assertEquals(90, t.finalState().rotationDeg, 1e-9);
        assertEquals(96, t.finalState().x, 1e-9);
        checkInvariants("straight", t, 40, 40);
        for (KineticTrajectory.State s : t.states()) {
            assertEquals(0, s.headingDeg, 1e-9);
            assertEquals(0, s.curvature, 1e-9);
            assertTrue(Math.abs(s.angVelDeg) <= 270 + 1e-9);
        }
    }

    @Test
    public void samplingByTimeAndDistance() throws Exception {
        KineticTrajectory t = gen("s-curve");
        double[] v = new double[KineticTrajectory.STATE_SIZE];
        for (int k = 0; k < t.size(); k++) {
            KineticTrajectory.State s = t.state(k);
            assertEquals(s.timeS, t.timeAtDistance(s.distIn), 1e-6);
            t.sampleInto(s.timeS, v);
            assertEquals(s.x, v[KineticTrajectory.X], 1e-6);
            assertEquals(s.y, v[KineticTrajectory.Y], 1e-6);
        }
        KineticTrajectory.State a = t.sample(-5);
        assertEquals(20, a.x, 1e-12);
        KineticTrajectory.State b = t.sample(1e9);
        assertEquals(120, b.x, 1e-12);
        assertEquals(60, b.y, 1e-12);
        double prev = -1;
        for (double tm = 0; tm <= t.totalTimeS(); tm += 0.01) {
            double d = t.sample(tm).distIn;
            assertTrue(d >= prev - 1e-9);
            prev = d;
        }
        assertEquals(0, t.timeAtT(0), 1e-12);
        assertEquals(t.totalTimeS(), t.timeAtT(2), 1e-6);
        double[] poly = t.polyline(2);
        assertEquals(20, poly[0], 0);
        assertEquals(60, poly[poly.length - 1], 1e-12);
        assertEquals(2 * ((int) Math.ceil(t.lengthIn() / 2 - 1e-9) + 1), poly.length);
        checkInvariants("s-curve", t, 40, 40);
        // centripetal cap: v² · |kappa| <= 40
        for (KineticTrajectory.State s : t.states()) assertTrue(s.velIn * s.velIn * Math.abs(s.curvature) <= 40 + 1e-6);
    }

    @Test
    public void cuspInsideASegmentStops() throws Exception {
        // collinear controls past the other anchor: curvature 0, the travel heading flips by 180 inside the segment
        String json = "{\"version\":1,\"name\":\"cusp\",\"frame\":\"pedro\",\"waypoints\":["
                + "{\"anchor\":{\"x\":20,\"y\":20},\"prevControl\":null,\"nextControl\":{\"x\":100,\"y\":20}},"
                + "{\"anchor\":{\"x\":60,\"y\":20},\"prevControl\":{\"x\":-20,\"y\":20},\"nextControl\":null}]}";
        KineticPath p = KineticPath.parse(json, "cusp", new ArrayList<String>());
        KineticTrajectory t = KineticTrajectoryGenerator.generate(p, KineticModelTest.project());
        KineticPathSampler sp = t.sampler();
        int stops = 0;
        for (int k = 1; k < sp.count(); k++) {
            double jump = Math.abs(KineticAutoMath.shortestDeltaDeg(sp.headingAt(k - 1), sp.headingAt(k)));
            if (jump > 90) {
                assertTrue("stop at the flip " + k, sp.cornerAt(k));
                assertEquals(0, t.state(k).velIn, 0);
                stops++;
            }
        }
        assertEquals(2, stops);
        checkInvariants("cusp", t, 40, 40);
    }

    @Test
    public void cornerStops() throws Exception {
        KineticTrajectory t = gen("corner");
        KineticPathSampler sp = t.sampler();
        int k = sp.waypointSampleIndex(1);
        assertTrue(sp.cornerAt(k));
        assertEquals(0, t.state(k).velIn, 0);
        assertEquals(0, t.initialState().headingDeg, 1e-9);   // zero-derivative fallback (chord)
        assertEquals(90, t.finalState().headingDeg, 1e-9);
        assertEquals(80, t.lengthIn(), 1e-9);
        checkInvariants("corner", t, 40, 40);
        assertFalse(gen("s-curve").sampler().cornerAt(gen("s-curve").sampler().waypointSampleIndex(1)));
    }

    /** The same corner and times as app/tests/autobuilder/tankCorner.test.mjs. */
    @Test
    public void tankTurnsOnTheSpotAtACorner() throws Exception {
        KineticProject tank = KineticProject.parse("{\"version\":1,\"frame\":\"pedro\",\"holonomic\":false,"
                + "\"robot\":{\"drivetrain\":\"tank\",\"trackWidthIn\":14,\"maxWheelSpeedIn\":80},\"defaultConstraints\":"
                + "{\"maxVelIn\":40,\"maxAccIn\":40,\"maxAngVelDeg\":270,\"maxAngAccDeg\":540,\"unlimited\":false}}");
        String json = "{\"version\":1,\"name\":\"bent\",\"frame\":\"pedro\",\"waypoints\":["
                + "{\"anchor\":{\"x\":20,\"y\":60},\"prevControl\":null,\"nextControl\":null},"
                + "{\"anchor\":{\"x\":60,\"y\":60},\"prevControl\":null,\"nextControl\":null},"
                + "{\"anchor\":{\"x\":60,\"y\":90},\"prevControl\":null,\"nextControl\":null}]}";
        KineticTrajectory t = KineticTrajectoryGenerator.generate(
                KineticPath.parse(json, "bent", new ArrayList<String>()), tank);
        double turn = 2 * Math.sqrt(90.0 / 540);
        // 40 in and 30 in, each from rest to rest: 2 s and 2·sqrt(30 / 40) s
        assertEquals(2 + turn + 2 * Math.sqrt(0.75), t.totalTimeS(), 1e-6);
        int k = t.sampler().waypointSampleIndex(1);
        assertEquals(0, t.state(k - 1).rotationDeg, 1e-9);
        assertEquals(90, t.state(k).rotationDeg, 1e-9);
        assertEquals(turn, t.state(k).timeS - t.state(k - 1).timeS, 1e-9);
        KineticTrajectory.State half = t.sample(t.state(k).timeS - turn / 2);
        assertEquals(60, half.x, 1e-9);
        assertEquals(60, half.y, 1e-9);
        assertEquals(45, half.rotationDeg, 1e-6);
        // the follower's feedforward (a square root near 0 at the top of the turn makes it less exact)
        assertEquals(540 * turn / 2, half.angVelDeg, 1e-3);
    }

    private static KineticProject drive(String drivetrain) {
        return KineticProject.parse("{\"version\":1,\"frame\":\"pedro\",\"holonomic\":" + !drivetrain.equals("tank")
                + ",\"robot\":{\"drivetrain\":\"" + drivetrain + "\",\"trackWidthIn\":14,\"wheelbaseIn\":14,"
                + "\"maxWheelSpeedIn\":80},\"defaultConstraints\":"
                + "{\"maxVelIn\":40,\"maxAccIn\":40,\"maxAngVelDeg\":270,\"maxAngAccDeg\":540,\"unlimited\":false}}");
    }

    /** Waypoints of x, y, the control before (x, y), and the control after (x, y); a control at NaN is none. */
    private static KineticPath points(double[]... rows) {
        List<KineticPath.Waypoint> w = new ArrayList<KineticPath.Waypoint>();
        for (double[] r : rows) {
            w.add(new KineticPath.Waypoint(r[0], r[1], r.length < 3 || Double.isNaN(r[2]) ? null : new double[]{r[2], r[3]},
                    r.length < 5 ? null : new double[]{r[4], r[5]}, null, false));
        }
        return new KineticPath("P", null, "pedro", w, null, null, null, null, null, true, 0, 0, 0, 0, false, null);
    }

    /** The same paths and times as app/tests/autobuilder/shortPieces.test.mjs. */
    @Test
    public void aShortPieceBetweenTwoStopsIsDriven() {
        double turn = 2 * Math.sqrt(90.0 / 540);
        for (String drivetrain : new String[]{"mecanum", "swerve", "tank"}) {
            for (double d : new double[]{0.2, 0.5}) {
                double way = 2 * Math.sqrt(d / 40);
                KineticPath[] paths = {
                        points(new double[]{40, 40}, new double[]{70, 40}, new double[]{70, 40 + d}),
                        points(new double[]{40, 40}, new double[]{40, 40 + d}, new double[]{70, 40 + d}),
                        points(new double[]{40, 40}, new double[]{70, 40}, new double[]{70, 40 + d}, new double[]{40, 40 + d}),
                        points(new double[]{40, 40}, new double[]{40 + d, 40})};
                double leg = 2 * Math.sqrt(30.0 / 40);
                double[] times = {leg + way, leg + way, 2 * leg + way, way};
                int[] corners = {1, 1, 2, 0};
                for (int i = 0; i < paths.length; i++) {
                    String name = drivetrain + ", " + d + " in, path " + i;
                    KineticTrajectory t = KineticTrajectoryGenerator.generate(paths[i], drive(drivetrain));
                    double T = t.totalTimeS();
                    assertEquals(name, times[i] + (drivetrain.equals("tank") ? corners[i] * turn : 0), T, 1e-6);
                    KineticPath.Waypoint end = paths[i].waypoints.get(paths[i].waypoints.size() - 1);
                    KineticTrajectory.State last = t.sample(0);
                    for (double tm = 0.001; tm < T + 0.001; tm += 0.001) {
                        KineticTrajectory.State s = t.sample(tm);
                        double step = Math.hypot(s.x - last.x, s.y - last.y);
                        assertTrue(name + ": a jump of " + step + " at " + tm, step <= 0.041);
                        assertEquals(name + " at " + tm, step, (s.velIn + last.velIn) / 2 * (s.timeS - last.timeS), 1e-4);
                        last = s;
                    }
                    assertEquals(name, end.ax, last.x, 1e-9);
                    assertEquals(name, end.ay, last.y, 1e-9);
                    checkInvariants(name, t, 40, 40);
                }
            }
        }
    }

    /** The same paths and times as app/tests/autobuilder/shortPieces.test.mjs. */
    @Test
    public void aTankTurnsOnTheSpotWhereACurveTurnsBackBesideACorner() {
        double[] before = {70, 60, 72, 60.01, 70, 70};
        double[] after = {70, 60, 60, 60, 70.01, 58};
        double[] times = {5.440115327, 5.437516356};
        double[][] corner = {before, after};
        for (int i = 0; i < 2; i++) {
            KineticTrajectory t = KineticTrajectoryGenerator.generate(points(
                    new double[]{40, 60, Double.NaN, Double.NaN, 50, 60}, corner[i], new double[]{70, 90, 70, 80}),
                    drive("tank"));
            assertEquals("path " + i, times[i], t.totalTimeS(), 1e-6);
            int turns = 0;
            for (int k = 1; k < t.size(); k++) {
                KineticTrajectory.State a = t.state(k - 1);
                KineticTrajectory.State b = t.state(k);
                double deg = Math.abs(KineticAutoMath.shortestDeltaDeg(a.rotationDeg, b.rotationDeg));
                if (deg <= 45) continue;
                turns++;
                double turn = deg <= 135 ? 2 * Math.sqrt(deg / 540) : deg / 270 + 0.5;
                assertEquals("path " + i + ", a turn of " + deg, turn, b.timeS - a.timeS, 1e-9);
                assertEquals(0, a.velIn + b.velIn, 0);
            }
            assertEquals("path " + i, 2, turns);
        }
    }

    /** The same paths and times as app/tests/autobuilder/shortPieces.test.mjs. */
    @Test
    public void veryShortHandlesDoNotSlowAShortPieceAndATightArcStaysSlowed() {
        double k = 0.5522847498 * 0.25;
        double n = Double.NaN;
        List<KineticPath> paths = new ArrayList<KineticPath>();
        for (double h : new double[]{0.002, 0.07}) {
            paths.add(points(new double[]{40, 40, n, n, 40 + h, 40 + h}, new double[]{40.4, 40, 40.4 - h, 40 + h}));
        }
        paths.add(points(new double[]{40, 40}, new double[]{70, 40, n, n, 70, 40.1},
                new double[]{70, 40.3, 70.005, 40.295}));
        // a quarter circle of 0.25 in: the middle bends as much as the ends
        paths.add(points(new double[]{40, 40, n, n, 40 + k, 40}, new double[]{40.25, 40.25, 40.25, 40.25 - k}));
        double[] times = {0.200014266, 0.205421323, 1.905310008, 0.245719906};
        for (int i = 0; i < times.length; i++) {
            assertEquals("path " + i, times[i],
                    KineticTrajectoryGenerator.generate(paths.get(i), drive("mecanum")).totalTimeS(), 1e-6);
        }
    }

    @Test
    public void endVelocitiesAndMarkers() throws Exception {
        KineticTrajectory t = gen("end-velocity");
        assertEquals(20, t.initialState().velIn, 1e-9);
        assertEquals(15, t.finalState().velIn, 1e-9);
        KineticPath p = KineticModelTest.path("end-velocity");
        double t05 = t.timeAtT(p.eventMarkers.get(0).t);
        double t02 = t.timeAtT(p.eventMarkers.get(1).t);
        double t08 = t.timeAtT(p.eventMarkers.get(1).endT);
        assertTrue(t02 < t05 && t05 < t08 && t08 < t.totalTimeS());
        checkInvariants("end-velocity", t, 40, 40);
    }

    @Test
    public void constraintZonesFirstWinsAndSeparateDecel() throws Exception {
        KineticTrajectory t = gen("constraint-zones");
        for (KineticTrajectory.State s : t.states()) {
            if (s.t >= 0.4 && s.t <= 1.2) assertTrue("zone A at t " + s.t, s.velIn <= 12 + 1e-9);
            else if (s.t > 1.2 && s.t <= 1.6) assertTrue("zone B at t " + s.t, s.velIn <= 30 + 1e-9);
        }
        checkInvariants("constraint-zones", t, 40, 20);
        boolean sawDecel = false;
        for (KineticTrajectory.State s : t.states()) {
            if (s.accIn < -19.999) sawDecel = true;
        }
        assertTrue(sawDecel);
    }

    @Test
    public void unlimitedUsesPhysicalCaps() throws Exception {
        KineticProject p = KineticModelTest.project();
        KineticTrajectory t = gen("unlimited");
        double m = maxVel(t);
        assertTrue(m > 40);
        assertTrue(m <= p.physicalVelIn() + 1e-9);
    }

    @Test
    public void reversedTankFacesBackwards() throws Exception {
        KineticTrajectory t = gen("reversed-tank");
        assertFalse(t.holonomic());
        for (KineticTrajectory.State s : t.states()) {
            assertEquals(0, KineticAutoMath.shortestDeltaDeg(KineticAutoMath.wrapDeg(s.headingDeg + 180), s.rotationDeg),
                    1e-9);
            // angular velocity cap from curvature: |dθ/ds| · v <= 270 deg/s
            assertTrue(Math.abs(s.angVelDeg) <= 270 * 1.05);
        }
        double[] start = KineticModelTest.path("reversed-tank").startPose(KineticModelTest.project());
        assertEquals(t.initialState().rotationDeg, start[2], 1e-9);
    }

    @Test
    public void rotationTargetsTakeTheShortWay() throws Exception {
        KineticTrajectory t = gen("rotation-targets");
        KineticPathSampler sp = t.sampler();
        double t05 = t.timeAtDistance(sp.distanceAtT(0.5));
        double t15 = t.timeAtDistance(sp.distanceAtT(1.5));
        // the targets sit between two samples, and sampling interpolates linearly between samples
        assertEquals(90, t.sample(t05).rotationDeg, 0.5);
        assertEquals(-170, t.sample(t15).rotationDeg, 0.5);
        assertEquals(170, t.finalState().rotationDeg, 1e-9);
        List<KineticTrajectory.State> st = t.states();
        for (int k = 1; k < st.size(); k++) {
            double d = KineticAutoMath.shortestDeltaDeg(st.get(k - 1).rotationDeg, st.get(k).rotationDeg);
            assertTrue(Math.abs(d) < 5);
        }
        // the last stretch turns −170 -> 170 through 180 (−20 deg), not +340
        double before = t.sample(t15).rotationDeg;
        double after = t.finalState().rotationDeg;
        assertEquals(-20, KineticAutoMath.shortestDeltaDeg(before, after), 0.5);
        for (KineticTrajectory.State s : st) assertTrue(Math.abs(s.angVelDeg) <= 270 + 1e-6);
    }

    @Test
    public void pointTowardsAimsTheMechanism() throws Exception {
        KineticTrajectory t = gen("point-towards");
        KineticPathSampler sp = t.sampler();
        double dMin = sp.distanceAtT(0.5);
        double dMax = sp.distanceAtT(1.5);
        int inside = 0;
        for (KineticTrajectory.State s : t.states()) {
            if (s.distIn >= dMin && s.distIn <= dMax) {
                double aim = Math.atan2(70.674 - s.y, 70.674 - s.x) * 180 / Math.PI - 180;
                assertEquals(0, KineticAutoMath.shortestDeltaDeg(aim, s.rotationDeg), 1e-9);
                inside++;
            }
        }
        assertTrue(inside > 10);
        assertEquals(0, t.initialState().rotationDeg, 1e-9);
        assertEquals(0, t.finalState().rotationDeg, 1e-9);
    }

    @Test
    public void invalidPathsReportClearErrors() {
        List<KineticPath.Waypoint> w = new ArrayList<KineticPath.Waypoint>();
        w.add(new KineticPath.Waypoint(10, 10, null, null, null, false));
        w.add(new KineticPath.Waypoint(10.05, 10, null, null, null, false));
        KineticPath p = new KineticPath("tiny", null, "pedro", w, null, null, null, null, null, true, 0, 0, 0, 0, false,
                null);
        try {
            KineticTrajectoryGenerator.generate(p, KineticProject.defaults());
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("Path is too short to drive", e.getMessage());
        }
        String[] err = new String[1];
        assertEquals(null, KineticTrajectoryGenerator.tryGenerate(p, null, err));
        assertEquals("Path is too short to drive", err[0]);
        w.set(1, new KineticPath.Waypoint(Double.NaN, 10, null, null, null, false));
        try {
            new KineticPathSampler(new KineticPath("nan", null, "pedro", w, null, null, null, null, null, true, 0, 0, 0,
                    0, false, null));
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("Waypoint 2 has an invalid position", e.getMessage());
        }
        w.remove(1);
        err[0] = null;
        assertEquals(null, KineticTrajectoryGenerator.tryGenerate(new KineticPath("one", null, "pedro", w, null, null,
                null, null, null, true, 0, 0, 0, 0, false, null), null, err));
        assertEquals("A path needs at least two waypoints", err[0]);
    }

    /** Constraint messages, the same as TS trajectory.ts (app/tests/autobuilder/fixtures.test.mjs pins them too). */
    @Test
    public void constraintMessagesMatchTypeScript() throws Exception {
        KineticPath ok = KineticModelTest.path("straight");
        KineticConstraints bad = new KineticConstraints(40, 40, Double.NaN, 270, 0, Double.NaN, false);
        KineticPath global = new KineticPath("g", null, "pedro", ok.waypoints, null, null, null, null, bad, false, 0, 0,
                0, 0, false, null);
        String[] err = new String[1];
        assertEquals(null, KineticTrajectoryGenerator.tryGenerate(global, KineticModelTest.project(), err));
        assertEquals("Path constraints need positive limits", err[0]);
        java.util.List<KineticPath.ConstraintZone> zones = new java.util.ArrayList<KineticPath.ConstraintZone>();
        zones.add(new KineticPath.ConstraintZone("Slow", 0, 1,
                new KineticConstraints(-1, 40, Double.NaN, 270, 540, Double.NaN, false)));
        KineticPath zoned = new KineticPath("z", null, "pedro", ok.waypoints, null, null, zones, null, null, true, 0, 0,
                0, 0, false, null);
        assertEquals(null, KineticTrajectoryGenerator.tryGenerate(zoned, KineticModelTest.project(), err));
        assertEquals("Constraint “Slow” needs positive limits", err[0]);
    }

    @Test
    public void distanceAndTAreInverse() throws Exception {
        KineticPathSampler sp = new KineticPathSampler(KineticModelTest.path("s-curve"));
        for (double t = 0; t <= 2; t += 0.05) {
            assertEquals(t, sp.tAtDistance(sp.distanceAtT(t)), 1e-6);
        }
        assertEquals(0, sp.distanceAtT(-1), 0);
        assertEquals(sp.lengthIn(), sp.distanceAtT(5), 1e-9);
        assertEquals(sp.lengthIn(), sp.segmentStart(2), 0);
        // samples are at most RES_IN apart along the curve
        for (int k = 1; k < sp.count(); k++) {
            assertTrue(sp.distAt(k) - sp.distAt(k - 1) <= KineticAutoMath.RES_IN + 1e-9);
        }
    }
}
