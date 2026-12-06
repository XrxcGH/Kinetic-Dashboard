package com.kinetic.adapt;

import com.kinetic.adapt.fakes.nextftc.OddRegistries;
import com.kinetic.adapt.fakes.nextftc.OpModeHook;
import com.kinetic.adapt.fakes.nextftc.Telemetry;
import com.kinetic.adapt.fakes.nextftc.TelemetryBackend;
import com.kinetic.adapt.fakes.nextftc.TelemetryEntry;
import com.kinetic.adapt.fakes.nextftc.TelemetryRegistry;
import com.kinetic.adapt.fakes.nextftc.TelemetryType;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * {@code KineticNextFtc} (INTEROP-SPEC §4.8 and §9.1, item 10 S13): the telemetry backend registers once across calls,
 * NextFTC lines become {@code Telemetry/<key>} topics of the right type, new keys are capped per OpMode, an app without
 * NextFTC gives {@code present()} false and a no-op {@code telemetry()} with one log line, unknown shapes never throw,
 * and the hook calls through. Every fake is synthetic (member names only) and lives at a test package name, never at
 * a class name {@code KineticCoexist} probes; vendor class names reach the fakes through
 * {@code Reflect.setClassProbe}.
 */
public class KineticNextFtcTest {
    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        Reflect.resetLogForTests();
        Reflect.setClassProbe(null);
        KineticNextFtc.resetForTests();
        Telemetry.resetForTests();
        clearTelemetryTopics();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        KineticCore.get().setLogSink(null);
        Reflect.setClassProbe(null);
        KineticNextFtc.resetForTests();
        Telemetry.resetForTests();
        clearTelemetryTopics();
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static void clearTelemetryTopics() {
        for (Topic t : store().all()) {
            if (t.name.startsWith("Telemetry/")) store().remove(t.name);
        }
    }

