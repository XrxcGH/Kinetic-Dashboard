// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.DemoConstants.Vision;

import org.junit.Test;

import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;
import java.util.Random;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulated camera ({@link SimCamera}): presets, the frame-rate guard, the pinhole projection,
 * the visibility test (frustum, incidence below 65 degrees, every corner in the image, range, and area), noisy
 * measurements, and the demo robot's tags; and tag layouts in the sim and the tag outlines the fake stream
 * draws. Run by robot/sim/run-sim-tests.ps1 (or .sh).
 */
public class SimCameraTest {
    private static final double EPS = 1e-9;

    /** A Limelight 3A estimate at (0, 0, 10) looking along +x, level and upright. */
    private static SimCamera level() {
        SimCamera c = SimCamera.limelight3A();
        c.setPose(0, 0, 10, 0, 0, false);
        return c;
    }

    /** A 6 in tag at (x, y, z) facing back toward -x (toward the camera at the origin). */
    private static SimCamera.Tag facingBack(double x, double y, double z) {
        return new SimCamera.Tag(1, x, y, z, -1, 0, 0, 6);
    }

    @Test
    public void presetsAreLabeledEstimates() {
        SimCamera ll = SimCamera.limelight3A();
        assertEquals("Limelight 3A (estimate)", ll.label);
        assertEquals(640, ll.widthPx);
        assertEquals(480, ll.heightPx);
        assertEquals(54.5, ll.hfovDeg(), 1e-9);
        assertEquals(42, ll.vfovDeg(), 1e-9);
        assertEquals(320, ll.cx, 0);
        assertEquals(240, ll.cy, 0);
        SimCamera cam = SimCamera.webcam640();
        assertEquals("Webcam 640x480 (estimate)", cam.label);
        assertEquals(640, cam.widthPx);
        assertEquals(480, cam.heightPx);
        assertTrue(cam.latencyMeanMs > ll.latencyMeanMs);
        assertNotNull(SimCamera.preset(SimCamera.LIMELIGHT_3A));
        assertEquals(SimCamera.WEBCAM_640, SimCamera.preset(SimCamera.WEBCAM_640).label);
        assertNull(SimCamera.preset("Limelight"));
        assertTrue(ll.toString().startsWith("Limelight 3A (estimate): 640 x 480 px"));
    }

    @Test
    public void intrinsicsAndFovAgree() {
        SimCamera a = SimCamera.fromFov("a", 800, 600, 70, 55, 0, 0, 30, 0, 0, 0, 100, 0);
        SimCamera b = new SimCamera("b", 800, 600, a.fx, a.fy, 400, 300, 0, 0, 30, 0, 0, 0, 100, 0);
        assertEquals(70, b.hfovDeg(), 1e-9);
        assertEquals(55, b.vfovDeg(), 1e-9);
        // a focal length that is not positive reads as a 60 degree field of view
        SimCamera c = new SimCamera("c", 640, 480, 0, -1, 320, 240, 0, 0, 30, 0, 0, 0, 100, 0);
        assertEquals(60, c.hfovDeg(), 1e-9);
        assertEquals(60, c.vfovDeg(), 1e-9);
    }

    @Test
    public void fpsIsGuardedAgainstZero() {
        for (double fps : new double[]{0, -5, Double.NaN, 0.2, Double.POSITIVE_INFINITY}) {
            SimCamera c = SimCamera.fromFov("x", 640, 480, 60, 45, 0, 0, fps, 0, 0, 0, 100, 0);
            assertEquals("fps " + fps, SimCamera.MIN_FPS, c.fps, 0);
            assertEquals(1 / SimCamera.MIN_FPS, c.framePeriodSec(), 0);
        }
        assertEquals(30, SimCamera.webcam640().fps, 0);
    }

    /** Frames over {@code seconds} of a 50 Hz loop. */
    private static int frames(SimCamera c, double seconds) {
        int n = 0;
        double t = 0;
        for (int i = 0; i < Math.round(seconds / KineticSim.DT); i++) {
            t += KineticSim.DT;
            if (c.newFrame(t)) n++;
        }
        return n;
    }

    @Test
    public void framesArriveAtTheCameraRate() {
        assertEquals(500, frames(SimCamera.limelight3A(), 10)); // 50 fps: every loop
        int webcam = frames(SimCamera.webcam640(), 10);
        assertTrue("30 fps: " + webcam, webcam >= 295 && webcam <= 305);
        int slow = frames(SimCamera.fromFov("x", 640, 480, 60, 45, 0, 0, 0, 0, 0, 0, 100, 0), 10);
        assertTrue("1 fps: " + slow, slow >= 9 && slow <= 11);
        // a loop slower than the camera gets a frame every call, without a burst after a pause
        SimCamera c = SimCamera.limelight3A();
        assertTrue(c.newFrame(1));
        assertTrue(c.newFrame(5));
        assertFalse(c.newFrame(5.001));
        assertTrue(c.newFrame(5.02));
        // a clock that jumps back starts over instead of stalling until it catches up
        assertTrue(c.newFrame(0.5));
        assertFalse(c.newFrame(0.501));
        assertTrue(c.newFrame(0.52));
    }

