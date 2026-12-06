package com.kinetic.core;

import com.kinetic.Kinetic;
import org.junit.After;
import org.junit.Assume;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.lang.reflect.Field;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and nested-object tunables, {@code registerField}, and {@code Kinetic.tunableField} (INTEROP-SPEC
 * §4.5, item 10 C12): registration and saved values still work (they are local files), nothing throws, and a repeated
 * registration (robot code that calls {@code tunableField} every loop) allocates nothing.
 */
public class TunablesNestedCompetitionTest {
    @Rule
    public TemporaryFolder tmp = new TemporaryFolder();

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        TunNestedFixture.reset();
    }

    @Test
    public void nestedFieldsRegisterAndSavedValuesApplyInCompetitionMode() throws Exception {
        TunNestedFixture.reset();
        File dir = tmp.newFolder();
        FileOutputStream out = new FileOutputStream(new File(dir, Tunables.FILE_NAME));
        out.write("{\"TunNestedFixture.PARAMS.inner.kP\": 0.4, \"Comp.kS\": 0.11}".getBytes("UTF-8"));
        out.close();
        KineticCore core = new KineticCore();
        core.setCompetitionVote(KineticCore.VOTE_CODE, true);
        assertTrue(core.off());
        core.tunables().setStorageDir(dir);
        core.tunables().register(TunNestedFixture.class);
        assertEquals(0.4, TunNestedFixture.PARAMS.inner.kP, 0);
        TunNestedFixture.Gains g = new TunNestedFixture.Gains();
        core.tunables().registerField("Comp", null, TunNestedFixture.Gains.class.getField("kS"), g, null);
        assertEquals(0.11, g.kS, 0);
        assertNotNull(core.tunables().snapshotText());
    }

    @Test
    public void kineticTunableFieldNeverThrowsInCompetitionMode() throws Exception {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        TunNestedFixture.Deep d = new TunNestedFixture.Deep();
        Kinetic.tunableField("CompDeep", d, TunNestedFixture.Deep.class.getField("kD"));
        assertNotNull(KineticCore.get().tunables().entry("CompDeep.kD"));
        Kinetic.tunableField("CompBad", null);
        Kinetic.tunableField("CompBad", null, TunNestedFixture.Deep.class.getField("kD"));
        Kinetic.tunableField(null, d, null);
    }

    @Test
    public void aRepeatedTunableFieldAllocatesNothing() throws Exception {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        TunNestedFixture.Deeper owner = new TunNestedFixture.Deeper();
        Field instance = TunNestedFixture.Deeper.class.getField("tooDeep");
        Field statik = TunNestedFixture.Params.class.getField("SHARED");
        Field object = TunNestedFixture.class.getField("HEAD");
        Kinetic.tunableField("CompAlloc", owner, instance);
        Kinetic.tunableField("CompAlloc", statik);
        Kinetic.tunableField("CompAlloc", object);
        assertNotNull(KineticCore.get().tunables().entry("CompAlloc.tooDeep"));
        assertNotNull(KineticCore.get().tunables().entry("CompAlloc.HEAD.weight"));
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) repeat(owner, instance, statik, object);
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) repeat(owner, instance, statik, object);
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 repeated registrations in competition mode allocated " + used + " bytes", used < 1024);
    }

    private static void repeat(Object owner, Field instance, Field statik, Field object) {
        Kinetic.tunableField("CompAlloc", owner, instance);
        Kinetic.tunableField("CompAlloc", statik);
        Kinetic.tunableField("CompAlloc", object);
    }
}
