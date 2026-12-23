// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Test;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Random;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's vision pose ("Field/Limelight": truth plus noise, not a PnP solve), and the simulated camera's outputs
 * With --sim-camera off and no odometry drift, every older topic keeps its values bit for bit. Not
 * picked up by robot/test/run-tests.ps1 (it does not compile the sim); compile it with the library, robot/sim/src, and
 * JUnit 4, then run org.junit.runner.JUnitCore com.kinetic.sim.VisionPoseTest (robot/sim/run-sim-tests.ps1 does).
 */
public class VisionPoseTest {
    private static final int N = 20000;

    /** {mean x error, mean y error, std x, std y, std h (rad), dropout fraction} for the truth (50, 50, 0), bearing 0. */
    private static double[] stats(double dist, int tags) {
        Random r = new Random(7);
        double[] out = new double[3];
        double sx = 0, sy = 0, sxx = 0, syy = 0, shh = 0;
        int n = 0, dropped = 0;
        for (int i = 0; i < N; i++) {
            if (!SimLimelight.visionPose(50, 50, 0, dist, 0, tags, r, out)) {
                dropped++;
                continue;
            }
            double ex = out[0] - 50, ey = out[1] - 50, eh = out[2];
            sx += ex;
            sy += ey;
            sxx += ex * ex;
            syy += ey * ey;
            shh += eh * eh;
            n++;
        }
        return new double[]{sx / n, sy / n, Math.sqrt(sxx / n), Math.sqrt(syy / n), Math.sqrt(shh / n),
                dropped / (double) N};
    }

    @Test
    public void noiseIsUnbiasedAndGrowsWithDistance() {
        double[] near = stats(60, 1);
        double[] far = stats(120, 1);
        assertEquals(0, near[0], 0.05);
        assertEquals(0, near[1], 0.05);
        // bearing 0: range error along x, bearing error along y
        assertEquals(SimLimelight.VISION_RANGE_SIGMA * 60, near[2], 0.05);
        assertEquals(Math.toRadians(SimLimelight.VISION_BEARING_SIGMA_DEG) * 60, near[3], 0.05);
        assertEquals(Math.toRadians(SimLimelight.VISION_HEADING_SIGMA_DEG + 0.6), near[4], 0.002);
        // the range error grows with the square of the distance, the bearing error in proportion
        assertEquals(4 * near[2], far[2], 0.15);
        assertEquals(2 * near[3], far[3], 0.1);
        assertTrue(far[4] > near[4]);
    }

    @Test
    public void moreTagsLessNoise() {
        double[] one = stats(80, 1);
        double[] four = stats(80, 4);
        assertEquals(one[2] / 2, four[2], 0.05);
        assertEquals(one[3] / 2, four[3], 0.05);
    }

    @Test
    public void framesDropMoreAtLongRange() {
        assertEquals(SimLimelight.VISION_DROPOUT, stats(40, 2)[5], 0.005);
        assertEquals(SimLimelight.VISION_DROPOUT + 0.08, stats(140, 2)[5], 0.01);
    }

    @Test
    public void errorFollowsTheLineOfSight() {
        // bearing 90 deg: the range error moves along y, the bearing error along x
        Random r = new Random(3);
        double[] out = new double[3];
        double sxx = 0, syy = 0;
        int n = 0;
        for (int i = 0; i < N; i++) {
            if (!SimLimelight.visionPose(0, 0, 0, 100, Math.PI / 2, 1, r, out)) continue;
            sxx += out[0] * out[0];
            syy += out[1] * out[1];
            n++;
        }
        assertEquals(SimLimelight.VISION_RANGE_SIGMA * 100 / 60 * 100, Math.sqrt(syy / n), 0.06);
        assertEquals(Math.toRadians(SimLimelight.VISION_BEARING_SIGMA_DEG) * 100, Math.sqrt(sxx / n), 0.06);
    }

