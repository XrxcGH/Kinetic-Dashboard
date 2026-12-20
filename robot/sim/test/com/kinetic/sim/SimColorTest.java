// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Test;

import java.awt.image.BufferedImage;
import java.util.Arrays;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The simulator's color target ({@link SimColorTarget}, VISION plan item 7c S31): the "Webcam" camera draws game pieces,
 * thresholds its own pixels, and publishes one Webcam/box/* entry per blob that matches the drawn oval within a pixel
 * or two; the Sim/Color thresholds and region of interest move the box; a range that excludes every color publishes no
 * box; and the Limelight stream is unchanged. Run by robot/sim/run-sim-tests.ps1 (or .sh).
 */
public class SimColorTest {
    private static final double PX = 2;
    private static final double[] YELLOW_LO = {15, 100, 100}, YELLOW_HI = {35, 255, 255};
    private static final double[] BLUE_LO = {100, 100, 100}, BLUE_HI = {120, 255, 255};
    private static final double[] RED_LO = {170, 100, 100}, RED_HI = {180, 255, 255};
    private static final double[] ANY_LO = {0, 100, 100}, ANY_HI = {180, 255, 255};
    private static final double[] GREEN_LO = {50, 100, 100}, GREEN_HI = {80, 255, 255};
    private static final double[] WHOLE = {-1, 1, 1, -1};

    /** Asserts blob {@code b} of {@code c} covers piece {@code piece}'s drawn oval at {@code t}. */
    private static void assertCovers(SimColorTarget c, int b, int piece, double t) {
        int[] r = new int[4];
        SimColorTarget.pieceRect(piece, t, r);
        double[] box = c.blobs[b];
        String at = "piece " + piece + " at t=" + t + ": box " + Arrays.toString(box) + ", drawn " + Arrays.toString(r);
        assertEquals(at, r[0] + r[2] / 2.0, box[0], PX);
        assertEquals(at, r[1] + r[3] / 2.0, box[1], PX);
        assertEquals(at, r[2], box[2], PX);
        assertEquals(at, r[3], box[3], PX);
    }

    private static double[] doubles(String topic) {
        Topic t = KineticCore.get().topics().get(topic);
        assertNotNull(topic, t);
        return (double[]) t.value();
    }

    @Test
    public void theBoxMatchesTheDrawnPieceAndIsPublished() {
        SimColorTarget c = new SimColorTarget();
        assertEquals(SimCamera.WEBCAM_640, c.camera.label);
        int frames = 0;
        for (int k = 0; k < 600; k++) {
            double t = k * KineticSim.DT;
            if (!c.step(t)) continue;
            frames++;
            assertEquals("t=" + t, 1, c.blobCount); // the default range is the yellow piece's
            assertCovers(c, 0, 0, t);
            double[] cx = doubles("Webcam/box/cx"), cy = doubles("Webcam/box/cy"), w = doubles("Webcam/box/w");
            double[] h = doubles("Webcam/box/h"), angle = doubles("Webcam/box/angle");
            assertEquals(1, cx.length);
            assertEquals(c.blobs[0][0], cx[0], 0);
            assertEquals(c.blobs[0][1], cy[0], 0);
            assertEquals(c.blobs[0][2], w[0], 0);
            assertEquals(c.blobs[0][3], h[0], 0);
            assertEquals(0, angle[0], 0);
        }
        // 12 s at the webcam's 30 fps, in 50 Hz loops
        assertTrue("frames " + frames, frames >= 299 && frames <= 361);
        TopicStore store = KineticCore.get().topics();
        assertEquals(640.0, store.get("Webcam/imageW").value());
        assertEquals(480.0, store.get("Webcam/imageH").value());
        assertEquals(Boolean.TRUE, store.get("Webcam/valid").value());
        assertEquals("px", store.get("Webcam/box/cx").meta().get("units"));
        assertEquals("Webcam/detections", store.get("Webcam/box/cx").meta().get("group"));
    }

