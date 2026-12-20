// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.HttpHandler;
import com.kinetic.core.HttpUtil;

import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;

import javax.imageio.ImageIO;

/**
 * Fake Limelight MJPEG stream (multipart/x-mixed-replace, about 10 fps) drawn from the simulator state. With the
 * simulated camera, each tag the Limelight reports (the same tags as the published detections) is drawn where the
 * camera projects it: its outline (a quadrilateral, scaled from the camera's image to this 320 x 240 frame) and its
 * id.
 */
final class FakeCamera implements HttpHandler {
    private static final String BOUNDARY = "kineticframe";
    /** The frame size, pixels. */
    static final int W = 320, H = 240;
    /** The tag outline color. */
    static final Color OUTLINE = new Color(0, 255, 120);
    private final KineticSim sim;

    FakeCamera(KineticSim sim) {
        this.sim = sim;
    }

    // --- v2-simest ---
    /** The "Webcam" variant's color target, or null for the Limelight stream. */
    private SimColorTarget color;

    /**
     * The "Webcam" stream (--sim-camera): the color target's game pieces at its last camera frame, the same drawing
     * the sim thresholds, scaled to this 320 x 240 frame.
     */
    FakeCamera(KineticSim sim, SimColorTarget color) {
        this.sim = sim;
        this.color = color;
    }
    // --- end v2-simest ---