    @Test
    public void drawsFourValuesPerCallFromItsOwnGenerator() {
        // a dropped frame draws as many values as a kept one, so the sequence never depends on what was published
        Random a = new Random(11);
        Random b = new Random(11);
        double[] out = new double[3];
        for (int i = 0; i < 500; i++) {
            SimLimelight.visionPose(10, 20, 1, 30 + i % 120, 0.3, 1 + i % 4, a, out);
            b.nextDouble();
            b.nextGaussian();
            b.nextGaussian();
            b.nextGaussian();
            assertEquals(b.nextLong(), a.nextLong());
        }
    }

    @Test
    public void publishesFieldLimelightInTheFtcFrame() {
        KineticSim sim = new KineticSim();
        long rndFirst = new Random(KineticSim.SIM_SEED).nextLong();
        assertEquals("the existing generator keeps its seed", rndFirst, sim.rnd.nextLong());
        sim.setUpRoleTopics();
        sim.poseX = 100;
        sim.poseY = 40;
        sim.heading = 0;
        // average many frames: the mean converges on the truth in the FTC frame
        double sx = 0, sy = 0, sh = 0;
        int n = 0;
        for (int i = 0; i < 4000; i++) {
            sim.vision.sendVisionPose(50, 0, 4);
            sim.vision.limelight.send();
            Topic t = KineticCore.get().topics().get("Field/Limelight");
            if (t == null) continue; // the first frames dropped out
            double[] v = (double[]) t.value();
            assertEquals(3, v.length);
            sx += v[0];
            sy += v[1];
            sh += v[2];
            n++;
        }
        // Pedro (100, 40) -> FTC (S/2 - 40, 100 - S/2); Pedro heading 0 -> FTC 90 deg
        assertEquals(KineticSim.FIELD / 2 - 40, sx / n, 0.1);
        assertEquals(100 - KineticSim.FIELD / 2, sy / n, 0.1);
        assertEquals(Math.PI / 2, sh / n, 0.01);
        Topic t = KineticCore.get().topics().get("Field/Limelight");
        assertNotNull(t);
        assertTrue(n > 3900);
        assertEquals("pose", t.kind());
        assertFalse(t.writable());
        Map<String, Object> meta = t.meta();
        assertEquals("ftc", meta.get("frame"));
        assertEquals("visionPose", meta.get("role"));
        assertEquals("Limelight", meta.get("group"));
    }

    // ------------------------------------------------------------------------ the simulated camera's outputs

    /**
     * The topics {@link SimCamera} adds. With its flag off and no drift, every other topic must keep its values bit for
     * bit (its draws come from a third generator).
     */
    private static final Set<String> NEW_TOPICS = new HashSet<String>(Arrays.asList("Limelight/stdDevs",
            "Limelight/captureAgeMs", "Limelight/pipeline", "Limelight/imageW", "Limelight/imageH",
            "Field/Limelight MT1", "Field/Truth", SimOdometry.DRIFT));

    private static boolean isNewTopic(String name) {
        return name.startsWith("Limelight/det/") || NEW_TOPICS.contains(name);
    }

    private static final int TICKS = 400;

    /** A demo robot, as KineticSim.run maps and registers it before the server starts; optionally with the camera. */
    private static KineticSim demo(boolean camera, boolean gate) {
        return demo(camera, gate, false);
    }

