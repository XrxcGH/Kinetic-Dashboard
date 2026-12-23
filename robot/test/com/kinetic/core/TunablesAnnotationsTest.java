package com.kinetic.core;

import com.kinetic.core.fakes.dash.Config;
import com.kinetic.core.fakes.dash.Disabled;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * {@code Kinetic.tunablesFromAnnotations}: only classes with FTC Dashboard's
 * {@code @Config} (matched by full name; the synthetic {@code fakes.dash.Config} stands in through the test seam) are
 * registered, with source {@code ftcDashboard}; {@code @Disabled} classes, other annotations named {@code Config}, and
 * Panels-style {@code @Configurable} classes are not; a field reached twice registers once; and the one search runs on
 * a background thread, never the caller's.
 */
public class TunablesAnnotationsTest {
    static final String FAKE = Config.class.getName();

    /** Another annotation with the simple name Config, in another package: never matched. */
    @Retention(RetentionPolicy.RUNTIME)
    @interface OtherConfig {
    }

    /** Panels-style annotation: Panels' classes are never walked by the @Config search. */
    @Retention(RetentionPolicy.RUNTIME)
    @interface Configurable {
    }

    public static class Params {
        public double inPerTick = 0.5;
        public int lanes = 2;
    }

    @Config
    public static class DriveConstants {
        public static double kP = 0.1;
        public static int TICKS = 10;
        public static final double FIXED = 1;
        static double packagePrivate = 2;
        public double instance = 3;
        public static Params PARAMS = new Params();
    }

    @Config("Arm tuning")
    public static class ArmConfig {
        public static double kG = 0.2;
    }

    @Config
    @Disabled
    public static class OffConfig {
        public static double X = 1;
    }

    public static class NotConfig {
        public static double Y = 1;
    }

    @OtherConfig
    public static class WrongPackageConfig {
        public static double Z = 1;
    }

    @Configurable
    public static class PanelsOnly {
        public static double W = 1;
    }

    /** A class given to Kinetic.tunables whose static nested class has @Config: the class walk already covers it. */
    public static class Holder {
        public static double h = 1;

        @Config
        public static class Inner {
            public static double kI = 0.4;
        }
    }

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private Tunables t;
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    static void reset() {
        DriveConstants.kP = 0.1;
        DriveConstants.TICKS = 10;
        DriveConstants.packagePrivate = 2;
        DriveConstants.PARAMS = new Params();
        ArmConfig.kG = 0.2;
        OffConfig.X = 1;
        NotConfig.Y = 1;
        WrongPackageConfig.Z = 1;
        PanelsOnly.W = 1;
        Holder.h = 1;
        Holder.Inner.kI = 0.4;
    }

    static List<Class<?>> allFixtures() {
        return Arrays.<Class<?>>asList(DriveConstants.class, ArmConfig.class, OffConfig.class, NotConfig.class,
                WrongPackageConfig.class, PanelsOnly.class);
    }