    @Override
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        HttpUtil.writeHead(out, 200, "multipart/x-mixed-replace; boundary=" + BOUNDARY, -1, null);
        out.flush();
        BufferedImage img = new BufferedImage(W, H, BufferedImage.TYPE_INT_RGB);
        SimpleDateFormat fmt = new SimpleDateFormat("HH:mm:ss.SSS");
        while (true) {
            byte[] jpg = render(img, fmt);
            String head = "--" + BOUNDARY + "\r\nContent-Type: image/jpeg\r\nContent-Length: " + jpg.length + "\r\n\r\n";
            out.write(head.getBytes("US-ASCII"));
            out.write(jpg);
            out.write("\r\n".getBytes("US-ASCII"));
            out.flush(); // throws when the client goes away
            try {
                Thread.sleep(100);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    private byte[] render(BufferedImage img, SimpleDateFormat fmt) throws IOException {
        paint(img, fmt.format(new Date()));
        ByteArrayOutputStream bo = new ByteArrayOutputStream(16384);
        ImageIO.write(img, "jpg", bo);
        return bo.toByteArray();
    }

    /** Draws one frame into {@code img} (320 x 240), with {@code clock} in the top line. */
    void paint(BufferedImage img, String clock) {
        // --- v2-simest ---
        if (color != null) {
            paintWebcam(img, clock);
            return;
        }
        // --- end v2-simest ---
        Graphics2D g = img.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(new Color(24, 28, 34));
            g.fillRect(0, 0, 320, 240);
            // floor grid for a sense of motion
            g.setColor(new Color(45, 52, 62));
            double shift = (sim.poseX + sim.poseY) % 20;
            for (int i = -1; i < 18; i++) {
                int y = 140 + (int) (i * 6 + shift * 0.3);
                if (y > 140 && y < 240) g.drawLine(0, y, 320, y);
            }
            double tx = sim.llTx, ty = sim.llTy, ta = sim.llTa;
            int[] ids = sim.llTagIds;
            // --- v1-simll ---
            FakeLimelightApi.Snapshot view = sim.llView;
            if (view != null) { // sim-ll: every Limelight frame comes from the camera geometry
                if (view.valid) drawTags(g, view, sim.limelightCamera());
            } else
            // --- end v1-simll ---
            if (sim.llValid && ids.length > 0) {
                int cx = (int) (160 + tx / 29.8 * 160);
                int cy = (int) (120 - ty / 24.85 * 120);
                int size = (int) Math.max(8, Math.min(60, Math.sqrt(ta) * 24));
                int gap = size / 3;
                int x0 = cx - (ids.length * size + (ids.length - 1) * gap) / 2;
                g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 11));
                for (int i = 0; i < ids.length; i++) {
                    int x = x0 + i * (size + gap);
                    int y = cy - size / 2;
                    g.setColor(Color.WHITE);
                    g.fillRect(x, y, size, size);
                    g.setColor(Color.BLACK);
                    g.fillRect(x + size / 6, y + size / 6, size * 2 / 3, size * 2 / 3);
                    g.setColor(Color.WHITE);
                    g.fillRect(x + size * 3 / 8, y + size / 6, size / 4, size / 4);
                    g.setColor(new Color(0, 255, 120));
                    g.setStroke(new BasicStroke(2f));
                    g.drawRect(x - 3, y - 3, size + 6, size + 6);
                    g.drawString(String.valueOf(ids[i]), x, y - 6);
                }
            }
            // crosshair
            g.setStroke(new BasicStroke(1f));
            g.setColor(new Color(255, 80, 80));
            g.drawLine(150, 120, 170, 120);
            g.drawLine(160, 110, 160, 130);
            g.drawOval(152, 112, 16, 16);
            // overlay text
            g.setFont(new Font(Font.MONOSPACED, Font.PLAIN, 11));
            g.setColor(new Color(220, 220, 220));
            g.drawString("LIMELIGHT (SIM) " + clock, 6, 14);
            g.drawString(sim.llValid ? String.format("tags %d, tx %.2f, ty %.2f, ta %.2f", ids.length, tx, ty, ta)
                    : "no target", 6, 232);
        } finally {
            g.dispose();
        }
    }

    // --- v1-simll ---
    /**
     * Draws each reported tag the camera measured: a dark square with a light center where the camera projects it, and
     * its outline; then each id above its tag, or below it when another tag is in the way (kept inside the frame and
     * clear of the top and bottom text lines).
     */
    static void drawTags(Graphics2D g, FakeLimelightApi.Snapshot view, SimCamera cam) {
        int n = Math.min(view.ids.length, view.tags.length);
        int[][] qx = new int[n][], qy = new int[n][];
        int[] ix = new int[4], iy = new int[4];
        double[] corners = new double[8];
        for (int i = 0; i < n; i++) {
            double[] row = view.tags[i];
            if (row == null) continue;
            System.arraycopy(row, FakeLimelightApi.ROW_CORNERS, corners, 0, 8);
            int[] xs = new int[4], ys = new int[4];
            if (!cam.quadInFrame(corners, W, H, xs, ys)) continue;
            qx[i] = xs;
            qy[i] = ys;
            double mx = (xs[0] + xs[1] + xs[2] + xs[3]) / 4.0, my = (ys[0] + ys[1] + ys[2] + ys[3]) / 4.0;
            for (int k = 0; k < 4; k++) {
                ix[k] = (int) Math.round(mx + (xs[k] - mx) * 0.4);
                iy[k] = (int) Math.round(my + (ys[k] - my) * 0.4);
            }
            g.setColor(new Color(20, 20, 20));
            g.fillPolygon(xs, ys, 4);
            g.setColor(new Color(235, 235, 235));
            g.fillPolygon(ix, iy, 4);
            g.setColor(OUTLINE);
            g.setStroke(new BasicStroke(2f));
            g.drawPolygon(xs, ys, 4);
        }
        g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 11));
        int ascent = g.getFontMetrics().getAscent();
        g.setColor(OUTLINE);
        for (int i = 0; i < n; i++) {
            if (qx[i] == null) continue;
            String id = String.valueOf(view.ids[i]);
            int tw = g.getFontMetrics().stringWidth(id);
            int lx = Math.max(2, Math.min(W - tw - 2, min(qx[i])));
            int above = min(qy[i]) - 4, below = max(qy[i]) + ascent + 3;
            int ly = !labelClear(lx, above, tw, ascent, qx, qy, i) && labelClear(lx, below, tw, ascent, qx, qy, i)
                    ? below : above;
            g.drawString(id, lx, Math.max(16 + ascent, Math.min(H - 14, ly)));
        }
    }

    /** True when a label's box (baseline {@code ly}) is inside the frame and clear of every other tag's outline. */
    private static boolean labelClear(int lx, int ly, int tw, int ascent, int[][] qx, int[][] qy, int self) {
        int top = ly - ascent, bottom = ly + 2, right = lx + tw;
        if (top < 16 || bottom > H - 12) return false;
        for (int j = 0; j < qx.length; j++) {
            if (j == self || qx[j] == null) continue;
            if (right >= min(qx[j]) - 2 && lx <= max(qx[j]) + 2 && bottom >= min(qy[j]) - 2 && top <= max(qy[j]) + 2) {
                return false;
            }
        }
        return true;
    }

    private static int min(int[] v) {
        return Math.min(Math.min(v[0], v[1]), Math.min(v[2], v[3]));
    }

    private static int max(int[] v) {
        return Math.max(Math.max(v[0], v[1]), Math.max(v[2], v[3]));
    }
    // --- end v1-simll ---

    // --- v2-simest ---
    /** Draws one "Webcam" frame into {@code img} (320 x 240): the scene, then {@code clock} and the blob count. */
    void paintWebcam(BufferedImage img, String clock) {
        Graphics2D g = img.createGraphics();
        try {
            double t = color.sceneTime();
            paintWebcamScene(g, W, H, t < 0 ? 0 : t, W / (double) color.width);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setFont(new Font(Font.MONOSPACED, Font.PLAIN, 11));
            g.setColor(new Color(220, 220, 220));
            g.drawString("WEBCAM (SIM) " + clock, 6, 14);
            int n = color.boxesPublished();
            g.drawString(n == 0 ? "no game piece in range"
                    : n + (n == 1 ? " game piece" : " game pieces") + " in range", 6, 232);
        } finally {
            g.dispose();
        }
    }

    /**
     * Draws the color target's scene at sim time {@code t}: the wall, the floor, and each game piece as a flat oval in
     * its color, without antialiasing (so every pixel of a piece has exactly its color), on a {@code w} x {@code h}
     * image. {@code scale} is image pixels per camera pixel (1 for the image the sim thresholds).
     */
    static void paintWebcamScene(Graphics2D g, int w, int h, double t, double scale) {
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_OFF);
        g.setColor(new Color(SimColorTarget.WALL_RGB));
        g.fillRect(0, 0, w, h);
        int floor = (int) Math.round(SimColorTarget.FLOOR_Y * scale);
        g.setColor(new Color(SimColorTarget.FLOOR_RGB));
        g.fillRect(0, floor, w, h - floor);
        int[] r = new int[4];
        for (int i = 0; i < SimColorTarget.PIECES; i++) {
            SimColorTarget.pieceRect(i, t, r);
            g.setColor(new Color(SimColorTarget.PIECE_RGB[i]));
            g.fillOval((int) Math.round(r[0] * scale), (int) Math.round(r[1] * scale),
                    (int) Math.round(r[2] * scale), (int) Math.round(r[3] * scale));
        }
    }
    // --- end v2-simest ---
}
