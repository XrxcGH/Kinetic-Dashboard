package com.kinetic.core;

import com.kinetic.Kinetic;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import javax.tools.JavaCompiler;
import javax.tools.ToolProvider;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.lang.reflect.Field;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * OpenCV {@code Scalar} and {@code Rect} tunables (VISION-TOOLS-SPEC §3.7, item 7c S29 and C10): recognized by class name
 * as {@code double[]} and {@code int[]} with {@code fixedLength} 4, a write replaces the field's object, and a wrong
 * length is refused.
 *
 * <p>The fakes {@code robot/test/org/opencv/core/Scalar.java} and {@code Rect.java} sit under the real package path
 * because detection is by class name (C12). run-tests.ps1 compiles only {@code robot/test/com}, so this test compiles the
 * fakes and a fixture class that uses them at run time (the JDK's compiler) and loads them in a child class loader.
 */
public class TunablesOpenCvTest {
    private static final String G = "OcvFixture.";
    private static final String FIXTURE = "package ocvfix;\n"
            + "import com.kinetic.KineticTunable;\n"
            + "import org.opencv.core.Rect;\n"
            + "import org.opencv.core.Scalar;\n"
            + "public class OcvFixture {\n"
            + "    public static Scalar LOWER;\n"
            + "    public static Rect ROI;\n"
            + "    public static final Scalar FIXED = new Scalar(1, 2, 3);\n"
            + "    public static Scalar EMPTY;\n"
            + "    @KineticTunable(min = 0, max = 255)\n"
            + "    public static Scalar UPPER;\n"
            + "    public static double[] PLAIN;\n"
            + "    public static Params PARAMS;\n"
            + "    public static class Params {\n"
            + "        public Scalar upper = new Scalar(180, 255, 255);\n"
            + "        public Rect roi = new Rect(1, 2, 3, 4);\n"
            + "    }\n"
            + "    public static void reset() {\n"
            + "        LOWER = new Scalar(0, 120, 70);\n"
            + "        ROI = new Rect(10, 20, 30, 40);\n"
            + "        EMPTY = null;\n"
            + "        UPPER = new Scalar(180, 255, 255);\n"
            + "        PLAIN = new double[]{1, 2};\n"
            + "        PARAMS = new Params();\n"
            + "    }\n"
            + "    static { reset(); }\n"
            + "}\n";

    private static Class<?> scalarClass, rectClass, fixture;

    /** A class named like OpenCV's Scalar in another package: a plain class, walked as a nested object. */
    public static class Scalar {
        public double[] val = {1, 2, 3, 4};
    }

    public static class Lookalike {
        public static Scalar SCALAR = new Scalar();
    }

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private Tunables t;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @BeforeClass
    public static void compileFakesAndFixture() throws Exception {
        JavaCompiler javac = ToolProvider.getSystemJavaCompiler();
        Assume.assumeTrue("this test needs a JDK (javax.tools compiler)", javac != null);
        File fakes = fakesDir();
        File work = Files.createTempDirectory("kinetic-ocv").toFile();
        work.deleteOnExit();
        File src = new File(work, "src/ocvfix");
        assertTrue(src.mkdirs());
        File fixtureSrc = new File(src, "OcvFixture.java");
        OutputStream o = new FileOutputStream(fixtureSrc);
        try {
            o.write(FIXTURE.getBytes("UTF-8"));
        } finally {
            o.close();
        }
        File classes = new File(work, "classes");
        assertTrue(classes.mkdirs());
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        int code = javac.run(null, err, err, "-encoding", "UTF-8", "-proc:none", "-nowarn",
                "-cp", System.getProperty("java.class.path"), "-d", classes.getPath(),
                new File(fakes, "Scalar.java").getPath(), new File(fakes, "Rect.java").getPath(),
                fixtureSrc.getPath());
        assertEquals("javac: " + err.toString("UTF-8"), 0, code);
        ClassLoader loader = new URLClassLoader(new URL[]{classes.toURI().toURL()},
                TunablesOpenCvTest.class.getClassLoader());
        scalarClass = loader.loadClass("org.opencv.core.Scalar");
        rectClass = loader.loadClass("org.opencv.core.Rect");
        fixture = loader.loadClass("ocvfix.OcvFixture");
    }

    /** robot/test/org/opencv/core, found from the compiled tests' folder (robot/test/out) or the working folder. */
    private static File fakesDir() {
        List<File> tries = new ArrayList<File>();
        try {
            File out = new File(TunablesOpenCvTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            tries.add(new File(out.getParentFile(), "org/opencv/core"));
        } catch (Throwable ignored) {
            // the working folder below
        }
        String wd = System.getProperty("user.dir");
        tries.add(new File(wd, "robot/test/org/opencv/core"));
        tries.add(new File(wd, "test/org/opencv/core"));
        tries.add(new File(wd, "org/opencv/core"));
        for (File d : tries) {
            if (new File(d, "Scalar.java").isFile() && new File(d, "Rect.java").isFile()) return d;
        }
        fail("robot/test/org/opencv/core (the OpenCV fakes) not found; tried " + tries);
        return null;
    }

    @Before
    public void setUp() throws Exception {
        fixture.getMethod("reset").invoke(null);
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + ": " + msg);
            }
        });
        t = core.tunables();
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
    }

    private static Object fixtureField(String name) throws Exception {
        return fixture.getField(name).get(null);
    }

    private static double[] val(Object scalar) throws Exception {
        return (double[]) scalarClass.getField("val").get(scalar);
    }

    private static int[] rect(Object r) throws Exception {
        return new int[]{rectClass.getField("x").getInt(r), rectClass.getField("y").getInt(r),
                rectClass.getField("width").getInt(r), rectClass.getField("height").getInt(r)};
    }

    private boolean logged(String fragment) {
        synchronized (logs) {
            for (String l : logs) if (l.contains(fragment)) return true;
        }
        return false;
    }

    @Test
    public void typeOfRecognizesScalarAndRectByClassName() {
        assertEquals("double[]", Tunables.typeOf(scalarClass));
        assertEquals("int[]", Tunables.typeOf(rectClass));
        assertEquals(4, Tunables.fixedLength(scalarClass));
        assertEquals(4, Tunables.fixedLength(rectClass));
        assertEquals(0, Tunables.fixedLength(double[].class));
        assertEquals(0, Tunables.fixedLength(null));
        // the platform skip list is unchanged: OpenCV classes are never walked as nested objects
        assertFalse(Tunables.isPlainClass(scalarClass));
        assertFalse(Tunables.isPlainClass(rectClass));
        // a class named Scalar in another package is a plain class, not OpenCV's
        assertEquals("object", Tunables.typeOf(Scalar.class));
        assertEquals(0, Tunables.fixedLength(Scalar.class));
    }

    @Test
    public void fieldJsonCarriesTheArrayTypeAndFixedLength() throws Exception {
        t.register(fixture);
        Map<String, Object> f = t.fieldJson(G + "LOWER");
        assertNotNull(f);
        assertEquals("double[]", f.get("type"));
        assertEquals(4, f.get("fixedLength"));
        assertEquals("org.opencv.core.Scalar", fixture.getField("LOWER").getType().getName());
        String four = Json.write(new double[]{0, 120, 70, 0});
        assertEquals(four, ((Json.Raw) f.get("value")).json);
        assertEquals(four, ((Json.Raw) f.get("defaultValue")).json);
        assertEquals(Boolean.FALSE, f.get("modified"));
        Map<String, Object> r = t.fieldJson(G + "ROI");
        assertEquals("int[]", r.get("type"));
        assertEquals(4, r.get("fixedLength"));
        assertEquals(Json.write(new int[]{10, 20, 30, 40}), ((Json.Raw) r.get("value")).json);
        // a plain array has any length; nested Scalar and Rect fields are recognized too
        assertNull(t.fieldJson(G + "PLAIN").get("fixedLength"));
        assertEquals(4, t.fieldJson(G + "PARAMS.upper").get("fixedLength"));
        assertEquals("int[]", t.fieldJson(G + "PARAMS.roi").get("type"));
        // a null Scalar reads as null; get() returns the array copy, not the object
        assertEquals("null", ((Json.Raw) t.fieldJson(G + "EMPTY").get("value")).json);
        Object got = t.get(G + "LOWER");
        assertTrue(got instanceof double[]);
        ((double[]) got)[0] = 99;
        assertEquals(0, val(fixtureField("LOWER"))[0], 0);
        // the manifest serializes
        assertTrue(Json.write(t.manifestJson()).contains("\"fixedLength\":4"));
    }

    @Test
    public void aWriteReplacesTheObject() throws Exception {
        t.register(fixture);
        Object before = fixtureField("LOWER");
        t.set(G + "LOWER", Arrays.<Object>asList(10L, 100.5, 50L, 0L));
        Object after = fixtureField("LOWER");
        assertNotSame(before, after);
        assertSame(scalarClass, after.getClass());
        assertArrayEquals(new double[]{10, 100.5, 50, 0}, val(after), 0);
        assertArrayEquals(new double[]{0, 120, 70, 0}, val(before), 0); // the old object is untouched
        assertEquals(Boolean.TRUE, t.fieldJson(G + "LOWER").get("modified"));

        Object r0 = fixtureField("ROI");
        t.set(G + "ROI", Arrays.<Object>asList(1L, 2L, 300L, 400L));
        Object r1 = fixtureField("ROI");
        assertNotSame(r0, r1);
        assertArrayEquals(new int[]{1, 2, 300, 400}, rect(r1));

        // a null field gets a new object; a nested field writes through its holder
        t.set(G + "EMPTY", Arrays.<Object>asList(1L, 2L, 3L, 4L));
        assertArrayEquals(new double[]{1, 2, 3, 4}, val(fixtureField("EMPTY")), 0);
        t.set(G + "PARAMS.roi", Arrays.<Object>asList(5L, 6L, 7L, 8L));
        Object params = fixtureField("PARAMS");
        assertArrayEquals(new int[]{5, 6, 7, 8}, rect(params.getClass().getField("roi").get(params)));

        // revert restores the code values (a new object again) and the snapshot lists only changed fields
        assertTrue(t.snapshotText().contains(G + "LOWER = "));
        t.revert(Arrays.asList(G + "LOWER", G + "ROI"));
        assertArrayEquals(new double[]{0, 120, 70, 0}, val(fixtureField("LOWER")), 0);
        assertArrayEquals(new int[]{10, 20, 30, 40}, rect(fixtureField("ROI")));
        assertFalse(t.snapshotText().contains(G + "LOWER = "));
    }

    @Test
    public void aWrongLengthOrTypeIsRefused() throws Exception {
        t.register(fixture);
        Object before = fixtureField("LOWER");
        try {
            t.set(G + "LOWER", Arrays.<Object>asList(1L, 2L, 3L));
            fail("a 3-value Scalar was accepted");
        } catch (IllegalArgumentException e) {
            assertEquals(G + "LOWER needs exactly 4 values (an OpenCV Scalar), not 3", e.getMessage());
        }
        try {
            t.set(G + "ROI", Arrays.<Object>asList(1L, 2L, 3L, 4L, 5L));
            fail("a 5-value Rect was accepted");
        } catch (IllegalArgumentException e) {
            assertEquals(G + "ROI needs exactly 4 values (x, y, width, and height of an OpenCV Rect), not 5",
                    e.getMessage());
        }
        try {
            t.set(G + "LOWER", 3.0);
            fail("a number was accepted for a Scalar");
        } catch (IllegalArgumentException e) {
            assertEquals(G + "LOWER needs an array, not 3.0", e.getMessage());
        }
        try {
            t.set(G + "ROI", Arrays.<Object>asList(1L, 2L, 3.5, 4L));
            fail("a fraction was accepted for a Rect");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().startsWith(G + "ROI[2] needs a whole number"));
        }
        assertSame(before, fixtureField("LOWER"));
        assertArrayEquals(new int[]{10, 20, 30, 40}, rect(fixtureField("ROI")));
    }

    @Test
    public void rangeAndReadOnlyRulesApply() throws Exception {
        t.register(fixture);
        assertEquals(0.0, (Double) t.fieldJson(G + "UPPER").get("min"), 0);
        assertEquals(Boolean.TRUE, t.fieldJson(G + "UPPER").get("declared"));
        try {
            t.set(G + "UPPER", Arrays.<Object>asList(10L, 300L, 10L, 0L));
            fail("a value over the range was accepted");
        } catch (IllegalArgumentException e) {
            assertEquals("Every value of " + G + "UPPER must be between 0 and 255, not 300", e.getMessage());
        }
        t.set(G + "UPPER", Arrays.<Object>asList(10L, 200L, 10L, 0L));
        assertArrayEquals(new double[]{10, 200, 10, 0}, val(fixtureField("UPPER")), 0);
        // a final Scalar is read-only (replacing the object needs a non-final field)
        Map<String, Object> fixed = t.fieldJson(G + "FIXED");
        assertEquals(Boolean.TRUE, fixed.get("readOnly"));
        assertEquals(4, fixed.get("fixedLength"));
        try {
            t.set(G + "FIXED", Arrays.<Object>asList(1L, 2L, 3L, 4L));
            fail("a final Scalar was written");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("read-only"));
        }
    }

    @Test
    public void savedValuesApplyAndAWrongLengthSavedValueIsIgnored() throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write(("{\"" + G + "LOWER\": [5, 6, 7, 8], \"" + G + "ROI\": [1, 2]}").getBytes("UTF-8"));
        out.close();
        t.setStorageDir(dir);
        t.register(fixture);
        assertArrayEquals(new double[]{5, 6, 7, 8}, val(fixtureField("LOWER")), 0);
        assertArrayEquals(new int[]{10, 20, 30, 40}, rect(fixtureField("ROI")));
        assertTrue(logged("Saved value for " + G + "ROI ignored: " + G + "ROI needs exactly 4 values"));
        // saving writes the array form
        t.set(G + "ROI", Arrays.<Object>asList(0L, 0L, 64L, 48L));
        t.save(Collections.singletonList(G + "ROI"));
        String text = Tunables.readFile(new File(dir, Tunables.FILE_NAME));
        assertTrue(text, text.contains("\"" + G + "ROI\": [0,0,64,48]"));
    }

    @Test
    public void aClassNamedLikeOpenCvInAnotherPackageIsNotDetected() throws Exception {
        t.registerField("Look", null, Lookalike.class.getField("SCALAR"), null, null);
        assertNull(t.entry("Look.SCALAR")); // not a Scalar tunable: walked as a plain object
        Map<String, Object> f = t.fieldJson("Look.SCALAR.val");
        assertNotNull(f);
        assertEquals("double[]", f.get("type"));
        assertNull(f.get("fixedLength"));
        t.set("Look.SCALAR.val", Arrays.<Object>asList(1L, 2L)); // any length
        assertArrayEquals(new double[]{1, 2}, Lookalike.SCALAR.val, 0);
        Lookalike.SCALAR = new Scalar();
    }

    @Test
    public void aRepeatedScalarRegistrationAllocatesNothingInCompetitionMode() throws Exception {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        Field scalar = fixture.getField("LOWER");
        Field rect = fixture.getField("ROI");
        Kinetic.tunableField("OcvAlloc", scalar);
        Kinetic.tunableField("OcvAlloc", rect);
        assertEquals(4, KineticCore.get().tunables().fieldJson("OcvAlloc.LOWER").get("fixedLength"));
        assertNotNull(KineticCore.get().tunables().entry("OcvAlloc.ROI"));
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) repeat(scalar, rect);
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) repeat(scalar, rect);
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 repeated Scalar and Rect registrations allocated " + used + " bytes", used < 1024);
        // typeOf and fixedLength allocate nothing either
        for (int i = 0; i < 20000; i++) typeChecks();
        long before = bean.getThreadAllocatedBytes(id);
        for (int i = 0; i < 100000; i++) typeChecks();
        long typeBytes = bean.getThreadAllocatedBytes(id) - before - overhead;
        assertTrue("100 000 typeOf and fixedLength calls allocated " + typeBytes + " bytes", typeBytes < 1024);
    }

    private static void repeat(Field scalar, Field rect) {
        Kinetic.tunableField("OcvAlloc", scalar);
        Kinetic.tunableField("OcvAlloc", rect);
    }

    private static int sink;

    private static void typeChecks() {
        sink += Tunables.typeOf(scalarClass).length() + Tunables.fixedLength(rectClass);
    }
}
