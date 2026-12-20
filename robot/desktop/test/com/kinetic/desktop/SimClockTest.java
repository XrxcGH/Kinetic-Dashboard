package com.kinetic.desktop;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.util.ElapsedTime;

import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.junit.After;
import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

/**
 * The simulator's clock under FIRST's ElapsedTime and telemetry pacing, the telemetry.update() yield hook, and the code
 * path list a library such as Sloth reads to notice a TeamCode rebuild.
 */
public class SimClockTest {
    /** A clock the test moves by hand; records each yield point. */
    static final class HandClock implements SimTime.Driver {
        volatile long now = 5_000_000_000L; // any origin
        final List<SimTime.Yield> yields = Collections.synchronizedList(new ArrayList<SimTime.Yield>());

        @Override public long nanoTime() {
            return now;
        }

        @Override public boolean yieldPoint(SimTime.Yield kind) {
            yields.add(kind);
            return true;
        }

        @Override public void sleep(long milliseconds) {
            now += TimeUnit.MILLISECONDS.toNanos(milliseconds);
        }

        void advanceMs(double ms) {
            now += (long) (ms * 1e6);
        }
    }

    @After public void wallClockAgain() {
        SimTime.install(null);
    }

    @Test public void elapsedTimeReadsTheSimClock() {
        HandClock clock = new HandClock();
        SimTime.install(clock);
        ElapsedTime t = new ElapsedTime();
        assertEquals(clock.now, t.startTimeNanoseconds());
        assertEquals(clock.now / 1e9, t.startTime(), 1e-12);
        clock.advanceMs(1500);
        assertEquals(1.5, t.seconds(), 1e-12);
        assertEquals(1500.0, t.milliseconds(), 1e-9);
        assertEquals(1_500_000_000L, t.nanoseconds());
        assertEquals(1.5, t.time(), 1e-12);
        assertEquals(1500L, t.time(TimeUnit.MILLISECONDS));
        assertEquals(TimeUnit.NANOSECONDS.toSeconds(clock.now), t.now(TimeUnit.SECONDS));
        assertEquals(ElapsedTime.Resolution.SECONDS, t.getResolution());
        assertEquals(String.format("%1.4f %s", 1.5, "seconds"), t.toString());
        t.reset();
        assertEquals(0L, t.nanoseconds());

        ElapsedTime ms = new ElapsedTime(ElapsedTime.Resolution.MILLISECONDS);
        clock.advanceMs(250);
        assertEquals(ElapsedTime.Resolution.MILLISECONDS, ms.getResolution());
        assertEquals(250.0, ms.time(), 1e-9);
        assertEquals(0.25, ms.seconds(), 1e-12); // seconds() ignores the resolution, as FIRST's does
        assertEquals(String.format("%1.4f %s", 250.0, "milliseconds"), ms.toString());

        ElapsedTime from = new ElapsedTime(clock.now - 2_000_000_000L);
        assertEquals(2.0, from.seconds(), 1e-12);
        assertEquals(ElapsedTime.SECOND_IN_NANO, 1_000_000_000L);
        assertEquals(ElapsedTime.MILLIS_IN_NANO, 1_000_000L);
        t.log("sim clock"); // RobotLog.v, as FIRST's
    }

    @Test public void elapsedTimeIsTheWallClockWithoutAHost() throws Exception {
        ElapsedTime t = new ElapsedTime();
        Thread.sleep(20);
        assertTrue(t.milliseconds() >= 15);
        assertTrue(t.milliseconds() < 5000);
    }

    @Test public void telemetryIsPacedOnTheSimClock() {
        HandClock clock = new HandClock();
        SimTime.install(clock);
        LinearOpMode op = new LinearOpMode() {
            @Override public void runOpMode() {
            }
        };
        op.telemetry.setMsTransmissionInterval(250);
        clock.advanceMs(1000);
        op.telemetry.addData("x", 1);
        assertTrue("past the interval: sent", op.telemetry.update());
        op.telemetry.addData("x", 2);
        assertFalse("no simulated time passed: held", op.telemetry.update());
        clock.advanceMs(300); // no wall-clock time passes
        op.telemetry.addData("x", 3);
        assertTrue("300 ms of simulated time: sent", op.telemetry.update());
    }

    @Test public void aLinearOpModesTelemetryUpdateIsAYieldPoint() {
        HandClock clock = new HandClock();
        SimTime.install(clock);
        LinearOpMode linear = new LinearOpMode() {
            @Override public void runOpMode() {
            }
        };
        assertTrue(linear.telemetry instanceof SimTelemetry);
        linear.telemetry.addLine("a");
        linear.telemetry.update();
        linear.telemetry.update();
        assertEquals(Arrays.asList(SimTime.Yield.TELEMETRY_UPDATE, SimTime.Yield.TELEMETRY_UPDATE), clock.yields);

        clock.yields.clear();
        OpMode iterative = new OpMode() {
            @Override public void init() {
            }

            @Override public void loop() {
            }
        };
        iterative.telemetry.addLine("b");
        iterative.telemetry.update();
        assertEquals("an iterative OpMode yields at its loop boundary only", Collections.emptyList(), clock.yields);
    }

