package com.kinetic.core;

import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** While the disk is slow: STOP and the laptop gamepad get through, and nothing is called saved before it is. */
public class SlowDiskTest {
    private static final String KP = "TunFixtureB.KP";
    private static final String P = "TunNestedFixture.PARAMS.";

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    private KineticCore core;
    private File dir;
    private CompetitionModeTest.Client app;
    private final Semaphore stops = new Semaphore(0);
    /** Released once per file that waits for the disk; each waits for one permit of {@link #disk}. */
    private final Semaphore waiting = new Semaphore(0), disk = new Semaphore(0);

    @Before
    public void setUp() throws Exception {
        TunFixtureB.KP = 0.02;
        TunNestedFixture.reset();
        dir = tmp.newFolder("storage");
        core = new KineticCore();
        core.setCompetitionFlagFile(new File(dir, KineticCore.COMPETITION_FILE_NAME));
        core.setOpModeControl(new OpModeControl() {
            @Override
            public List<OpModeInfo> listOpModes() {
                return Collections.emptyList();
            }

            @Override
            public void init(String name) {
            }

            @Override
            public void start() {
            }

            @Override
            public void stop() {
                stops.release();
            }
        });
        core.start(0, dir);
        core.tunables().register(TunFixtureB.class, TunNestedFixture.class);
        app = new CompetitionModeTest.Client().connect(core.port());
        app.next("gamepadStatus");
        Io.slowDisk = new Runnable() {
            @Override
            public void run() {
                waiting.release();
                disk.acquireUninterruptibly();
            }
        };
    }

    @After
    public void tearDown() throws Exception {
        Io.slowDisk = null;
        disk.release(1000);
        final CountDownLatch idle = new CountDownLatch(1);
        Io.onDisk(new Runnable() {
            @Override
            public void run() {
                idle.countDown();
            }
        });
        assertTrue(idle.await(5, TimeUnit.SECONDS));
        core.setCompetitionVote(KineticCore.VOTE_APP | KineticCore.VOTE_FILE, false);
        core.stop();
        TunFixtureB.KP = 0.02;
        TunNestedFixture.reset();
    }

    private void send(String json) throws Exception {
        app.ws.sendText(json, true).get(5, TimeUnit.SECONDS);
    }

