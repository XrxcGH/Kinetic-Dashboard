package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.util.Arrays;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * B1 and QB-G13: in competition mode the dashboard choosers return their code defaults, so the
 * runner falls back to {@code Options.defaultAuto} and {@code Options.defaultAlliance}; a loaded auto and
 * {@code setAlliance} still win. The Driver Station picker in KineticAutoOpMode steps through
 * {@code autos()} with {@code load()} and picks the alliance with {@code setAlliance}; this test drives the same calls.
 */
public class KineticAutoCompetitionDefaultsTest {
    private static final double S = 141.348;

    File dir;
    AutoFiles files;
    KineticAutoRunnerTest.FakeDrive drive;
    final KineticCommandsTest.FakeClock clock = new KineticCommandsTest.FakeClock();

    static String project() {
        return "{ \"version\": 1, \"frame\": \"pedro\", \"fieldSizeIn\": " + S + ", \"allianceFlip\": \"rotate180\","
                + " \"defaultAlliance\": \"red\", \"collisionMode\": \"warn\", \"keepOut\": [] }";
    }

    void write(String rel, String text) throws Exception {
        files.write(rel, text.getBytes("UTF-8"));
    }

    @Before
    public void setUp() throws Exception {
        dir = Files.createTempDirectory("kinetic-auto-comp").toFile();
        files = new AutoFiles(dir, null);
        write(AutoFiles.PROJECT_FILE, project());
        write("paths/P1.kpath", KineticAutoRunnerTest.path("P1", new double[]{20, 30}, new double[]{60, 30}, 0, 0, null));
        write("paths/P2.kpath", KineticAutoRunnerTest.path("P2", new double[]{30, 100}, new double[]{70, 100}, 90, 90, null));
        write("autos/Alpha.kauto", KineticAutoRunnerTest.auto("Alpha", "{ \"type\": \"path\", \"path\": \"P1\" }"));
        write("autos/Beta.kauto", KineticAutoRunnerTest.auto("Beta", "{ \"type\": \"path\", \"path\": \"P2\" }"));

        KineticAuto.reset();
        Kinetic.setAlliance(null); // the match-wide alliance (1.9.6) outlives a test
        KineticNamedCommands.clear();
        KineticCommands.setClock(clock);
        clock.t = 100;
        KineticAuto.setFiles(files);
        drive = new KineticAutoRunnerTest.FakeDrive();
        KineticCore.get().topics().remove("Auto/Alliance");
    }

    @After
    public void tearDown() {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
        KineticAuto.reset();
        Kinetic.setAlliance(null); // the match-wide alliance (1.9.6) outlives a test
        KineticNamedCommands.clear();
        KineticCommands.setClock(null);
        KineticCore.get().topics().remove("Auto/Alliance");
        if (dir != null) KineticAutoRunnerTest.deleteAll(dir);
    }