    @Test public void aWrappedTelemetryUpdateYieldsAtTheNextYieldPointNotUnderTheWrappersLock() {
        HandClock clock = new HandClock();
        SimTime.install(clock);
        LinearOpMode linear = new LinearOpMode() {
            @Override public void runOpMode() {
            }
        };
        final Telemetry inner = linear.telemetry;
        final Object lock = new Object();
        final List<SimTime.Yield> underLock = new ArrayList<SimTime.Yield>();
        // a library's wrapper (Kinetic's KineticTelemetry) that holds its lock while the inner update runs
        linear.telemetry = (Telemetry) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[]{Telemetry.class},
                (proxy, method, args) -> {
                    synchronized (lock) {
                        Object r = method.invoke(inner, args);
                        if (method.getName().equals("update")) underLock.addAll(clock.yields);
                        return r;
                    }
                });
        linear.telemetry.update();
        linear.telemetry.update();
        assertEquals("no yield while the wrapper holds its lock", Collections.emptyList(), underLock);
        linear.idle();
        assertEquals("each update is one yield, taken before the next yield point",
                Arrays.asList(SimTime.Yield.TELEMETRY_UPDATE, SimTime.Yield.TELEMETRY_UPDATE, SimTime.Yield.IDLE),
                clock.yields);
        clock.yields.clear();
        linear.idle();
        assertEquals(Collections.singletonList(SimTime.Yield.IDLE), clock.yields);
    }

    @Test public void theWallClockDoesNothingAtATelemetryUpdate() throws Exception {
        assertFalse(SimTime.WALL_CLOCK.yieldPoint(SimTime.Yield.TELEMETRY_UPDATE));
    }

    @Test public void theCodePathListChangesWhenTheCodeIsRebuilt() throws Exception {
        String root = System.getProperty(DesktopEnv.ROOT);
        String codePath = System.getProperty(DesktopEnv.CODE_PATH);
        File dir = Files.createTempDirectory("kinetic-codepath").toFile();
        try {
            File classes = new File(dir, "TeamCode/classes");
            File cls = new File(classes, "org/example/Auto.class");
            cls.getParentFile().mkdirs();
            write(cls, "v1");
            File jar = new File(dir, "lib.jar");
            write(jar, "jar");
            System.setProperty(DesktopEnv.ROOT, new File(dir, "sdcard").getPath());
            System.setProperty(DesktopEnv.CODE_PATH, classes.getPath() + File.pathSeparator + jar.getPath());

            String apk = DesktopEnv.packageCodePath();
            String first = new String(Files.readAllBytes(new File(apk).toPath()), StandardCharsets.UTF_8);
            assertEquals(Arrays.asList(classes.getAbsoluteFile(), jar.getAbsoluteFile()), DesktopEnv.entriesOf(apk));
            assertTrue(first, first.contains(DesktopEnv.FINGERPRINT_PREFIX));
            File list = new File(apk);
            assertTrue(list.setLastModified(1_000_000_000_000L));
            assertEquals("same code: the list is not rewritten", 1_000_000_000_000L, DesktopEnv.packageUpdateTime());
            assertEquals(first, new String(Files.readAllBytes(list.toPath()), StandardCharsets.UTF_8));

            // a rebuild: one class file changes
            write(cls, "v2, longer");
            assertTrue(cls.setLastModified(cls.lastModified() + 5000));
            assertEquals(apk, DesktopEnv.packageCodePath());
            String second = new String(Files.readAllBytes(list.toPath()), StandardCharsets.UTF_8);
            assertNotEquals("a rebuild changes the list's contents (Sloth's hash)", first, second);
            assertTrue("and its time (the app's update time)", DesktopEnv.packageUpdateTime() > 1_000_000_000_000L);
            assertEquals(DesktopEnv.packageUpdateTime(),
                    new android.app.Application().getPackageManager().getPackageInfo(DesktopEnv.PACKAGE_NAME, 0).lastUpdateTime);
            assertEquals(Arrays.asList(classes.getAbsoluteFile(), jar.getAbsoluteFile()), DesktopEnv.entriesOf(apk));
        } finally {
            restore(DesktopEnv.ROOT, root);
            restore(DesktopEnv.CODE_PATH, codePath);
            deleteAll(dir);
        }
    }

    private static void write(File f, String text) throws Exception {
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void restore(String key, String value) {
        if (value == null) System.clearProperty(key);
        else System.setProperty(key, value);
    }

    private static void deleteAll(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteAll(k);
        if (!f.delete() && f.exists()) System.out.println(String.format(Locale.ROOT, "could not delete %s", f));
    }
}
