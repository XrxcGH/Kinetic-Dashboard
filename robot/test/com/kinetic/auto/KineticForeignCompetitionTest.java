package com.kinetic.auto;

import com.kinetic.auto.fakes.foreign.FakeScheduler;
import com.kinetic.auto.fakes.foreign.FtcShapedCommand;
import com.kinetic.auto.fakes.foreign.IvyShapedCommand;
import com.kinetic.auto.fakes.foreign.NextShapedCommand;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.nio.file.Files;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and the foreign command bridges (INTEROP-SPEC §4.8, item 10 S12, C12): the commands still run (they
 * are robot behavior), {@code Kinetic/Auto/CommandSources} is not published, and a loop of a direct-mode or proxy-mode
 * command allocates nothing.
 */
public class KineticForeignCompetitionTest {
    private static final String SOURCES_TOPIC = "Kinetic/Auto/CommandSources";
    private File dir;

    @Before
    public void setUp() {
        KineticAuto.reset();
        KineticNamedCommands.clear();
        FakeScheduler.reset();
        KineticCore.get().topics().remove(SOURCES_TOPIC);
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        KineticCommands.warningSink = null;
        KineticAuto.reset();
        KineticNamedCommands.clear();
        if (dir != null) KineticAutoRunnerTest.deleteAll(dir);
    }

    @Test
    public void foreignCommandsRunAndNothingIsPublishedInCompetitionMode() throws Exception {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        FtcShapedCommand f = new FtcShapedCommand("Lift", 1);
        KineticNamedCommands.registerForeign("lift", f);
        dir = Files.createTempDirectory("kinetic-foreign-comp").toFile();
        KineticAuto.setFiles(new AutoFiles(dir, null));
        KineticAuto.configure(null, new KineticAuto.Options());
        KineticAuto.initLoop();
        assertNull(KineticCore.get().topics().get(SOURCES_TOPIC));
        KineticCommand c = KineticCommands.named("lift");
        c.initialize();
        c.execute();
        assertTrue(c.isFinished());
        c.end(false);
        assertEquals("[initialize, execute, end(false)]", f.log.toString());
    }

    private static com.sun.management.ThreadMXBean bean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        return bean;
    }

    /** Bytes the current thread allocates over {@code n} runs, after a warm-up of the same length. */
    private static long allocated(Runnable r, int n) {
        com.sun.management.ThreadMXBean bean = bean();
        for (int i = 0; i < n; i++) r.run();
        long id = Thread.currentThread().getId();
        long before = bean.getThreadAllocatedBytes(id);
        for (int i = 0; i < n; i++) r.run();
        return bean.getThreadAllocatedBytes(id) - before;
    }

    /** One loop of a command that never finishes on its own, plus one end, as the auto runner calls them. */
    private static Runnable loopOf(final KineticCommand c) {
        return new Runnable() {
            int i;

            @Override
            public void run() {
                c.execute();
                c.isFinished();
                if (++i % 100 == 0) {
                    c.end(i % 200 == 0);
                    c.initialize();
                }
            }
        };
    }

    @Test
    public void aDirectModeLoopAllocatesNothingInCompetitionMode() {
        bean();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        KineticCommand ftc = KineticCommands.foreign(new CountingFtc());
        ftc.initialize();
        long used = allocated(loopOf(ftc), 10000);
        assertTrue(used + " bytes for 10000 FTCLib-shaped loops", used < 1024);
        KineticCommand next = KineticCommands.foreign(new CountingNext());
        next.initialize();
        used = allocated(loopOf(next), 10000);
        assertTrue(used + " bytes for 10000 NextFTC-shaped loops", used < 1024);
        KineticCommand ivy = KineticCommands.fromIvy(new IvyShapedQuiet());
        ivy.initialize();
        used = allocated(loopOf(ivy), 10000);
        assertTrue(used + " bytes for 10000 Ivy-shaped loops", used < 1024);
    }

    @Test
    public void aProxyModeLoopAllocatesNothingInCompetitionMode() {
        bean();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        final QuietScheduled q = new QuietScheduled();
        final KineticCommand c = KineticCommands.foreignScheduled(q);
        c.initialize();
        long used = allocated(new Runnable() {
            @Override
            public void run() {
                c.execute();
                c.isFinished();
            }
        }, 10000);
        assertTrue(used + " bytes for 10000 proxy-mode loops", used < 1024);
        c.end(true);
        assertEquals(1, q.cancels);
    }

    // Quiet fakes: the call logs of the shared fakes allocate, so these only count.

    /** FTCLib shape that never finishes and records nothing but counters. */
    public static final class CountingFtc {
        int n;

        public void initialize() {
            n = 0;
        }

        public void execute() {
            n++;
        }

        public boolean isFinished() {
            return false;
        }

        public void end(boolean interrupted) {
            n = interrupted ? -1 : 0;
        }
    }

    /** NextFTC 1 shape that never finishes. */
    public static final class CountingNext {
        int n;

        public void start() {
            n = 0;
        }

        public void update() {
            n++;
        }

        public boolean isDone() {
            return false;
        }

        public void stop(boolean interrupted) {
            n = interrupted ? -1 : 0;
        }

        public String name() {
            return "Counting";
        }
    }

    /** Ivy shape that never finishes and logs nothing. */
    public static final class IvyShapedQuiet {
        int n;

        public void start() {
            n = 0;
        }

        public void execute() {
            n++;
        }

        public boolean done() {
            return false;
        }

        public void end(com.kinetic.auto.fakes.foreign.EndCondition c) {
            n = c.ordinal();
        }
    }

    /** Scheduler calls that stay scheduled until canceled. */
    public static final class QuietScheduled {
        boolean scheduled;
        int cancels;

        public void schedule() {
            scheduled = true;
        }

        public boolean isScheduled() {
            return scheduled;
        }

        public void cancel() {
            cancels++;
            scheduled = false;
        }
    }

    @Test
    public void theSharedFakesStillRunInCompetitionMode() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        NextShapedCommand n = new NextShapedCommand("Arm", 1);
        KineticCommand c = KineticCommands.fromNextFtcV1(n);
        c.initialize();
        c.execute();
        assertTrue(c.isFinished());
        c.end(false);
        assertEquals("[start, update, stop(false)]", n.log.toString());
        IvyShapedCommand i = new IvyShapedCommand(1);
        KineticCommand d = KineticCommands.foreignScheduled(i);
        d.initialize();
        i.runScheduler();
        assertTrue(d.isFinished());
    }
}
