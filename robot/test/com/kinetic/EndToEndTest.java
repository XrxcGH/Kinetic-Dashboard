package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.AfterClass;
import org.junit.BeforeClass;
import org.junit.Test;

import java.io.File;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** Starts the real server on a random port and talks to it with java.net.http.WebSocket, like the desktop app. */
public class EndToEndTest {
    static File storage;
    static KineticCore core;
    static HttpClient http = HttpClient.newHttpClient();

    /** Tunables fixture for this test. */
    public static class E2EConstants {
        public static final class Shooter {
            public static int SPEED = 1200;
            public static final String MOTOR = "flywheel";
        }
    }

    @BeforeClass
    public static void start() throws Exception {
        storage = Files.createTempDirectory("kinetic-e2e").toFile();
        // write a saved override BEFORE anything is registered or started
        Files.write(new File(storage, "tunables.json").toPath(),
                "{\"EndToEndTest.E2EConstants.Shooter.SPEED\": 1300}".getBytes("UTF-8"));
        // team code may call the API before the server starts (static initializers, early hooks)
        Kinetic.tunables(E2EConstants.class);
        Kinetic.chooser("Auto/Route", new String[]{"Near", "Far", "Park"}, "Near");
        Kinetic.button("Shooter/Record row");
        assertEquals(0.02, Kinetic.number("Tuning/kP", 0.02), 0);
        Kinetic.put("Early/Value", 42.0);
        core = KineticCore.get();
        core.start(0, storage);
        assertEquals("saved override applied at start", 1300, E2EConstants.Shooter.SPEED);
    }

    @AfterClass
    public static void stop() {
        core.stop();
    }

    static final class Client implements WebSocket.Listener {
        final LinkedBlockingQueue<Map<String, Object>> q = new LinkedBlockingQueue<Map<String, Object>>();
        final List<Map<String, Object>> all = new ArrayList<Map<String, Object>>();
        StringBuilder sb = new StringBuilder();
        WebSocket ws;
        final AtomicInteger req = new AtomicInteger(100);

        Client connect() throws Exception {
            ws = http.newWebSocketBuilder().buildAsync(URI.create("ws://localhost:" + core.port() + "/ws"), this)
                    .get(5, TimeUnit.SECONDS);
            return this;
        }

        @Override
        public CompletionStage<?> onText(WebSocket w, CharSequence data, boolean last) {
            sb.append(data);
            if (last) {
                Map<String, Object> m = Json.parseObject(sb.toString());
                sb = new StringBuilder();
                q.add(m);
            }
            w.request(1);
            return null;
        }

        final List<Map<String, Object>> backlog = new ArrayList<Map<String, Object>>();

        /** Next unconsumed message of this type (messages of other types stay available, in order). */
        Map<String, Object> next(String type) throws InterruptedException {
            for (int i = 0; i < backlog.size(); i++) {
                if (type.equals(backlog.get(i).get("t"))) return backlog.remove(i);
            }
            long deadline = System.currentTimeMillis() + 5000;
            while (System.currentTimeMillis() < deadline) {
                Map<String, Object> m = q.poll(100, TimeUnit.MILLISECONDS);
                if (m == null) continue;
                all.add(m);
                if (type.equals(m.get("t"))) return m;
                if (backlog.size() < 20000) backlog.add(m);
            }
            throw new AssertionError("no '" + type + "' message within 5 s");
        }

        /** Next values message containing the topic, returns its value. */
        Object nextValue(String topic) throws InterruptedException {
            long deadline = System.currentTimeMillis() + 5000;
            while (System.currentTimeMillis() < deadline) {
                Map<String, Object> m = next("values");
                @SuppressWarnings("unchecked")
                Map<String, Object> v = (Map<String, Object>) m.get("v");
                if (v.containsKey(topic)) return v.get(topic);
            }
            throw new AssertionError("no value for " + topic);
        }

        Map<String, Object> result(int re) throws InterruptedException {
            while (true) {
                Map<String, Object> m = next("result");
                if (((Number) m.get("re")).intValue() == re) return m;
            }
        }