    private static void competition(boolean on) {
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, on);
    }

    private static KineticAuto.Options options(String defaultAuto, String defaultAlliance) {
        KineticAuto.Options o = new KineticAuto.Options();
        o.defaultAuto = defaultAuto;
        o.defaultAlliance = defaultAlliance;
        return o;
    }

    private static Object auto(String topic) {
        Object v = KineticCore.get().topics().get("Kinetic/Auto/" + topic).value();
        return v instanceof Object[] ? Arrays.toString((Object[]) v) : v;
    }

    /** An OpMode that finds no auto to run, and leaves its error behind. */
    private void errorIn(String opMode) {
        KineticCore.get().setOpModeState(opMode, "INIT");
        KineticAuto.configure(drive, options("Gone", null));
        KineticAuto.initLoop();
        assertEquals("error", auto("Status"));
    }

    @Test
    public void theStatusAndTheWarningsBelongToTheOpModeInInit() { // LIB-0
        competition(false);
        KineticCore core = KineticCore.get();
        errorIn("First");
        core.setOpModeState("First", "STOPPED");
        assertEquals("kept until the next INIT", "error", auto("Status"));
        core.setOpModeState("No KineticAuto", "INIT");
        assertEquals("idle", auto("Status"));
        assertEquals("[]", auto("Warnings"));
        // an OpMode that goes on with KineticAuto as it was says it again, with the reason
        KineticAuto.initLoop();
        assertEquals("error", auto("Status"));
        assertTrue(String.valueOf(auto("Warnings")).contains("Gone"));
        core.setOpModeState("No KineticAuto", "RUNNING");
        assertEquals("START clears nothing", "error", auto("Status"));
        core.setOpModeState(null, "STOPPED");
    }

    @Test
    public void whatTheConstructorOfAnOpModeReportsStays() { // the SDK makes the OpMode before it reports INIT
        competition(false);
        KineticCore core = KineticCore.get();
        errorIn("First");
        core.setOpModeState("First", "STOPPED");
        KineticAuto.reset();
        KineticAuto.setFiles(files);
        KineticAuto.configure(drive, options("Gone too", null)); // the constructor
        KineticAuto.initLoop();
        long writes = core.topics().get("Kinetic/Auto/Status").writeCount();
        core.setOpModeState("Second", "INIT");
        assertEquals("error", auto("Status"));
        assertTrue(String.valueOf(auto("Warnings")).contains("Gone too"));
        assertTrue("sent again, so its time is after INIT", core.topics().get("Kinetic/Auto/Status").writeCount() > writes);
        core.setOpModeState(null, "STOPPED");
    }

    @Test
    public void aRobotWithoutAutosReportsAnErrorInInit() {
        competition(false);
        assertTrue(new File(dir, "autos/Alpha.kauto").delete());
        assertTrue(new File(dir, "autos/Beta.kauto").delete());
        KineticAuto.setFiles(files);
        KineticAuto.configure(drive, options(null, null));
        KineticAuto.initLoop();
        assertEquals("error", auto("Status"));
        assertTrue(warned("no autos on the robot"));
    }

    /** The loaded plan's start pose: x, y (in), and the heading's cosine and sine. */
    private static void assertStart(double x, double y, double headingDeg) {
        double[] sp = KineticAuto.plan().startPose();
        assertNotNull("the plan has a start pose", sp);
        assertEquals("start x", x, sp[0], 1e-3);
        assertEquals("start y", y, sp[1], 1e-3);
        assertEquals("start heading cos", Math.cos(Math.toRadians(headingDeg)), Math.cos(Math.toRadians(sp[2])), 1e-6);
        assertEquals("start heading sin", Math.sin(Math.toRadians(headingDeg)), Math.sin(Math.toRadians(sp[2])), 1e-6);
    }

    /** What the Driver Station picker does on a D-pad press: the auto after (+1) or before (-1) the loaded one. */
    private static void step(int by) {
        String[] names = KineticAuto.autos();
        int i = Arrays.asList(names).indexOf(KineticAuto.loadedAuto());
        int next = i < 0 ? (by > 0 ? 0 : names.length - 1) : ((i + by) % names.length + names.length) % names.length;
        KineticAuto.load(names[next]);
    }

    @Test
    public void optionsCopyKeepsTheDefaults() {
        KineticAuto.Options c = options("Beta", "blue").copy();
        assertEquals("Beta", c.defaultAuto);
        assertEquals("blue", c.defaultAlliance);
        KineticAuto.Options d = new KineticAuto.Options().copy();
        assertEquals(null, d.defaultAuto);
        assertEquals(null, d.defaultAlliance);
    }

    @Test
    public void competitionModeRunsTheDefaultAutoForTheDefaultAlliance() {
        competition(true);
        KineticAuto.configure(drive, options("Beta", "blue"));
        assertArrayEquals(new String[]{"Alpha", "Beta"}, KineticAuto.autos());
        KineticAuto.initLoop();
        assertEquals("Beta", KineticAuto.loadedAuto());
        assertEquals("blue", KineticAuto.alliance());
        // rotate180 for blue: P2 starts at (30, 100) heading 90 for red
        assertStart(S - 30, S - 100, 270);
        KineticAuto.start();
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.isRunning());
        double[] reset = drive.setPoses.get(drive.setPoses.size() - 1);
        assertEquals(S - 30, reset[0], 1e-3);
        assertEquals(S - 100, reset[1], 1e-3);
        assertEquals(-1, Math.sin(reset[2]), 1e-6);
        KineticAuto.stop();
    }

    @Test
    public void competitionModeWithoutDefaultsKeepsTheFirstAutoAndTheProjectAlliance() {
        competition(true);
        KineticAuto.configure(drive, new KineticAuto.Options());
        KineticAuto.initLoop();
        assertEquals("Alpha", KineticAuto.loadedAuto());
        assertEquals("red", KineticAuto.alliance());
        assertStart(20, 30, 0);
    }

    @Test
    public void thePickerStepsThroughTheAutosAndSetsTheAlliance() {
        competition(true);
        KineticAuto.configure(drive, options("Alpha", "red"));
        KineticAuto.initLoop();
        assertEquals("Alpha", KineticAuto.loadedAuto());

        step(1);
        KineticAuto.initLoop();
        assertEquals("a picked auto beats defaultAuto", "Beta", KineticAuto.loadedAuto());
        assertStart(30, 100, 90);
        step(1);
        KineticAuto.initLoop();
        assertEquals("down wraps to the first auto", "Alpha", KineticAuto.loadedAuto());
        step(-1);
        KineticAuto.initLoop();
        assertEquals("up wraps to the last auto", "Beta", KineticAuto.loadedAuto());

        KineticAuto.setAlliance("blue");
        KineticAuto.initLoop();
        assertEquals("blue", KineticAuto.alliance());
        assertEquals("Beta", KineticAuto.loadedAuto());
        assertStart(S - 30, S - 100, 270);

        KineticAuto.setAlliance("red");
        KineticAuto.initLoop();
        assertEquals("red", KineticAuto.alliance());
        assertStart(30, 100, 90);

        KineticAuto.setAlliance("blue");
        KineticAuto.start();
        assertTrue(Arrays.toString(KineticAuto.warnings()), KineticAuto.isRunning());
        double[] reset = drive.setPoses.get(drive.setPoses.size() - 1);
        assertEquals(S - 30, reset[0], 1e-3);
        assertEquals(S - 100, reset[1], 1e-3);
        KineticAuto.stop();
    }

    @Test
    public void theDefaultsReplaceOnlyTheFallbacks() {
        competition(true);
        // a loaded auto wins over defaultAuto, and setAlliance wins over defaultAlliance
        KineticAuto.configure(drive, options("Beta", "blue"));
        assertTrue(KineticAuto.load("Alpha"));
        assertEquals("Alpha", KineticAuto.chooser());
        KineticAuto.initLoop();
        assertEquals("Alpha", KineticAuto.loadedAuto());
        KineticAuto.setAlliance("red");
        assertEquals("red", KineticAuto.alliance());
        KineticAuto.setAlliance(null);
        Kinetic.setAlliance(null); // KineticAuto.setAlliance also set the match-wide alliance (1.9.6)
        assertEquals("blue", KineticAuto.alliance());

        // options.alliance wins over defaultAlliance
        KineticAuto.Options o = options("Beta", "blue");
        o.alliance = "red";
        KineticAuto.configure(drive, o);
        assertEquals("red", KineticAuto.alliance());

        // a defaultAuto that is not on the robot gives none; a bad alliance falls back to the project's
        KineticAuto.reset();
        Kinetic.setAlliance(null); // the match-wide alliance (1.9.6) outlives a test
        KineticAuto.setFiles(files);
        KineticAuto.configure(drive, options("Gamma", "green"));
        assertEquals("", KineticAuto.chooser());
        assertEquals("red", KineticAuto.alliance());

        // the alliance is read without regard to case or spaces
        KineticAuto.configure(drive, options("", " BLUE "));
        assertEquals("Alpha", KineticAuto.chooser());
        assertEquals("blue", KineticAuto.alliance());

        // without the alliance chooser, defaultAlliance is still the fallback
        KineticAuto.Options none = options(null, "blue");
        none.allianceChooser = false;
        KineticAuto.configure(drive, none);
        assertEquals("blue", KineticAuto.alliance());
    }

    @Test
    public void aMissingProjectIsAWarningUntilItIsSent() throws Exception {
        files.delete(AutoFiles.PROJECT_FILE);
        KineticAuto.setFiles(files);
        KineticAuto.configure(drive, options("Alpha", "red"));
        KineticAuto.initLoop();
        assertTrue(Arrays.toString(KineticAuto.warnings()), warned("kinetic.project.json is not on the robot"));
        assertEquals("once", 1, KineticAuto.warnings().length);
        assertEquals("the auto still loads", "ready", KineticAuto.status());

        write(AutoFiles.PROJECT_FILE, project());
        clock.t += 5;
        KineticAuto.initLoop();
        assertEquals(Arrays.toString(KineticAuto.warnings()), 0, KineticAuto.warnings().length);
        assertEquals(S, KineticAuto.project().fieldSizeIn, 0);
    }

    private static boolean warned(String part) {
        return Arrays.toString(KineticAuto.warnings()).contains(part);
    }

    @Test
    public void aDefaultAutoThatIsNotOnTheRobotRunsNothingUntilSomebodyPicks() {
        for (boolean competition : new boolean[]{true, false}) {
            competition(competition);
            KineticAuto.reset();
            KineticAuto.setFiles(files);
            KineticAuto.Options o = options("Bta", null);
            o.chooserTopic = "Auto/MissingDefaultTestRoutine";
            KineticCore.get().topics().remove(o.chooserTopic);
            if (!competition) { // an earlier OpMode's default is still in the chooser: nobody picked it
                Kinetic.chooser(o.chooserTopic, KineticAuto.autos(), "Alpha");
            }
            KineticAuto.configure(drive, o);
            KineticAuto.initLoop();
            KineticAuto.initLoop();
            assertEquals("", KineticAuto.loadedAuto());
            assertEquals(KineticAuto.STATUS_ERROR, KineticAuto.status());
            assertTrue(warned("The default auto “Bta” is not on the robot"));
            KineticAuto.start();
            assertEquals("nothing runs", false, KineticAuto.isRunning());
            assertEquals(KineticAuto.STATUS_ERROR, KineticAuto.status());

            step(1); // a pick works, and the warning goes
            KineticAuto.initLoop();
            assertEquals("Alpha", KineticAuto.loadedAuto());
            assertEquals(KineticAuto.STATUS_READY, KineticAuto.status());
            assertEquals(false, warned("default auto"));
            KineticAuto.start();
            assertTrue(KineticAuto.isRunning());
            KineticAuto.stop();
            KineticCore.get().topics().remove(o.chooserTopic);
        }
    }

    @Test
    public void aPickedAutoThatIsRemovedIsNotReplacedByAnother() throws Exception {
        competition(true);
        KineticAuto.configure(drive, options("Alpha", "red"));
        KineticAuto.initLoop();
        step(1);
        assertEquals("Beta", KineticAuto.loadedAuto());
        assertTrue(new File(dir, "autos/Beta.kauto").delete());
        clock.t += 5;
        KineticAuto.initLoop();
        clock.t += 5;
        KineticAuto.initLoop();
        assertTrue(warned("There is no auto “Beta” on the robot"));
        KineticAuto.start();
        assertEquals(false, KineticAuto.isRunning());
    }

    @Test
    public void withCompetitionModeOffTheChoosersStartOnTheDefaultsAndTheAppWins() {
        competition(false);
        KineticAuto.Options o = options("Beta", "blue");
        o.chooserTopic = "Auto/CompDefaultsTestRoutine";
        KineticCore.get().topics().remove(o.chooserTopic);
        KineticAuto.configure(drive, o);
        KineticAuto.initLoop();
        assertEquals("Beta", KineticAuto.loadedAuto());
        assertEquals("blue", KineticAuto.alliance());
        Topic routine = KineticCore.get().topics().get(o.chooserTopic);
        Topic alliance = KineticCore.get().topics().get("Auto/Alliance");
        assertNotNull(routine);
        assertNotNull(alliance);
        assertEquals("Beta", routine.value());
        assertEquals("Blue", alliance.value());

        // the drive team picks on the dashboard
        KineticCore.get().topics().setValue(routine, "Alpha", KineticCore.now());
        KineticCore.get().topics().setValue(alliance, "Red", KineticCore.now());
        clock.t += 2;
        KineticAuto.initLoop();
        assertEquals("Alpha", KineticAuto.loadedAuto());
        assertEquals("red", KineticAuto.alliance());
        assertStart(20, 30, 0);
        KineticCore.get().topics().remove(o.chooserTopic);
    }

    /** What KineticAutoOpMode does at INIT, with competition mode off and one chooser for every OpMode. */
    private void init(String defaultAuto) {
        init(defaultAuto, null, null);
    }

    private void init(String defaultAuto, String defaultAlliance, String fixedAlliance) {
        KineticAuto.reset();
        KineticAuto.setFiles(files);
        KineticAuto.Options o = options(defaultAuto, defaultAlliance);
        o.alliance = fixedAlliance;
        o.chooserTopic = SHARED;
        KineticAuto.configure(drive, o);
        KineticAuto.initLoop();
        clock.t += 2;
        KineticAuto.initLoop();
    }

    private static final String SHARED = "Auto/SharedTestRoutine";

    private static void pick(String auto) {
        CoreTestAccess.set(KineticCore.get(), SHARED, auto);
    }

    private static Object shown() {
        return KineticCore.get().topics().get(SHARED).value();
    }

    private void runs(String auto) {
        assertEquals(auto, KineticAuto.loadedAuto());
        assertEquals("the dashboard shows the same", auto, shown());
        KineticAuto.start();
        assertTrue(KineticAuto.isRunning());
        KineticAuto.stop();
    }

    @Test
    public void everyOpModeRunsItsOwnDefaultUntilSomebodyPicks() {
        competition(false);
        KineticCore.get().topics().remove(SHARED);
        init("Beta");
        runs("Beta");
        init("Alpha");
        runs("Alpha");
        init("Beta");
        runs("Beta");
        init(null);
        runs("Alpha"); // no default is the first by name

        // a pick wins over every OpMode's default, also in the next runs
        init("Beta");
        pick("Alpha");
        KineticAuto.initLoop();
        runs("Alpha");
        init("Beta");
        runs("Alpha");
        pick("Beta"); // between two runs
        init("Alpha");
        runs("Beta");
        KineticCore.get().topics().remove(SHARED);
    }

    /** START and STOP: the auto drives for this alliance, and the dashboard and TeleOp have the same one. */
    private void runsFor(String alliance) {
        assertEquals(alliance, KineticAuto.alliance());
        assertStart(alliance.equals("blue") ? S - 20 : 20, alliance.equals("blue") ? S - 30 : 30,
                alliance.equals("blue") ? 180 : 0);
        assertEquals("shown before START", alliance, Kinetic.alliance());
        KineticAuto.start();
        assertTrue(KineticAuto.isRunning());
        assertEquals(alliance, KineticAuto.plan().alliance());
        KineticAuto.stop();
        assertEquals("TeleOp keeps it", alliance, Kinetic.alliance());
    }

    private static void pickAlliance(String topic, String alliance) {
        CoreTestAccess.set(KineticCore.get(), topic, alliance);
        Kinetic.alliance(); // the broadcaster's hook takes it within 20 ms
    }

    @Test
    public void everyOpModeRunsForItsOwnDefaultAllianceUntilSomebodyPicks() {
        for (boolean competition : new boolean[]{false, true}) {
            Kinetic.setAlliance(null);
            competition(competition);
            init(null, "red", null);
            runsFor("red");
            init(null, "blue", null);
            runsFor("blue");
            init(null, "red", null);
            runsFor("red");
            init(null, null, "blue"); // a fixed alliance is not a pick either
            runsFor("blue");
            init(null, null, null); // no default of its own: the last alliance, as in TeleOp
            runsFor("blue");
            init(null, "red", null);
            KineticAuto.setAlliance("blue"); // the gamepad picker
            KineticAuto.initLoop();
            runsFor("blue");
            init(null, "red", null);
            runsFor("blue");
        }
    }

    @Test
    public void anAllianceSomebodyPickedWinsOverEveryDefault() {
        competition(false);
        for (String topic : new String[]{Kinetic.ALLIANCE_TOPIC, "Auto/Alliance"}) {
            String red = topic.equals("Auto/Alliance") ? "Red" : "red";
            String blue = topic.equals("Auto/Alliance") ? "Blue" : "blue";
            Kinetic.setAlliance(null);
            init(null, "blue", null);
            pickAlliance(topic, red); // during INIT
            KineticAuto.initLoop();
            runsFor("red");
            init(null, "blue", null);
            runsFor("red");
            pickAlliance(topic, blue); // between two runs
            init(null, "red", null);
            runsFor("blue");

            Kinetic.setAlliance(null);
            init(null, "blue", null);
            pickAlliance(topic, blue); // the alliance that is shown already
            KineticAuto.initLoop();
            runsFor("blue");
            init(null, "red", null);
            runsFor("blue");
        }
    }

    @Test
    public void theNewestOfTheTwoDashboardChoicesWinsAndAnEditDuringTheRunIsNoPick() {
        competition(false);
        init(null, "red", null);
        runsFor("red");
        pickAlliance("Auto/Alliance", "Red");
        pickAlliance(Kinetic.ALLIANCE_TOPIC, "blue");
        init(null, "red", null);
        runsFor("blue");

        Kinetic.setAlliance(null);
        init(null, "red", null);
        KineticCore.get().setOpModeState("Auto", "RUNNING");
        KineticAuto.start();
        pickAlliance("Auto/Alliance", "Blue");
        KineticAuto.stop();
        KineticCore.get().setOpModeState(null, "STOPPED");
        init(null, "red", null);
        runsFor("red");
        assertEquals("Red", KineticCore.get().topics().get("Auto/Alliance").value());
    }

    @Test
    public void thePickOnTheChipAfterOneOnTheChooserIsTheNewestAndBothShowIt() { // STOP-3
        competition(false);
        init(null, "red", null);
        runsFor("red");
        pickAlliance("Auto/Alliance", "Blue");
        assertEquals("the chip shows it at once", "blue", KineticCore.get().topics().get(Kinetic.ALLIANCE_TOPIC).value());
        pickAlliance(Kinetic.ALLIANCE_TOPIC, "blue");
        pickAlliance(Kinetic.ALLIANCE_TOPIC, "red");
        assertEquals("the chooser, too", "Red", KineticCore.get().topics().get("Auto/Alliance").value());
        init(null, "blue", null);
        runsFor("red");
    }

    @Test
    public void betweenTwoRunsTheChooserFollowsEveryPickAndItsOwnPickCounts() {
        competition(false);
        KineticCore core = KineticCore.get();
        String[] ways = {"the connection bar", "robot code"};
        for (String way : ways) {
            Kinetic.setAlliance(null);
            core.setOpModeState("Auto", "INIT");
            init(null, "red", null);
            core.setOpModeState("Auto", "RUNNING");
            runsFor("red");
            core.setOpModeState(null, "STOPPED");
            if (way.equals("robot code")) Kinetic.setAlliance("blue");
            else CoreTestAccess.set(core, Kinetic.ALLIANCE_TOPIC, "Blue");
            waitFor(way, "Auto/Alliance", "Blue");
            CoreTestAccess.set(core, "Auto/Alliance", "Red");
            waitFor(way, Kinetic.ALLIANCE_TOPIC, "red");
            core.setOpModeState("Auto", "INIT");
            init(null, "blue", null);
            runsFor("red");
            core.setOpModeState(null, "STOPPED");
        }
    }

    @Test
    public void aForgottenAllianceIsNotUsedFromTheChooser() { // low 5
        competition(false);
        String other = KineticAuto.project().defaultAlliance.equals("red") ? "blue" : "red";
        init(null, other, null);
        pickAlliance("Auto/Alliance", other.equals("red") ? "Red" : "Blue");
        Kinetic.setAlliance(null);
        init(null, null, null);
        runsFor(KineticAuto.project().defaultAlliance);
        assertEquals(other.equals("red") ? "Blue" : "Red", KineticCore.get().topics().get("Auto/Alliance").value());
    }

    /** No robot code reads the alliance meanwhile: the topic must change by itself. */
    private static void waitFor(String what, String topic, String value) {
        for (int i = 0; i < 100 && !value.equals(KineticCore.get().topics().get(topic).value()); i++) {
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                throw new AssertionError(e);
            }
        }
        assertEquals(what, value, KineticCore.get().topics().get(topic).value());
    }

    private static Object metaOf(String key) {
        return KineticCore.get().topics().get(Kinetic.ALLIANCE_TOPIC).meta().get(key);
    }

    @Test
    public void aFixedAllianceSaysThatThePickIsNotUsedUntilTheOpModeEnds() { // STOP-5
        competition(false);
        KineticCore core = KineticCore.get();
        init(null, "red", null);
        pickAlliance(Kinetic.ALLIANCE_TOPIC, "Blue");
        core.setOpModeState("Fixed", "INIT");
        init(null, null, "red");
        assertEquals("red", KineticAuto.alliance());
        assertEquals("the pick stays", "blue", KineticCore.get().topics().get(Kinetic.ALLIANCE_TOPIC).value());
        assertEquals("red", metaOf("inUse"));
        assertTrue(warned("fixed to red"));
        core.setOpModeState("Fixed", "RUNNING");
        KineticAuto.start();
        Kinetic.alliance();
        assertEquals("red", metaOf("inUse"));
        KineticAuto.stop();
        core.setOpModeState(null, "STOPPED");
        Kinetic.alliance();
        assertEquals(null, metaOf("inUse"));
        core.setOpModeState("TeleOp", "INIT");
        assertEquals("blue", Kinetic.alliance());
        assertEquals(null, metaOf("inUse"));
        core.setOpModeState("Fixed", "INIT"); // the pick and the fixed alliance agree: nothing to say
        init(null, null, "blue");
        assertEquals(null, metaOf("inUse"));
        assertEquals(false, warned("fixed to"));
        core.setOpModeState(null, "STOPPED");
    }

    @Test
    public void aFixedAllianceIsNamedWhileNobodyPicked() {
        competition(false);
        KineticCore core = KineticCore.get();
        Kinetic.setAlliance(null);
        core.setOpModeState("Fixed", "INIT");
        init(null, null, "blue");
        assertEquals("blue", KineticAuto.alliance());
        Kinetic.alliance();
        assertEquals("blue", KineticCore.get().topics().get(Kinetic.ALLIANCE_TOPIC).value());
        assertEquals("blue", metaOf("fixed"));
        assertEquals("apps before 1.9.32 would say that it uses blue, not blue", null, metaOf("inUse"));
        core.setOpModeState("Fixed", "RUNNING");
        Kinetic.alliance();
        assertEquals("blue", metaOf("fixed"));
        core.setOpModeState(null, "STOPPED");
        Kinetic.alliance();
        assertEquals(null, metaOf("fixed"));
    }

    @Test
    public void aMisspelledAllianceIsAWarning() { // STOP-6
        competition(false);
        init(null, "purple", null);
        assertTrue(Arrays.toString(KineticAuto.warnings()), warned("Options.defaultAlliance is “purple”"));
        init(null, null, "rde");
        assertTrue(Arrays.toString(KineticAuto.warnings()), warned("Options.alliance is “rde”"));
        assertTrue(warned("write \"red\" or \"blue\""));
        for (String ok : new String[]{null, "", " BLUE "}) {
            init(null, ok, null);
            assertEquals(false, warned("not red or blue"));
        }
    }

    @Test
    public void anAllianceTheAppFilledInIsNoPick() {
        competition(false);
        assertEquals(null, Kinetic.alliance()); // an earlier TeleOp asked, so the topic is there and empty
        pickAlliance(Kinetic.ALLIANCE_TOPIC, "red"); // the app sends the one it remembers
        assertEquals("red", Kinetic.alliance());
        init(null, "blue", null);
        runsFor("blue");
    }
    private void runsNothing(String picked) {
        KineticAuto.initLoop();
        assertEquals("", KineticAuto.loadedAuto());
        assertEquals(KineticAuto.STATUS_ERROR, KineticAuto.status());
        assertTrue(Arrays.toString(KineticAuto.warnings()), warned("The picked auto “" + picked + "” is not on the robot"));
        KineticAuto.start();
        assertEquals("nothing runs", false, KineticAuto.isRunning());
        assertEquals(KineticAuto.STATUS_ERROR, KineticAuto.status());
        KineticAuto.stop();
    }

    @Test
    public void aPickedAutoRemovedBetweenTwoRunsRunsNothingUntilSomebodyPicks() throws Exception {
        for (String def : new String[]{null, "Alpha"}) {
            competition(false);
            KineticCore.get().topics().remove(SHARED);
            String beta = KineticAutoRunnerTest.auto("Beta", "{ \"type\": \"path\", \"path\": \"P2\" }");
            init(def);
            pick("Beta");
            KineticAuto.initLoop();
            runs("Beta");
            assertTrue(new File(dir, "autos/Beta.kauto").delete());
            init(def);
            runsNothing("Beta");
            assertEquals("the dashboard shows no choice", "", shown());
            init(def);
            runsNothing("Beta"); // still, in every later run

            KineticAuto.reset(); // code that loads its own auto in init() is not a pick
            KineticAuto.setFiles(files);
            KineticAuto.Options o = options(def, null);
            o.chooserTopic = SHARED;
            KineticAuto.configure(drive, o);
            KineticAuto.load("Alpha");
            runsNothing("Beta");

            init(def);
            pick("Alpha");
            KineticAuto.initLoop();
            assertEquals(false, warned("picked auto"));
            runs("Alpha");

            // the picked auto is sent again: it is the choice again
            write("autos/Beta.kauto", beta);
            init(def);
            pick("Beta");
            KineticAuto.initLoop();
            assertTrue(new File(dir, "autos/Beta.kauto").delete());
            init(def);
            runsNothing("Beta");
            write("autos/Beta.kauto", beta);
            init(def);
            runs("Beta");
        }
        KineticCore.get().topics().remove(SHARED);
    }

    @Test
    public void aLoadedAutoStillWinsOverTheDefaultInTheNextRun() {
        competition(false);
        KineticCore.get().topics().remove(SHARED);
        init("Alpha");
        assertTrue(KineticAuto.load("Beta"));
        KineticAuto.initLoop();
        runs("Beta");
        init("Alpha");
        runs("Alpha");
        KineticCore.get().topics().remove(SHARED);
    }

    @Test
    public void anEmptyRobotStillReturnsNoAuto() throws Exception {
        competition(true);
        File empty = Files.createTempDirectory("kinetic-auto-comp-empty").toFile();
        try {
            KineticAuto.setFiles(new AutoFiles(empty, null));
            KineticAuto.configure(drive, options("Beta", "blue"));
            assertEquals("", KineticAuto.chooser());
            assertEquals(0, KineticAuto.autos().length);
            assertEquals("blue", KineticAuto.alliance());
        } finally {
            KineticAuto.setFiles(files);
            KineticAutoRunnerTest.deleteAll(empty);
        }
    }
}
