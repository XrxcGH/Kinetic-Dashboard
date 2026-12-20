package com.kinetic.desktop.host;

import com.kinetic.core.Json;
import com.kinetic.desktop.physics.MechanismTuningEndToEndTest;
import com.kinetic.desktop.physics.SimPhysics;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;

/**
 * {@link MechanismTuningEndToEndTest.Host} over the real host: {@link HostMain} in its own JVM, as the app starts it, in
 * real time with the lift fixture's sim file and its configuration ({@code lift-robot.xml}), and Kinetic's library on
 * the class path as a team that installed it has (so Kinetic's Mechanism Tuning OpMode is listed). Protocol messages go
 * over a WebSocket to the core, as the app sends them. The test's own {@link SimPhysics} gives the truth: the host binds
 * the same sim file, so its plant has the same values.
 */
public final class MechanismTuningHost implements MechanismTuningEndToEndTest.Host {
    private final List<String> lines = new CopyOnWriteArrayList<String>();
    /** Everything the core sent but replies, oldest first (guarded by itself; thousands of sample batches). */
    private final List<Map<String, Object>> received = new ArrayList<Map<String, Object>>();
    private final Map<Integer, Map<String, Object>> replies = new ConcurrentHashMap<Integer, Map<String, Object>>();
    private Process process;
    private Writer stdin;
    private Socket socket;
    private OutputStream ws;
    private final SecureRandom random = new SecureRandom();
    private int req;