    @Test
    public void projectsLikeAPinhole() {
        SimCamera c = level();
        SimCamera.Obs o = new SimCamera.Obs();
        assertTrue(c.observe(facingBack(48, 0, 10), o));
        assertEquals(48, o.range, EPS);
        assertEquals(0, o.x, EPS);
        assertEquals(48, o.y, EPS);
        assertEquals(0, o.z, EPS);
        assertEquals(0, o.txDeg, EPS);
        assertEquals(0, o.incidenceDeg, 1e-6);
        assertEquals(0, o.yawDeg, EPS);
        assertEquals(0, o.pitchDeg, EPS);
        assertEquals(0, o.rollDeg, EPS);
        // corners: top-left, top-right, bottom-right, bottom-left, symmetric about the image center
        double half = c.fx * 3 / 48;
        assertEquals(320 - half, o.corners[0], 1e-6);
        assertEquals(240 - half * c.fy / c.fx, o.corners[1], 1e-6);
        assertEquals(320 + half, o.corners[2], 1e-6);
        assertEquals(320 + half, o.corners[4], 1e-6);
        assertEquals(240 + half * c.fy / c.fx, o.corners[5], 1e-6);
        assertEquals(320 - half, o.corners[6], 1e-6);
        assertEquals(4 * half * half * c.fy / c.fx, o.areaPx, 1e-6);
        assertEquals(Math.min(100, 1.2 * Math.sqrt(o.areaPx)), o.margin, EPS);

        // right of the camera (field -y when looking along +x): tx positive, u right of center
        assertTrue(c.observe(facingBack(48, -10, 10), o));
        assertEquals(10, o.x, EPS);
        assertEquals(Math.toDegrees(Math.atan2(10, 48)), o.txDeg, EPS);
        assertTrue(o.corners[0] > 320);
        // above: ty positive, v above center
        assertTrue(c.observe(facingBack(48, 0, 20), o));
        assertEquals(10, o.z, EPS);
        assertEquals(Math.toDegrees(Math.atan2(10, 48)), o.tyDeg, EPS);
        assertTrue(o.corners[5] < 240);
    }

    @Test
    public void aPitchedCameraCentersATagAtItsPitch() {
        SimCamera c = SimCamera.limelight3A();
        double pitch = Math.toRadians(20);
        c.setPose(0, 0, 0, 0, pitch, false);
        SimCamera.Obs o = new SimCamera.Obs();
        c.observe(new SimCamera.Tag(1, 60 * Math.cos(pitch), 0, 60 * Math.sin(pitch), -1, 0, 0, 4), o);
        assertEquals(0, o.tyDeg, 1e-9);
        assertEquals(0, o.txDeg, 1e-9);
        assertEquals(60, o.y, 1e-9);
    }

    @Test
    public void anUpsideDownCameraReportsInItsRolledFrame() {
        SimCamera c = SimCamera.limelight3A();
        c.setPose(0, 0, 10, 0, 0, true);
        SimCamera.Obs o = new SimCamera.Obs();
        assertTrue(c.observe(facingBack(48, -10, 15), o));
        assertEquals(-10, o.x, EPS);
        assertEquals(-5, o.z, EPS);
        assertTrue(o.txDeg < 0);
        assertTrue(o.tyDeg < 0);
        assertEquals(180, Math.abs(o.rollDeg), 1e-9);
        assertTrue(o.corners[0] < 320);
    }

    @Test
    public void tagsBehindTheCameraAreNotSeen() {
        SimCamera.Obs o = new SimCamera.Obs();
        assertFalse(level().observe(new SimCamera.Tag(1, -48, 0, 10, 1, 0, 0, 6), o));
        assertFalse(o.inFront);
        assertFalse(o.inImage);
        assertEquals(0, o.areaPx, 0);
        assertTrue(Double.isNaN(o.corners[0]));
    }

    @Test
    public void tagsSeenPast65DegreesOrFromBehindAreNotDecoded() {
        SimCamera c = level();
        SimCamera.Obs o = new SimCamera.Obs();
        for (double turn : new double[]{0, 30, 60, 64}) {
            double a = Math.toRadians(turn);
            assertTrue("turned " + turn, c.observe(new SimCamera.Tag(1, 48, 0, 10, -Math.cos(a), Math.sin(a), 0, 6), o));
            assertEquals(turn, o.incidenceDeg, 1e-6);
            assertEquals(turn, Math.abs(o.yawDeg), 1e-6);
        }
        for (double turn : new double[]{66, 80, 120, 180}) {
            double a = Math.toRadians(turn);
            assertFalse("turned " + turn, c.observe(new SimCamera.Tag(1, 48, 0, 10, -Math.cos(a), Math.sin(a), 0, 6), o));
            assertEquals(turn, o.incidenceDeg, 1e-6);
        }
    }

