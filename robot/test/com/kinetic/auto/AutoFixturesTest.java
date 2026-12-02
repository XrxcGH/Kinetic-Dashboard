package com.kinetic.auto;

import com.kinetic.core.Json;

import org.junit.Test;

import java.io.File;
import java.net.URISyntaxException;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Regenerates the cross-language fixtures in memory and compares them with expected/ (1e-9 relative). */
public class AutoFixturesTest {
    /** robot/test/fixtures/auto, found from the compiled classes (robot/test/out) or the working directory. */
    static File fixtureDir() {
        String prop = System.getProperty("kinetic.autoFixtures");
        if (prop != null) return new File(prop);
        try {
            File out = new File(AutoFixturesTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            File f = new File(out.getParentFile(), "fixtures/auto");
            if (f.isDirectory()) return f;
        } catch (URISyntaxException | RuntimeException ignored) {
            // fall through
        }
        String[] tries = {"robot/test/fixtures/auto", "test/fixtures/auto", "fixtures/auto"};
        for (String t : tries) {
            File f = new File(t);
            if (f.isDirectory()) return f;
        }
        throw new IllegalStateException("robot/test/fixtures/auto not found");
    }

    @Test
    public void expectedFilesMatchTheJavaMath() throws Exception {
        File dir = fixtureDir();
        Map<String, Object> gen = AutoFixtureGen.generate(dir);
        File exp = new File(dir, "expected");
        String[] names = exp.list();
        assertNotNull("expected/ is missing; run AutoFixtureGen", names);
        Arrays.sort(names);
        String[] want = gen.keySet().toArray(new String[0]);
        Arrays.sort(want);
        assertArrayEquals("expected/ file list", want, names);
        for (Map.Entry<String, Object> e : gen.entrySet()) {
            Object actual = Json.parse(AutoFixtureGen.pretty(e.getValue()));
            Object expected = Json.parse(AutoFixtureGen.read(new File(exp, e.getKey())));
            compare(e.getKey(), expected, actual);
        }
    }

    @Test
    public void appCopyIsIdenticalWhenPresent() throws Exception {
        File dir = fixtureDir();
        File app = new File(dir, "../../../../app/tests/fixtures/auto");
        if (!app.isDirectory()) return;
        for (File f : AutoFixtureGen.inputs(dir)) {
            assertTrue("app copy of " + f.getName(),
                    Arrays.equals(Files.readAllBytes(f.toPath()), Files.readAllBytes(new File(app, f.getName()).toPath())));
        }
        for (File f : AutoFixtureGen.inputs(new File(dir, "expected"))) {
            assertTrue("app copy of expected/" + f.getName(), Arrays.equals(Files.readAllBytes(f.toPath()),
                    Files.readAllBytes(new File(app, "expected/" + f.getName()).toPath())));
        }
    }

    @SuppressWarnings("unchecked")
    static void compare(String where, Object expected, Object actual) {
        if (expected instanceof Number && actual instanceof Number) {
            double b = ((Number) expected).doubleValue();
            double a = ((Number) actual).doubleValue();
            if (!(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)))) fail(where + ": expected " + b + " but got " + a);
            return;
        }
        if (expected instanceof Map && actual instanceof Map) {
            Map<String, Object> me = (Map<String, Object>) expected;
            Map<String, Object> ma = (Map<String, Object>) actual;
            assertEquals(where + " keys", me.keySet(), ma.keySet());
            for (String k : me.keySet()) compare(where + "." + k, me.get(k), ma.get(k));
            return;
        }
        if (expected instanceof List && actual instanceof List) {
            List<Object> le = (List<Object>) expected;
            List<Object> la = (List<Object>) actual;
            assertEquals(where + " length", le.size(), la.size());
            for (int i = 0; i < le.size(); i++) compare(where + "[" + i + "]", le.get(i), la.get(i));
            return;
        }
        assertEquals(where, expected, actual);
    }
}
