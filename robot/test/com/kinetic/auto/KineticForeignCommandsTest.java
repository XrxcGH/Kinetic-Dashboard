package com.kinetic.auto;

import com.kinetic.auto.fakes.foreign.BrokenIvyCommand;
import com.kinetic.auto.fakes.foreign.ConflictBehavior;
import com.kinetic.auto.fakes.foreign.BlockedBehavior;
import com.kinetic.auto.fakes.foreign.EndCondition;
import com.kinetic.auto.fakes.foreign.FakeScheduler;
import com.kinetic.auto.fakes.foreign.FtcCommandSupplier;
import com.kinetic.auto.fakes.foreign.FtcShapedCommand;
import com.kinetic.auto.fakes.foreign.InterruptedBehavior;
import com.kinetic.auto.fakes.foreign.IvyCommand;
import com.kinetic.auto.fakes.foreign.IvyShapedCommand;
import com.kinetic.auto.fakes.foreign.NextShapedCommand;
import com.kinetic.auto.fakes.foreign.NoNameCommand;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/**
 * Foreign, Ivy, and NextFTC 1 command bridges (INTEROP-SPEC §4.8, item 10 S12): direct mode runs the lifecycle and
 * never touches a scheduler, interrupting it calls {@code end(true)}; proxy mode schedules, waits for
 * {@code isScheduled()} to turn false, cancels on interrupt, and survives a scheduler that throws; Ivy both ways;
 * {@code toIvy}'s proxy and its defaults; unknown shapes; names; foreign named commands with suppliers; and the
 * {@code Kinetic/Auto/CommandSources} topic (C7).
 */
public class KineticForeignCommandsTest {
    private static final String SOURCES_TOPIC = "Kinetic/Auto/CommandSources";
    private static final String IVY_FAKE = IvyCommand.class.getName();
    private final List<String> warnings = new ArrayList<String>();
    private File dir;

    @Before
    public void setUp() {
        KineticAuto.reset();
        KineticNamedCommands.clear();
        FakeScheduler.reset();
        KineticCore.get().topics().remove(SOURCES_TOPIC);
        KineticCommands.warningSink = new KineticCommands.WarningSink() {
            @Override
            public void warn(String message) {
                warnings.add(message);
            }
        };
    }

    @After
    public void tearDown() {
        KineticCommands.warningSink = null;
        KineticAuto.reset();
        KineticNamedCommands.clear();
        KineticCore.get().topics().remove(SOURCES_TOPIC);
        if (dir != null) KineticAutoRunnerTest.deleteAll(dir);
    }

    /** initialize, then execute + isFinished per loop, then end(false); returns the loops it took (-1: never). */
    private static int run(KineticCommand c, int maxLoops) {
        c.initialize();
        for (int i = 1; i <= maxLoops; i++) {
            c.execute();
            if (c.isFinished()) {
                c.end(false);
                return i;
            }
        }
        return -1;
    }

    // ------------------------------------------------------------------------------------------------ direct mode

    @Test
    public void directModeRunsTheFtcLibLifecycleAndNeverSchedules() {
        FtcShapedCommand f = new FtcShapedCommand("Lift up", 3);
        KineticCommand c = KineticCommands.foreign(f);
        assertEquals(3, run(c, 10));
        assertEquals(Arrays.asList("initialize", "execute", "execute", "execute", "end(false)"), f.log.calls);
        assertEquals(0, FakeScheduler.getInstance().schedules);
        assertFalse(f.isScheduled());
        assertEquals("Lift up", ((KineticCommands.Foreign) c).name);
        assertTrue(warnings.toString(), warnings.isEmpty());
    }

