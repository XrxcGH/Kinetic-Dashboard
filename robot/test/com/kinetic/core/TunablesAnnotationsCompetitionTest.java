package com.kinetic.core;

import com.kinetic.Kinetic;
import com.kinetic.core.fakes.dash.Config;
import org.junit.After;
import org.junit.Assume;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.Arrays;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and {@code Kinetic.tunablesFromAnnotations} (INTEROP-SPEC §4.5, item 10 S7): the search still
 * registers {@code @Config} fields and applies saved values (local files), nothing throws, and a repeated call (robot
 * code that calls it every init or every loop) allocates nothing.
 */
public class TunablesAnnotationsCompetitionTest {
    @Config
    public static class CompConfig {
        public static double kV = 0.01;
    }

    @Config("Comp lift")
    public static class CompLift {
        public static double kG = 0.15;
    }

    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        CompConfig.kV = 0.01;
        CompLift.kG = 0.15;
    }

    @Test
    public void configFieldsRegisterAndSavedValuesApplyInCompetitionMode() throws Exception {
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write("{\"CompConfig.kV\": 0.02}".getBytes("UTF-8"));
        out.close();
        KineticCore core = new KineticCore();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertTrue(core.off());
        core.tunables().setStorageDir(dir);
        core.tunables().useConfigAnnotation(Config.class.getName());
        core.tunables().setAppClasses(new Tunables.AppClasses() {
            @Override
            public Iterable<Class<?>> list() {
                return Arrays.<Class<?>>asList(CompConfig.class, String.class);
            }
        });
        core.tunables().scanAnnotationsAsync();
        Thread scan = core.tunables().scanThread();
        assertNotNull(scan);
        scan.join(10000);
        assertFalse(scan.isAlive());
        assertEquals(0.02, CompConfig.kV, 0);
        assertEquals(Tunables.SOURCE_FTC_DASHBOARD, core.tunables().entry("CompConfig.kV").source);
    }

    @Test
    public void aRepeatedTunablesFromAnnotationsAllocatesNothingAndNeverThrows() throws Exception {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        Tunables t = KineticCore.get().tunables();
        t.useConfigAnnotation(Config.class.getName());
        t.setAppClasses(new Tunables.AppClasses() {
            @Override
            public Iterable<Class<?>> list() {
                return Arrays.<Class<?>>asList(CompLift.class);
            }
        });
        Kinetic.tunablesFromAnnotations();
        Thread scan = t.scanThread();
        assertNotNull(scan);
        scan.join(10000);
        assertNotNull(t.entry("Comp lift.kG"));

        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) Kinetic.tunablesFromAnnotations();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) Kinetic.tunablesFromAnnotations();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 repeated calls in competition mode allocated " + used + " bytes", used < 1024);
    }
}
