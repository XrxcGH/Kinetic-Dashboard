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

/** Fake Limelight MJPEG stream (multipart/x-mixed-replace, about 10 fps) drawn from the simulator state. */
final class FakeCamera implements HttpHandler {
    private static final String BOUNDARY = "kineticframe";
    private final KineticSim sim;

    FakeCamera(KineticSim sim) {
        this.sim = sim;
    }

    @Override
    public void handle(HttpUtil.Request req, OutputStream out) throws IOException {
        HttpUtil.writeHead(out, 200, "multipart/x-mixed-replace; boundary=" + BOUNDARY, -1, null);
        out.flush();
        BufferedImage img = new BufferedImage(320, 240, BufferedImage.TYPE_INT_RGB);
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
            g.drawString("LIMELIGHT (SIM)  " + fmt.format(new Date()), 6, 14);
            g.drawString(sim.llValid ? String.format("tags %d  tx %6.2f  ty %6.2f  ta %5.2f", ids.length, tx, ty, ta)
                    : "no target", 6, 232);
        } finally {
            g.dispose();
        }
        ByteArrayOutputStream bo = new ByteArrayOutputStream(16384);
        ImageIO.write(img, "jpg", bo);
        return bo.toByteArray();
    }
}