    private static Object value(String topic) {
        Topic t = store().get(topic);
        return t == null ? null : t.value();
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(text)) n++;
        }
        return n;
    }

    /** Maps the NextFTC class names Kinetic looks up to the synthetic fakes. */
    private static void probeFakes() {
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                if (KineticNextFtc.TELEMETRY.equals(name)) return Telemetry.class;
                if (KineticNextFtc.OPMODE_HOOK.equals(name)) return OpModeHook.class;
                return null;
            }
        });
    }

    // ------------------------------------------------------------------------------------------------ registration

    @Test
    public void theBackendRegistersOnceAcrossCalls() {
        probeFakes();
        KineticNextFtc.telemetry();
        KineticNextFtc.telemetry();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        assertEquals(1, r.backends.size());
        assertEquals(0, r.prefixes.get(0).length); // registered with an empty prefix list
        assertTrue(KineticNextFtc.registeredForTests());
        assertEquals(1, logsContaining("NextFTC telemetry now shows in Kinetic"));

        // the seam honors the same once-per-process flag
        assertTrue(KineticNextFtc.telemetry(r));
        assertEquals(1, r.backends.size());
    }

    @Test
    public void aClosedBackendRegistersAgainOnTheNextCall() throws Exception {
        probeFakes();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        r.reset(); // NextFTC closes every backend
        assertFalse(KineticNextFtc.registeredForTests());
        KineticNextFtc.telemetry();
        assertEquals(1, r.backends.size());
        r.logDouble("/after", 4);
        assertEquals(4.0, value("Telemetry/after"));
    }

    @Test
    public void neverCallsAnythingButRegisterOnTheRegistry() {
        TelemetryRegistry r = new TelemetryRegistry();
        assertTrue(KineticNextFtc.telemetry(r));
        assertEquals(1, r.backends.size());
        assertEquals(0, r.entryCalls);
    }

    // ------------------------------------------------------------------------------------------------ topics

    @Test
    public void linesBecomeTelemetryTopicsWithTheRightTypes() {
        probeFakes();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        r.logDouble("/battery", 12.5);
        r.logInteger("ticks", 512);
        r.logFloat("/speed", 1.5f);
        r.logBoolean("/ready", true);
        r.logString("/state", "Scoring");
        r.logDoubleArray("/pose", new double[]{1, 2, 3});
        r.logIntegerArray("/ids", new long[]{4, 5});
        r.logStringArray("/names", Arrays.asList("a", "b", "c"));

        assertEquals(12.5, value("Telemetry/battery"));
        assertEquals(Topic.DOUBLE, store().get("Telemetry/battery").type());
        assertEquals("telemetry", store().get("Telemetry/battery").kind());
        assertEquals(512.0, value("Telemetry/ticks"));
        assertEquals(1.5, value("Telemetry/speed"));
        assertEquals(Boolean.TRUE, value("Telemetry/ready"));
        assertEquals(Topic.BOOLEAN, store().get("Telemetry/ready").type());
        assertEquals("Scoring", value("Telemetry/state"));
        assertEquals(Topic.STRING, store().get("Telemetry/state").type());
        assertArrayEquals(new double[]{1, 2, 3}, (double[]) value("Telemetry/pose"), 0);
        assertEquals(Topic.DOUBLE_ARR, store().get("Telemetry/pose").type());
        assertArrayEquals(new double[]{4, 5}, (double[]) value("Telemetry/ids"), 0);
        assertEquals("a, b, c", value("Telemetry/names"));
    }

    @Test
    public void nestedPathsUseTheSameNamesAsKineticTelemetryCaptions() {
        probeFakes();
        KineticNextFtc.telemetry();
        Telemetry.getRegistry().logDouble("/Drive/x", 3);
        String expected = "Telemetry/Drive" + KineticCore.DIVISION_SLASH + "x";
        assertEquals(3.0, value(expected));

        // Kinetic's own "Drive/x: 7" caption writes the same topic: the last write wins
        List<Object[]> captions = new ArrayList<Object[]>();
        captions.add(new Object[]{"Drive/x", 7.0});
        KineticCore.get().publishTelemetry("Test", new ArrayList<String[]>(), captions);
        assertEquals(7.0, value(expected));
        Telemetry.getRegistry().logDouble("/Drive/x", 8);
        assertEquals(8.0, value(expected));
    }

    @Test
    public void aRemovedTopicComesBackOnTheNextLine() {
        probeFakes();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        r.logDouble("/lift", 1);
        store().remove("Telemetry/lift"); // a new OpMode clears the telemetry captions
        r.logDouble("/lift", 2);
        assertEquals(2.0, value("Telemetry/lift"));
    }

    @Test
    public void structsAndEmptyPathsAreSkippedWithOneLogLine() {
        probeFakes();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        r.logStruct("/pose2d", "schema", new Object());
        r.logStruct("/pose2d", "schema", new Object());
        assertNull(store().get("Telemetry/pose2d"));
        assertEquals(1, logsContaining("does not show yet"));
        r.logDouble("/", 1);
        r.logDouble("  ", 1);
        assertEquals(1, logsContaining("had no name"));
    }

    @Test
    public void theSameEntryIsReturnedForAPathAlreadySeen() {
        TelemetryRegistry r = new TelemetryRegistry();
        KineticNextFtc.telemetry(r);
        TelemetryBackend b = r.backends.get(0);
        TelemetryEntry e1 = b.entry("/arm", TelemetryType.DOUBLE, new HashMap<String, Object>());
        TelemetryEntry e2 = b.entry("/arm", TelemetryType.DOUBLE, new HashMap<String, Object>());
        assertSame(e1, e2);
        assertEquals(e1, e2);
        assertNotNull(e1.toString());
        e1.hashCode();
        b.hashCode();
        assertNotNull(b.toString());
    }

    @Test
    public void aLineForAKeyAlreadySeenAllocatesNothing() throws Throwable {
        ThreadMXBean mx = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", mx instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) mx;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        TelemetryRegistry r = new TelemetryRegistry();
        KineticNextFtc.telemetry(r);
        TelemetryEntry e = r.entry(r.backends.get(0), "/steady", TelemetryType.DOUBLE);
        e.logDouble(1L, 5.0);
        r.entry(r.backends.get(0), "/steadyText", TelemetryType.STRING).logString(1L, "Idle");
        KineticNextFtc.Key k = KineticNextFtc.keyForTests("/steady");
        KineticNextFtc.Key kt = KineticNextFtc.keyForTests("/steadyText");
        assertNotNull(k);
        assertNotNull(kt);
        // call the entry's handler directly with one argument array, as the proxy would (the boxing of the
        // arguments belongs to the caller's proxy call, not to Kinetic)
        Method log = TelemetryEntry.class.getMethod("logDouble", long.class, double.class);
        Object[] args = {1L, 5.0};
        Object[] textArgs = {1L, "Idle"};
        Method logString = TelemetryEntry.class.getMethod("logString", long.class, String.class);
        for (int i = 0; i < 20000; i++) {
            k.invoke(k.proxy, log, args);
            kt.invoke(kt.proxy, logString, textArgs);
        }
        long id = Thread.currentThread().getId();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) {
                k.invoke(k.proxy, log, args);
                kt.invoke(kt.proxy, logString, textArgs);
            }
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        assertTrue("200 000 lines for keys already seen allocated " + used + " bytes", used < 1024);
    }

    // ------------------------------------------------------------------------------------------------ the cap

    @Test
    public void newKeysAreCappedPerOpModeWithOneLogLine() {
        KineticCore.get().setOpModeState("Cap test A", "INIT");
        probeFakes();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        for (int i = 0; i < KineticNextFtc.MAX_KEYS; i++) r.logDouble("/k" + i, i);
        r.logDouble("/over1", 1);
        r.logDouble("/over2", 2);
        assertEquals((double) (KineticNextFtc.MAX_KEYS - 1), value("Telemetry/k" + (KineticNextFtc.MAX_KEYS - 1)));
        assertNull(store().get("Telemetry/over1"));
        assertNull(store().get("Telemetry/over2"));
        assertEquals(1, logsContaining("Only the first " + KineticNextFtc.MAX_KEYS + " NextFTC telemetry keys"));
        assertEquals(1, logsContaining("in Cap test A"));
        // a key admitted before the cap keeps publishing
        r.logDouble("/k0", 42);
        assertEquals(42.0, value("Telemetry/k0"));

        // a different OpMode starts the count again
        KineticCore.get().setOpModeState("Cap test B", "INIT");
        r.logDouble("/over1", 11);
        assertEquals(11.0, value("Telemetry/over1"));
        KineticCore.get().setOpModeState("Cap test B", "STOPPED");
    }

    @Test
    public void theHookConstructionCallRestartsTheCap() {
        probeFakes();
        KineticNextFtc.telemetry();
        TelemetryRegistry r = Telemetry.getRegistry();
        for (int i = 0; i < KineticNextFtc.MAX_KEYS + 1; i++) r.logDouble("/h" + i, i);
        assertNull(store().get("Telemetry/h" + KineticNextFtc.MAX_KEYS));
        OpModeHook hook = (OpModeHook) KineticNextFtc.hook();
        hook.afterConstruction(null);
        r.logDouble("/h" + KineticNextFtc.MAX_KEYS, 9);
        assertEquals(9.0, value("Telemetry/h" + KineticNextFtc.MAX_KEYS));
    }

    // ------------------------------------------------------------------------------------------------ absent NextFTC

    @Test
    public void withoutNextFtcPresentIsFalseAndTelemetryIsANoOpWithOneLogLine() {
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                return null;
            }
        });
        assertFalse(KineticNextFtc.present());
        KineticNextFtc.telemetry();
        KineticNextFtc.telemetry();
        assertFalse(KineticNextFtc.registeredForTests());
        assertEquals(1, logsContaining("NextFTC's telemetry is not in this app"));
        assertNull(KineticNextFtc.hook());
        assertNull(KineticNextFtc.hook(new Object()));
        assertEquals(1, logsContaining("NextFTC's OpModeHook is not in this app"));
    }

    @Test
    public void presentAnswersFromTheCoexistProbes() {
        final String[] found = {null};
        Reflect.ClassProbe one = new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                return name.equals(found[0]) ? Object.class : null;
            }
        };
        String[] ids = {KineticCoexist.NEXT_FTC, KineticCoexist.NEXT_FTC_CORE, KineticCoexist.NEXT_FTC_V2_OPMODE};
        for (String id : ids) {
            found[0] = KineticCoexist.probeClass(id);
            Reflect.setClassProbe(one);
            assertTrue(id, KineticNextFtc.present());
        }
        found[0] = KineticCoexist.probeClass(KineticCoexist.IVY);
        Reflect.setClassProbe(one);
        assertFalse(KineticNextFtc.present());
    }

    // ------------------------------------------------------------------------------------------------ unknown shapes

    @Test
    public void unknownShapesNeverThrow() {
        assertFalse(KineticNextFtc.telemetry(null));
        assertFalse(KineticNextFtc.telemetry(new Object()));
        KineticNextFtc.resetForTests();
        OddRegistries.NoInterface ni = new OddRegistries.NoInterface();
        assertFalse(KineticNextFtc.telemetry(ni));
        assertEquals(0, ni.calls);
        KineticNextFtc.resetForTests();
        OddRegistries.ClassEntry ce = new OddRegistries.ClassEntry();
        assertFalse(KineticNextFtc.telemetry(ce));
        assertEquals(0, ce.calls);
        KineticNextFtc.resetForTests();
        assertFalse(KineticNextFtc.telemetry(new OddRegistries.Throwing()));
        assertFalse(KineticNextFtc.registeredForTests());

        // a telemetry class without a registry getter
        KineticNextFtc.resetForTests();
        Reflect.setClassProbe(new Reflect.ClassProbe() {
            @Override
            public Class<?> find(String name) {
                return KineticNextFtc.TELEMETRY.equals(name) ? OddRegistries.NoGetter.class : null;
            }
        });
        KineticNextFtc.telemetry();
        KineticNextFtc.telemetry();
        assertEquals(1, logsContaining("Cannot read NextFTC's telemetry registry"));

        // odd values and paths through a working backend
        KineticNextFtc.resetForTests();
        TelemetryRegistry r = new TelemetryRegistry();
        KineticNextFtc.telemetry(r);
        TelemetryBackend b = r.backends.get(0);
        assertNotNull(b.entry(null, TelemetryType.DOUBLE, null));
        TelemetryEntry e = b.entry("/odd", null, null);
        e.logString(1L, null);
        e.logStringArray(1L, null);
        e.logDoubleArray(1L, null);
        e.logStruct(1L, null, null);
        e.logFloatArray(1L, new float[]{1.5f});
        assertArrayEquals(new double[]{1.5}, (double[]) value("Telemetry/odd"), 0);
        assertEquals(0, logsContaining("logs null")); // a null value is skipped without a log line
        KineticNextFtc.hook((Object[]) null);
    }

    // ------------------------------------------------------------------------------------------------ the hook

    @Test
    public void theHookRegistersTelemetryAndPublishesItsSourcesAfterEachLoop() {
        probeFakes();
        final int[] runs = {0};
        Runnable counter = new Runnable() {
            @Override
            public void run() {
                runs[0]++;
            }
        };
        com.kinetic.adapt.fakes.pedro3.Follower follower = new com.kinetic.adapt.fakes.pedro3.Follower();
        Object unknown = new ArrayList<String>();
        OpModeHook hook = (OpModeHook) KineticNextFtc.hook(counter, follower, unknown, null);
        assertNotNull(hook);
        assertEquals(1, logsContaining("has no adapter for java.util.ArrayList"));

        hook.afterConstruction(null);
        assertEquals(1, Telemetry.getRegistry().backends.size()); // the hook calls the telemetry bridge
        hook.beforeDisabled();
        assertEquals(0, runs[0]);
        hook.afterDisabled();
        assertEquals(1, runs[0]);
        hook.beforeStart();
        hook.afterStart();
        hook.beforePeriodic();
        hook.afterPeriodic();
        hook.afterPeriodic();
        hook.beforeEnd();
        hook.afterEnd();
        assertEquals(3, runs[0]);
        assertEquals(1, Telemetry.getRegistry().backends.size());
        assertNotNull(store().get("Field/Robot")); // KineticAdapters.pedro ran for the follower
        assertEquals(0, follower.updates); // adapters only read
        assertNotNull(hook.toString());
        assertTrue(hook.equals(hook));
        hook.hashCode();
    }

    @Test
    public void theHookWithoutSourcesIsSharedAndARunnableThatThrowsIsContained() {
        probeFakes();
        Object a = KineticNextFtc.hook();
        assertSame(a, KineticNextFtc.hook());
        assertSame(a, KineticNextFtc.hook(new Object[0]));
        OpModeHook h = (OpModeHook) KineticNextFtc.hook(new Runnable() {
            @Override
            public void run() {
                throw new IllegalStateException("synthetic failure");
            }
        });
        h.afterPeriodic();
        h.afterPeriodic();
        assertEquals(1, logsContaining("synthetic failure"));
    }

    @Test
    public void sourceKindsMatchBySimpleClassName() {
        assertEquals(KineticNextFtc.PEDRO, KineticNextFtc.kindOf(new com.kinetic.adapt.fakes.pedro3.Follower()));
        assertEquals(KineticNextFtc.PINPOINT,
                KineticNextFtc.kindOf(new com.kinetic.adapt.fakes.legacy.GoBildaPinpointDriver()));
        assertEquals(KineticNextFtc.OTOS, KineticNextFtc.kindOf(new com.kinetic.adapt.fakes.legacy.SparkFunOTOS()));
        assertEquals(KineticNextFtc.LIMELIGHT, KineticNextFtc.kindOf(new com.kinetic.adapt.fakes.sdk.Limelight3A()));
        assertEquals(KineticNextFtc.SKIP, KineticNextFtc.kindOf(new Object()));
        assertEquals(KineticNextFtc.SKIP, KineticNextFtc.kindOf(null));
    }
}
