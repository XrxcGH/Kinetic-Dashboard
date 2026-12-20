package com.kinetic.desktop.host;

import org.junit.Test;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * FS2's acceptance: the host in its own JVM, as the app starts it, with no Kinetic installed in the "team" code (so the
 * bundled library starts the core). The test drives INIT, START, and STOP through Kinetic's {@code OpModeControl}
 * with FIRST's {@code BasicOmniOpMode_Linear} sample, and the telemetry topics show each of its lines.
 */
public class HeadlessHostTest {
    private static final String OPMODE = "Basic: Omni Linear OpMode";
    private static final String SLASH = "\u2215"; // Kinetic's topic names use a division slash for "/"

    private final List<String> lines = new CopyOnWriteArrayList<String>();

    @Test(timeout = 120_000)
    public void initStartStopThroughOpModeControlShowsEachTelemetryLine() throws Exception {
        String java = new File(new File(System.getProperty("java.home"), "bin"), "java").getPath();
        File root = new File(System.getProperty("kinetic.desktop.root"), "headless-host");
        int port = freePort(), fallback = freePort();
        List<String> cmd = new ArrayList<String>();
        cmd.add(java);
        cmd.add("-Xmx512m");
        cmd.add("-cp");
        cmd.add(System.getProperty("kinetic.desktop.hostRunCp"));
        cmd.add(HostMain.class.getName());
        String[] opts = {
                "--root", root.getPath(),
                "--config", System.getProperty("kinetic.desktop.config"),
                "--values", System.getProperty("kinetic.desktop.values"),
                "--kinetic-lib", System.getProperty("kinetic.desktop.kineticLib"),
                "--mode", "lockstep",
                "--port", String.valueOf(port), "--fallback-port", String.valueOf(fallback),
                "--register", OPMODE + "=org.firstinspires.ftc.robotcontroller.external.samples.BasicOmniOpMode_Linear",
                "--topics", "Telemetry/",
        };
        for (String o : opts) cmd.add(o);
        Process p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
        Thread reader = new Thread(() -> {
            try (BufferedReader in = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
                for (String l; (l = in.readLine()) != null; ) lines.add(l);
            } catch (Exception ignored) {
                // the process ended
            }
        }, "host output");
        reader.setDaemon(true);
        reader.start();
        try (Writer w = new OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8)) {
            String ready = await("ready", l -> true, 60);
            assertEquals(String.valueOf(port), field(ready, "kineticPort"));
            assertTrue(ready, ready.contains("\"name\":\"" + OPMODE + "\""));

            send(w, "init " + OPMODE);
            assertEquals("OpModeControl", field(await("control", l -> true, 20), "via"));
            await("state", l -> "INIT".equals(field(l, "state")), 20);
            await("topic", l -> "Telemetry/Status".equals(field(l, "name")) && "Initialized".equals(field(l, "value")), 20);

            send(w, "start");
            await("state", l -> "RUNNING".equals(field(l, "state")), 20);
            await("topic", l -> "Telemetry/Status".equals(field(l, "name")) && field(l, "value").startsWith("Run Time: "), 20);
            await("topic", l -> ("Telemetry/Front left" + SLASH + "Right").equals(field(l, "name")), 20);
            await("topic", l -> ("Telemetry/Back  left" + SLASH + "Right").equals(field(l, "name")), 20);

            send(w, "stop");
            await("state", l -> "STOPPED".equals(field(l, "state")), 20);
            send(w, "quit");
            assertTrue("the host did not exit", p.waitFor(30, TimeUnit.SECONDS));
            assertEquals(String.join("\n", lines), 0, p.exitValue());
            await("stopped", l -> "closed".equals(field(l, "reason")), 5);
            for (String l : lines) {
                assertTrue(l, !l.contains("\"event\":\"error\"") && !l.contains("\"event\":\"stuck\""));
            }
            // the sample asks for four motors the sample configuration lacks: created and flagged
            int created = 0;
            for (String l : lines) if (l.contains("\"event\":\"notice\"") && l.contains("Kinetic created a simulated motor")) created++;
            assertEquals(4, created);
        } finally {
            if (p.isAlive()) p.destroyForcibly();
        }
    }

    private static void send(Writer w, String line) throws Exception {
        w.write(line + "\n");
        w.flush();
    }

    /** The first report line of this event that matches, waiting up to the given seconds. */
    private String await(String event, Predicate<String> match, int seconds) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        while (System.nanoTime() < end) {
            for (String l : lines) {
                if (l.startsWith(HostMain.PREFIX) && event.equals(field(l, "event")) && match.test(l)) return l;
            }
            Thread.sleep(20);
        }
        fail("no \"" + event + "\" report in " + seconds + " s; output:\n" + String.join("\n", tail(lines, 40)));
        return null;
    }

    private static List<String> tail(List<String> l, int n) {
        return new ArrayList<String>(l.subList(Math.max(0, l.size() - n), l.size()));
    }

    /** A string or number field of a report line (unescaped), or "" when absent. */
    static String field(String line, String key) {
        Matcher m = Pattern.compile("\"" + Pattern.quote(key) + "\":(\"((?:[^\"\\\\]|\\\\.)*)\"|(-?[0-9.]+|true|false|null))").matcher(line);
        if (!m.find()) return "";
        if (m.group(3) != null) return m.group(3);
        String s = m.group(2);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '\\' || i + 1 >= s.length()) {
                b.append(c);
                continue;
            }
            char n = s.charAt(++i);
            switch (n) {
                case 'n': b.append('\n'); break;
                case 'r': b.append('\r'); break;
                case 't': b.append('\t'); break;
                case 'u': b.append((char) Integer.parseInt(s.substring(i + 1, i + 5), 16)); i += 4; break;
                default: b.append(n);
            }
        }
        return b.toString();
    }

    private static int freePort() throws Exception {
        try (ServerSocket s = new ServerSocket(0)) {
            return s.getLocalPort();
        }
    }
}