    /** The same, optionally with the pose estimator, which KineticSim.run sets up after the camera. */
    private static KineticSim demo(boolean camera, boolean gate, boolean fusion) {
        KineticSim s = new KineticSim();
        s.applySeed(SimOptions.defaultSeed(SimOptions.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.setUpRoleTopics();
        if (camera) {
            s.vision.simCameraGate = gate;
            s.vision.setUpSimCamera();
        }
        if (fusion) s.odometry.setUpFusion();
        return s;
    }

    /**
     * A fixed path over the field: the camera (which looks backward) swings 40 degrees either side of the alliance's tag
     * cell (RED, then BLUE from loop {@link #TICKS} / 2), so the target comes into view and leaves it many times.
     */
    private static void place(KineticSim s, int k) {
        double x = 30 + 80 * (0.5 + 0.5 * Math.sin(k * 0.031)), y = 15 + 110 * (0.5 + 0.5 * Math.sin(k * 0.017 + 1));
        boolean blue = k >= TICKS / 2;
        double tagX = blue ? KineticSim.BLUE_TAG_X : KineticSim.RED_TAG_X;
        double tagY = blue ? KineticSim.BLUE_TAG_Y : KineticSim.RED_TAG_Y;
        s.poseX = x;
        s.poseY = y;
        s.heading = SimMath.wrap(Math.atan2(tagY - y, tagX - x) + Math.PI + 0.7 * Math.sin(k * 0.09));
    }

    /** Makes the sim's wall clock read tick * DT, so the battery trend (which reads it) repeats from run to run. */
    private static void pinClock(KineticSim s, int tick) throws Exception {
        Field f = KineticSim.class.getDeclaredField("startMs");
        f.setAccessible(true);
        f.setLong(s, System.currentTimeMillis() - Math.round(tick * KineticSim.DT_MS));
    }

    private static void setAlliance(TopicStore store, String alliance) {
        SimRoute.alliance(); // registers the chooser when missing
        store.setValue(store.get("Auto/Alliance"), alliance, KineticCore.now());
    }

    private static Object copy(Object v) {
        if (v instanceof double[]) return ((double[]) v).clone();
        if (v instanceof Object[]) return ((Object[]) v).clone();
        return v;
    }

    /**
     * One run of the fixed path ({@link #TICKS} loops, RED then BLUE): for each loop, every topic's value (arrays
     * copied) and how many times it was written in that loop.
     */
    private static List<Map<String, Object[]>> run(KineticSim s) throws Exception {
        TopicStore store = KineticCore.get().topics();
        setAlliance(store, "RED");
        Map<String, Long> writes = new LinkedHashMap<String, Long>();
        for (Topic t : store.all()) writes.put(t.name, t.writeCount());
        List<Map<String, Object[]>> out = new ArrayList<Map<String, Object[]>>();
        for (int k = 0; k < TICKS; k++) {
            if (k == TICKS / 2) setAlliance(store, "BLUE");
            place(s, k);
            pinClock(s, k);
            s.step(k);
            Map<String, Object[]> snap = new LinkedHashMap<String, Object[]>();
            for (Topic t : store.all()) {
                long w = t.writeCount();
                Long before = writes.put(t.name, w);
                snap.put(t.name, new Object[]{copy(t.value()), w - (before == null ? 0 : before)});
            }
            out.add(snap);
        }
        return out;
    }

    private static long writes(Map<String, Object[]> snap, String name) {
        Object[] e = snap.get(name);
        return e == null ? 0 : (Long) e[1];
    }

    @Test
    public void theCameraHasItsOwnGeneratorSeededFromSeed() {
        KineticSim a = new KineticSim(), b = new KineticSim();
        assertEquals(new Random(KineticSim.simCameraSeed(KineticSim.SIM_SEED)).nextLong(), a.simCameraRnd.nextLong());
        b.applySeed(7);
        assertEquals(new Random(KineticSim.simCameraSeed(7)).nextLong(), b.simCameraRnd.nextLong());
        assertEquals(new Random(7).nextLong(), b.rnd.nextLong());
        assertEquals(new Random(KineticSim.visionSeed(7)).nextLong(), b.visionRnd.nextLong());
        for (long seed : new long[]{KineticSim.SIM_SEED, 1, 7}) {
            long cam = KineticSim.simCameraSeed(seed);
            assertTrue(cam != seed && cam != KineticSim.visionSeed(seed) && cam != KineticSim.diagSeed(seed));
        }
        assertNull("nothing new until the camera is set up", a.vision.simCamera);
    }

    @Test
    public void theCameraWithItsFlagOffAndNoDriftKeepsEveryOlderTopicBitIdentical() throws Exception {
        run(demo(false, false)); // warm-up: both recorded runs start from the same topic values
        KineticSim plain = demo(false, false);
        List<Map<String, Object[]>> before = run(plain);
        KineticSim cam = demo(true, false);
        assertEquals(0, SimOdometry.drift(), 0);
        List<Map<String, Object[]>> after = run(cam);

        int compared = 0, valid = 0;
        Set<String> names = new HashSet<String>();
        for (int k = 0; k < TICKS; k++) {
            Map<String, Object[]> b = before.get(k), a = after.get(k);
            for (Map.Entry<String, Object[]> e : b.entrySet()) {
                String name = e.getKey();
                if (isNewTopic(name)) continue;
                Object[] was = e.getValue(), now = a.get(name);
                assertNotNull("tick " + k + ": " + name + " is missing", now);
                assertTrue("tick " + k + ": " + name + " changed from " + Arrays.deepToString(new Object[]{was[0]})
                        + " to " + Arrays.deepToString(new Object[]{now[0]}), Objects.deepEquals(was[0], now[0]));
                assertEquals("tick " + k + ": writes of " + name, was[1], now[1]);
                if ((Long) was[1] > 0) names.add(name);
                compared++;
            }
            if (Boolean.TRUE.equals(b.get("Limelight/valid")[0])) valid++;
        }
        // the path saw the target and lost it, and the older vision and odometry topics were written along the way
        assertTrue("valid loops: " + valid, valid > 20 && valid < TICKS - 20);
        for (String n : new String[]{"Field/Limelight", "Field/Robot", "Limelight/tx", "Limelight/tags",
                "Limelight/tagCount", "Limelight/ageMs", "Robot/Velocity", "Drive/HeadingDeg", "Robot/Battery"}) {
            assertTrue(n + " was written", names.contains(n));
        }
        assertTrue(compared > TICKS * 40);
        // the older generators drew exactly the same sequence
        assertEquals(plain.rnd.nextLong(), cam.rnd.nextLong());
        assertEquals(plain.visionRnd.nextLong(), cam.visionRnd.nextLong());
        // and the camera did publish
        Map<String, Object[]> last = after.get(TICKS - 1);
        for (String n : new String[]{"Limelight/det/id", "Limelight/stdDevs", "Limelight/captureAgeMs",
                "Limelight/pipeline", "Limelight/imageW", "Limelight/imageH", "Field/Limelight MT1", "Field/Truth"}) {
            assertNotNull(n, last.get(n));
        }
    }

    // ------------------------------------------------------------------------ the pose estimator

    /** The topics {@link SimFusion} adds (its estimator's own): with no drift, every other topic keeps its values. */
    private static boolean isFusedTopic(String name) {
        return name.equals("Field/" + SimFusion.NAME) || name.startsWith(SimFusion.NAME + "/");
    }

    @Test
    public void theDefaultRunWithTheEstimatorKeepsEveryOlderTopicBitIdentical() throws Exception {
        // the default run: KineticSim.run always sets up the camera (its flag off) and now the estimator after it
        run(demo(true, false)); // warm-up: both recorded runs start from the same topic values
        KineticSim cam = demo(true, false);
        List<Map<String, Object[]>> before = run(cam);
        KineticSim fused = demo(true, false, true);
        assertEquals(0, SimOdometry.drift(), 0);
        List<Map<String, Object[]>> after = run(fused);

        int compared = 0, decided = 0;
        Set<String> names = new HashSet<String>();
        for (int k = 0; k < TICKS; k++) {
            Map<String, Object[]> b = before.get(k), a = after.get(k);
            for (Map.Entry<String, Object[]> e : b.entrySet()) {
                String name = e.getKey();
                if (isFusedTopic(name)) continue;
                Object[] was = e.getValue(), now = a.get(name);
                assertNotNull("tick " + k + ": " + name + " is missing", now);
                assertTrue("tick " + k + ": " + name + " changed from " + Arrays.deepToString(new Object[]{was[0]})
                        + " to " + Arrays.deepToString(new Object[]{now[0]}), Objects.deepEquals(was[0], now[0]));
                assertEquals("tick " + k + ": writes of " + name, was[1], now[1]);
                if ((Long) was[1] > 0) names.add(name);
                compared++;
            }
            // only the estimator's topics are new
            for (String name : a.keySet()) {
                assertTrue("tick " + k + ": new topic " + name, b.containsKey(name) || isFusedTopic(name));
            }
            if (writes(a, "Fused/decision") > 0) decided++;
        }
        for (String n : new String[]{"Field/Limelight", "Field/Robot", "Field/Truth", "Limelight/det/id",
                "Limelight/stdDevs", "Field/Limelight MT1", "Robot/Velocity"}) {
            assertTrue(n + " was written", names.contains(n));
        }
        assertTrue(compared > TICKS * 40);
        assertTrue("decisions on " + decided + " loops", decided > 0);
        // the generators drew exactly the same sequences
        assertEquals(cam.rnd.nextLong(), fused.rnd.nextLong());
        assertEquals(cam.visionRnd.nextLong(), fused.visionRnd.nextLong());
        assertEquals(cam.simCameraRnd.nextLong(), fused.simCameraRnd.nextLong());
        // and the estimator published, with no drift close to the odometry
        Map<String, Object[]> last = after.get(TICKS - 1);
        for (String n : new String[]{"Field/Fused", "Fused/decision", "Fused/correction", "Fused/counts"}) {
            assertNotNull(n, last.get(n));
        }
        double[] robot = (double[]) last.get("Field/Robot")[0], fusedPose = (double[]) last.get("Field/Fused")[0];
        assertTrue(Math.hypot(robot[0] - fusedPose[0], robot[1] - fusedPose[1]) < 6);
        assertFalse(fused.odometry.fusion.applied());
    }

    @Test
    public void withItsFlagOffTheCameraPublishesOnlyWhileTheLimelightHasATarget() throws Exception {
        KineticSim s = demo(true, false);
        int validLoops = 0;
        for (Map<String, Object[]> snap : run(s)) {
            assertEquals(640.0, snap.get("Limelight/imageW")[0]);
            assertEquals(480.0, snap.get("Limelight/imageH")[0]);
            assertEquals(0.0, snap.get("Limelight/pipeline")[0]);
            if (!Boolean.TRUE.equals(snap.get("Limelight/valid")[0])) {
                for (String n : new String[]{"Limelight/det/id", "Limelight/det/x", "Limelight/stdDevs",
                        "Limelight/captureAgeMs", "Field/Limelight MT1"}) {
                    assertEquals(n + " without a target", 0, writes(snap, n));
                }
                continue;
            }
            validLoops++;
            assertEquals(1, writes(snap, "Limelight/det/x")); // noisy: a new value every frame
            // the detections are the tags the Limelight block reports, in its order
            String[] tags = (String[]) snap.get("Limelight/tags")[0];
            double[] ids = (double[]) snap.get("Limelight/det/id")[0];
            assertEquals(tags.length, ids.length);
            for (int i = 0; i < ids.length; i++) assertEquals(Double.parseDouble(tags[i]), ids[i], 0);
            double[] sd = (double[]) snap.get("Limelight/stdDevs")[0];
            assertEquals(3, sd.length);
            for (double v : sd) assertTrue(v > 0);
            double age = (Double) snap.get("Limelight/captureAgeMs")[0];
            assertTrue(age >= s.vision.simCamera.exposureMs / 2 && age < 60);
        }
        assertTrue("valid loops: " + validLoops, validLoops > 20 && validLoops < TICKS - 20);

        TopicStore store = KineticCore.get().topics();
        Topic mt1 = store.get("Field/Limelight MT1");
        assertEquals("pose", mt1.kind());
        assertEquals("visionPoseAlt", mt1.meta().get("role"));
        assertEquals("ftc", mt1.meta().get("frame"));
        assertEquals("Limelight", mt1.meta().get("group"));
        assertEquals("visionStdDevs", store.get("Limelight/stdDevs").meta().get("role"));
        assertEquals("visionCaptureAge", store.get("Limelight/captureAgeMs").meta().get("role"));
        assertEquals("ms", store.get("Limelight/captureAgeMs").meta().get("units"));
        assertEquals("pipelineIndex", store.get("Limelight/pipeline").meta().get("role"));
        assertEquals("px", store.get("Limelight/imageW").meta().get("units"));
        assertEquals("Limelight/detections", store.get("Limelight/det/id").meta().get("group"));
        assertEquals("ftc", store.get("Limelight/det/rx").meta().get("frame"));
        Topic truth = store.get("Field/Truth");
        assertEquals("pose", truth.kind());
        assertNull("Field/Truth has no role", truth.meta().get("role"));
        double[] t = (double[]) truth.value();
        assertEquals(s.poseX, t[0], 0);
        assertEquals(s.poseY, t[1], 0);
        assertEquals(s.heading, t[2], 0);
        Topic drift = store.get(SimOdometry.DRIFT);
        assertTrue(drift.writable());
        assertEquals("in/min", drift.meta().get("units"));
    }

    @Test
    public void withItsFlagOnTheCamerasVisibilityDecides() throws Exception {
        KineticSim s = demo(true, true);
        TopicStore store = KineticCore.get().topics();
        setAlliance(store, "RED");
        int seen = 0, unseen = 0;
        for (int k = 0; k < TICKS; k++) {
            if (k == TICKS / 2) setAlliance(store, "BLUE");
            place(s, k);
            pinClock(s, k);
            s.step(k);
            boolean valid = (Boolean) store.get("Limelight/valid").value();
            assertEquals("tick " + k, s.vision.simVisibleCount > 0, valid);
            String[] tags = (String[]) store.get("Limelight/tags").value();
            if (!valid) {
                assertEquals(0, tags.length);
                unseen++;
                continue;
            }
            seen++;
            double[] ids = (double[]) store.get("Limelight/det/id").value();
            assertEquals(s.vision.simVisibleCount, tags.length);
            assertEquals(s.vision.simVisibleCount, ids.length);
            for (int i = 0; i < tags.length; i++) {
                int id = s.vision.simObs[s.vision.simVisible[i]].id;
                assertEquals(String.valueOf(id), tags[i]);
                assertEquals(id, ids[i], 0);
            }
            assertEquals((double) tags.length, store.get("Limelight/tagCount").value());
        }
        assertTrue("seen " + seen + ", unseen " + unseen, seen > 20 && unseen > 20);
    }

    @Test
    public void megaTag1IsNoisierThanTheMainPose() {
        Random a = new Random(21), b = new Random(21);
        double[] out = new double[3];
        double mt2x = 0, mt2h = 0, mt1x = 0, mt1h = 0;
        int n2 = 0, n1 = 0;
        for (int i = 0; i < N; i++) {
            if (SimLimelight.visionPose(50, 50, 0, 80, 0, 2, a, out)) {
                mt2x += (out[0] - 50) * (out[0] - 50);
                mt2h += out[2] * out[2];
                n2++;
            }
            if (SimLimelight.megaTag1Pose(50, 50, 0, 80, 0, 2, b, out)) {
                mt1x += (out[0] - 50) * (out[0] - 50);
                mt1h += out[2] * out[2];
                n1++;
            }
        }
        double sx2 = Math.sqrt(mt2x / n2), sx1 = Math.sqrt(mt1x / n1);
        double sh2 = Math.sqrt(mt2h / n2), sh1 = Math.sqrt(mt1h / n1);
        assertEquals(SimLimelight.MT1_NOISE_SCALE * sx2, sx1, 0.05 * sx1);
        double want = Math.hypot(SimLimelight.MT1_NOISE_SCALE * sh2,
                Math.toRadians(SimLimelight.MT1_HEADING_SIGMA_DEG));
        assertEquals(want, sh1, 0.05 * want);
        assertTrue(sh1 > 2 * sh2);
        // 5 draws per call, a dropped frame included
        Random c = new Random(4), d = new Random(4);
        for (int i = 0; i < 300; i++) {
            SimLimelight.megaTag1Pose(1, 2, 0.5, 20 + i % 130, 0.2, 1 + i % 4, c, out);
            d.nextDouble();
            for (int k = 0; k < 4; k++) d.nextGaussian();
            assertEquals(d.nextLong(), c.nextLong());
        }
    }

    @Test
    public void stdDevsFollowTheErrorModelInTheFtcFrame() {
        double[] sd = new double[3];
        // bearing 0 (along Pedro +x = FTC +y): the range error lands on FTC y, the bearing error on FTC x
        SimLimelight.visionStdDevs(60, 0, 1, sd);
        assertEquals(SimLimelight.VISION_RANGE_SIGMA * 60, sd[1], 1e-12);
        assertEquals(Math.toRadians(SimLimelight.VISION_BEARING_SIGMA_DEG) * 60, sd[0], 1e-12);
        assertEquals(Math.toRadians(SimLimelight.VISION_HEADING_SIGMA_DEG + 0.6), sd[2], 1e-12);
        // four tags halve every std dev; at 90 degrees the two errors swap axes
        double[] four = new double[3], turned = new double[3];
        SimLimelight.visionStdDevs(60, 0, 4, four);
        for (int i = 0; i < 3; i++) assertEquals(sd[i] / 2, four[i], 1e-12);
        SimLimelight.visionStdDevs(60, Math.PI / 2, 1, turned);
        assertEquals(sd[0], turned[1], 1e-9);
        assertEquals(sd[1], turned[0], 1e-9);
        // they match the spread of the published pose (Pedro x error at bearing 0 = FTC y)
        assertEquals(stats(60, 1)[2], sd[1], 0.05);
    }

    @Test
    public void odometryDriftMovesOnlyThePublishedPosition() throws Exception {
        KineticSim s = demo(true, false);
        TopicStore store = KineticCore.get().topics();
        Topic drift = store.get(SimOdometry.DRIFT);
        try {
            store.setValue(drift, 60.0, KineticCore.now());
            for (int k = 0; k < 1500; k++) {
                pinClock(s, k);
                s.step(k);
            }
            double[] robot = (double[]) store.get("Field/Robot").value();
            double[] truth = (double[]) store.get("Field/Truth").value();
            assertEquals(s.poseX, truth[0], 0);
            assertEquals(s.poseY, truth[1], 0);
            assertEquals(s.odometry.driftX, robot[0] - truth[0], 1e-9);
            assertEquals(s.odometry.driftY, robot[1] - truth[1], 1e-9);
            double off = Math.hypot(robot[0] - truth[0], robot[1] - truth[1]);
            assertTrue("drift " + off, off > 1 && off <= 30 + 1e-9); // 60 in/min for 30 s: at most 30 in
            assertEquals("the heading does not drift", truth[2], robot[2], 0);
            store.setValue(drift, 0.0, KineticCore.now());
            pinClock(s, 1500);
            s.step(1500);
            robot = (double[]) store.get("Field/Robot").value();
            truth = (double[]) store.get("Field/Truth").value();
            assertEquals("0 clears the drift", truth[0], robot[0], 0);
            assertEquals(truth[1], robot[1], 0);
        } finally {
            store.setValue(drift, 0.0, KineticCore.now());
        }
        // one draw per loop whatever the setting
        KineticSim a = new KineticSim();
        Random r = new Random(KineticSim.simCameraSeed(KineticSim.SIM_SEED));
        a.odometry.stepDrift(0);
        a.odometry.stepDrift(12);
        r.nextGaussian();
        r.nextGaussian();
        assertEquals(r.nextLong(), a.simCameraRnd.nextLong());
    }
}