    @Override
    public void start(SimPhysics physics, String opMode) throws Exception {
        String java = new File(new File(System.getProperty("java.home"), "bin"), "java").getPath();
        File testDir = new File(System.getProperty("kinetic.desktop.testDir"));
        File dir = new File(testDir, "com/kinetic/desktop/physics");
        File root = new File(System.getProperty("kinetic.desktop.root"), "mechanism-tuning-e2e");
        int port = freePort(), fallback = freePort();
        List<String> cmd = new ArrayList<String>();
        cmd.add(java);
        cmd.add("-Xmx512m");
        cmd.add("-cp");
        cmd.add(System.getProperty("kinetic.desktop.hostRunCp") + File.pathSeparator + System.getProperty("kinetic.desktop.kineticLib"));
        cmd.add(HostMain.class.getName());
        String[] opts = {
                "--root", root.getPath(),
                "--config", new File(dir, "lift-robot.xml").getPath(),
                "--sim-file", new File(dir, "lift-kinetic-sim.json").getPath(),
                "--motor-catalog", new File(testDir, "../../../app/shared/motorCatalog.json").getPath(),
                "--values", System.getProperty("kinetic.desktop.values"),
                "--web-port", "0",
                "--mode", "realtime",
                "--port", String.valueOf(port), "--fallback-port", String.valueOf(fallback),
                "--run", opMode, "--start-after-ms", "300",
        };
        for (String o : opts) cmd.add(o);
        process = new ProcessBuilder(cmd).redirectErrorStream(true).start();
        Thread reader = new Thread(() -> {
            try (BufferedReader in = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                for (String l; (l = in.readLine()) != null; ) lines.add(l);
            } catch (IOException ignored) {
                // the process ended
            }
        }, "e2e host output");
        reader.setDaemon(true);
        reader.start();
        stdin = new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8);
        await(l -> l.contains("\"event\":\"ready\""), 60);
        await(l -> l.contains("\"event\":\"state\"") && l.contains("\"RUNNING\""), 30);
        connect(port);
    }

    private void connect(int port) throws IOException {
        socket = new Socket("127.0.0.1", port);
        ws = socket.getOutputStream();
        byte[] nonce = new byte[16];
        random.nextBytes(nonce);
        String hello = "GET /ws HTTP/1.1\r\nHost: localhost:" + port + "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + Base64.getEncoder().encodeToString(nonce) + "\r\nSec-WebSocket-Version: 13\r\n\r\n";
        ws.write(hello.getBytes(StandardCharsets.US_ASCII));
        ws.flush();
        final InputStream in = socket.getInputStream();
        String status = readHttpHead(in);
        if (!status.startsWith("HTTP/1.1 101")) throw new IOException("the core refused the WebSocket: " + status);
        Thread t = new Thread(() -> {
            try {
                for (String text; (text = readText(in)) != null; ) {
                    Object o = Json.parse(text);
                    if (o instanceof Map) {
                        @SuppressWarnings("unchecked") Map<String, Object> m = (Map<String, Object>) o;
                        if ("result".equals(m.get("t")) && m.get("re") instanceof Number) {
                            replies.put(((Number) m.get("re")).intValue(), m);
                        } else {
                            synchronized (received) {
                                received.add(m);
                            }
                        }
                    }
                }
            } catch (IOException | RuntimeException ignored) {
                // the connection closed
            }
        }, "e2e WebSocket");
        t.setDaemon(true);
        t.start();
    }

    @Override
    public synchronized Object send(String type, Map<String, Object> msg) throws Exception {
        int id = ++req;
        Map<String, Object> m = new LinkedHashMap<String, Object>(msg);
        m.put("t", type);
        m.put("req", id);
        writeText(Json.write(m));
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < end) {
            Map<String, Object> r = replies.remove(id);
            if (r != null) {
                if (!Boolean.TRUE.equals(r.get("ok"))) throw new AssertionError(type + " failed: " + r.get("error") + tail());
                return r.get("data");
            }
            Thread.sleep(1);
        }
        throw new AssertionError("no reply to " + type + tail());
    }

    @Override
    public void advance(double seconds) throws Exception {
        Thread.sleep(Math.max(1, Math.round(seconds * 1000)));
    }

    @Override
    public List<Map<String, Object>> sent(String type) {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        synchronized (received) {
            for (Map<String, Object> m : received) if (type.equals(m.get("t"))) out.add(m);
        }
        return out;
    }

    @Override
    public void stop() throws Exception {
        try {
            if (socket != null) socket.close();
        } finally {
            if (process != null) {
                try {
                    stdin.write("quit\n");
                    stdin.flush();
                } catch (IOException ignored) {
                    // already gone
                }
                if (!process.waitFor(15, TimeUnit.SECONDS)) process.destroyForcibly();
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private interface Match {
        boolean test(String line);
    }

    private void await(Match m, int seconds) throws Exception {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        while (System.nanoTime() < end) {
            for (String l : lines) if (l.startsWith(HostMain.PREFIX) && m.test(l)) return;
            if (!process.isAlive()) break;
            Thread.sleep(20);
        }
        throw new AssertionError("the host did not get there" + tail());
    }

    private String tail() {
        int n = lines.size();
        StringBuilder sb = new StringBuilder("; host output:");
        for (int i = Math.max(0, n - 25); i < n; i++) sb.append('\n').append(lines.get(i));
        return sb.toString();
    }

    private void writeText(String s) throws IOException {
        byte[] p = s.getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream f = new ByteArrayOutputStream();
        f.write(0x81);
        if (p.length < 126) {
            f.write(0x80 | p.length);
        } else if (p.length < 65536) {
            f.write(0x80 | 126);
            f.write(p.length >>> 8);
            f.write(p.length & 0xFF);
        } else {
            f.write(0x80 | 127);
            for (int i = 7; i >= 0; i--) f.write((int) (((long) p.length >>> (8 * i)) & 0xFF));
        }
        byte[] mask = new byte[4];
        random.nextBytes(mask);
        f.write(mask);
        for (int i = 0; i < p.length; i++) f.write(p[i] ^ mask[i & 3]);
        synchronized (this) {
            ws.write(f.toByteArray());
            ws.flush();
        }
    }

    /** The next text message (fragments joined; pings and other control frames skipped), or null at the end. */
    private static String readText(InputStream in) throws IOException {
        ByteArrayOutputStream msg = new ByteArrayOutputStream();
        while (true) {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = in.read();
            if (b1 < 0) return null;
            long len = b1 & 0x7F;
            if (len == 126) len = (read(in) << 8) | read(in);
            else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | read(in);
            }
            byte[] mask = null;
            if ((b1 & 0x80) != 0) {
                mask = new byte[4];
                readFully(in, mask);
            }
            byte[] p = new byte[(int) len];
            readFully(in, p);
            if (mask != null) for (int i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
            int op = b0 & 0x0F;
            if (op == 0x8) return null;
            if (op >= 0x8) continue;
            msg.write(p);
            if ((b0 & 0x80) != 0) return new String(msg.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static long read(InputStream in) throws IOException {
        int b = in.read();
        if (b < 0) throw new IOException("the connection closed");
        return b;
    }

    private static void readFully(InputStream in, byte[] buf) throws IOException {
        int off = 0;
        while (off < buf.length) {
            int n = in.read(buf, off, buf.length - off);
            if (n < 0) throw new IOException("the connection closed");
            off += n;
        }
    }

    private static String readHttpHead(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        int state = 0;
        while (state < 4) {
            int c = in.read();
            if (c < 0) break;
            sb.append((char) c);
            state = (c == '\r' && (state == 0 || state == 2)) || (c == '\n' && (state == 1 || state == 3)) ? state + 1 : 0;
        }
        return sb.toString();
    }

    private static int freePort() throws IOException {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        }
    }
}
