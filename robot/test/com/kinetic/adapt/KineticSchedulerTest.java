package com.kinetic.adapt;

import com.kinetic.KineticRoles;
import com.kinetic.adapt.fakes.ftclib.CommandScheduler;
import com.kinetic.adapt.fakes.ftclib.CommandScheduler.Steps;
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
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * {@code KineticFtcLib.commandScheduler} (INTEROP-SPEC §4.7, item 10 S11): called every loop; the {@code onCommand*}
 * hooks (all four for the FTCLib shape) are registered once per scheduler instance through
 * {@code java.lang.reflect.Proxy}; a new instance after {@code reset()} is noticed and hooked, and an old one is let go;
 * {@code Commands/Event} (role {@code commandEvent}) and
 * {@code Commands/Running} (role {@code commandsRunning}) publish, from the events (FTCLib) or from
 * {@code getScheduledCommands()} (SolversLib); and an unchanged list allocates nothing. Every fake is synthetic.
 */
public class KineticSchedulerTest {
    private static final String EVENT = "Commands/Event", RUNNING = "Commands/Running";

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticFtcLib.resetSchedulerForTests();
        CommandScheduler.setInstance(null);
        store().remove(EVENT);
        store().remove(RUNNING);
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        KineticFtcLib.resetSchedulerForTests();
        CommandScheduler.setInstance(null);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static Object value(String name) {
        Topic t = store().get(name);
        return t == null ? null : t.value();
    }

    private static String event() {
        return (String) value(EVENT);
    }