    @Test
    public void everyCornerMustBeInTheImage() {
        SimCamera c = level();
        SimCamera.Obs o = new SimCamera.Obs();
        double halfFov = c.hfovDeg() / 2; // 27.25 degrees; a 6 in tag at 48 in spans about 3.6 degrees each side
        double inside = 48 * Math.tan(Math.toRadians(halfFov - 5));
        double edge = 48 * Math.tan(Math.toRadians(halfFov - 1));
        assertTrue(c.observe(facingBack(48, -inside, 10), o));
        assertFalse(c.observe(facingBack(48, -edge, 10), o)); // its center is in the image, one side is not
        assertTrue(o.inFront);
        assertFalse(o.inImage);
        assertTrue(Math.abs(o.txDeg) < halfFov);
        double vInside = 48 * Math.tan(Math.toRadians(c.vfovDeg() / 2 - 5));
        double vEdge = 48 * Math.tan(Math.toRadians(c.vfovDeg() / 2 - 1));
        assertTrue(c.observe(facingBack(48, 0, 10 + vInside), o));
        assertFalse(c.observe(facingBack(48, 0, 10 - vEdge), o));
    }

    @Test
    public void rangeAndAreaLimitWhatIsSeen() {
        SimCamera c = level();
        SimCamera.Obs o = new SimCamera.Obs();
        assertTrue(c.observe(facingBack(125, 0, 10), o));
        assertFalse(c.observe(facingBack(135, 0, 10), o)); // past the 130 in range, though in the image
        assertTrue(o.inImage);
        assertTrue(o.areaPx >= c.minAreaPx);
        SimCamera picky = SimCamera.fromFov("picky", 640, 480, 54.5, 42, 0, 0, 30, 0, 0, 0, 500, 2000);
        picky.setPose(0, 0, 10, 0, 0, false);
        assertTrue(picky.observe(facingBack(48, 0, 10), o));
        assertFalse(picky.observe(facingBack(100, 0, 10), o)); // about 1400 square pixels: too small to decode
        assertTrue(o.inImage);
        assertTrue(o.areaPx < 2000);
    }

    @Test
    public void measureDrawsFourValuesAndAddsDistanceScaledNoise() {
        SimCamera c = level();
        SimCamera.Obs o = new SimCamera.Obs();
        c.observe(facingBack(60, 0, 10), o);
        Random a = new Random(3), b = new Random(3);
        double[] out = new double[7];
        for (int i = 0; i < 200; i++) {
            c.measure(o, a, out);
            for (int k = 0; k < 4; k++) b.nextGaussian();
            assertEquals(b.nextLong(), a.nextLong());
        }
        int n = 20000;
        double sy = 0, syy = 0, sx = 0, sxx = 0;
        Random r = new Random(9);
        for (int i = 0; i < n; i++) {
            c.measure(o, r, out);
            sy += out[1];
            syy += (out[1] - 60) * (out[1] - 60);
            sx += out[0];
            sxx += out[0] * out[0];
            assertEquals(o.margin, out[6], 0);
        }
        assertEquals(60, sy / n, 0.03);
        assertEquals(SimCamera.RANGE_SIGMA_AT_60 * 60, Math.sqrt(syy / n), 0.03); // 0.9 in at 60 in
        assertEquals(0, sx / n, 0.002);
        assertEquals(60 * c.pixelNoiseStdPx / c.fx, Math.sqrt(sxx / n), 0.003);
    }

    @Test
    public void captureAgeIsHalfTheExposurePlusTheLatency() {
        SimCamera c = SimCamera.webcam640();
        Random r = new Random(5);
        double sum = 0;
        int n = 20000;
        for (int i = 0; i < n; i++) {
            double age = c.captureAgeMs(r);
            assertTrue(age >= c.exposureMs / 2);
            sum += age;
        }
        assertEquals(c.exposureMs / 2 + c.latencyMeanMs, sum / n, 0.2);
        Random a = new Random(1), b = new Random(1);
        c.captureAgeMs(a);
        b.nextGaussian();
        assertEquals(b.nextLong(), a.nextLong());
    }

    @Test
    public void noisyCornersStayNearTheTrueOnes() {
        SimCamera c = level();
        SimCamera.Obs o = new SimCamera.Obs();
        c.observe(facingBack(48, 0, 10), o);
        double[] out = new double[8];
        c.noisyCorners(o, new Random(2), out);
        for (int i = 0; i < 8; i++) assertEquals(o.corners[i], out[i], 6 * c.pixelNoiseStdPx);
    }

