// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LimelightApi;
import com.kinetic.core.TopicStore;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's fake Limelight REST server: every endpoint Kinetic's proxy allows, answered on
 * 127.0.0.1 and an ephemeral port, directly and through Kinetic's port; pipeline-switch changing what the sim publishes
 * as Limelight/pipeline; and results built from what the sim saw. Run by robot/sim/run-sim-tests.ps1 (or .sh).
 */
public class FakeLimelightApiTest {
    private FakeLimelightApi fake;
    private volatile FakeLimelightApi.Snapshot snapshot;
    private KineticCore core;

    @Before
    public void setUp() throws IOException {
        fake = new FakeLimelightApi(new FakeLimelightApi.Source() {
            @Override
            public FakeLimelightApi.Snapshot snapshot() {
                return snapshot;
            }
        });
    }

    @After
    public void tearDown() throws IOException {
        fake.close();
        if (core != null) core.stop();
    }

    /** One HTTP request; returns {status, content type, body}. */
    static String[] http(int port, String method, String target, String body) throws IOException {
        Socket s = new Socket("127.0.0.1", port);
        try {
            s.setSoTimeout(10000);
            byte[] b = body == null ? new byte[0] : body.getBytes("UTF-8");
            String head = method + " " + target + " HTTP/1.1\r\nHost: x\r\n"
                    + (body == null ? "" : "Content-Length: " + b.length + "\r\n") + "\r\n";
            OutputStream o = s.getOutputStream();
            o.write(head.getBytes("UTF-8"));
            o.write(b);
            o.flush();
            InputStream in = s.getInputStream();
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) all.write(buf, 0, n);
            String text = new String(all.toByteArray(), "UTF-8");
            int split = text.indexOf("\r\n\r\n");
            String headers = split < 0 ? text : text.substring(0, split);
            String type = null;
            for (String line : headers.split("\r\n")) {
                if (line.toLowerCase().startsWith("content-type:")) type = line.substring(13).trim();
            }
            String code = headers.split("\r\n")[0].split(" ")[1];
            return new String[]{code, type, split < 0 ? "" : text.substring(split + 4)};
        } finally {
            s.close();
        }
    }

    private String[] direct(String method, String target, String body) throws IOException {
        return http(fake.port(), method, target, body);
    }

    private static Map<String, Object> json(String[] answer) {
        assertTrue(answer[1], answer[1].startsWith("application/json"));
        return Json.parseObject(answer[2]);
    }

    private static double num(Map<String, Object> m, String k) {
        return ((Number) m.get(k)).doubleValue();
    }

    /** A snapshot with tag 20 in view: its camera-frame position, angles, area, and corners. */
    static FakeLimelightApi.Snapshot seeing20() {
        double[] row = new double[FakeLimelightApi.ROW_LENGTH];
        row[FakeLimelightApi.ROW_TX] = 1.5;
        row[FakeLimelightApi.ROW_TY] = -2.25;
        row[FakeLimelightApi.ROW_AREA_PX] = 3072; // 1% of 640 x 480
        row[FakeLimelightApi.ROW_X] = 1;
        row[FakeLimelightApi.ROW_Y] = 40;
        row[FakeLimelightApi.ROW_Z] = 10;
        row[FakeLimelightApi.ROW_YAW] = 5;
        double[] corners = {300, 200, 340, 200, 340, 240, 300, 240};
        System.arraycopy(corners, 0, row, FakeLimelightApi.ROW_CORNERS, 8);
        return new FakeLimelightApi.Snapshot(12340, true, 1.5, -2.25, 0.8, 21.5, 640, 480, new int[]{20},
                new double[][]{row}, new double[]{-24, 36, 90});
    }

    @Test
    public void listensOnLoopbackAndAnEphemeralPort() throws IOException {
        assertTrue(fake.port() > 0);
        FakeLimelightApi other = new FakeLimelightApi(new FakeLimelightApi.Source() {
            @Override
            public FakeLimelightApi.Snapshot snapshot() {
                return null;
            }
        });
        try {
            assertNotEquals(fake.port(), other.port());
        } finally {
            other.close();
        }
        assertEquals(0, fake.pipeline());
    }

    @Test
    public void statusAndHwreportAnswerDemoValues() throws IOException {
        Map<String, Object> st = json(direct("GET", "/status", null));
        assertTrue(num(st, "temp") > 30 && num(st, "temp") < 60);
        assertTrue(num(st, "cpu") > 0 && num(st, "cpu") < 100);
        assertEquals(50, num(st, "fps"), 0);
        assertEquals(0, num(st, "pipelineIndex"), 0);
        assertEquals("pipe_fiducial", st.get("pipelineType"));
        assertEquals(Boolean.TRUE, st.get("simulated"));
        Map<String, Object> hw = json(direct("GET", "/hwreport", null));
        assertEquals("Limelight 3A (simulated)", hw.get("hwType"));
        assertEquals(Boolean.TRUE, hw.get("simulated"));
    }

    @Test
    public void resultsComeFromWhatTheSimSaw() throws IOException {
        // before the first loop, and without a target: no target and no fiducials
        Map<String, Object> r = json(direct("GET", "/results", null));
        assertEquals(0, num(r, "v"), 0);
        assertEquals(0, ((List<?>) r.get("Fiducial")).size());

        snapshot = seeing20();
        r = json(direct("GET", "/results", null));
        assertEquals(1, num(r, "v"), 0);
        assertEquals(0, num(r, "pID"), 0);
        assertEquals(12340, num(r, "ts"), 0);
        assertEquals(21.5, num(r, "tl"), 0);
        assertEquals(1.5, num(r, "tx"), 0);
        assertEquals(-2.25, num(r, "ty"), 0);
        assertEquals(0.8, num(r, "ta"), 0);
        List<?> fid = (List<?>) r.get("Fiducial");
        assertEquals(1, fid.size());
        @SuppressWarnings("unchecked")
        Map<String, Object> f = (Map<String, Object>) fid.get(0);
        assertEquals(20, num(f, "fID"), 0);
        assertEquals("36H11", f.get("fam"));
        assertEquals(1.5, num(f, "tx"), 0);
        assertEquals(1.0, num(f, "ta"), 1e-9);
        assertEquals(320, num(f, "txp"), 0);
        assertEquals(220, num(f, "typ"), 0);
        assertEquals(4, ((List<?>) f.get("pts")).size());
        // camera space in meters: x right, y down, z forward
        List<?> t6 = (List<?>) f.get("t6t_cs");
        assertEquals(0.025, ((Number) t6.get(0)).doubleValue(), 1e-3);
        assertEquals(-0.254, ((Number) t6.get(1)).doubleValue(), 1e-3);
        assertEquals(1.016, ((Number) t6.get(2)).doubleValue(), 1e-3);
        List<?> bot = (List<?>) r.get("botpose");
        assertEquals(-0.61, ((Number) bot.get(0)).doubleValue(), 1e-3);
        assertEquals(0.914, ((Number) bot.get(1)).doubleValue(), 1e-3);
        assertEquals(90, ((Number) bot.get(5)).doubleValue(), 0);
        assertEquals(1, num(r, "botpose_tagcount"), 0);

        // a target but no robot pose yet: no botpose
        FakeLimelightApi.Snapshot s = seeing20();
        snapshot = new FakeLimelightApi.Snapshot(s.timeMs, true, s.tx, s.ty, s.ta, s.latencyMs, s.imageW, s.imageH,
                s.ids, s.tags, null);
        r = json(direct("GET", "/results", null));
        assertEquals(1, num(r, "v"), 0);
        assertTrue(!r.containsKey("botpose") && !r.containsKey("botpose_tagcount"));
    }

    @Test
    public void pipelinesListAndSwitch() throws IOException {
        Map<String, Object> p = json(direct("GET", "/pipeline-atindex?index=2", null));
        assertEquals(2, num(p, "index"), 0);
        assertEquals(FakeLimelightApi.PIPELINES[2][0], p.get("desc"));
        assertEquals("pipe_color", p.get("pipeline_type"));
        assertEquals(0, num(json(direct("GET", "/pipeline-atindex", null)), "index"), 0); // the active one
        assertEquals("Pipeline_Name", json(direct("GET", "/pipeline-atindex?index=9", null)).get("desc")); // not set up
        assertEquals("400", direct("GET", "/pipeline-atindex?index=10", null)[0]);
        assertEquals("400", direct("GET", "/pipeline-atindex?index=x", null)[0]);

        Map<String, Object> sw = json(direct("POST", "/pipeline-switch?index=1", ""));
        assertEquals(1, num(sw, "pipelineIndex"), 0);
        assertEquals(1, fake.pipeline());
        assertEquals(1, num(json(direct("GET", "/status", null)), "pipelineIndex"), 0);
        assertEquals(1, num(json(direct("GET", "/pipeline-atindex", null)), "index"), 0);
        snapshot = seeing20();
        assertEquals(1, num(json(direct("GET", "/results", null)), "pID"), 0);
        // the index in the body also works; a bad one changes nothing
        json(direct("POST", "/pipeline-switch", "2"));
        assertEquals(2, fake.pipeline());
        assertEquals("400", direct("POST", "/pipeline-switch?index=-1", "")[0]);
        assertEquals("400", direct("POST", "/pipeline-switch", null)[0]);
        assertEquals(2, fake.pipeline());
    }

    @Test
    public void snapshotsAnswerOkAndOtherRequestsAreRefused() throws IOException {
        String[] snap = direct("POST", "/capture-snapshot", "");
        assertEquals("200", snap[0]);
        assertEquals("OK", snap[2]);
        assertEquals("405", direct("GET", "/pipeline-switch?index=1", null)[0]);
        assertEquals("405", direct("POST", "/status", "")[0]);
        assertEquals("404", direct("GET", "/cal-default", null)[0]);
        assertEquals(0, fake.pipeline());
    }

    /** A proxy on a fresh Kinetic core, pointed at the fake the way SimLimelight.startFakeLimelight does it. */
    private int kineticPortWithProxy() throws IOException {
        core = new KineticCore();
        core.start(0, null);
        LimelightApi api = new LimelightApi(core, fake.port());
        api.setHost("127.0.0.1");
        api.register();
        return core.port();
    }

    @Test
    public void theProxyAnswersThroughKineticsPort() throws IOException {
        int port = kineticPortWithProxy();
        snapshot = seeing20();
        Map<String, Object> st = json(http(port, "GET", "/limelight/api/status", null));
        assertEquals(Boolean.TRUE, st.get("simulated"));
        Map<String, Object> r = json(http(port, "GET", "/limelight/api/results", null));
        assertEquals(1, num(r, "v"), 0);
        assertEquals("200", http(port, "GET", "/limelight/api/hwreport", null)[0]);
        assertEquals("200", http(port, "GET", "/limelight/api/pipeline-atindex?index=1", null)[0]);
        assertEquals("200", http(port, "POST", "/limelight/api/pipeline-switch?index=2", "")[0]);
        assertEquals(2, fake.pipeline());
        assertEquals("OK", http(port, "POST", "/limelight/api/capture-snapshot", "")[2]);
        // the proxy's allow-list still applies
        assertEquals("403", http(port, "GET", "/limelight/api/cal-default", null)[0]);
    }

    @Test
    public void withoutTheFakeTheRobotHasNoLimelightProxy() throws IOException {
        core = new KineticCore();
        core.start(0, null);
        String[] a = http(core.port(), "GET", "/limelight/api/status", null);
        assertEquals("404", a[0]);
        assertTrue(a[2], a[2].contains("no Limelight proxy"));
    }

    /** A demo robot as KineticSim.run sets it up, with the simulated camera. */
    private static KineticSim demo() {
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
        s.vision.setUpSimCamera();
        return s;
    }

    @Test
    public void aPipelineSwitchChangesTheSimsPipelineTopic() throws IOException {
        KineticSim s = demo();
        SimRoute.alliance();
        TopicStore store = KineticCore.get().topics();
        s.step(0);
        assertEquals(0.0, store.get("Limelight/pipeline").value()); // no fake: pipeline 0, as before
        s.vision.fakeLimelight = fake;
        s.step(1);
        assertEquals(0.0, store.get("Limelight/pipeline").value()); // the fake starts on pipeline 0
        assertEquals("200", direct("POST", "/pipeline-switch?index=2", "")[0]);
        s.step(2);
        assertEquals(2.0, store.get("Limelight/pipeline").value());
        // a fake wired to the sim (as SimLimelight.startFakeLimelight wires it) reads the sim's latest snapshot
        final KineticSim sim = s;
        FakeLimelightApi viaSim = new FakeLimelightApi(new FakeLimelightApi.Source() {
            @Override
            public FakeLimelightApi.Snapshot snapshot() {
                return sim.vision.llView;
            }
        });
        try {
            assertNotNull(s.vision.llView);
            Map<String, Object> r = Json.parseObject(viaSim.answer("GET", "/results", null).body);
            assertEquals(s.vision.llView.valid ? 1 : 0, num(r, "v"), 0);
        } finally {
            viaSim.close();
        }
        json(direct("POST", "/pipeline-switch?index=0", ""));
        s.step(3);
        assertEquals(0.0, store.get("Limelight/pipeline").value());
    }

    @Test
    public void theSimStartsTheFakeAndPointsAProxyAtIt() throws IOException {
        KineticSim s = demo();
        s.vision.startFakeLimelight();
        try {
            assertNotNull(s.vision.fakeLimelight);
            assertTrue(s.vision.fakeLimelight.port() > 0);
            assertEquals(0, s.vision.simPipeline());
        } finally {
            s.vision.fakeLimelight.close();
        }
    }
}
