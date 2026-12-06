package com.kinetic.adapt;

import com.kinetic.adapt.fakes.panels.GenericField;
import com.kinetic.adapt.fakes.panels.GlobalConfigurables;
import com.kinetic.core.KineticCore;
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
 * Competition mode and {@code KineticPanels.configurables()} (INTEROP-SPEC §4.6, item 10 S8): it returns at once,
 * registers nothing, never reads Panels, and allocates nothing per call.
 */
public class KineticPanelsCompetitionTest {
    public static class CompPanels {
        public static double kP = 0.1;
    }

    @Before
    public void setUp() throws Exception {
        Reflect.resetLogForTests();
        GlobalConfigurables.INSTANCE.reset();
        GlobalConfigurables.INSTANCE.getJvmFields().add(new GenericField(CompPanels.class.getDeclaredField("kP")));
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                return KineticPanels.GLOBAL_CONFIGURABLES.equals(name) ? GlobalConfigurables.class : null;
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        Reflect.setClassProbe(null);
        GlobalConfigurables.INSTANCE.reset();
    }

    @Test
    public void competitionModeRegistersNothing() {
        KineticCore core = new KineticCore();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertTrue(core.off());
        assertEquals(0, KineticPanels.configurables(core, GlobalConfigurables.INSTANCE));
        assertEquals(0, core.tunables().size());

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        KineticPanels.configurables();
        assertNull(KineticCore.get().tunables().entry("CompPanels.kP"));
    }

    @Test
    public void aRepeatedCallInCompetitionModeAllocatesNothingAndNeverThrows() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) KineticPanels.configurables();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) KineticPanels.configurables();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 calls in competition mode allocated " + used + " bytes", used < 1024);
        assertNull(KineticCore.get().tunables().entry("CompPanels.kP"));
    }
}