    @Test
    public void gridTagsAreTwoByTwoFacingTheSameWay() {
        // facing -y: seen from the front (from -y), right is +x and up is +z
        SimCamera.Tag[] g = SimCamera.Tag.grid(34, 0, 0, 0, 0, -1, 0, 3, 5);
        assertEquals(4, g.length);
        double[][] want = {{-2.5, 0, 2.5}, {2.5, 0, 2.5}, {-2.5, 0, -2.5}, {2.5, 0, -2.5}};
        for (int i = 0; i < 4; i++) {
            assertEquals(34 + i, g[i].id);
            double[] c = g[i].center();
            for (int k = 0; k < 3; k++) assertEquals(want[i][k], c[k], EPS);
        }
        double[] tl = new double[3], br = new double[3];
        g[0].corner(0, tl);
        g[0].corner(2, br);
        assertEquals(-4, tl[0], EPS);
        assertEquals(4, tl[2], EPS);
        assertEquals(-1, br[0], EPS);
        assertEquals(1, br[2], EPS);
        // a tag facing down and outward (like the demo stickers) stays level: its top edge has no z change
        SimCamera.Tag t = new SimCamera.Tag(1, 0, 0, 0, 0, -0.5, -0.866, 2);
        double[] a = new double[3], b = new double[3];
        t.corner(0, a);
        t.corner(1, b);
        assertEquals(a[2], b[2], EPS);
        assertTrue(a[2] > 0);
    }

    @Test
    public void theDemoRobotSeesItsAllianceTagsFromTheStart() {
        KineticSim sim = new KineticSim();
        sim.vision.setUpSimCamera();
        // the RED start pose: the camera looks backward (+y) at the RED cell's four tags
        double h = KineticSim.RED_START_H, camH = h + Math.toRadians(DemoConstants.Vision.CAMERA_YAW_DEG);
        double camX = KineticSim.RED_START_X + DemoConstants.Vision.CAMERA_FORWARD_IN * Math.cos(h);
        double camY = KineticSim.RED_START_Y + DemoConstants.Vision.CAMERA_FORWARD_IN * Math.sin(h);
        sim.vision.observeSimTags(camX, camY, camH);
        assertEquals(4, sim.vision.simVisibleCount);
        boolean[] seen = new boolean[4];
        double last = 0;
        for (int i = 0; i < 4; i++) {
            SimCamera.Obs o = sim.vision.simObs[sim.vision.simVisible[i]];
            assertTrue(o.range >= last); // nearest first
            last = o.range;
            seen[o.id - 34] = true;
            assertTrue(o.incidenceDeg < SimCamera.MAX_INCIDENCE_DEG);
        }
        for (boolean s : seen) assertTrue(s);
        assertNotNull(sim.vision.simObsFor(36));
        assertNull(sim.vision.simObsFor(42));
        // looking the other way: nothing
        sim.vision.observeSimTags(camX, camY, camH + Math.PI);
        assertEquals(0, sim.vision.simVisibleCount);
        // BLUE: the far cell's tags 42 to 45
        sim.blue = true;
        sim.vision.observeSimTags(KineticSim.FIELD - camX, KineticSim.FIELD - camY, camH + Math.PI);
        assertEquals(4, sim.vision.simVisibleCount);
        assertNotNull(sim.vision.simObsFor(45));
    }

    // ------------------------------------------------------------------------ tag layouts and tag outlines

    /** decode.json's two goal tags and one obelisk tag (SDK values in the DECODE frame; the obelisk has no pose). */
    static final String DECODE_GOALS = "{\"format\":\"kinetic.tagLayout/1\",\"id\":\"decode\",\"name\":\"DECODE\","
            + "\"units\":\"inches\",\"frame\":{\"id\":\"ftc\",\"convention\":\"decode\"},\"tags\":["
            + "{\"id\":20,\"size\":6.5,\"pose\":{\"x\":-58.3727,\"y\":-55.6425,\"z\":29.5,\"qw\":0.2182149,"
            + "\"qx\":-0.2182149,\"qy\":-0.6725937,\"qz\":0.6725937}},"
            + "{\"id\":21,\"size\":6.5,\"pose\":null},"
            + "{\"id\":24,\"size\":6.5,\"pose\":{\"x\":-58.3727,\"y\":55.6425,\"z\":29.5,\"qw\":0.6725937,"
            + "\"qx\":-0.6725937,\"qy\":-0.2182149,\"qz\":0.2182149}}]}";

    private static SimCamera.Tag byId(SimCamera.Tag[] tags, int id) {
        for (SimCamera.Tag t : tags) {
            if (t.id == id) return t;
        }
        return null;
    }

