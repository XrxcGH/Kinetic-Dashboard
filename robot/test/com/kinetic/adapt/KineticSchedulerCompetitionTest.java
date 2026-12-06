package com.kinetic.adapt;

import com.kinetic.adapt.fakes.ftclib.CommandScheduler;
import com.kinetic.adapt.fakes.ftclib.CommandScheduler.Steps;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and {@code KineticFtcLib.commandScheduler} (INTEROP-SPEC §4.7, item 10 S11): no hook is registered,
 * nothing is published, hooks added before do nothing, and a call allocates nothing.
 */
public class KineticSchedulerCompetitionTest {
    private static final String EVENT = "Commands/Event", RUNNING = "Commands/Running";

    @Before
    public void setUp() {
        KineticFtcLib.resetSchedulerForTests();
        CommandScheduler.setInstance(null);
        store().remove(EVENT);
        store().remove(RUNNING);
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        KineticFtcLib.resetSchedulerForTests();
        CommandScheduler.setInstance(null);
    }

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    @Test
    public void competitionModeHooksNothingAndPublishesNothing() {
        CommandScheduler s = CommandScheduler.getInstance();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        s.schedule(new Steps("Drive", 0));
        for (int i = 0; i < 5; i++) {
            s.run();
            KineticFtcLib.commandScheduler(s);
        }
        assertEquals(0, s.hookRegistrations);
        assertNull(store().get(EVENT));
        assertNull(store().get(RUNNING));
    }

    @Test
    public void hooksAddedBeforeCompetitionModeDoNothingInIt() {
        CommandScheduler s = CommandScheduler.getInstance();
        KineticFtcLib.commandScheduler(s);
        assertEquals(4, s.hookRegistrations);
        Topic running = store().get(RUNNING);
        Object before = running.value();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        s.schedule(new Steps("Score", 2));
        s.run();
        s.run();
        KineticFtcLib.commandScheduler(s);
        assertNull("no event in competition mode", store().get(EVENT));
        assertEquals(before, running.value());
    }

    @Test
    public void aCallAllocatesNothingInCompetitionMode() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        final CommandScheduler s = CommandScheduler.getInstance();
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        long used = KineticSchedulerTest.allocated(bean, new Runnable() {
            @Override
            public void run() {
                KineticFtcLib.commandScheduler(s);
            }
        }, 10000);
        assertTrue(used + " bytes for 10000 calls", used < 1024);
        assertEquals(0, s.hookRegistrations);
    }
}
