package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.adapt.fakes.sdk.Limelight3A;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** KineticAdapters.limelightHeading against a fake camera that can hang: the loop never waits, and no thread stays. */
public class LimelightHeadingTest {
    private final Limelight3A camera = new Limelight3A();

    private static final String AGE = "Limelight/headingAgeMs";
    private static final String NOT_TAKEN = "Limelight/headingNotTaken";
    private final List<String> warnings = new CopyOnWriteArrayList<String>();

    private interface Check {
        boolean ok();
    }

    @Before
    public void setUp() throws Exception {
        KineticAdapters.resetForTests();
        KineticCore.get().topics().remove(AGE);
        KineticCore.get().topics().remove(NOT_TAKEN);
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                if (msg.contains("accepted no robot heading")) warnings.add(msg);
            }
        });
        noThreadLeft();
    }

    @After
    public void tearDown() throws Exception {
        Kinetic.competitionMode(false);
        KineticCore.get().setLogSink(null);
        CountDownLatch h = camera.hang;
        if (h != null) h.countDown();
        noThreadLeft();
    }

    private static int threads() {
        int n = 0;
        for (Thread t : Thread.getAllStackTraces().keySet()) {
            if (t.getName().equals(LimelightHeading.THREAD_NAME) && t.isAlive()) {
                assertTrue("never keeps the app alive", t.isDaemon());
                n++;
            }
        }
        return n;
    }

    private static void await(String what, Check c) throws InterruptedException {
        long end = System.nanoTime() + 5000000000L;
        while (!c.ok()) {
            assertTrue(what, System.nanoTime() < end);
            Thread.sleep(2);
        }
    }

    private static void noThreadLeft() throws InterruptedException {
        await("no thread is left", new Check() {
            @Override
            public boolean ok() {
                return threads() == 0;
            }
        });
    }

    private void awaitAnswers(final int n) throws InterruptedException {
        await(n + " answers", new Check() {
            @Override
            public boolean ok() {
                return camera.headings.size() >= n;
            }
        });
    }

    private void awaitRequests(final int n) throws InterruptedException {
        await(n + " requests", new Check() {
            @Override
            public boolean ok() {
                return camera.orientationCalls.get() >= n;
            }
        });
    }

    @Test(timeout = 20000)
    public void aCameraThatHangsNeverHoldsTheLoop() throws Exception {
        camera.hang = new CountDownLatch(1);
        KineticAdapters.limelightHeading(camera, 1);
        awaitRequests(1);
        long worst = 0;
        for (int i = 2; i <= 100; i++) {
            long t = System.nanoTime();
            KineticAdapters.limelightHeading(camera, i);
            worst = Math.max(worst, System.nanoTime() - t);
            Thread.sleep(2);
        }
        assertTrue("longest call " + worst / 1e6 + " ms", worst < 100000000L);
        assertEquals("one request waits, and no more pile up", 1, camera.orientationCalls.get());
        assertEquals("one thread", 1, threads());
        camera.hang.countDown();
        awaitAnswers(2);
        assertEquals("then the newest heading, not the ones before it", 100, camera.headings.get(1), 0);
        assertEquals(2, camera.headings.size());
    }

    @Test(timeout = 20000)
    public void everyHeadingIsSentWhenTheCameraKeepsUp() throws Exception {
        for (int i = 1; i <= 20; i++) {
            KineticAdapters.limelightHeading(camera, 10); // the same heading again counts, too: the camera may have restarted
            awaitAnswers(i);
        }
        assertEquals(20, camera.headings.size());
        Limelight3A other = new Limelight3A();
        KineticAdapters.limelightHeading(camera, 10);
        KineticAdapters.limelightHeading(other, 20);
        assertEquals("one thread for each Limelight", 2, threads());
    }

    @Test(timeout = 20000)
    public void nothingIsSentWhileTheCameraIsNotConnected() throws Exception {
        camera.connected = false;
        for (int i = 0; i < 50; i++) {
            KineticAdapters.limelightHeading(camera, i);
            Thread.sleep(2);
        }
        assertEquals(0, camera.orientationCalls.get());
        camera.connected = true;
        KineticAdapters.limelightHeading(camera, 77);
        awaitAnswers(1);
        assertEquals(77, camera.headings.get(0), 0);
    }

    @Test(timeout = 20000)
    public void theThreadEndsWithTheLoopAndAnOldHeadingIsNotSent() throws Exception {
        camera.hang = new CountDownLatch(1);
        KineticAdapters.limelightHeading(camera, 1);
        awaitRequests(1);
        KineticAdapters.limelightHeading(camera, 2);
        Thread.sleep(700); // the OpMode has ended, and the request still waits
        camera.hang.countDown();
        noThreadLeft();
        assertEquals("the old heading was dropped", 1, camera.orientationCalls.get());
        camera.hang = null;
        KineticAdapters.limelightHeading(camera, 3); // the next OpMode
        awaitAnswers(2);
        assertEquals(3, camera.headings.get(1), 0);
        assertEquals(1, threads());
    }

    /** A robot loop of 10 ms that sends the heading and publishes the camera; the age it published last. */
    private double loop(int ms) throws InterruptedException {
        for (long end = System.nanoTime() + ms * 1000000L; System.nanoTime() < end; Thread.sleep(10)) {
            KineticAdapters.limelightHeading(camera, 1);
            KineticAdapters.limelight(camera, "Limelight", true);
        }
        return age();
    }

    private static double age() {
        Topic t = KineticCore.get().topics().get(AGE);
        return t == null ? -1 : (Double) t.value();
    }

    private static boolean notTaken() {
        return (Boolean) KineticCore.get().topics().get(NOT_TAKEN).value();
    }

    @Test(timeout = 20000)
    public void aCameraThatTakesNoHeadingIsSaidOnce() throws Exception {
        KineticAdapters.limelight(camera, "Limelight", true);
        assertEquals("nothing before the first heading", -1, age(), 0);
        assertTrue("fresh", loop(900) < 400);
        assertEquals(warnings.toString(), 0, warnings.size());

        camera.refuse = true; // it answers with an error
        assertTrue("old", loop(900) > 500);
        assertEquals(warnings.toString(), 1, warnings.size());
        assertTrue(notTaken());
        camera.refuse = false;
        assertTrue("fresh again", loop(300) < 300);
        assertTrue(!notTaken());

        camera.hang = new CountDownLatch(1); // it does not answer
        assertTrue("old", loop(900) > 500);
        assertEquals(warnings.toString(), 2, warnings.size());

        Thread.sleep(600); // the next OpMode sends none
        KineticAdapters.limelight(camera, "Limelight", true);
        assertTrue(Double.isNaN(age()));
    }

    @Test(timeout = 20000)
    public void aSlowCameraThatTakesEveryHeadingIsNotReported() throws Exception {
        camera.answerMs = 300; // so a heading is up to 0.6 s old before the next one is accepted
        loop(2000);
        assertTrue(camera.headings.size() + " answers", camera.headings.size() >= 4);
        assertEquals(warnings.toString(), 0, warnings.size());
        assertTrue("the card is told the same", !notTaken());

        camera.hang = new CountDownLatch(1); // a real outage still is, once
        loop(1500);
        assertEquals(warnings.toString(), 1, warnings.size());
    }

    @Test(timeout = 20000)
    public void aCameraThatNeedsLongerThanTheLimitIsSaidOnce() throws Exception {
        camera.answerMs = 650;
        loop(3000);
        assertTrue(camera.headings.size() + " answers", camera.headings.size() >= 3);
        assertEquals(warnings.toString(), 1, warnings.size());
    }

    @Test(timeout = 20000)
    public void aCameraThatIsNotConnectedYetGetsNoWarning() throws Exception {
        camera.connected = false;
        assertTrue(loop(900) > 500);
        camera.connected = true;
        assertTrue(loop(300) < 300);
        assertEquals(warnings.toString(), 0, warnings.size());
    }

    @Test(timeout = 20000)
    public void itWorksInCompetitionMode() throws Exception {
        Kinetic.competitionMode(true);
        KineticAdapters.limelightHeading(camera, 5);
        awaitAnswers(1);
    }

    @Test(timeout = 20000)
    public void whatCannotBeSentIsQuiet() {
        KineticAdapters.limelightHeading(null, 5);
        KineticAdapters.limelightHeading("not a camera", 5);
        KineticAdapters.limelightHeading(camera, Double.NaN);
        assertEquals(0, threads());
    }

    @Test(timeout = 20000)
    public void theLoopAllocatesNothing() throws Exception {
        final com.sun.management.ThreadMXBean mx = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        camera.hang = new CountDownLatch(1);
        for (int i = 0; i < 20000; i++) KineticAdapters.limelightHeading(camera, i);
        long id = Thread.currentThread().getId(), before = mx.getThreadAllocatedBytes(id);
        for (int i = 0; i < 10000; i++) KineticAdapters.limelightHeading(camera, i);
        long bytes = mx.getThreadAllocatedBytes(id) - before;
        assertTrue(bytes + " bytes in 10,000 calls", bytes < 1000);
    }
}