        int send(String json) throws Exception {
            ws.sendText(json, true).get(5, TimeUnit.SECONDS);
            return 0;
        }

        Map<String, Object> call(String jsonWithoutReq) throws Exception {
            int id = req.incrementAndGet();
            String j = jsonWithoutReq.substring(0, jsonWithoutReq.length() - 1) + ",\"req\":" + id + "}";
            send(j);
            return result(id);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void fullFlow() throws Exception {
        Client c = new Client().connect();
        // initial sequence
        String[] expect = {"hello", "opmodes", "opmodeState", "topics", "values", "tunables", "devices", "gamepadStatus"};
        List<String> got = new ArrayList<String>();
        for (int i = 0; i < expect.length; i++) {
            Map<String, Object> m = c.q.poll(5, TimeUnit.SECONDS);
            assertNotNull("message " + i, m);
            got.add((String) m.get("t"));
            c.all.add(m);
        }
        assertEquals(Arrays.asList(expect), got);
        Map<String, Object> hello = c.all.get(0);
        assertEquals(1L, hello.get("protocol"));
        assertTrue(((String) hello.get("server")).startsWith("kinetic-robot/"));
        Map<String, Object> topics = c.all.get(3);
        boolean chooserFound = false;
        for (Object o : (List<Object>) topics.get("topics")) {
            Map<String, Object> t = (Map<String, Object>) o;
            if ("Auto/Route".equals(t.get("name"))) {
                chooserFound = true;
                assertEquals("chooser", t.get("kind"));
                assertEquals(true, t.get("writable"));
                assertEquals(Arrays.asList("Near", "Far", "Park"), ((Map<String, Object>) t.get("meta")).get("options"));
            }
        }
        assertTrue(chooserFound);
        Map<String, Object> values = (Map<String, Object>) c.all.get(4).get("v");
        assertEquals(42L, values.get("Early/Value"));
        assertEquals("Near", values.get("Auto/Route"));

        // ping
        c.send("{\"t\":\"ping\",\"id\":7}");
        assertEquals(7L, c.next("pong").get("id"));

        // tunable: change, check the field and the broadcast
        Map<String, Object> r = c.call("{\"t\":\"tune\",\"id\":\"EndToEndTest.E2EConstants.Shooter.SPEED\",\"value\":1500}");
        assertEquals(true, r.get("ok"));
        assertEquals(1500, E2EConstants.Shooter.SPEED);
        Map<String, Object> field = (Map<String, Object>) c.next("tunable").get("field");
        assertEquals(1500L, field.get("value"));
        assertEquals(1200L, field.get("defaultValue"));
        assertEquals(true, field.get("saved"));
        r = c.call("{\"t\":\"tune\",\"id\":\"EndToEndTest.E2EConstants.Shooter.MOTOR\",\"value\":\"x\"}");
        assertEquals(false, r.get("ok"));
        assertTrue(((String) r.get("error")).contains("read-only"));
        r = c.call("{\"t\":\"tuneSave\"}");
        assertEquals(true, r.get("ok"));
        assertTrue(new String(Files.readAllBytes(new File(storage, "tunables.json").toPath()), "UTF-8").contains("1500"));

        // chooser from the dashboard; the robot sees it; invalid options are rejected
        r = c.call("{\"t\":\"set\",\"name\":\"Auto/Route\",\"value\":\"Far\"}");
        assertEquals(true, r.get("ok"));
        assertEquals("Far", Kinetic.chooser("Auto/Route", new String[]{"Near", "Far", "Park"}, "Near"));
        assertEquals("Far", c.nextValue("Auto/Route"));
        r = c.call("{\"t\":\"set\",\"name\":\"Auto/Route\",\"value\":\"Moon\"}");
        assertEquals(false, r.get("ok"));
        // robot-side put() keeps it a writable chooser (two-way sync)
        Kinetic.put("Auto/Route", "Park");
        Topic t = core.topics().get("Auto/Route");
        assertEquals("chooser", t.kind());
        assertTrue(t.writable());
        assertEquals("Park", c.nextValue("Auto/Route"));
        assertEquals("Park", Kinetic.chooser("Auto/Route", new String[]{"Near", "Far", "Park"}, "Near"));

        // button: true once per press, then reset to false (and broadcast)
        assertFalse(Kinetic.button("Shooter/Record row"));
        r = c.call("{\"t\":\"set\",\"name\":\"Shooter/Record row\",\"value\":true}");
        assertEquals(true, r.get("ok"));
        assertTrue(Kinetic.button("Shooter/Record row"));
        assertFalse(Kinetic.button("Shooter/Record row"));
        Object bv;
        do {
            bv = c.nextValue("Shooter/Record row");
        } while (Boolean.TRUE.equals(bv));
        assertEquals(false, bv);

        // number
        c.call("{\"t\":\"set\",\"name\":\"Tuning/kP\",\"value\":0.05}");
        assertEquals(0.05, Kinetic.number("Tuning/kP", 0.02), 0);
        r = c.call("{\"t\":\"set\",\"name\":\"Early/Value\",\"value\":1}");
        assertEquals(false, r.get("ok"));
        assertTrue(((String) r.get("error")).contains("read-only"));

        // h history: many samples inside one 20 ms batch
        boolean sawH = false;
        for (int attempt = 0; attempt < 20 && !sawH; attempt++) {
            for (int i = 0; i < 10; i++) Kinetic.put("Fast", (double) i + attempt * 10);
            long deadline = System.currentTimeMillis() + 500;
            while (System.currentTimeMillis() < deadline && !sawH) {
                Map<String, Object> m = c.next("values");
                Map<String, Object> h = (Map<String, Object>) m.get("h");
                if (h != null && h.containsKey("Fast")) {
                    List<Object> samples = (List<Object>) h.get("Fast");
                    assertTrue(samples.size() > 1);
                    List<Object> last = (List<Object>) samples.get(samples.size() - 1);
                    assertEquals(((Number) ((Map<String, Object>) m.get("v")).get("Fast")).doubleValue(),
                            ((Number) last.get(1)).doubleValue(), 0);
                    sawH = true;
                }
                if (((Map<String, Object>) m.get("v")).containsKey("Fast")) break;
            }
        }
        assertTrue("values message with h", sawH);

        // fragmented client message (continuation frames)
        c.ws.sendText("{\"t\":\"ping\",", false).get();
        c.ws.sendText("\"id\":8}", true).get();
        assertEquals(8L, c.next("pong").get("id"));

        // device commands are rejected unless the device tester runs
        r = c.call("{\"t\":\"hwSet\",\"name\":\"flywheel\",\"prop\":\"power\",\"value\":0.5}");
        assertEquals(false, r.get("ok"));
        assertTrue(((String) r.get("error")).contains("Kinetic Device Tester"));

        // notify and selectTab are logs with special sources
        Kinetic.notify("warn", "Low battery", "12.1 V");
        Map<String, Object> log;
        do {
            log = c.next("log");
        } while (!"notify".equals(log.get("src")));
        assertEquals("Low battery\n12.1 V", log.get("msg"));
        assertEquals("warn", log.get("level"));

        // telemetry snapshot + caption topics
        List<String[]> items = new ArrayList<String[]>();
        items.add(new String[]{"Flywheel", "1200 tps"});
        items.add(new String[]{null, "a line"});
        List<Object[]> caps = new ArrayList<Object[]>();
        caps.add(new Object[]{"Flywheel", 1200.0});
        caps.add(new Object[]{"Heading / pitch", "1 / 2"});
        core.publishTelemetry("Test OpMode", items, caps);
        Map<String, Object> tel = c.next("telemetry");
        assertEquals("Test OpMode", tel.get("opMode"));
        List<Object> its = (List<Object>) tel.get("items");
        assertEquals("Flywheel", ((Map<String, Object>) its.get(0)).get("k"));
        assertFalse(((Map<String, Object>) its.get(1)).containsKey("k"));
        assertEquals(1200L, c.nextValue("Telemetry/Flywheel"));
        assertEquals("telemetry", core.topics().get("Telemetry/Flywheel").kind());
        assertNotNull(core.topics().get("Telemetry/Heading ∕ pitch"));

        // layout stored on the robot
        r = c.call("{\"t\":\"layoutPut\",\"layout\":{\"tabs\":[{\"name\":\"Main\",\"w\":[1,2,3]}],\"v\":1}}");
        assertEquals(true, r.get("ok"));
        HttpResponse<String> lay = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + core.port()
                + "/api/layout")).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, lay.statusCode());
        assertEquals("{\"tabs\":[{\"name\":\"Main\",\"w\":[1,2,3]}],\"v\":1}", lay.body());
        assertEquals("*", lay.headers().firstValue("access-control-allow-origin").orElse(""));