    @Test
    public void interruptingADirectModeCommandCallsEndTrue() {
        FtcShapedCommand f = new FtcShapedCommand("Spin", -1);
        KineticCommand c = KineticCommands.foreign(f);
        c.initialize();
        c.execute();
        assertFalse(c.isFinished());
        c.end(true);
        assertEquals("end(true)", f.log.last());

        // inside a Kinetic group: the race ends with the short command and interrupts the foreign one
        FtcShapedCommand g = new FtcShapedCommand("Hold", -1);
        KineticCommand race = KineticCommands.race(KineticCommands.foreign(g), KineticCommands.waitUntil(new KineticCondition() {
            @Override
            public boolean get() {
                return true;
            }
        }));
        assertEquals(1, run(race, 5));
        assertEquals("end(true)", g.log.last());
        assertEquals(1, g.log.count("end(true)"));
        assertEquals(0, g.log.count("end(false)"));
    }

    @Test
    public void directModeCanRunTheSameCommandAgain() {
        FtcShapedCommand f = new FtcShapedCommand("Again", 1);
        KineticCommand c = KineticCommands.foreign(f);
        assertEquals(1, run(c, 5));
        assertEquals(1, run(c, 5));
        assertEquals(2, f.log.count("initialize"));
        assertEquals(2, f.log.count("end(false)"));
    }

