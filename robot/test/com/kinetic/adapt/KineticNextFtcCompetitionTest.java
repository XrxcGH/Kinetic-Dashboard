package com.kinetic.adapt;

import com.kinetic.adapt.fakes.nextftc.OpModeHook;
import com.kinetic.adapt.fakes.nextftc.Telemetry;
import com.kinetic.adapt.fakes.nextftc.TelemetryEntry;
import com.kinetic.adapt.fakes.nextftc.TelemetryRegistry;
import com.kinetic.adapt.fakes.nextftc.TelemetryType;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.lang.reflect.Method;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode and {@code KineticNextFtc} (INTEROP-SPEC §4.8 and §8, item 10 S13, C12): {@code telemetry()} and
 * {@code hook()} register nothing, a backend registered earlier drops every line at once, the hook runs no source, and
 * every entry point allocates nothing per call.
 */
public class KineticNextFtcCompetitionTest {
    @Before
    public void setUp() {
        Reflect.resetLogForTests();
        KineticNextFtc.resetForTests();
        Telemetry.resetForTests();
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                if (KineticNextFtc.TELEMETRY.equals(name)) return Telemetry.class;
                if (KineticNextFtc.OPMODE_HOOK.equals(name)) return OpModeHook.class;
                if (name.equals(KineticCoexist.probeClass(KineticCoexist.NEXT_FTC))) return Telemetry.class;
                return null;
            }
        });
        removeTopics();
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        Reflect.setClassProbe(null);
        KineticNextFtc.resetForTests();
        Telemetry.resetForTests();
        removeTopics();
    }

    private static void removeTopics() {
        for (Topic t : KineticCore.get().topics().all()) {
            if (t.name.startsWith("Telemetry/comp")) KineticCore.get().topics().remove(t.name);
        }
    }

    private static Topic topic(String name) {
        return KineticCore.get().topics().get(name);
    }

    @Test
    public void competitionModeRegistersNothing() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        KineticNextFtc.telemetry();
        assertEquals(0, Telemetry.getRegistry().backends.size());
        assertFalse(KineticNextFtc.telemetry(new TelemetryRegistry()));
        assertFalse(KineticNextFtc.registeredForTests());

        final int[] runs = {0};
        OpModeHook h = (OpModeHook) KineticNextFtc.hook(new Runnable() {
            @Override
            public void run() {
                runs[0]++;
            }
        });
        assertNotNull(h); // a hook NextFTC can call, so the OpMode still builds
        assertSame(h, KineticNextFtc.hook());
        h.afterConstruction(null);
        h.afterDisabled();
        h.afterPeriodic();
        assertEquals(0, runs[0]);
        assertEquals(0, Telemetry.getRegistry().backends.size());
        assertTrue(KineticNextFtc.present()); // detection still answers
    }

    @Test
    public void aRegisteredBackendDropsLinesAtOnce() {
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        assertEquals(1, r.backends.size());
        r.logDouble("/compSeen", 1);
        assertEquals(1.0, topic("Telemetry/compSeen").value());

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        r.logDouble("/compSeen", 2);
        r.logDouble("/compNew", 3);
        r.logString("/compText", "x");
        assertEquals(1.0, topic("Telemetry/compSeen").value());
        assertNull(topic("Telemetry/compNew"));
        assertNull(topic("Telemetry/compText"));
        assertNull(KineticNextFtc.keyForTests("/compNew")); // no state made for a key first seen in competition mode
    }

    @Test
    public void everyEntryPointAllocatesNothingInCompetitionMode() throws Throwable {
        ThreadMXBean mx = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", mx instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) mx;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        // a backend and a key registered before competition mode turns on
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        TelemetryEntry e = r.entry(r.backends.get(0), "/compLoop", TelemetryType.DOUBLE);
        e.logDouble(1L, 1.0);
        KineticNextFtc.Key k = KineticNextFtc.keyForTests("/compLoop");
        assertNotNull(k);
        Object hook = KineticNextFtc.hook();
        KineticNextFtc.Hook handler = new KineticNextFtc.Hook(new Object[0], new int[0]);
        Method loop = OpModeHook.class.getMethod("afterPeriodic");
        Method log = TelemetryEntry.class.getMethod("logDouble", long.class, double.class);
        Object[] changing = {1L, 0.0};
        Object[] sources = {new Object()};

        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, true);
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) callAll(k, log, changing, hook, handler, loop, sources);
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) callAll(k, log, changing, hook, handler, loop, sources);
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("100 000 rounds of every entry point in competition mode allocated " + used + " bytes",
                used < 1024);
        assertEquals(1.0, topic("Telemetry/compLoop").value());
    }

    private static void callAll(KineticNextFtc.Key k, Method log, Object[] changing, Object hook,
            KineticNextFtc.Hook handler, Method loop, Object[] sources) throws Throwable {
        KineticNextFtc.telemetry();
        KineticNextFtc.hook();
        KineticNextFtc.hook(sources);
        KineticNextFtc.present();
        k.invoke(k.proxy, log, changing); // a line for a key already seen: dropped
        handler.invoke(hook, loop, null);
    }
}
