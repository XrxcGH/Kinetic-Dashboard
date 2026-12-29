// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.HttpUtil;
import com.kinetic.core.Json;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The simulator's fake Limelight REST server: the endpoints Kinetic's Limelight proxy allows, on
 * 127.0.0.1 and an ephemeral port (so simulators started side by side never collide). {@link KineticSim} points a
 * {@link com.kinetic.core.LimelightApi} at it, so the app reaches it through Kinetic's port at
 * {@code /limelight/api/<path>}, as it reaches a real Limelight 3A on a robot.
 *
 * <ul>
 *   <li>GET {@code status}: demo temperature, CPU, RAM, fps, and the active pipeline.</li>
 *   <li>GET {@code results}: the Limelight's latest results, built from what the simulator published last loop
 *       ({@link Snapshot}: the Limelight block and the simulated camera), with Limelight's JSON key names.</li>
 *   <li>GET {@code hwreport}: a demo hardware report.</li>
 *   <li>GET {@code pipeline-atindex?index=N}: one of {@link #PIPELINES}, three generic demo pipelines and seven
 *       that nobody has set up (the active one without an index).</li>
 *   <li>POST {@code pipeline-switch?index=N}: sets the active pipeline; the simulator publishes it as
 *       {@code Limelight/pipeline} on its next loop.</li>
 *   <li>POST {@code capture-snapshot}: answers OK (nothing is saved).</li>
 * </ul>
 *
 * Requests are answered one at a time on one daemon thread (each answer is immediate), with a 3 s read timeout.
 * Every value is a demo value for a demo robot, labeled {@code "simulated": true}.
 */
final class FakeLimelightApi implements Closeable {
    /**
     * The Limelight's ten pipeline slots: {description, Limelight pipeline type}. Three demo pipelines, then slots nobody
     * has set up, with the Limelight's default name. Pipeline 0 is active at start.
     */
    static final String[][] PIPELINES = {
            {"AprilTags with a 3D robot pose (demo)", "pipe_fiducial"},
            {"AprilTags for 2D aiming (demo)", "pipe_fiducial"},
            {"Color blob (demo)", "pipe_color"},
            {"Pipeline_Name", "pipe_fiducial"},
            {"Pipeline_Name", "pipe_fiducial"},
            {"Pipeline_Name", "pipe_fiducial"},
            {"Pipeline_Name", "pipe_fiducial"},
            {"Pipeline_Name", "pipe_fiducial"},
            {"Pipeline_Name", "pipe_fiducial"},
            {"Pipeline_Name", "pipe_fiducial"},
    };
    /** The largest request body read, in bytes. */
    static final int MAX_BODY_BYTES = 64 * 1024;
    /** Read timeout of one request, in milliseconds. */
    static final int READ_TIMEOUT_MS = 3000;
    static final double METERS_PER_INCH = 0.0254;

    /** What the simulator saw on its last loop; never changed once made. */
    static final class Snapshot {
        /** The simulator's clock when it was made, milliseconds. */
        final long timeMs;
        final boolean valid;
        /** The Limelight block's target angles (degrees) and area (percent of the image). */
        final double tx, ty, ta;
        /** The Limelight's latency, milliseconds. */
        final double latencyMs;
        /** The camera image size, pixels. */
        final int imageW, imageH;
        /** The ids of the tags reported (the published detections), nearest first. */
        final int[] ids;
        /**
         * One row per id (null when the camera did not measure it): {@link #ROW_TX} ... {@link #ROW_CORNERS} + 7.
         * Angles in degrees, positions in inches (camera frame: x right, y forward, z up), corners in image pixels.
         */
        final double[][] tags;
        /** The robot pose the Limelight reports (FTC frame: x, y in inches, heading in degrees), or null. */
        final double[] robotPose;
        /** The field's side, inches: {@code botpose_wpiblue} and {@code botpose_wpired} measure from its corners. */
        final double fieldIn;

        Snapshot(long timeMs, boolean valid, double tx, double ty, double ta, double latencyMs, int imageW, int imageH,
                int[] ids, double[][] tags, double[] robotPose) {
            this(timeMs, valid, tx, ty, ta, latencyMs, imageW, imageH, ids, tags, robotPose, KineticSim.FIELD);
        }

        Snapshot(long timeMs, boolean valid, double tx, double ty, double ta, double latencyMs, int imageW, int imageH,
                int[] ids, double[][] tags, double[] robotPose, double fieldIn) {
            this.timeMs = timeMs;
            this.valid = valid;
            this.tx = tx;
            this.ty = ty;
            this.ta = ta;
            this.latencyMs = latencyMs;
            this.imageW = imageW;
            this.imageH = imageH;
            this.ids = ids;
            this.tags = tags;
            this.robotPose = robotPose;
            this.fieldIn = fieldIn;
        }
    }

    /**
     * Indexes into a {@link Snapshot#tags} row; {@link #ROW_RANGE} is the camera to the tag center (inches) and
     * {@link #ROW_FIELD_X} to {@code ROW_FIELD_X + 2} the tag center in the sim's field frame (inches).
     */
    static final int ROW_TX = 0, ROW_TY = 1, ROW_AREA_PX = 2, ROW_X = 3, ROW_Y = 4, ROW_Z = 5, ROW_YAW = 6,
            ROW_PITCH = 7, ROW_ROLL = 8, ROW_CORNERS = 9, ROW_RANGE = 17, ROW_FIELD_X = 18, ROW_LENGTH = 21;

    /** Where the server reads the simulator's latest {@link Snapshot}. */
    interface Source {
        /** The latest snapshot, or null before the first loop. */
        Snapshot snapshot();
    }

    private final ServerSocket server;
    private final Source source;
    private final long startMs = System.currentTimeMillis();
    private volatile int pipeline;

    /**
     * Starts the server on 127.0.0.1 and an ephemeral port ({@link #port()}).
     *
     * @param source where it reads the simulator's latest snapshot (may answer null)
     * @throws IOException when no port can be bound
     */
    FakeLimelightApi(Source source) throws IOException {
        this.source = source;
        server = new ServerSocket();
        server.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 16);
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                serve();
            }
        }, "sim-fake-limelight");
        t.setDaemon(true);
        t.start();
    }

    /** The port the server listens on (127.0.0.1). */
    int port() {
        return server.getLocalPort();
    }

    /**
     * The active pipeline index (0 at start). The simulator reads it once per loop on its own thread and publishes it
     * as {@code Limelight/pipeline}.
     */
    int pipeline() {
        return pipeline;
    }

    @Override
    public void close() throws IOException {
        server.close();
    }

    private void serve() {
        while (!server.isClosed()) {
            Socket s;
            try {
                s = server.accept();
            } catch (IOException e) {
                return; // closed
            }
            try {
                s.setSoTimeout(READ_TIMEOUT_MS);
                InputStream in = s.getInputStream();
                HttpUtil.Request req = HttpUtil.readRequest(in);
                if (req == null) continue;
                long n = HttpUtil.contentLength(req);
                OutputStream out = s.getOutputStream();
                if (n > MAX_BODY_BYTES || n == -2) {
                    HttpUtil.sendText(out, 413, "The simulator's fake Limelight reads bodies up to 64 KB");
                    continue;
                }
                if (n > 0) req.body = HttpUtil.readBody(in, (int) n);
                Answer a = answer(req.method, req.path, req);
                HttpUtil.send(out, a.code, a.type, a.body.getBytes("UTF-8"));
            } catch (IOException ignored) {
                // a client that went away or sent nothing in time
            } catch (RuntimeException e) {
                System.err.println("The fake Limelight failed to answer a request: " + e);
            } finally {
                try {
                    s.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    /** One answer: the status code, content type, and body. */
    static final class Answer {
        final int code;
        final String type, body;

        Answer(int code, String type, String body) {
            this.code = code;
            this.type = type;
            this.body = body;
        }

        static Answer json(int code, Object value) {
            return new Answer(code, "application/json; charset=utf-8", Json.write(value));
        }

        static Answer text(int code, String text) {
            return new Answer(code, "text/plain; charset=utf-8", text);
        }
    }

    /**
     * The answer to one request.
     *
     * @param method the HTTP method, upper case
     * @param path   the request path, such as {@code /status}
     * @param req    the request, for its query parameters (may be null: no parameters)
     */
    Answer answer(String method, String path, HttpUtil.Request req) {
        String p = path == null ? "" : path;
        while (p.startsWith("/")) p = p.substring(1);
        while (p.endsWith("/")) p = p.substring(0, p.length() - 1);
        boolean get = "GET".equals(method), post = "POST".equals(method);
        if (p.equals("status") || p.equals("results") || p.equals("hwreport") || p.equals("pipeline-atindex")) {
            if (!get) return Answer.text(405, "Use GET for " + p);
            if (p.equals("status")) return Answer.json(200, status());
            if (p.equals("results")) return Answer.json(200, results(source.snapshot()));
            if (p.equals("hwreport")) return Answer.json(200, hwreport());
            String index = req == null ? null : req.param("index");
            if (index == null || index.isEmpty()) return Answer.json(200, pipelineInfo(pipeline));
            Integer i = pipelineIndex(index);
            if (i == null) return badIndex(index);
            return Answer.json(200, pipelineInfo(i));
        }
        if (p.equals("pipeline-switch") || p.equals("capture-snapshot")) {
            if (!post) return Answer.text(405, "Use POST for " + p);
            if (p.equals("capture-snapshot")) return Answer.text(200, "OK");
            String index = req == null ? null : req.param("index");
            if (index == null && req != null && req.body != null) {
                try {
                    index = new String(req.body, "UTF-8").trim();
                } catch (IOException e) {
                    index = null;
                }
            }
            Integer i = index == null ? null : pipelineIndex(index);
            if (i == null) return badIndex(index);
            pipeline = i;
            return Answer.json(200, Json.obj("result", "OK", "pipelineIndex", i, "simulated", true));
        }
        return Answer.text(404, "The simulator's fake Limelight has no " + method + " /" + p);
    }

    private static Answer badIndex(String index) {
        return Answer.text(400, "The pipeline index must be a whole number from 0 to " + (PIPELINES.length - 1)
                + (index == null ? " (send it as ?index=N)" : ", not \"" + index + "\""));
    }

    /** A pipeline index from text, or null when it is not one of {@link #PIPELINES}. */
    static Integer pipelineIndex(String text) {
        try {
            int i = Integer.parseInt(text.trim());
            return i >= 0 && i < PIPELINES.length ? i : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private double uptimeSec() {
        return (System.currentTimeMillis() - startMs) / 1000.0;
    }

    /** Demo status values: the temperature warms up over a few minutes; nothing here draws a random number. */
    Map<String, Object> status() {
        double up = uptimeSec();
        int p = pipeline;
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("name", "limelight");
        m.put("hwType", "Limelight 3A (simulated)");
        m.put("temp", round1(41 + 7 * (1 - Math.exp(-up / 240)) + 0.4 * Math.sin(up / 17)));
        m.put("cpu", round1(24 + 5 * Math.sin(up / 7)));
        m.put("ram", round1(38 + 2 * Math.sin(up / 31)));
        m.put("fps", 50.0);
        m.put("cameraFPS", 50.0);
        m.put("pipelineIndex", p);
        m.put("pipelineType", PIPELINES[p][1]);
        m.put("snapshotMode", 0);
        m.put("ignoreNT", 0);
        m.put("simulated", true);
        return m;
    }

    /** A demo hardware report. */
    Map<String, Object> hwreport() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("hwType", "Limelight 3A (simulated)");
        m.put("camera", SimCamera.LIMELIGHT_3A);
        m.put("resolution", new int[]{640, 480});
        m.put("fovDeg", new double[]{54.5, 42});
        m.put("uptimeSec", Math.round(uptimeSec()));
        m.put("storageFreeMB", 3500);
        m.put("simulated", true);
        return m;
    }

    /** One demo pipeline's settings. */
    static Map<String, Object> pipelineInfo(int i) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("index", i);
        m.put("desc", PIPELINES[i][0]);
        m.put("pipeline_type", PIPELINES[i][1]);
        if ("pipe_fiducial".equals(PIPELINES[i][1])) {
            m.put("fiducial_type", "aprilClassic36h11");
            m.put("fiducial_size", 165.1); // millimeters (6.5 in)
        }
        m.put("cam_exposure", 1200);
        m.put("pipeline_res", 0);
        m.put("simulated", true);
        return m;
    }

    /**
     * The Limelight's results, with Limelight's JSON key names: {@code pID}, {@code pTYPE}, {@code tl},
     * {@code ts}, {@code v}, {@code tx}, {@code ty}, {@code txnc}, {@code tync}, {@code ta}; {@code botpose} (meters
     * and degrees, FTC frame: x, y, z, roll, pitch, yaw) with {@code botpose_wpiblue} and {@code botpose_wpired} (the
     * same pose measured from the field's corners, as Limelight does for its field map: blue from the corner at
     * negative x and y, red from the opposite corner and turned a half turn), {@code botpose_tagcount},
     * {@code botpose_span} (meters between the farthest two tags), {@code botpose_avgdist} (meters, camera to tag), and
     * {@code botpose_avgarea} (percent of the image); and one {@code Fiducial} entry per reported tag ({@code fID},
     * {@code fam}, {@code tx}, {@code ty}, {@code tx_nocross}, {@code ty_nocross}, {@code ta}, {@code txp},
     * {@code typ}, {@code pts} in image pixels, and {@code t6t_cs}: the tag in camera space, meters, x right, y down,
     * z forward, then pitch, yaw, and roll in degrees). The crosshair is the image center (the principal point), so the
     * no-crosshair angles equal tx and ty.
     */
    Map<String, Object> results(Snapshot s) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        int p = pipeline;
        m.put("pID", p);
        m.put("pTYPE", PIPELINES[p][1]);
        boolean valid = s != null && s.valid;
        m.put("ts", s == null ? 0 : s.timeMs);
        m.put("tl", s == null ? 0.0 : s.latencyMs);
        m.put("v", valid ? 1 : 0);
        m.put("tx", valid ? round3(s.tx) : 0.0);
        m.put("ty", valid ? round3(s.ty) : 0.0);
        m.put("txnc", valid ? round3(s.tx) : 0.0);
        m.put("tync", valid ? round3(s.ty) : 0.0);
        m.put("ta", valid ? round3(s.ta) : 0.0);
        List<Object> fiducials = new ArrayList<Object>();
        if (valid) {
            double imageArea = Math.max(1, (double) s.imageW * s.imageH);
            double distSum = 0, areaSum = 0, spanIn = 0;
            int measured = 0;
            for (int i = 0; i < s.ids.length; i++) {
                double[] r = i < s.tags.length ? s.tags[i] : null;
                Map<String, Object> f = new LinkedHashMap<String, Object>();
                f.put("fID", s.ids[i]);
                f.put("fam", "36H11");
                if (r != null) {
                    double ta = 100 * r[ROW_AREA_PX] / imageArea;
                    measured++;
                    distSum += r[ROW_RANGE];
                    areaSum += ta;
                    for (int j = 0; j < i; j++) {
                        double[] q = j < s.tags.length ? s.tags[j] : null;
                        if (q == null) continue;
                        spanIn = Math.max(spanIn, Math.sqrt(sq(r[ROW_FIELD_X] - q[ROW_FIELD_X])
                                + sq(r[ROW_FIELD_X + 1] - q[ROW_FIELD_X + 1])
                                + sq(r[ROW_FIELD_X + 2] - q[ROW_FIELD_X + 2])));
                    }
                    f.put("tx", round3(r[ROW_TX]));
                    f.put("ty", round3(r[ROW_TY]));
                    f.put("tx_nocross", round3(r[ROW_TX]));
                    f.put("ty_nocross", round3(r[ROW_TY]));
                    f.put("ta", round3(ta));
                    double u = 0, v = 0;
                    List<Object> pts = new ArrayList<Object>();
                    for (int k = 0; k < 4; k++) {
                        double cu = r[ROW_CORNERS + 2 * k], cv = r[ROW_CORNERS + 2 * k + 1];
                        u += cu / 4;
                        v += cv / 4;
                        pts.add(new double[]{round1(cu), round1(cv)});
                    }
                    f.put("txp", round1(u));
                    f.put("typ", round1(v));
                    f.put("pts", pts);
                    f.put("t6t_cs", new double[]{round3(r[ROW_X] * METERS_PER_INCH),
                            round3(-r[ROW_Z] * METERS_PER_INCH), round3(r[ROW_Y] * METERS_PER_INCH),
                            round1(r[ROW_PITCH]), round1(r[ROW_YAW]), round1(r[ROW_ROLL])});
                }
                fiducials.add(f);
            }
            if (s.robotPose != null) {
                double x = s.robotPose[0], y = s.robotPose[1], yaw = s.robotPose[2], half = s.fieldIn / 2;
                m.put("botpose", botpose(x, y, yaw));
                m.put("botpose_wpiblue", botpose(x + half, y + half, yaw));
                m.put("botpose_wpired", botpose(half - x, half - y, wrapDeg(yaw + 180)));
                m.put("botpose_tagcount", s.ids.length);
                m.put("botpose_span", round3(spanIn * METERS_PER_INCH));
                m.put("botpose_avgdist", measured > 0 ? round3(distSum / measured * METERS_PER_INCH) : 0.0);
                m.put("botpose_avgarea", measured > 0 ? round3(areaSum / measured) : 0.0);
            }
        }
        m.put("Fiducial", fiducials);
        m.put("simulated", true);
        return m;
    }

    /** A Limelight botpose array: x, y, z (meters, from inches), roll, pitch, yaw (degrees); the robot is level. */
    private static double[] botpose(double xIn, double yIn, double yawDeg) {
        return new double[]{round3(xIn * METERS_PER_INCH), round3(yIn * METERS_PER_INCH), 0, 0, 0, round1(yawDeg)};
    }

    /** An angle wrapped into (-180, 180], degrees. */
    static double wrapDeg(double deg) {
        double d = deg % 360;
        if (d > 180) d -= 360;
        if (d <= -180) d += 360;
        return d;
    }

    private static double sq(double v) {
        return v * v;
    }

    private static double round1(double v) {
        return Math.round(v * 10) / 10.0;
    }

    private static double round3(double v) {
        return Math.round(v * 1000) / 1000.0;
    }

    @Override
    public String toString() {
        return String.format(Locale.US, "fake Limelight on 127.0.0.1:%d, pipeline %d", port(), pipeline);
    }
}