    @Test
    public void anExceptionBecomesAWarningAndTheCommandEnds() {
        FtcShapedCommand f = new FtcShapedCommand("Broken", 5);
        f.throwInExecute = true;
        KineticCommand c = KineticCommands.foreign(f);
        c.initialize();
        c.execute(); // throws inside: caught
        assertTrue(c.isFinished());
        c.end(false);
        assertEquals("a failed command ends as interrupted", "end(true)", f.log.last());
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("“Broken”") && warnings.get(0).contains("execute broke"));
    }

    @Test
    public void nextFtcV1ShapeRunsStartUpdateIsDoneStop() {
        NextShapedCommand n = new NextShapedCommand("Arm out", 2);
        KineticCommand c = KineticCommands.fromNextFtcV1(n);
        assertEquals(2, run(c, 10));
        assertEquals(Arrays.asList("start", "update", "update", "stop(false)"), n.log.calls);
        assertEquals("the name comes from name()", "Arm out", ((KineticCommands.Foreign) c).name);

        NextShapedCommand m = new NextShapedCommand("Hold", -1);
        KineticCommand d = KineticCommands.foreign(m); // foreign accepts the v1 shape too
        d.initialize();
        d.execute();
        d.end(true);
        assertEquals(Arrays.asList("start", "update", "stop(true)"), m.log.calls);
    }

    @Test
    public void fromNextFtcV1RefusesAnotherShapeAndWarnsOnce() {
        FtcShapedCommand f = new FtcShapedCommand("Not v1", 1);
        KineticCommand c = KineticCommands.fromNextFtcV1(f);
        assertEquals(1, run(c, 3));
        assertEquals(1, run(c, 3));
        assertTrue("the object is never called", f.log.calls.isEmpty());
        assertEquals(warnings.toString(), 1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("“Not v1”"));
    }

    @Test
    public void unknownShapesAndNullBecomeCommandsThatWarnOnceAndEnd() {
        KineticCommand c = KineticCommands.foreign(new Object());
        assertEquals(1, run(c, 3));
        assertEquals(1, run(c, 3));
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("“Object”"));
        KineticCommand n = KineticCommands.foreign(null);
        assertEquals(1, run(n, 3));
        assertEquals(2, warnings.size());
        assertEquals(1, run(KineticCommands.foreignScheduled(new Object()), 3));
        assertEquals(1, run(KineticCommands.fromIvy("not a command"), 3));
        assertEquals(4, warnings.size());
    }

    @Test
    public void theNameFallsBackToTheSimpleClassName() {
        NoNameCommand n = new NoNameCommand();
        KineticCommand c = KineticCommands.foreign(n);
        assertEquals("NoNameCommand", ((KineticCommands.Foreign) c).name);
        assertEquals(1, run(c, 2));
        assertEquals(1, n.initializes);
    }

    @Test
    public void aKineticCommandIsReturnedAsIs() {
        KineticCommand k = KineticCommands.none();
        assertSame(k, KineticCommands.foreign(k));
        assertSame(k, KineticCommands.foreignScheduled(k));
        assertSame(k, KineticCommands.fromIvy(k));
        assertSame(k, KineticCommands.fromNextFtcV1(k));
    }

    // ------------------------------------------------------------------------------------------------ proxy mode

    @Test
    public void proxyModeSchedulesAndFinishesWhenTheSchedulerIsDone() {
        FakeScheduler s = FakeScheduler.getInstance();
        FtcShapedCommand f = new FtcShapedCommand("Shoot", 2);
        KineticCommand c = KineticCommands.foreignScheduled(f);
        c.initialize();
        assertEquals(1, s.schedules);
        assertTrue(f.isScheduled());
        c.execute();
        assertFalse("Kinetic never runs the lifecycle in proxy mode", c.isFinished());
        assertEquals(Arrays.asList("schedule", "initialize"), f.log.calls);
        s.run();
        c.execute();
        assertFalse(c.isFinished());
        s.run();
        c.execute();
        assertTrue(c.isFinished());
        c.end(false);
        assertEquals(0, f.log.count("cancel"));
        assertEquals("end(false)", f.log.last());
    }

    @Test
    public void interruptingAProxyModeCommandCancelsIt() {
        FtcShapedCommand f = new FtcShapedCommand("Feed", -1);
        KineticCommand c = KineticCommands.foreignScheduled(f);
        c.initialize();
        FakeScheduler.getInstance().run();
        c.end(true);
        assertEquals(1, f.log.count("cancel"));
        assertEquals("end(true)", f.log.last());
        assertFalse(f.isScheduled());
    }

    @Test
    public void proxyModeSurvivesASchedulerThatThrowsForAGroupedCommand() {
        FtcShapedCommand f = new FtcShapedCommand("In a group", 1);
        f.grouped = true;
        KineticCommand c = KineticCommands.foreignScheduled(f);
        assertTrue("proxy mode runs inside safe", c instanceof KineticCommands.Guarded);
        assertEquals(1, run(c, 3));
        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("schedule"));
    }

    // ------------------------------------------------------------------------------------------------ Ivy

    @Test
    public void fromIvyRunsTheIvyLifecycleWithEndConditions() {
        IvyShapedCommand i = new IvyShapedCommand(2);
        assertEquals(2, run(KineticCommands.fromIvy(i), 5));
        assertEquals(Arrays.asList("start", "execute", "execute", "end(FINISHED)"), i.log.calls);
        IvyShapedCommand j = new IvyShapedCommand(-1);
        KineticCommand c = KineticCommands.fromIvy(j);
        c.initialize();
        c.execute();
        c.end(true);
        assertEquals("end(INTERRUPTED)", j.log.last());
        assertEquals("the name falls back to the class", "IvyShapedCommand", ((KineticCommands.Foreign) c).name);
    }

    @Test
    public void ivyScheduledModeUsesScheduleIsScheduledAndCancel() {
        IvyShapedCommand i = new IvyShapedCommand(1);
        KineticCommand c = KineticCommands.foreignScheduled(i);
        c.initialize();
        assertFalse(c.isFinished());
        i.runScheduler();
        assertTrue(c.isFinished());
        c.end(false);
        assertEquals(Arrays.asList("schedule", "start", "execute", "end(FINISHED)"), i.log.calls);
        IvyShapedCommand j = new IvyShapedCommand(-1);
        KineticCommand d = KineticCommands.foreignScheduled(j);
        d.initialize();
        d.end(true);
        assertEquals(Arrays.asList("schedule", "start", "cancel", "end(CANCELED)"), j.log.calls);
    }

    @Test
    public void toIvyAnswersEveryMethodWithIvysDefaults() {
        final List<String> calls = new ArrayList<String>();
        KineticCommand k = new KineticCommand() {
            int n;

            @Override
            public void initialize() {
                calls.add("initialize");
            }

            @Override
            public void execute() {
                calls.add("execute");
                n++;
            }

            @Override
            public boolean isFinished() {
                return n >= 1;
            }

            @Override
            public void end(boolean interrupted) {
                calls.add("end(" + interrupted + ")");
            }
        };
        Object o = KineticCommands.toIvy(IVY_FAKE, k, null);
        assertNotNull(o);
        assertTrue(Proxy.isProxyClass(o.getClass()));
        IvyCommand ivy = (IvyCommand) o;
        assertSame(InterruptedBehavior.END, ivy.interruptedBehavior());
        assertSame(BlockedBehavior.CANCEL, ivy.blockedBehavior());
        assertSame(ConflictBehavior.OVERRIDE, ivy.conflictBehavior());
        assertEquals(0, ivy.priority());
        assertTrue(ivy.requirements().isEmpty());
        ivy.start();
        assertFalse(ivy.done());
        ivy.execute();
        assertTrue(ivy.done());
        ivy.end(EndCondition.FINISHED);
        ivy.start();
        ivy.end(EndCondition.INTERRUPTED);
        assertEquals(Arrays.asList("initialize", "execute", "end(false)", "initialize", "end(true)"), calls);
        assertTrue(ivy.equals(ivy));
        assertFalse(ivy.equals(new Object()));
        assertEquals(System.identityHashCode(ivy), ivy.hashCode());
        assertNotNull(ivy.toString());
    }

    @Test
    public void toIvyKeepsTheRequirementsItIsGiven() {
        Object lift = new Object(), claw = new Object();
        IvyCommand ivy = (IvyCommand) KineticCommands.toIvy(IVY_FAKE, KineticCommands.none(), new Object[]{lift, null, claw});
        Set<Object> req = ivy.requirements();
        assertEquals(2, req.size());
        assertTrue(req.contains(lift) && req.contains(claw));
        assertNotSame(ivy, KineticCommands.toIvy(IVY_FAKE, null, null));
    }

    @Test
    public void toIvyNeverThrowsFromTheKineticCommand() {
        KineticCommand bad = new KineticCommand() {
            @Override
            public void initialize() {
                throw new IllegalStateException("init broke");
            }

            @Override
            public void execute() {
            }

            @Override
            public boolean isFinished() {
                return false;
            }

            @Override
            public void end(boolean interrupted) {
            }
        };
        IvyCommand ivy = (IvyCommand) KineticCommands.toIvy(IVY_FAKE, bad, null);
        ivy.start();
        assertTrue("a failed command counts as finished", ivy.done());
        ivy.end(EndCondition.FINISHED);
        assertEquals(1, warnings.size());
    }

    @Test
    public void toIvyReturnsNullWhenIvyIsAbsentOrAConstantDoesNotResolve() {
        // the real interface is not on the test classpath, so the public method reports Ivy as absent
        assertNull(KineticCommands.toIvy(KineticCommands.none()));
        assertNull(KineticCommands.toIvy("com.example.missing.Command", KineticCommands.none(), null));
        assertNull("a class, not an interface", KineticCommands.toIvy(String.class.getName(), KineticCommands.none(), null));
        assertNull(KineticCommands.toIvy(BrokenIvyCommand.class.getName(), KineticCommands.none(), null));
    }

    // ------------------------------------------------------------------------------------------------ named commands

    @Test
    public void registerForeignReusesOneInstanceInDirectMode() {
        FtcShapedCommand f = new FtcShapedCommand("Grab", 1);
        KineticNamedCommands.registerForeign("grab", f);
        assertTrue(KineticNamedCommands.has("grab"));
        KineticCommand a = KineticNamedCommands.create("grab");
        assertSame(a, KineticNamedCommands.create("grab"));
        assertEquals(1, run(KineticCommands.named("grab"), 3));
        assertEquals(Arrays.asList("initialize", "execute", "end(false)"), f.log.calls);
        assertEquals(0, FakeScheduler.getInstance().schedules);
    }

    @Test
    public void registerForeignScheduledUsesTheScheduler() {
        FtcShapedCommand f = new FtcShapedCommand("Shoot", 1);
        KineticNamedCommands.registerForeignScheduled("shoot", f);
        KineticCommand c = KineticCommands.named("shoot");
        c.initialize();
        assertEquals(1, FakeScheduler.getInstance().schedules);
        FakeScheduler.getInstance().run();
        assertTrue(c.isFinished());
        c.end(false);
    }

    @Test
    public void aSupplierMakesAFreshCommandForEveryRun() {
        FtcCommandSupplier s = new FtcCommandSupplier();
        KineticNamedCommands.registerForeign("fresh", s);
        assertEquals("the declared return type names the library; get() is not called", 0, s.made);
        assertArrayEquals(new String[]{"ftclib"}, KineticNamedCommands.sources(new String[]{"fresh"}));
        assertEquals(1, run(KineticCommands.named("fresh"), 3));
        FtcShapedCommand first = s.lastMade;
        assertEquals(1, run(KineticCommands.named("fresh"), 3));
        assertNotSame(first, s.lastMade);
        assertEquals(2, s.made);
        assertEquals(Arrays.asList("initialize", "execute", "end(false)"), s.lastMade.log.calls);
    }

    @Test
    public void aSupplierThatDeclaresObjectIsCalledOnceToFindTheLibrary() {
        final int[] made = {0};
        Object supplier = new Object() {
            @SuppressWarnings("unused")
            public Object get() {
                made[0]++;
                return new NextShapedCommand("v1 " + made[0], 1);
            }
        };
        KineticNamedCommands.registerForeign("v1", supplier);
        assertEquals(1, made[0]);
        assertArrayEquals(new String[]{"nextftc1"}, KineticNamedCommands.sources(new String[]{"v1"}));
        assertEquals(1, run(KineticCommands.named("v1"), 3));
        assertEquals(2, made[0]);
    }

    @Test
    public void aSupplierThatFailsOrReturnsNullIsAWarning() {
        Object nothing = new Object() {
            @SuppressWarnings("unused")
            public FtcShapedCommand get() {
                return null;
            }
        };
        KineticNamedCommands.registerForeign("nothing", nothing);
        assertNull(KineticNamedCommands.create("nothing"));
        assertEquals(1, warnings.size());
        Object broken = new Object() {
            @SuppressWarnings("unused")
            public FtcShapedCommand get() {
                throw new IllegalStateException("no parts");
            }
        };
        KineticNamedCommands.registerForeign("broken", broken);
        assertNull(KineticNamedCommands.create("broken"));
        assertEquals(2, warnings.size());
        assertTrue(warnings.get(1), warnings.get(1).contains("no parts"));
    }

    @Test
    public void kineticObjectsRegisterAsKinetic() {
        KineticNamedCommands.registerForeign("k", KineticCommands.none());
        KineticNamedCommands.registerForeign("r", new Runnable() {
            @Override
            public void run() {
            }
        });
        assertNull(KineticNamedCommands.sources(KineticNamedCommands.names()));
        KineticNamedCommands.registerForeign(null, new FtcShapedCommand("x", 1));
        KineticNamedCommands.registerForeign(" ", new FtcShapedCommand("x", 1));
        KineticNamedCommands.registerForeign("n", null);
        assertArrayEquals(new String[]{"k", "r"}, KineticNamedCommands.names());
    }

    @Test
    public void eachNameRecordsItsLibrary() {
        KineticNamedCommands.register("score", KineticCommands.none());
        KineticNamedCommands.registerForeign("Arm", new NextShapedCommand("Arm", 1));
        KineticNamedCommands.registerForeign("intake", new FtcShapedCommand("Intake", 1));
        KineticNamedCommands.registerForeignScheduled("park", new IvyShapedCommand(1));
        String[] names = KineticNamedCommands.names();
        assertArrayEquals(new String[]{"Arm", "intake", "park", "score"}, names);
        assertArrayEquals(new String[]{"nextftc1", "ftclib", "ivy", "kinetic"}, KineticNamedCommands.sources(names));

        KineticNamedCommands.register("intake", KineticCommands.none()); // replaced by a Kinetic command
        KineticNamedCommands.unregister("Arm");
        KineticNamedCommands.unregister("park");
        assertNull("every name is Kinetic's", KineticNamedCommands.sources(KineticNamedCommands.names()));
        KineticNamedCommands.registerForeign("intake", new FtcShapedCommand("Intake", 1));
        KineticNamedCommands.clear();
        KineticNamedCommands.register("intake", KineticCommands.none());
        assertNull(KineticNamedCommands.sources(KineticNamedCommands.names()));
    }

    @Test
    public void theLibraryComesFromThePackage() {
        assertEquals("ftclib", KineticNamedCommands.sourceOfClassName("com.arcrobotics.ftclib.command.InstantCommand"));
        assertEquals("solverslib",
                KineticNamedCommands.sourceOfClassName("com.seattlesolvers.solverslib.command.SequentialCommandGroup"));
        assertEquals("ivy", KineticNamedCommands.sourceOfClassName("com.pedropathing.ivy.Command"));
        assertEquals("nextftc1", KineticNamedCommands.sourceOfClassName("dev.nextftc.core.commands.Command"));
        assertNull(KineticNamedCommands.sourceOfClassName("org.firstinspires.ftc.teamcode.Lift"));
        assertNull(KineticNamedCommands.sourceOfClassName(null));
        // no library package: the lifecycle shape decides, else kinetic
        assertEquals("ftclib", KineticNamedCommands.sourceOf(FtcShapedCommand.class));
        assertEquals("nextftc1", KineticNamedCommands.sourceOf(NextShapedCommand.class));
        assertEquals("ivy", KineticNamedCommands.sourceOf(IvyShapedCommand.class));
        assertEquals("kinetic", KineticNamedCommands.sourceOf(Object.class));
        assertEquals("kinetic", KineticNamedCommands.sourceOf(KineticCommands.Instant.class));
    }

    // ------------------------------------------------------------------------------------------------ the topic (C7)

    private void configureRunner() throws Exception {
        dir = Files.createTempDirectory("kinetic-foreign").toFile();
        KineticAuto.setFiles(new AutoFiles(dir, null));
        KineticAuto.configure(null, new KineticAuto.Options());
    }

    private static Object topic(String name) {
        Topic t = KineticCore.get().topics().get(name);
        return t == null ? null : t.value();
    }

    @Test
    public void theSourcesTopicIsAbsentWhileEveryCommandIsKinetics() throws Exception {
        KineticNamedCommands.register("score", KineticCommands.none());
        configureRunner();
        assertArrayEquals(new String[]{"score"}, (String[]) topic(KineticAuto.T_COMMANDS));
        assertNull(topic(SOURCES_TOPIC));
    }

    @Test
    public void theSourcesTopicIsParallelToTheNamesAndFollowsChanges() throws Exception {
        KineticNamedCommands.register("score", KineticCommands.none());
        KineticNamedCommands.registerForeign("lift", new FtcShapedCommand("Lift", 1));
        configureRunner();
        assertEquals(SOURCES_TOPIC, KineticAuto.T_COMMAND_SOURCES);
        assertArrayEquals(new String[]{"lift", "score"}, (String[]) topic(KineticAuto.T_COMMANDS));
        assertArrayEquals(new String[]{"ftclib", "kinetic"}, (String[]) topic(SOURCES_TOPIC));
        Topic t = KineticCore.get().topics().get(SOURCES_TOPIC);
        Object before = t.value();
        KineticAuto.initLoop();
        assertSame("unchanged registrations publish nothing", before, KineticCore.get().topics().get(SOURCES_TOPIC).value());

        KineticNamedCommands.registerForeign("arm", new NextShapedCommand("Arm", 1));
        KineticAuto.initLoop();
        assertArrayEquals(new String[]{"arm", "lift", "score"}, (String[]) topic(KineticAuto.T_COMMANDS));
        assertArrayEquals(new String[]{"nextftc1", "ftclib", "kinetic"}, (String[]) topic(SOURCES_TOPIC));

        KineticNamedCommands.unregister("arm");
        KineticNamedCommands.unregister("lift");
        KineticAuto.initLoop();
        assertArrayEquals(new String[]{"score"}, (String[]) topic(KineticAuto.T_COMMANDS));
        assertNull("removed once every name is Kinetic's again", topic(SOURCES_TOPIC));
    }
}