    /** Sends a command that writes a file, and STOP right after it, and waits until the write waits for the disk. */
    private void sendThenStop(String json) throws Exception {
        send(json);
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"req\":99}");
        assertTrue("STOP waits for the disk: " + json, stops.tryAcquire(2, TimeUnit.SECONDS));
        assertEquals("only STOP is answered", 99L, app.next("result").get("re"));
        assertTrue("no write: " + json, waiting.tryAcquire(2, TimeUnit.SECONDS));
    }

    private Map<String, Object> file() throws Exception {
        File f = new File(dir, Tunables.FILE_NAME);
        return f.isFile() ? Json.parseObject(Io.readFile(f)) : null;
    }

    @Test
    public void stopDoesNotWaitForASaveAndSavedMeansOnTheDisk() throws Exception {
        core.tunables().set(KP, 0.5);
        sendThenStop("{\"t\":\"tuneSave\",\"req\":1}");
        assertEquals(false, core.tunables().fieldJson(KP).get("saved"));
        assertNull(file());
        // robot code does not wait either
        final CountDownLatch registered = new CountDownLatch(1);
        Io.daemon("robot-code", new Runnable() {
            @Override
            public void run() {
                core.tunables().register(TunFixtureA.class);
                registered.countDown();
            }
        });
        assertTrue("Kinetic.tunables waits for the disk", registered.await(2, TimeUnit.SECONDS));
        disk.release();
        Map<String, Object> r = app.next("result");
        assertEquals(1L, r.get("re"));
        assertEquals(true, r.get("ok"));
        assertEquals(0.5, file().get(KP));
        assertEquals(true, core.tunables().fieldJson(KP).get("saved"));
    }

    @Test
    public void stopDoesNotWaitForTheOtherFiles() throws Exception {
        core.tunables().set(KP, 0.5);
        core.tunables().set(P + "inPerTick", 0.75);
        sendThenStop("{\"t\":\"tuneRevert\",\"req\":2}");
        assertEquals("reverted at once", 0.02, TunFixtureB.KP, 0);
        disk.release();
        assertEquals(2L, app.next("result").get("re"));
        sendThenStop("{\"t\":\"layoutPut\",\"layout\":{\"v\":1},\"req\":3}");
        disk.release();
        assertEquals(3L, app.next("result").get("re"));
        assertEquals("{\"v\":1}", Io.readFile(new File(dir, KineticCore.LAYOUT_FILE)));
        sendThenStop("{\"t\":\"serverConfig\",\"port\":5900,\"fallbackPort\":5901,\"nextFtc\":\"yield\",\"req\":4}");
        disk.release();
        assertEquals(4L, app.next("result").get("re"));
        assertEquals(5900, ServerConfig.read(dir, null).port);
    }

    @Test
    public void onlyTheNewestLayoutWaitsForTheDisk() throws Exception {
        File f = new File(dir, KineticCore.LAYOUT_FILE);
        sendThenStop("{\"t\":\"layoutPut\",\"layout\":{\"v\":1},\"req\":1}");
        for (int v = 2; v <= 20; v++) send("{\"t\":\"layoutPut\",\"layout\":{\"v\":" + v + "},\"req\":" + v + "}");
        send("{\"t\":\"opmode\",\"action\":\"stop\",\"req\":99}"); // answered after the robot read them all
        assertEquals(99L, app.next("result").get("re"));
        disk.release();
        assertEquals(1L, app.next("result").get("re"));
        assertEquals("{\"v\":1}", Io.readFile(f));
        assertTrue(waiting.tryAcquire(2, TimeUnit.SECONDS));
        disk.release();
        for (long v = 2; v <= 20; v++) { // one write for all, and nobody is told before it is on the disk
            Map<String, Object> r = app.next("result");
            assertEquals(v, r.get("re"));
            assertEquals(true, r.get("ok"));
            assertEquals("{\"v\":20}", Io.readFile(f));
        }
        assertFalse("no other write", waiting.tryAcquire(100, TimeUnit.MILLISECONDS));
    }

    @Test
    public void competitionModeDoesNotWaitForASave() throws Exception {
        core.tunables().set(KP, 0.5);
        sendThenStop("{\"t\":\"tuneSave\",\"req\":1}");
        send("{\"t\":\"competition\",\"enabled\":true,\"req\":5}");
        assertEquals(5L, app.next("result").get("re"));
        assertEquals(true, app.next("competition").get("enabled"));
        disk.release();
    }

    @Test
    public void changesReachTheDiskInOrder() throws Exception {
        send("{\"t\":\"tune\",\"id\":\"" + KP + "\",\"value\":0.5}");
        sendThenStop("{\"t\":\"tuneSave\",\"req\":1}");
        send("{\"t\":\"tune\",\"id\":\"" + KP + "\",\"value\":0.75}");
        send("{\"t\":\"tuneSave\",\"req\":2}");
        send("{\"t\":\"tuneRevert\",\"ids\":[\"" + KP + "\"],\"req\":3}");
        send("{\"t\":\"tune\",\"id\":\"" + KP + "\",\"value\":0.9,\"req\":4}");
        assertEquals("the live value does not wait", 4L, app.next("result").get("re"));
        assertEquals(0.9, TunFixtureB.KP, 0);
        double[] want = {0.5, 0.75, 0};
        for (int i = 0; i < 3; i++) {
            disk.release();
            Map<String, Object> r = app.next("result");
            assertEquals((long) (i + 1), r.get("re"));
            assertEquals(true, r.get("ok"));
            if (i < 2) assertEquals("the value at the moment of Save", want[i], file().get(KP));
            else assertFalse(file().containsKey(KP));
        }
        assertEquals(0.9, TunFixtureB.KP, 0);
    }

    @Test
    public void aSaveThatCannotBeWrittenSaysSoAndLosesNothingElse() throws Exception {
        core.tunables().set(KP, 0.5);
        File blocker = new File(dir, Tunables.FILE_NAME + ".tmp");
        assertTrue(blocker.mkdir()); // the temporary file cannot be opened
        send("{\"t\":\"tuneSave\",\"req\":1}");
        Map<String, Object> r = app.next("result");
        assertEquals(false, r.get("ok"));
        assertEquals(false, core.tunables().fieldJson(KP).get("saved"));
        assertFalse("the failed write left nothing", blocker.exists());
        disk.release();
        send("{\"t\":\"tuneSave\",\"req\":2}");
        assertEquals(true, app.next("result").get("ok"));
        assertEquals(0.5, file().get(KP));
    }

    @Test
    public void anObjectMadeDuringASaveGetsTheValueBeingSaved() throws Exception {
        core.tunables().set(P + "inPerTick", 0.75);
        sendThenStop("{\"t\":\"tuneSave\",\"req\":1}");
        core.setOpModeState("Drive", "INIT");
        TunNestedFixture.PARAMS = new TunNestedFixture.Params();
        core.setOpModeState("Drive", "RUNNING");
        assertEquals(0.75, TunNestedFixture.PARAMS.inPerTick, 0);
        disk.release();
    }
}