        // sync resends the full state
        r = c.call("{\"t\":\"sync\"}");
        assertEquals(true, r.get("ok"));
        c.next("hello");
        c.next("tunables");

        // unknown command
        r = c.call("{\"t\":\"warp\"}");
        assertEquals(false, r.get("ok"));
        c.ws.sendClose(WebSocket.NORMAL_CLOSURE, "bye").get();
    }

    @Test
    public void httpEndpoints() throws Exception {
        HttpResponse<String> info = get("/api/info");
        assertEquals(200, info.statusCode());
        Map<String, Object> m = Json.parseObject(info.body());
        assertFalse(m.containsKey("t"));
        assertEquals(1L, m.get("protocol"));
        assertEquals(404, get("/api/build").statusCode());
        assertEquals(404, get("/api/source.zip").statusCode());
        assertEquals(404, get("/api/nope").statusCode());
        assertEquals(200, get("/").statusCode());
        assertTrue(get("/api/tunables").body().contains("EndToEndTest.E2EConstants.Shooter.SPEED"));
        assertTrue(get("/api/topics").body().contains("\"values\""));
        HttpResponse<String> pre = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + core.port()
                + "/api/info")).method("OPTIONS", HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(204, pre.statusCode());
        assertEquals("*", pre.headers().firstValue("access-control-allow-origin").orElse(""));
    }

    @Test
    @SuppressWarnings("unchecked")
    public void rolesFeaturesAndManifest() throws Exception {
        Client c = new Client().connect();
        Map<String, Object> hello = c.next("hello");
        Map<String, Object> features = (Map<String, Object>) hello.get("features");
        assertEquals(true, features.get("competitionMode"));
        assertEquals(true, features.get("liveTuning"));
        assertEquals(true, features.get("roles"));
        Map<String, Object> tun = c.next("tunables");
        assertEquals("kinetic-tuning/1", tun.get("protocol"));
        assertTrue(tun.containsKey("overrides"));
        assertTrue(tun.containsKey("snapshot"));
        // a builder's role meta arrives in the announce
        Kinetic.mechanism("E2EMech").units("ticks/s").setpoint(1200).send();
        Map<String, Object> meta = null;
        long deadline = System.currentTimeMillis() + 5000;
        while (meta == null && System.currentTimeMillis() < deadline) {
            Map<String, Object> ann = c.next("announce");
            for (Object o : (List<Object>) ann.get("topics")) {
                Map<String, Object> t = (Map<String, Object>) o;
                if ("E2EMech/Setpoint".equals(t.get("name"))) meta = (Map<String, Object>) t.get("meta");
            }
        }
        assertNotNull(meta);
        assertEquals("setpoint", meta.get("role"));
        assertEquals("E2EMech", meta.get("group"));
        assertEquals("ticks/s", meta.get("units"));
        assertEquals(1200L, c.nextValue("E2EMech/Setpoint"));
        Map<String, Object> api = Json.parseObject(get("/api/tunables").body());
        assertEquals("kinetic-tuning/1", api.get("protocol"));
        assertTrue(api.containsKey("groups"));
        c.ws.sendClose(WebSocket.NORMAL_CLOSURE, "bye").get();
    }

    static HttpResponse<String> get(String path) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + core.port() + path)).build(),
                HttpResponse.BodyHandlers.ofString());
    }
}