    @Before
    public void setUp() {
        reset();
        core = new KineticCore();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(level + ": " + msg);
            }
        });
        t = core.tunables();
    }

    private int logsContaining(String fragment) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(fragment)) n++;
        }
        return n;
    }

    @Test
    public void registersOnlyConfigClassesWithSourceFtcDashboard() {
        assertEquals(2, t.scan.registerConfigClasses(allFixtures(), FAKE));
        Tunables.Entry kp = t.entry("DriveConstants.kP");
        assertNotNull(kp);
        assertEquals(Tunables.SOURCE_FTC_DASHBOARD, kp.source);
        assertEquals("ftcDashboard", t.fieldJson("DriveConstants.kP").get("source"));
        assertNotNull(t.entry("DriveConstants.TICKS"));
        Tunables.Entry nested = t.entry("DriveConstants.PARAMS.inPerTick");
        assertNotNull("a plain-class field is walked as a nested group", nested);
        assertEquals(Tunables.SOURCE_FTC_DASHBOARD, nested.source);
        assertNotNull(t.entry("DriveConstants.PARAMS.lanes"));
        assertNotNull("the @Config value names the group", t.entry("Arm tuning.kG"));
        assertNull("final fields are skipped, as FTC Dashboard does", t.entry("DriveConstants.FIXED"));
        assertNull("non-public fields are skipped", t.entry("DriveConstants.packagePrivate"));
        assertNull("instance fields are skipped", t.entry("DriveConstants.instance"));
        assertNull("@Disabled classes are skipped", t.entry("OffConfig.X"));
        assertNull(t.entry("NotConfig.Y"));
        assertNull("only FTC Dashboard's Config matches, by full name", t.entry("WrongPackageConfig.Z"));
        assertNull("Panels @Configurable classes are never walked here", t.entry("PanelsOnly.W"));
        assertEquals(5, t.size());
        assertEquals(1, logsContaining("Found 2 FTC Dashboard @Config classes and added 5 tunables"));
    }

    @Test
    public void matchesFtcDashboardsConfigByNameOnly() {
        assertEquals("com.acmerobotics.dashboard.config.Config", Tunables.FTC_DASHBOARD_CONFIG);
        assertEquals(0, t.scan.registerConfigClasses(allFixtures(), Tunables.FTC_DASHBOARD_CONFIG));
        assertEquals(0, t.size());
        assertEquals(1, logsContaining("Found no FTC Dashboard @Config classes"));
    }

    @Test
    public void tunedValuesReachTheFields() {
        t.scan.registerConfigClasses(allFixtures(), FAKE);
        t.set("DriveConstants.kP", 0.25);
        assertEquals(0.25, DriveConstants.kP, 0);
        t.set("DriveConstants.PARAMS.inPerTick", 0.75);
        assertEquals(0.75, DriveConstants.PARAMS.inPerTick, 0);
        DriveConstants.PARAMS = new Params();
        t.set("DriveConstants.PARAMS.inPerTick", 0.9);
        assertEquals("a reassigned object is followed", 0.9, DriveConstants.PARAMS.inPerTick, 0);
        t.set("Arm tuning.kG", 0.3);
        assertEquals(0.3, ArmConfig.kG, 0);
    }

    @Test
    public void aFieldReachedTwiceRegistersOnce() throws Exception {
        t.registerField("Mine", null, DriveConstants.class.getField("kP"), null, Tunables.SOURCE_KINETIC);
        t.scan.registerConfigClasses(allFixtures(), FAKE);
        assertNotNull(t.entry("Mine.kP"));
        assertEquals(Tunables.SOURCE_KINETIC, t.entry("Mine.kP").source);
        assertNull("the first registration keeps its name", t.entry("DriveConstants.kP"));
        assertEquals(1, logsContaining("is already the tunable Mine.kP"));
        int n = t.size();
        t.scan.registerConfigClasses(allFixtures(), FAKE);
        assertEquals("a second search adds nothing", n, t.size());
        assertEquals("a second registration is logged once", 1, logsContaining("is already the tunable Mine.kP"));
    }

    @Test
    public void aClassGivenToTunablesIsSkippedWithOneLine() {
        t.register(ArmConfig.class);
        t.scan.registerConfigClasses(allFixtures(), FAKE);
        assertNotNull(t.entry("TunablesAnnotationsTest.ArmConfig.kG"));
        assertEquals(Tunables.SOURCE_KINETIC, t.entry("TunablesAnnotationsTest.ArmConfig.kG").source);
        assertNull(t.entry("Arm tuning.kG"));
        assertEquals(1, logsContaining(ArmConfig.class.getName() + " is already registered with Kinetic.tunables"));
    }

    @Test
    public void aNestedClassOfAClassGivenToTunablesIsSkippedWithOneLine() {
        t.register(Holder.class);
        int n = t.size();
        t.scan.registerConfigClasses(Collections.<Class<?>>singletonList(Holder.Inner.class), FAKE);
        assertEquals("the class walk already registered the nested class", n, t.size());
        assertEquals(Tunables.SOURCE_KINETIC, t.entry("TunablesAnnotationsTest.Holder.Inner.kI").source);
        assertNull(t.entry("Inner.kI"));
        assertEquals(1, logsContaining(Holder.Inner.class.getName() + " is already registered with Kinetic.tunables"));
        assertEquals("no line per field", 0, logsContaining("is already the tunable"));
    }

    @Test
    public void savedValuesApplyToConfigFields() throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write("{\"DriveConstants.kP\": 0.7, \"DriveConstants.PARAMS.inPerTick\": 0.6}".getBytes("UTF-8"));
        out.close();
        t.setStorageDir(dir);
        t.scan.registerConfigClasses(allFixtures(), FAKE);
        assertEquals(0.7, DriveConstants.kP, 0);
        assertEquals(0.6, DriveConstants.PARAMS.inPerTick, 0);
    }

    @Test
    public void theSearchRunsOnceOnABackgroundThread() throws Exception {
        final CountDownLatch release = new CountDownLatch(1);
        final CountDownLatch entered = new CountDownLatch(1);
        final AtomicReference<Thread> listedOn = new AtomicReference<Thread>();
        final AtomicInteger calls = new AtomicInteger();
        t.scan.useConfigAnnotation(FAKE);
        Tunables.AppClasses source = new Tunables.AppClasses() {
            @Override
            public Iterable<Class<?>> list() throws Exception {
                calls.incrementAndGet();
                listedOn.set(Thread.currentThread());
                entered.countDown();
                assertTrue(release.await(10, TimeUnit.SECONDS));
                return allFixtures();
            }
        };
        t.setAppClasses(source);
        assertNull("nothing runs before the search is asked for", t.scan.scanThread());
        t.scanAnnotationsAsync(); // returns while the listing is still blocked
        assertTrue(entered.await(10, TimeUnit.SECONDS));
        assertEquals("the caller is not held up by the search", 0, t.size());
        t.scanAnnotationsAsync();
        t.setAppClasses(source);
        release.countDown();
        Thread scan = t.scan.scanThread();
        assertNotNull(scan);
        scan.join(10000);
        assertFalse(scan.isAlive());
        assertNotSame(Thread.currentThread(), listedOn.get());
        assertEquals(ConfigClassScan.SCAN_THREAD_NAME, listedOn.get().getName());
        assertTrue("the search thread never keeps the app alive", scan.isDaemon());
        assertEquals("one search per process", 1, calls.get());
        assertNotNull(t.entry("DriveConstants.kP"));
        assertSame("a second request starts no second thread", scan, t.scan.scanThread());
    }

    @Test
    public void aRequestBeforeTheListingStartsWhenItArrives() throws Exception {
        t.scan.useConfigAnnotation(FAKE);
        t.scanAnnotationsAsync();
        assertNull(t.scan.scanThread());
        assertEquals(1, logsContaining("FTC Dashboard @Config classes are added once the Robot Controller app lists"));
        t.setAppClasses(new Tunables.AppClasses() {
            @Override
            public Iterable<Class<?>> list() {
                return allFixtures();
            }
        });
        Thread scan = t.scan.scanThread();
        assertNotNull(scan);
        scan.join(10000);
        assertNotNull(t.entry("Arm tuning.kG"));
    }

    @Test
    public void aListingFailureLogsOneWarningAndAddsNothing() throws Exception {
        t.scan.useConfigAnnotation(FAKE);
        t.setAppClasses(new Tunables.AppClasses() {
            @Override
            public Iterable<Class<?>> list() throws Exception {
                throw new java.io.IOException("no dex");
            }
        });
        t.scanAnnotationsAsync();
        t.scan.scanThread().join(10000);
        assertEquals(0, t.size());
        assertEquals(1, logsContaining("Cannot list the app's classes to find FTC Dashboard @Config classes"));
    }

    @Test
    public void oddInputsNeverThrow() {
        assertEquals(0, t.scan.registerConfigClasses(null, FAKE));
        assertEquals(0, t.scan.registerConfigClasses(allFixtures(), null));
        List<Class<?>> withNull = new ArrayList<Class<?>>();
        withNull.add(null);
        withNull.add(ArmConfig.class);
        assertEquals(1, t.scan.registerConfigClasses(withNull, FAKE));
        Iterable<Class<?>> breaks = new Iterable<Class<?>>() {
            @Override
            public Iterator<Class<?>> iterator() {
                return new Iterator<Class<?>>() {
                    int i;

                    @Override
                    public boolean hasNext() {
                        return true;
                    }

                    @Override
                    public Class<?> next() {
                        if (i++ == 0) return DriveConstants.class;
                        throw new IllegalStateException("broken listing");
                    }

                    @Override
                    public void remove() {
                        throw new UnsupportedOperationException();
                    }
                };
            }
        };
        assertEquals(1, t.scan.registerConfigClasses(breaks, FAKE));
        assertNotNull(t.entry("DriveConstants.kP"));
        assertEquals(1, logsContaining("The search for FTC Dashboard @Config classes stopped"));
        t.setAppClasses(null);
    }

    @Test
    public void theListingSkipsLibraryPackagesOnly() {
        assertTrue(Tunables.scanSkips(null));
        assertTrue(Tunables.scanSkips("java.lang.String"));
        assertTrue(Tunables.scanSkips("android.app.Activity"));
        assertTrue(Tunables.scanSkips("com.qualcomm.robotcore.hardware.DcMotor"));
        assertTrue(Tunables.scanSkips("org.firstinspires.ftc.robotcore.internal.system.AppUtil"));
        assertTrue(Tunables.scanSkips("kotlin.jvm.internal.Intrinsics"));
        assertTrue(Tunables.scanSkips("com.kinetic.Kinetic"));
        assertTrue(Tunables.scanSkips("org.apache.commons.math3.util.FastMath"));
        assertTrue(Tunables.scanSkips("com.acmerobotics.dashboard.config.Config"));
        assertFalse(Tunables.scanSkips("org.firstinspires.ftc.teamcode.DriveConstants"));
        assertFalse(Tunables.scanSkips("com.example.robot.Arm"));
        assertFalse(Tunables.scanSkips("com.pedropathing.follower.FollowerConstants"));
    }
}