    @Test
    public void theThresholdsAndTheRegionMoveTheBox() {
        SimColorTarget c = new SimColorTarget();
        double t = 0;
        c.render(t);
        assertEquals(1, c.findBlobs(BLUE_LO, BLUE_HI, WHOLE));
        assertCovers(c, 0, 1, t);
        assertEquals(1, c.findBlobs(RED_LO, RED_HI, WHOLE)); // red sits at hue 177: no wrap needed
        assertCovers(c, 0, 2, t);
        // every piece, largest first
        assertEquals(3, c.findBlobs(ANY_LO, ANY_HI, WHOLE));
        assertTrue(c.blobs[0][4] >= c.blobs[1][4] && c.blobs[1][4] >= c.blobs[2][4]);
        int[] r = new int[4];
        // the right part of the image holds only the red piece
        assertEquals(1, c.findBlobs(ANY_LO, ANY_HI, new double[]{0.4, 1, 1, -1}));
        assertCovers(c, 0, 2, t);
        // the left half cuts the yellow piece at the image's middle column (x = 320); top and bottom swapped work too
        SimColorTarget.pieceRect(0, t, r);
        assertTrue(r[0] < 320 && r[0] + r[2] > 320);
        assertEquals(1, c.findBlobs(YELLOW_LO, YELLOW_HI, new double[]{-1, -1, 0, 1}));
        assertEquals(r[0], c.blobs[0][0] - c.blobs[0][2] / 2, PX);
        assertEquals(320, c.blobs[0][0] + c.blobs[0][2] / 2, 0);
        // a region above the floor holds no piece
        assertEquals(0, c.findBlobs(ANY_LO, ANY_HI, new double[]{-1, 1, 1, 0.3}));

        // the tunables drive the next frame
        c.set(BLUE_LO.clone(), BLUE_HI.clone(), WHOLE.clone());
        assertTrue(c.step(0));
        assertEquals(1, c.blobCount);
        assertCovers(c, 0, 1, 0);
    }

    @Test
    public void aRangeThatExcludesEveryColorPublishesNoBox() {
        SimColorTarget c = new SimColorTarget();
        assertTrue(c.step(0)); // the yellow piece: one box
        TopicStore store = KineticCore.get().topics();
        long writes = store.get("Webcam/box/cx").writeCount();
        c.set(GREEN_LO.clone(), GREEN_HI.clone(), WHOLE.clone());
        for (int k = 1; k < 100; k++) c.step(k * KineticSim.DT);
        assertEquals(0, c.blobCount);
        assertEquals(0, c.boxesPublished());
        assertEquals("no box written", writes, store.get("Webcam/box/cx").writeCount());
        assertEquals(Boolean.FALSE, store.get("Webcam/valid").value());
        assertEquals("the image size stays", 640.0, store.get("Webcam/imageW").value());
        // back to the yellow range: the box comes back
        c.set(YELLOW_LO.clone(), YELLOW_HI.clone(), WHOLE.clone());
        assertTrue(c.step(10));
        assertEquals(1, c.blobCount);
        assertCovers(c, 0, 0, 10);
        assertEquals(Boolean.TRUE, store.get("Webcam/valid").value());
    }

    @Test
    public void theTunablesAreRegisteredUnderSimColor() {
        SimColorTarget c = new SimColorTarget();
        c.registerTunables();
        com.kinetic.core.Tunables tun = KineticCore.get().tunables();
        for (String name : new String[]{"lower", "upper", "roi"}) {
            Map<String, Object> f = tun.fieldJson(SimColorTarget.GROUP + "." + name);
            assertNotNull(name, f);
            assertEquals(SimColorTarget.GROUP, f.get("group"));
            assertEquals("double[]", f.get("type"));
            assertNotNull(f.get("description"));
        }
        assertArrayEquals(SimColorTarget.DEFAULT_LOWER, (double[]) tun.get(SimColorTarget.GROUP + ".lower"), 0);
        assertArrayEquals(SimColorTarget.DEFAULT_ROI, (double[]) tun.get(SimColorTarget.GROUP + ".roi"), 0);
        // an app write moves the box to the blue piece
        tun.set(SimColorTarget.GROUP + ".lower", Arrays.<Object>asList(100.0, 100.0, 100.0));
        tun.set(SimColorTarget.GROUP + ".upper", Arrays.<Object>asList(120.0, 255.0, 255.0));
        assertTrue(c.step(0));
        assertEquals(1, c.blobCount);
        assertCovers(c, 0, 1, 0);
        // the lengths are fixed (3, 3, and 4): a write with another number of values is refused and changes nothing
        String[][] wrong = {{"lower", "2"}, {"upper", "4"}, {"roi", "3"}};
        for (String[] w : wrong) {
            String id = SimColorTarget.GROUP + "." + w[0];
            double[] was = ((double[]) tun.get(id)).clone();
            java.util.List<Object> v = new java.util.ArrayList<Object>();
            for (int i = 0; i < Integer.parseInt(w[1]); i++) v.add(50.0);
            try {
                tun.set(id, v);
                fail(id + " took " + w[1] + " values");
            } catch (IllegalArgumentException expected) {
                // refused
            }
            assertArrayEquals(id, was, (double[]) tun.get(id), 0);
        }
    }