    @Test
    public void tagNormalsFollowTheSdkTagFrame() {
        // the SDK tag frame: x right, y down, z into the tag, so the tag faces along its -z axis
        double[] n = SimCamera.tagNormal(1, 0, 0, 0);
        assertEquals(0, n[0], EPS);
        assertEquals(0, n[1], EPS);
        assertEquals(-1, n[2], EPS);
        // CENTERSTAGE tag 1 (backdrop at +X, tilted back 30 degrees): faces -X and 30 degrees up
        n = SimCamera.tagNormal(0.3535534, -0.6123724, 0.6123724, -0.3535534);
        assertEquals(-Math.cos(Math.toRadians(30)), n[0], 1e-6);
        assertEquals(0, n[1], 1e-6);
        assertEquals(0.5, n[2], 1e-6);
        // CENTERSTAGE tag 7 (audience wall at -X) faces +X; INTO THE DEEP tag 12 (wall at +Y) faces -Y
        n = SimCamera.tagNormal(0.5, -0.5, -0.5, 0.5);
        assertEquals(1, n[0], 1e-6);
        n = SimCamera.tagNormal(0.7071067, -0.7071067, 0, 0);
        assertEquals(-1, n[1], 1e-6);
        // DECODE tag 20 (blue goal at -X, -Y) faces the field center and stands upright
        n = SimCamera.tagNormal(0.2182149, -0.2182149, -0.6725937, 0.6725937);
        assertTrue(n[0] > 0.5 && n[1] > 0.7);
        assertEquals(0, n[2], 1e-6);
        assertEquals(1, Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]), 1e-6);
    }

    @Test
    public void kineticsFtcFrameIsTheDecodeFrame() {
        assertFalse(SimCamera.turnsLayout(SimCamera.DECODE_CONVENTION));
        assertTrue(SimCamera.turnsLayout(null));
        assertTrue(SimCamera.turnsLayout("other"));
        // Kinetic's ftc frame: +X toward the audience wall (Pedro y = 0), so a pose at x = 60 is near the audience
        double[] p = com.kinetic.auto.KineticFrames.toPedro("ftc", KineticSim.FIELD, 60, 0);
        assertTrue(p[1] < 20);
    }

    @Test
    public void decodeGoalTagsLandAtTheFarWallFacingTheField() {
        double S = KineticSim.FIELD, c = S / 2;
        SimCamera.Layout layout = SimCamera.parseLayout(DECODE_GOALS, S, "file");
        assertEquals("DECODE", layout.name);
        assertEquals(2, layout.tags.length);
        assertEquals(1, layout.skipped);
        assertFalse("DECODE poses are already in Kinetic's ftc frame", layout.turned);
        SimCamera.Tag blue = byId(layout.tags, 20), red = byId(layout.tags, 24);
        assertNotNull(blue);
        assertNotNull(red);
        assertNull(byId(layout.tags, 21));
        // KineticFrames.toPedro("ftc", S, x, y) = (y + S/2, S/2 - x)
        assertEquals(-55.6425 + c, blue.c[0], 1e-9);
        assertEquals(c + 58.3727, blue.c[1], 1e-9);
        assertEquals(29.5, blue.c[2], 1e-9);
        assertEquals(6.5, blue.size, 0);
        // both goals are at the far wall (away from the audience at Pedro y = 0), blue on the left and red on the
        // right, mirror images of each other
        assertTrue(blue.c[1] > S - 15 && red.c[1] > S - 15);
        assertTrue(blue.c[0] < 20 && red.c[0] > S - 20);
        assertEquals(S - blue.c[0], red.c[0], 1e-9);
        assertEquals(blue.c[1], red.c[1], 1e-9);
        // each faces the field center, level
        for (SimCamera.Tag t : layout.tags) {
            double toCenterX = c - t.c[0], toCenterY = c - t.c[1];
            double cos = (t.n[0] * toCenterX + t.n[1] * toCenterY) / Math.hypot(toCenterX, toCenterY);
            assertTrue("tag " + t.id + " faces the center: " + cos, cos > 0.95);
            assertEquals(0, t.n[2], 1e-6);
        }
        assertEquals(-blue.n[0], red.n[0], 1e-6);
        assertEquals(blue.n[1], red.n[1], 1e-6);
    }

    @Test
    public void earlierSeasonsAreTurnedIntoTheDecodeFrame() {
        double S = KineticSim.FIELD, c = S / 2;
        String json = "{\"format\":\"kinetic.tagLayout/1\",\"name\":\"older\",\"units\":\"inches\","
                + "\"frame\":{\"id\":\"ftc\"},\"tags\":["
                + "{\"id\":7,\"size\":5,\"pose\":{\"x\":-70.25,\"y\":-40.625,\"z\":5.5,\"qw\":0.5,\"qx\":-0.5,"
                + "\"qy\":-0.5,\"qz\":0.5}},"
                + "{\"id\":12,\"size\":4,\"pose\":{\"x\":0,\"y\":70.25,\"z\":5.75,\"qw\":0.7071067,"
                + "\"qx\":-0.7071067,\"qy\":0,\"qz\":0}}]}";
        SimCamera.Layout layout = SimCamera.parseLayout(json, S, "file");
        assertTrue(layout.turned);
        assertEquals(0, layout.skipped);
        // the audience wall tag lands at the audience wall (Pedro y near 0), facing into the field (+y)
        SimCamera.Tag audience = byId(layout.tags, 7);
        assertEquals(40.625 + c, audience.c[0], 1e-9);
        assertEquals(c - 70.25, audience.c[1], 1e-9);
        assertEquals(0, audience.n[0], 1e-6);
        assertEquals(1, audience.n[1], 1e-6);
        // the blue alliance wall tag lands on the left wall, facing +x, as DECODE's blue goal is on the left
        SimCamera.Tag wall = byId(layout.tags, 12);
        assertEquals(c - 70.25, wall.c[0], 1e-9);
        assertEquals(c, wall.c[1], 1e-9);
        assertEquals(1, wall.n[0], 1e-6);
        assertEquals(0, wall.n[1], 1e-6);
    }

    @Test
    public void aLayoutWithNoPosedTagGivesNoTags() {
        SimCamera.Layout layout = SimCamera.parseLayout("{\"format\":\"kinetic.tagLayout/1\",\"id\":\"clusters\","
                + "\"tags\":[{\"id\":30,\"size\":3.25,\"pose\":null},{\"id\":31,\"size\":3.25}]}", 141, "file");
        assertEquals("clusters", layout.name);
        assertEquals(0, layout.tags.length);
        assertEquals(2, layout.skipped);
        assertEquals("fallback", SimCamera.parseLayout("{\"format\":\"kinetic.tagLayout/1\",\"tags\":[]}", 141,
                "fallback").name);
    }

    @Test
    public void badLayoutsSayWhy() {
        String[][] cases = {
                {"not json", "not JSON"},
                {"{\"format\":\"other\",\"tags\":[]}", "format"},
                {"{\"format\":\"kinetic.tagLayout/1\",\"units\":\"meters\",\"tags\":[]}", "units"},
                {"{\"format\":\"kinetic.tagLayout/1\"}", "tags"},
                {"{\"format\":\"kinetic.tagLayout/1\",\"tags\":[{\"id\":1,\"pose\":null}]}", "size"},
                {"{\"format\":\"kinetic.tagLayout/1\",\"tags\":[{\"id\":1,\"size\":2,\"pose\":{\"x\":0}}]}",
                        "tag 1 has no pose y"},
        };
        for (String[] c : cases) {
            try {
                SimCamera.parseLayout(c[0], 141, "file");
                throw new AssertionError("accepted " + c[0]);
            } catch (IllegalArgumentException e) {
                assertTrue(e.getMessage() + " names " + c[1], e.getMessage().contains(c[1]));
            }
        }
        try {
            SimCamera.loadLayout(new File("no-such-layout.json"), 141);
            throw new AssertionError("read a missing file");
        } catch (IOException e) {
            assertTrue(e.getMessage().contains("no-such-layout.json"));
        }
    }

    /** The repo's app/src/field/tagLayouts folder, found from the working folder, or null. */
    private static File layoutsDir() {
        for (File d = new File(System.getProperty("user.dir")).getAbsoluteFile(); d != null; d = d.getParentFile()) {
            File f = new File(d, "app/src/field/tagLayouts");
            if (f.isDirectory()) return f;
        }
        return null;
    }

    @Test
    public void theShippedLayoutsLoad() throws IOException {
        File dir = layoutsDir();
        if (dir == null) return; // run outside the repo: the inline copies above cover the math
        SimCamera.Layout decode = SimCamera.loadLayout(new File(dir, "decode.json"), KineticSim.FIELD);
        assertEquals(2, decode.tags.length);
        assertEquals(3, decode.skipped);
        assertFalse(decode.turned);
        SimCamera.Layout inline = SimCamera.parseLayout(DECODE_GOALS, KineticSim.FIELD, "x");
        for (SimCamera.Tag t : decode.tags) {
            SimCamera.Tag u = byId(inline.tags, t.id);
            for (int i = 0; i < 3; i++) {
                assertEquals(u.c[i], t.c[i], 1e-9);
                assertEquals(u.n[i], t.n[i], 1e-9);
            }
        }
        SimCamera.Layout cs = SimCamera.loadLayout(new File(dir, "centerstage.json"), KineticSim.FIELD);
        assertEquals(10, cs.tags.length);
        assertTrue(cs.turned);
        SimCamera.Layout itd = SimCamera.loadLayout(new File(dir, "intothedeep.json"), KineticSim.FIELD);
        assertEquals(6, itd.tags.length);
        // every posed tag of every season lands inside the field and faces into it
        for (SimCamera.Layout l : new SimCamera.Layout[]{decode, cs, itd}) {
            for (SimCamera.Tag t : l.tags) {
                assertTrue(l.name + " " + t.id, t.c[0] > -1 && t.c[0] < KineticSim.FIELD + 1);
                assertTrue(l.name + " " + t.id, t.c[1] > -1 && t.c[1] < KineticSim.FIELD + 1);
                double toCenterX = KineticSim.FIELD / 2 - t.c[0], toCenterY = KineticSim.FIELD / 2 - t.c[1];
                assertTrue(l.name + " " + t.id + " faces the field", t.n[0] * toCenterX + t.n[1] * toCenterY > 0);
            }
        }
        assertEquals(0, SimCamera.loadLayout(new File(dir, "biobuzz.json"), KineticSim.FIELD).tags.length);
        assertEquals(0, SimCamera.loadLayout(new File(dir, "sample.json"), KineticSim.FIELD).tags.length);
    }

    /** {camX, camY, camH}: the camera 25 in in front of a tag (along its normal), looking at it. */
    private static double[] cameraFacing(SimCamera.Tag t) {
        double flat = Math.hypot(t.n[0], t.n[1]);
        double camX = t.c[0] + 25 * t.n[0] / flat, camY = t.c[1] + 25 * t.n[1] / flat;
        return new double[]{camX, camY, Math.atan2(t.c[1] - camY, t.c[0] - camX)};
    }

    /** A sim with the simulated camera and decode.json's goal tags. */
    private static KineticSim decodeSim() {
        KineticSim sim = new KineticSim();
        sim.vision.setUpSimCamera();
        sim.vision.useTagLayout(SimCamera.parseLayout(DECODE_GOALS, KineticSim.FIELD, "x").tags);
        return sim;
    }

    @Test
    public void aLayoutReplacesTheDemoTagsForBothAlliances() {
        KineticSim sim = decodeSim();
        assertEquals(2, sim.vision.simObs.length);
        assertEquals(2, sim.vision.simVisible.length);
        assertTrue(sim.vision.simTagsRed == sim.vision.simTagsBlue);
        SimCamera.Tag blueGoal = byId(sim.vision.simLayoutTags, 20);
        double[] cam = cameraFacing(blueGoal);
        for (boolean blue : new boolean[]{false, true}) {
            sim.blue = blue;
            sim.vision.observeSimTags(cam[0], cam[1], cam[2]);
            assertEquals(1, sim.vision.simVisibleCount);
            assertEquals(20, sim.vision.simObs[sim.vision.simVisible[0]].id);
            assertNull("no demo tag is left", sim.vision.simObsFor(34));
        }
        // the outline in the fake stream's 320 x 240 frame: inside it, around the image center column
        SimCamera.Obs o = sim.vision.simObsFor(20);
        int[] xs = new int[4], ys = new int[4];
        assertTrue(sim.vision.simCamera.quadInFrame(o.corners, FakeCamera.W, FakeCamera.H, xs, ys));
        for (int k = 0; k < 4; k++) {
            assertTrue(xs[k] >= 0 && xs[k] <= FakeCamera.W && ys[k] >= 0 && ys[k] <= FakeCamera.H);
            assertEquals(o.corners[2 * k] / 2, xs[k], 0.5);
            assertEquals(o.corners[2 * k + 1] / 2, ys[k], 0.5);
        }
        double mx = (xs[0] + xs[1] + xs[2] + xs[3]) / 4.0;
        assertEquals(FakeCamera.W / 2.0, mx, 2);
        // a corner behind the camera: no outline
        double[] behind = o.corners.clone();
        behind[3] = Double.NaN;
        assertFalse(sim.vision.simCamera.quadInFrame(behind, FakeCamera.W, FakeCamera.H, xs, ys));
        // a quad entirely outside the frame (in front of the camera, but off to the side): no outline and no id
        double[] aside = o.corners.clone();
        for (int k = 0; k < 4; k++) aside[2 * k] += 2 * sim.vision.simCamera.widthPx;
        assertFalse(sim.vision.simCamera.quadInFrame(aside, FakeCamera.W, FakeCamera.H, xs, ys));
        // partly in the frame: still drawn (the frame clips it)
        double[] edge = o.corners.clone();
        for (int k = 0; k < 4; k++) edge[2 * k] += sim.vision.simCamera.widthPx / 2.0 + 1;
        assertTrue(sim.vision.simCamera.quadInFrame(edge, FakeCamera.W, FakeCamera.H, xs, ys));
    }

    private static int countColor(BufferedImage img, int rgb) {
        int n = 0;
        for (int y = 0; y < img.getHeight(); y++) {
            for (int x = 0; x < img.getWidth(); x++) {
                if ((img.getRGB(x, y) & 0xFFFFFF) == rgb) n++;
            }
        }
        return n;
    }

    @Test
    public void theFakeStreamDrawsTheReportedTagsOutlines() {
        KineticSim sim = decodeSim();
        SimCamera.Tag blueGoal = byId(sim.vision.simLayoutTags, 20);
        double[] cam = cameraFacing(blueGoal);
        sim.vision.observeSimTags(cam[0], cam[1], cam[2]);
        FakeCamera fake = new FakeCamera(sim);
        int outline = FakeCamera.OUTLINE.getRGB() & 0xFFFFFF;

        // no tag reported: the frame has no outline (as before)
        sim.vision.llValid = false;
        sim.vision.llView = sim.vision.limelightSnapshot(new int[0]);
        BufferedImage none = new BufferedImage(FakeCamera.W, FakeCamera.H, BufferedImage.TYPE_INT_RGB);
        fake.paint(none, "00:00:00.000");
        assertEquals(0, countColor(none, outline));

        // tag 20 reported: its outline is drawn around the projected quad, with a light center
        sim.vision.llValid = true;
        sim.vision.llView = sim.vision.limelightSnapshot(new int[]{20});
        assertNull("no robot pose before the first vision frame", sim.vision.llView.robotPose);
        BufferedImage img = new BufferedImage(FakeCamera.W, FakeCamera.H, BufferedImage.TYPE_INT_RGB);
        fake.paint(img, "00:00:00.000");
        assertTrue(countColor(img, outline) > 20);
        int[] xs = new int[4], ys = new int[4];
        assertTrue(sim.vision.simCamera.quadInFrame(sim.vision.simObsFor(20).corners, FakeCamera.W,
                FakeCamera.H, xs, ys));
        int mx = (xs[0] + xs[1] + xs[2] + xs[3]) / 4, my = (ys[0] + ys[1] + ys[2] + ys[3]) / 4;
        assertEquals(235, (img.getRGB(mx, my) >> 16) & 0xFF);
        // every outline pixel is near the quad's edges (within the 2 px stroke)
        int minX = Math.min(Math.min(xs[0], xs[1]), Math.min(xs[2], xs[3])) - 2;
        int maxX = Math.max(Math.max(xs[0], xs[1]), Math.max(xs[2], xs[3])) + 2;
        int minY = Math.min(Math.min(ys[0], ys[1]), Math.min(ys[2], ys[3])) - 2;
        int maxY = Math.max(Math.max(ys[0], ys[1]), Math.max(ys[2], ys[3])) + 2;
        int inBox = 0, all = 0;
        for (int y = 0; y < FakeCamera.H; y++) {
            for (int x = 0; x < FakeCamera.W; x++) {
                if ((img.getRGB(x, y) & 0xFFFFFF) != outline) continue;
                all++;
                if (x >= minX && x <= maxX && y >= minY - 16 && y <= maxY + 16) inBox++; // the id: above or below
            }
        }
        assertEquals(all, inBox);
    }

    /** A demo robot as KineticSim.run sets it up, with the simulated camera's gate on and decode.json's goal tags. */
    private static KineticSim decodeDemo() {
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
        s.vision.simCameraGate = true;
        s.vision.setUpSimCamera();
        s.vision.useTagLayout(SimCamera.parseLayout(DECODE_GOALS, KineticSim.FIELD, "x").tags);
        return s;
    }

    @Test
    public void theSimPublishesDetectionsForTheLayoutsTagsInView() {
        KineticSim s = decodeDemo();
        SimRoute.alliance();
        TopicStore store = KineticCore.get().topics();
        double[] cam = cameraFacing(byId(s.vision.simLayoutTags, 24));
        // the robot pose that puts the camera there (it looks backward from behind the robot's center)
        double h = SimMath.wrap(cam[2] - Math.toRadians(Vision.CAMERA_YAW_DEG));
        s.poseX = cam[0] - Vision.CAMERA_FORWARD_IN * Math.cos(h) + Vision.CAMERA_LEFT_IN * Math.sin(h);
        s.poseY = cam[1] - Vision.CAMERA_FORWARD_IN * Math.sin(h) - Vision.CAMERA_LEFT_IN * Math.cos(h);
        s.heading = h;
        s.step(0);
        assertEquals(Boolean.TRUE, store.get("Limelight/valid").value());
        assertEquals("24", ((String[]) store.get("Limelight/tags").value())[0]);
        assertEquals(24, ((double[]) store.get("Limelight/det/id").value())[0], 0);
        // the Limelight block's angles come from the layout tag: centered left to right
        assertEquals(0, (Double) store.get("Limelight/tx").value(), 1);
        FakeLimelightApi.Snapshot view = s.vision.llView;
        assertNotNull(view);
        assertTrue(view.valid);
        assertEquals(24, view.ids[0]);
        assertNotNull(view.tags[0]);
        // ta is the share of the image the layout tag covers, in percent
        SimCamera.Obs seen = s.vision.simObsFor(24);
        assertEquals(100 * seen.areaPx / (640.0 * 480), view.ta, 1e-9);
        assertEquals(view.ta, (Double) store.get("Limelight/ta").value(), 1e-9);
        // turned away: nothing in view, and the fake stream draws nothing
        s.heading = SimMath.wrap(h + Math.PI);
        s.step(1);
        assertEquals(Boolean.FALSE, store.get("Limelight/valid").value());
        assertFalse(s.vision.llView.valid);
    }
}