    private static List<String> running() {
        Object v = value(RUNNING);
        return v == null ? null : Arrays.asList((String[]) v);
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(text)) n++;
        }
        return n;
    }

    /** One team loop: the scheduler runs, then Kinetic reads the instance of that moment. */
    private static void loop() {
        CommandScheduler.getInstance().run();
        KineticFtcLib.commandScheduler(CommandScheduler.getInstance());
    }

    /** The hooks a fake scheduler holds for one registrar (to call them directly). */
    @SuppressWarnings("unchecked")
    private static List<Consumer<Object>> hooks(CommandScheduler s, String field) throws Exception {
        Field f = CommandScheduler.class.getDeclaredField(field);
        f.setAccessible(true);
        return (List<Consumer<Object>>) f.get(s);
    }

    // ------------------------------------------------------------------------------------------------ FTCLib shape

    @Test
    public void hooksRegisterOncePerInstanceAndEventsAndRunningPublish() {
        CommandScheduler s = CommandScheduler.getInstance();
        Steps drive = new Steps("Drive", 0);
        Steps intake = new Steps("Intake", 3);
        KineticFtcLib.commandScheduler(s);
        assertEquals("four hooks, once", 4, s.hookRegistrations);
        assertEquals(Collections.<String>emptyList(), running());
        assertEquals(KineticRoles.COMMANDS_RUNNING, store().get(RUNNING).meta().get(KineticRoles.META_ROLE));
        assertEquals(Topic.STRING_ARR, store().get(RUNNING).type());
        assertFalse(store().get(RUNNING).writable());

        s.schedule(drive);
        assertEquals("start Drive", event());
        assertEquals(KineticRoles.COMMAND_EVENT, store().get(EVENT).meta().get(KineticRoles.META_ROLE));
        assertEquals(Topic.STRING, store().get(EVENT).type());
        loop();
        assertEquals(Collections.singletonList("Drive"), running());

        s.schedule(intake);
        assertEquals("start Intake", event());
        loop();
        assertEquals(Arrays.asList("Drive", "Intake"), running());
        loop();
        loop(); // Intake's third step: it finishes
        assertEquals("finish Intake", event());
        assertEquals(Collections.singletonList("Drive"), running());

        s.cancel(drive);
        assertEquals("interrupt Drive", event());
        loop();
        assertEquals(Collections.<String>emptyList(), running());
        for (int i = 0; i < 50; i++) loop();
        assertEquals("still hooked once after many calls", 4, s.hookRegistrations);
    }

    @Test
    public void aCommandRunningBeforeTheHooksShowsAtItsNextExecuteWithoutAStart() {
        CommandScheduler s = CommandScheduler.getInstance();
        s.schedule(new Steps("Hold", 0)); // scheduled in init, before the first Kinetic call
        KineticFtcLib.commandScheduler(s);
        assertEquals(Collections.<String>emptyList(), running());
        loop();
        assertEquals(Collections.singletonList("Hold"), running());
        assertNull("no start event for it", event());
    }

    @Test
    public void aNewInstanceAfterResetIsNoticedAndHooked() {
        CommandScheduler first = CommandScheduler.getInstance();
        first.schedule(new Steps("Drive", 0));
        loop(); // hooks the scheduler
        loop(); // Drive's next execute lists it
        assertEquals(Collections.singletonList("Drive"), running());

        first.reset(); // CommandOpMode at the end of a run
        CommandScheduler second = CommandScheduler.getInstance();
        assertNotEquals(first, second);
        KineticFtcLib.commandScheduler(second);
        assertEquals(4, second.hookRegistrations);
        assertEquals("the new scheduler runs nothing yet", Collections.<String>emptyList(), running());
        second.schedule(new Steps("Park", 0));
        assertEquals("start Park", event());
        loop();
        assertEquals(Collections.singletonList("Park"), running());

        // the identity set: an instance seen before is never hooked twice; its list fills again from its next execute
        KineticFtcLib.commandScheduler(first);
        assertEquals(4, first.hookRegistrations);
        assertEquals("a scheduler passed again starts empty", Collections.<String>emptyList(), running());
        first.run();
        KineticFtcLib.commandScheduler(first);
        assertEquals(Collections.singletonList("Drive"), running());
        KineticFtcLib.commandScheduler(second);
        assertEquals(4, second.hookRegistrations);
        loop();
        assertEquals(Collections.singletonList("Park"), running());
    }

    /** A command that holds its scheduler, as a team's command may through its OpMode. */
    private static final class HoldsScheduler extends Steps {
        @SuppressWarnings("unused")
        final Object scheduler;

        HoldsScheduler(Object scheduler) {
            super("Hold", 0);
            this.scheduler = scheduler;
        }
    }

    @Test
    public void anOldSchedulerIsReleasedEvenWhenItsCommandsHoldIt() throws Exception {
        CommandScheduler old = new CommandScheduler();
        old.schedule(new HoldsScheduler(old));
        KineticFtcLib.commandScheduler(old);
        old.run();
        KineticFtcLib.commandScheduler(old);
        assertEquals(Collections.singletonList("Hold"), running());
        java.lang.ref.WeakReference<CommandScheduler> ref = new java.lang.ref.WeakReference<CommandScheduler>(old);
        old = null;
        CommandScheduler next = CommandScheduler.getInstance();
        KineticFtcLib.commandScheduler(next); // the old scheduler is no longer current: its commands are dropped
        assertEquals(Collections.<String>emptyList(), running());
        for (int i = 0; i < 50 && ref.get() != null; i++) {
            System.gc();
            Thread.sleep(10);
        }
        assertNull("the old scheduler can be collected", ref.get());
    }

    @Test
    public void namesComeFromGetNameThenTheClassName() throws Exception {
        CommandScheduler s = CommandScheduler.getInstance();
        KineticFtcLib.commandScheduler(s);
        s.schedule(new CommandScheduler.Unnamed());
        assertEquals("start Unnamed", event());
        s.schedule(new Steps("", 0)); // an empty name falls back to the class name
        assertEquals("start Steps", event());
        Object anonymous = new Object() {
        };
        s.schedule(anonymous);
        assertTrue(event(), event().matches("start KineticSchedulerTest\\$\\d+"));
        loop();
        assertEquals(3, running().size());
        assertEquals("Unnamed", running().get(0));
        s.schedule(new CommandScheduler.NamedByName());
        assertEquals("name() when there is no getName()", "start Lift", event());
        s.schedule(new CommandScheduler.OddGetName());
        assertEquals("name() when getName() is not a string", "start Wrist", event());
    }

    @Test
    public void schedulersAreKeyedByIdentityNotEquals() {
        CommandScheduler.AllEqual a = new CommandScheduler.AllEqual();
        CommandScheduler.AllEqual b = new CommandScheduler.AllEqual();
        assertEquals("the fake's instances compare equal", a, b);
        KineticFtcLib.commandScheduler(a);
        KineticFtcLib.commandScheduler(b);
        KineticFtcLib.commandScheduler(a);
        KineticFtcLib.commandScheduler(b);
        assertEquals(4, a.hookRegistrations);
        assertEquals(4, b.hookRegistrations);
    }

    @Test
    public void kineticHoldsNoStrongReferenceToAScheduler() throws Exception {
        CommandScheduler s = new CommandScheduler();
        s.schedule(new Steps("Drive", 0));
        KineticFtcLib.commandScheduler(s);
        s.run();
        KineticFtcLib.commandScheduler(s);
        assertEquals(Collections.singletonList("Drive"), running());
        java.lang.ref.WeakReference<CommandScheduler> ref = new java.lang.ref.WeakReference<CommandScheduler>(s);
        s = null;
        for (int i = 0; i < 50 && ref.get() != null; i++) {
            System.gc();
            Thread.sleep(10);
        }
        assertNull("a dropped scheduler can be collected", ref.get());
        CommandScheduler next = CommandScheduler.getInstance();
        KineticFtcLib.commandScheduler(next);
        assertEquals("the next scheduler is hooked", 4, next.hookRegistrations);
    }

    @Test
    public void theHookProxiesAnswerObjectMethods() throws Exception {
        CommandScheduler s = CommandScheduler.getInstance();
        KineticFtcLib.commandScheduler(s);
        List<Consumer<Object>> init = hooks(s, "initActions");
        assertEquals(1, init.size());
        Consumer<Object> hook = init.get(0);
        assertTrue(java.lang.reflect.Proxy.isProxyClass(hook.getClass()));
        assertTrue(hook.equals(hook));
        assertFalse(hook.equals(new Object()));
        assertEquals(System.identityHashCode(hook), hook.hashCode());
        assertEquals("Kinetic command hook", hook.toString());
        hook.accept(null); // ignored, never throws
    }

    // ------------------------------------------------------------------------------------------------ SolversLib shape

    @Test
    public void getScheduledCommandsIsTheRunningListWhenPresent() throws Exception {
        CommandScheduler.Listed s = new CommandScheduler.Listed();
        CommandScheduler.setInstance(s);
        Steps a = new Steps("Aim", 0);
        Steps b = new Steps("Spin", 2);
        s.schedule(a); // before the hooks: the poll still lists it
        KineticFtcLib.commandScheduler(s);
        assertEquals("no execute hook: the poll keeps the list", 3, s.hookRegistrations);
        assertEquals(0, hooks(s, "executeActions").size());
        assertEquals(Collections.singletonList("Aim"), running());
        s.schedule(b);
        assertEquals("start Spin", event());
        KineticFtcLib.commandScheduler(s);
        assertEquals(Arrays.asList("Aim", "Spin"), running());
        loop();
        loop();
        assertEquals("finish Spin", event());
        assertEquals(Collections.singletonList("Aim"), running());
        assertTrue(s.polls >= 4);
    }

    @Test
    public void aSetOfScheduledCommandsWorksToo() {
        CommandScheduler.Setted s = new CommandScheduler.Setted();
        CommandScheduler.setInstance(s);
        s.schedule(new Steps("One", 0), new Steps("Two", 0));
        KineticFtcLib.commandScheduler(s);
        assertEquals(Arrays.asList("One", "Two"), running());
        Object before = value(RUNNING);
        KineticFtcLib.commandScheduler(s);
        assertSame("unchanged: not published again", before, value(RUNNING));
        s.cancelAll();
        assertEquals("interrupt Two", event());
        KineticFtcLib.commandScheduler(s);
        assertEquals(Collections.<String>emptyList(), running());
    }

    // ------------------------------------------------------------------------------------------------ bad input

    @Test
    public void nullAndBareSchedulersLogOnceAndPublishNothing() {
        KineticFtcLib.commandScheduler(null);
        KineticFtcLib.commandScheduler(null);
        assertEquals(1, logsContaining("Kinetic.commandScheduler: the scheduler is null"));
        CommandScheduler.Bare bare = new CommandScheduler.Bare();
        KineticFtcLib.commandScheduler(bare);
        KineticFtcLib.commandScheduler(bare);
        assertEquals(1, logsContaining("has no onCommandInitialize(...)"));
        assertEquals(Collections.<String>emptyList(), running());
        assertNull(value(EVENT));
    }

    // ------------------------------------------------------------------------------------------------ allocation

    private static com.sun.management.ThreadMXBean allocationBean() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);
        return bean;
    }

    /** Bytes {@code calls} runs of {@code r} allocate on this thread (the best of three, after a warm-up). */
    static long allocated(com.sun.management.ThreadMXBean bean, Runnable r, int calls) {
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) r.run();
        long b0 = bean.getThreadAllocatedBytes(id);
        long overhead = bean.getThreadAllocatedBytes(id) - b0;
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < calls; i++) r.run();
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before - overhead);
        }
        return used;
    }

    @Test
    public void anUnchangedListAllocatesNothing() {
        com.sun.management.ThreadMXBean bean = allocationBean();
        final CommandScheduler s = CommandScheduler.getInstance();
        s.schedule(new Steps("Drive", 0), new Steps("Hold", 0));
        loop();
        loop();
        assertEquals(Arrays.asList("Drive", "Hold"), running());
        long used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                KineticFtcLib.commandScheduler(s);
            }
        }, 10000);
        assertTrue("events shape: " + used + " bytes for 10000 calls", used < 1024);

        final CommandScheduler.Listed l = new CommandScheduler.Listed();
        l.schedule(new Steps("Aim", 0), new Steps("Spin", 0));
        KineticFtcLib.commandScheduler(l);
        assertEquals(Arrays.asList("Aim", "Spin"), running());
        used = allocated(bean, new Runnable() {
            @Override
            public void run() {
                KineticFtcLib.commandScheduler(l);
            }
        }, 10000);
        assertTrue("list shape: " + used + " bytes for 10000 calls", used < 1024);
        assertArrayEquals(new String[]{"Aim", "Spin"}, (String[]) value(RUNNING));
    }
}