    @Test
    public void theScenesColorsAreWhereTheThresholdsExpectThem() {
        // OpenCV's scale: yellow near hue 24, blue near 111, red near 177; wall and floor below saturation 100
        int y = SimColorTarget.hsv(SimColorTarget.PIECE_RGB[0]), b = SimColorTarget.hsv(SimColorTarget.PIECE_RGB[1]);
        int r = SimColorTarget.hsv(SimColorTarget.PIECE_RGB[2]);
        assertEquals(24, y >> 16);
        assertEquals(111, b >> 16);
        assertEquals(177, r >> 16);
        assertTrue(((SimColorTarget.hsv(SimColorTarget.FLOOR_RGB) >> 8) & 0xFF) < 100);
        assertTrue(((SimColorTarget.hsv(SimColorTarget.WALL_RGB) >> 8) & 0xFF) < 100);
        assertEquals(0, SimColorTarget.hsv(0x808080) >> 8); // gray: hue 0, saturation 0
        assertEquals(0, SimColorTarget.hsv(0xFF0000) >> 16); // pure red: hue 0
        assertEquals(60, SimColorTarget.hsv(0x00FF00) >> 16); // pure green: 120 degrees halved
        // the pieces never overlap and stay inside the image
        int[] a = new int[4], c = new int[4];
        for (double t = 0; t < 120; t += 0.05) {
            for (int i = 0; i < SimColorTarget.PIECES; i++) {
                SimColorTarget.pieceRect(i, t, a);
                assertTrue(a[0] > 0 && a[1] > SimColorTarget.FLOOR_Y && a[0] + a[2] < 640 && a[1] + a[3] < 480);
                for (int j = i + 1; j < SimColorTarget.PIECES; j++) {
                    SimColorTarget.pieceRect(j, t, c);
                    assertTrue(a[0] + a[2] < c[0] || c[0] + c[2] < a[0]);
                }
            }
        }
    }

    @Test
    public void theWebcamStreamShowsThePiecesAndTheLimelightStreamIsUnchanged() throws Exception {
        KineticSim sim = SimFusionTest.demo(false);
        for (int k = 0; k < 20; k++) {
            SimFusionTest.place(sim, k);
            SimFusionTest.pinClock(sim, k);
            sim.step(k);
        }
        FakeCamera limelight = new FakeCamera(sim);
        BufferedImage before = new BufferedImage(FakeCamera.W, FakeCamera.H, BufferedImage.TYPE_INT_RGB);
        limelight.paint(before, "12:00:00.000");

        // the Webcam: its own target and stream, stepped like the sim does
        SimColorTarget c = new SimColorTarget();
        sim.simColor = c;
        assertTrue(c.step(1.0));
        FakeCamera webcam = new FakeCamera(sim, c);
        BufferedImage frame = new BufferedImage(FakeCamera.W, FakeCamera.H, BufferedImage.TYPE_INT_RGB);
        webcam.paint(frame, "12:00:00.000");
        int[] r = new int[4];
        for (int i = 0; i < SimColorTarget.PIECES; i++) {
            SimColorTarget.pieceRect(i, 1.0, r);
            int mx = (r[0] + r[2] / 2) / 2, my = (r[1] + r[3] / 2) / 2; // the stream is half the camera's size
            assertEquals("piece " + i, SimColorTarget.PIECE_RGB[i], frame.getRGB(mx, my) & 0xFFFFFF);
        }
        // the image the sim thresholds is the same scene at full size
        SimColorTarget.pieceRect(0, 1.0, r);
        assertEquals(SimColorTarget.PIECE_RGB[0], c.frame().getRGB(r[0] + r[2] / 2, r[1] + r[3] / 2) & 0xFFFFFF);

        BufferedImage after = new BufferedImage(FakeCamera.W, FakeCamera.H, BufferedImage.TYPE_INT_RGB);
        limelight.paint(after, "12:00:00.000");
        for (int y = 0; y < FakeCamera.H; y++) {
            for (int x = 0; x < FakeCamera.W; x++) {
                assertEquals("Limelight pixel " + x + ", " + y, before.getRGB(x, y), after.getRGB(x, y));
            }
        }
    }
}
