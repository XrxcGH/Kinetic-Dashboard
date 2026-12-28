package com.kinetic;

import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import static com.kinetic.KineticTestSupport.meta;
import static com.kinetic.KineticTestSupport.store;
import static com.kinetic.KineticTestSupport.topic;
import static com.kinetic.KineticTestSupport.value;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** The match-wide alliance and the drive mode convention (Kinetic.alliance, driveMode, driveHeading). */
public class KineticMatchTest {
    private static final double EPS = 1e-9;

    @Before
    public void setUp() {
        KineticTestSupport.reset();
        Kinetic.setFieldFrame("pedro");
        KineticCore.get().setOpModeState(null, "STOPPED");
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        Kinetic.setFieldFrame("pedro");
        KineticCore.get().setOpModeState(null, "STOPPED");
        KineticTestSupport.reset();
    }

    private static void dashboardSet(String name, Object v) {
        CoreTestAccess.set(KineticCore.get(), name, v);
    }

    // ------------------------------------------------------------------------------------------------ alliance

    @Test
    public void theAllianceIsUnknownUntilSetAndItsTopicIsWritableWithItsRole() {
        assertNull(Kinetic.alliance());
        Topic t = topic(Kinetic.ALLIANCE_TOPIC);
        assertTrue(t.writable());
        assertEquals(Topic.STRING, t.type());
        assertEquals("", t.value());
        assertEquals(KineticRoles.MATCH_ALLIANCE, meta(Kinetic.ALLIANCE_TOPIC, KineticRoles.META_ROLE));
        assertEquals("Alliance", meta(Kinetic.ALLIANCE_TOPIC, KineticRoles.META_LABEL));
    }

    @Test
    public void robotCodeSetsItInAnyCaseAndNullForgetsIt() {
        Kinetic.setAlliance(" Blue ");
        assertEquals("blue", Kinetic.alliance());
        assertEquals("blue", value(Kinetic.ALLIANCE_TOPIC));
        Kinetic.setAlliance("RED");
        assertSame("red", Kinetic.alliance());
        Kinetic.setAlliance("green");
        assertNull(Kinetic.alliance());
        assertEquals("", value(Kinetic.ALLIANCE_TOPIC));
    }

    @Test
    public void theDashboardSetsItWhileStoppedOrInInit() {
        assertNull(Kinetic.alliance());
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "blue");
        assertEquals("blue", Kinetic.alliance());
        KineticCore.get().setOpModeState("Auto", "INIT");
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Red");
        assertEquals("red", Kinetic.alliance());
        assertEquals("red", value(Kinetic.ALLIANCE_TOPIC));
    }

    @Test
    public void aDashboardChangeWhileAnOpModeRunsIsRefusedAndTheTopicGoesBack() {
        Kinetic.setAlliance("red");
        KineticCore.get().setOpModeState("TeleOp", "RUNNING");
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "blue");
        assertEquals("red", Kinetic.alliance());
        assertEquals("red", value(Kinetic.ALLIANCE_TOPIC));
        // robot code may still change it while running
        Kinetic.setAlliance("blue");
        assertEquals("blue", Kinetic.alliance());
    }

    @Test
    public void aDashboardChangeWhileStoppedHoldsWhenRobotCodeFirstReadsItAfterStart() {
        Kinetic.setAlliance("red");
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "blue");
        MatchState.ALLIANCE_HOOK.run(); // the broadcaster's cycle hook takes it while stopped
        KineticCore.get().setOpModeState("TeleOp", "INIT");
        KineticCore.get().setOpModeState("TeleOp", "RUNNING");
        assertEquals("blue", Kinetic.alliance());
        assertEquals("blue", value(Kinetic.ALLIANCE_TOPIC));
    }

    @Test
    public void aDashboardValueThatIsNotAnAllianceIsIgnored() {
        Kinetic.setAlliance("blue");
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "purple");
        assertEquals("blue", Kinetic.alliance());
        assertEquals("blue", value(Kinetic.ALLIANCE_TOPIC));
    }

    @Test
    public void itSurvivesOpModeChanges() {
        Kinetic.setAlliance("blue");
        KineticCore.get().setOpModeState("Auto", "INIT");
        KineticCore.get().setOpModeState("Auto", "RUNNING");
        KineticCore.get().setOpModeState("Auto", "STOPPED");
        KineticCore.get().setOpModeState("TeleOp", "INIT");
        assertEquals("blue", Kinetic.alliance());
    }

    @Test
    public void anOpModesDefaultReplacesTheOneBeforeItButNoPick() {
        assertSame("red", Kinetic.alliance(" RED "));
        assertEquals("the first value the app sees", "red", value(Kinetic.ALLIANCE_TOPIC));
        assertEquals(Boolean.TRUE, meta(Kinetic.ALLIANCE_TOPIC, "default"));
        assertEquals("blue", Kinetic.alliance("blue"));
        assertEquals("blue", value(Kinetic.ALLIANCE_TOPIC));
        assertEquals("a TeleOp without a default keeps it", "blue", Kinetic.alliance());
        assertEquals("blue", Kinetic.alliance("green"));
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "red");
        assertEquals("red", Kinetic.alliance("blue"));
        assertNull(meta(Kinetic.ALLIANCE_TOPIC, "default"));
        Kinetic.setAlliance(null);
        assertEquals("blue", Kinetic.alliance("blue"));
        Kinetic.setAlliance("red"); // robot code picks, too
        assertEquals("red", Kinetic.alliance("blue"));
        Kinetic.setAlliance(null);
        Kinetic.competitionMode(true);
        assertEquals("blue", Kinetic.alliance("blue"));
        assertEquals("red", Kinetic.alliance("red"));
        assertEquals("red", Kinetic.alliance());
    }

    @Test
    public void whatTheAppSendsToAnEmptyTopicIsNoPickUntilItSendsItAgain() {
        assertNull(Kinetic.alliance());
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "red");
        assertEquals("red", Kinetic.alliance());
        assertEquals(Boolean.TRUE, meta(Kinetic.ALLIANCE_TOPIC, "default"));
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "red"); // the app does this when a person picked it
        assertEquals("red", Kinetic.alliance("blue"));
        assertNull(meta(Kinetic.ALLIANCE_TOPIC, "default"));
    }

    @Test
    public void theTopicIsThereBeforeAnyRobotCodeReadsItSoAPickBeforeInitWins() { // STOP-2
        MatchState.ALLIANCE_HOOK.run(); // the broadcaster runs it from the start of the robot app
        assertEquals("", value(Kinetic.ALLIANCE_TOPIC));
        assertEquals("", meta(Kinetic.ALLIANCE_TOPIC, "pick"));
        assertEquals("an app of 1.9.28 does not send the alliance it remembers", Boolean.TRUE, meta(Kinetic.ALLIANCE_TOPIC, "default"));
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Blue"); // the app's word for a person's pick
        MatchState.ALLIANCE_HOOK.run();
        assertNull(meta(Kinetic.ALLIANCE_TOPIC, "default"));
        KineticCore.get().setOpModeState("Late", "INIT");
        KineticCore.get().setOpModeState("Late", "RUNNING");
        assertEquals("blue", Kinetic.alliance("red"));
        KineticCore.get().setOpModeState("Next", "INIT");
        assertEquals("blue", Kinetic.alliance("red"));
    }

    @Test
    public void everyPickHasItsOwnIdAndCodeThatRepeatsItselfPicksOnce() { // STOP-0: how the app sees a newer pick
        Kinetic.alliance();
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Blue");
        Kinetic.alliance();
        Object first = meta(Kinetic.ALLIANCE_TOPIC, "pick");
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Blue");
        Kinetic.alliance();
        Object second = meta(Kinetic.ALLIANCE_TOPIC, "pick");
        assertFalse(first.equals(second));
        Kinetic.setAlliance("blue");
        Kinetic.setAlliance("blue");
        assertEquals(second, meta(Kinetic.ALLIANCE_TOPIC, "pick"));
        Kinetic.setAlliance("red");
        assertFalse(second.equals(meta(Kinetic.ALLIANCE_TOPIC, "pick")));
    }

    @Test
    public void aChooserOfTheTeamsOwnAndTheChipShareTheNewestPick() {
        String[] options = {"RED", "BLUE"};
        assertEquals("RED", Kinetic.chooser("Auto/Alliance", options, "RED"));
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("what it starts on is a default", "red", value(Kinetic.ALLIANCE_TOPIC));
        assertEquals(Boolean.TRUE, meta(Kinetic.ALLIANCE_TOPIC, "default"));
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Blue");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("BLUE", Kinetic.chooser("Auto/Alliance", options, "RED"));
        dashboardSet("Auto/Alliance", "RED");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("red", value(Kinetic.ALLIANCE_TOPIC));
        assertNull(meta(Kinetic.ALLIANCE_TOPIC, "default"));
        KineticCore.get().setOpModeState("Auto", "RUNNING");
        dashboardSet("Auto/Alliance", "BLUE");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("red", value(Kinetic.ALLIANCE_TOPIC));
    }

    @Test
    public void aPickOnTheChooserWhileAnOpModeRunsGoesBackAtOnce() { // M-DRIVE-0
        String[] options = {"Red", "Blue"};
        for (boolean picked : new boolean[]{false, true}) {
            Kinetic.setAlliance(null);
            KineticCore.get().setOpModeState("TeleOp", "INIT");
            Kinetic.chooser("Auto/Alliance", options, "Red");
            MatchState.ALLIANCE_HOOK.run();
            if (picked) dashboardSet("Auto/Alliance", "Red");
            MatchState.ALLIANCE_HOOK.run();
            KineticCore.get().setOpModeState("TeleOp", "RUNNING");
            for (int i = 0; i < 2; i++) {
                dashboardSet("Auto/Alliance", "Blue");
                MatchState.ALLIANCE_HOOK.run();
                assertEquals("the card shows what the robot uses", "Red", value("Auto/Alliance"));
                assertEquals("red", Kinetic.alliance());
            }
            KineticCore.get().setOpModeState(null, "STOPPED");
            MatchState.ALLIANCE_HOOK.run();
            assertEquals("red", Kinetic.alliance("red"));
            assertEquals("Red", value("Auto/Alliance"));
        }
    }

    @Test
    public void theChooserFollowsRobotCodeThatSetsTheAllianceDuringARun() {
        Kinetic.chooser("Auto/Alliance", new String[]{"Red", "Blue"}, "Red");
        MatchState.ALLIANCE_HOOK.run();
        KineticCore.get().setOpModeState("TeleOp", "RUNNING");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("Red", value("Auto/Alliance"));
        Kinetic.setAlliance("blue");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("Blue", value("Auto/Alliance"));
        dashboardSet("Auto/Alliance", "Red");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("Blue", value("Auto/Alliance"));
        assertEquals("blue", Kinetic.alliance());
    }

    @Test
    public void ofTwoPicksCloseTogetherTheLaterOneCountsOnEitherControl() { // low 1
        Kinetic.chooser("Auto/Alliance", new String[]{"Red", "Blue"}, "Red");
        MatchState.ALLIANCE_HOOK.run();
        dashboardSet("Auto/Alliance", "Blue");
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Red");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("the bar was later", "red", value(Kinetic.ALLIANCE_TOPIC));
        assertEquals("Red", value("Auto/Alliance"));
        dashboardSet(Kinetic.ALLIANCE_TOPIC, "Red");
        dashboardSet("Auto/Alliance", "Blue");
        MatchState.ALLIANCE_HOOK.run();
        assertEquals("the card was later", "blue", value(Kinetic.ALLIANCE_TOPIC));
        assertEquals("Blue", value("Auto/Alliance"));
    }

    @Test
    public void inCompetitionModeOnlyRobotCodeSetsItAndNothingIsPublished() {
        Kinetic.competitionMode(true);
        assertNull(Kinetic.alliance());
        Kinetic.setAlliance("blue");
        assertEquals("blue", Kinetic.alliance());
        assertNull(store().get(Kinetic.ALLIANCE_TOPIC));
        Kinetic.competitionMode(false);
        assertEquals("blue", Kinetic.alliance());
        assertEquals("blue", value(Kinetic.ALLIANCE_TOPIC));
    }

    // ------------------------------------------------------------------------------------------------ drive mode

    @Test
    public void theDriveModeIsTheDefaultUntilPickedAndIsPublishedReadOnly() {
        assertEquals(Kinetic.DriveMode.ROBOT, Kinetic.driveMode());
        Topic t = topic(Kinetic.DRIVE_MODE_TOPIC);
        assertFalse(t.writable());
        assertEquals("robot", t.value());
        assertEquals(KineticRoles.DRIVE_MODE, meta(Kinetic.DRIVE_MODE_TOPIC, KineticRoles.META_ROLE));
        assertEquals(Kinetic.DRIVE_MODE_REQUEST_TOPIC, meta(Kinetic.DRIVE_MODE_TOPIC, "request"));
        assertNull("no Reset heading before driveHeading runs", meta(Kinetic.DRIVE_MODE_TOPIC, "reset"));
        assertTrue(topic(Kinetic.DRIVE_MODE_REQUEST_TOPIC).writable());
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode(Kinetic.DriveMode.FIELD));
        assertEquals("field", value(Kinetic.DRIVE_MODE_TOPIC));
    }

    @Test
    public void aDashboardRequestIsAppliedOnceAndCleared() {
        Kinetic.driveMode();
        dashboardSet(Kinetic.DRIVE_MODE_REQUEST_TOPIC, "field");
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode());
        assertEquals("", value(Kinetic.DRIVE_MODE_REQUEST_TOPIC));
        assertEquals("field", value(Kinetic.DRIVE_MODE_TOPIC));
        // the pick wins over the code's default and lasts
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode(Kinetic.DriveMode.ROBOT));
        dashboardSet(Kinetic.DRIVE_MODE_REQUEST_TOPIC, "sideways");
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode());
        assertEquals("", value(Kinetic.DRIVE_MODE_REQUEST_TOPIC));
    }

    @Test
    public void robotCodeSetsAndTogglesTheMode() {
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode(Kinetic.DriveMode.FIELD));
        assertEquals(Kinetic.DriveMode.ROBOT, Kinetic.toggleDriveMode());
        assertEquals("robot", value(Kinetic.DRIVE_MODE_TOPIC));
        assertEquals(Kinetic.DriveMode.ROBOT, Kinetic.driveMode(Kinetic.DriveMode.FIELD));
        Kinetic.setDriveMode(Kinetic.DriveMode.FIELD);
        assertEquals("field", value(Kinetic.DRIVE_MODE_TOPIC));
        Kinetic.setDriveMode(null);
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode());
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.DriveMode.parse(" FIELD "));
        assertNull(Kinetic.DriveMode.parse("tank"));
    }

    @Test
    public void inCompetitionModeTheGamepadStillSwitchesTheMode() {
        Kinetic.competitionMode(true);
        assertEquals(Kinetic.DriveMode.FIELD, Kinetic.driveMode(Kinetic.DriveMode.FIELD));
        assertEquals(Kinetic.DriveMode.ROBOT, Kinetic.toggleDriveMode());
        assertEquals(Kinetic.DriveMode.ROBOT, Kinetic.driveMode(Kinetic.DriveMode.FIELD));
        assertNull(store().get(Kinetic.DRIVE_MODE_TOPIC));
    }

    // ------------------------------------------------------------------------------------------------ heading

    @Test
    public void forwardIsAwayFromTheAllianceWallInTheFieldFrame() {
        assertEquals("no alliance: heading 0 is forward", 0.5, Kinetic.driveHeading(0.5), EPS);
        Kinetic.setAlliance("red");
        assertEquals(0.5, Kinetic.driveHeading(0.5), EPS);
        Kinetic.setAlliance("blue");
        assertEquals(0.5 - Math.PI, Kinetic.driveHeading(0.5), EPS);
        Kinetic.setFieldFrame("ftc");
        assertEquals(-Math.PI / 2, Kinetic.driveHeading(-Math.PI), EPS);
        Kinetic.setAlliance("red");
        assertEquals(0, Kinetic.driveHeading(Math.PI / 2), EPS);
    }

    @Test
    public void aResetMakesTheCurrentHeadingForward() {
        Kinetic.setAlliance("blue");
        Kinetic.resetHeading();
        assertEquals(0, Kinetic.driveHeading(1.0), EPS);
        assertEquals(0.5, Kinetic.driveHeading(1.5), EPS);
        assertEquals(Kinetic.Units.wrapRadians(-1.0 - 3.0), Kinetic.driveHeading(-3.0), EPS);
    }

    @Test
    public void theDashboardsResetHeadingButtonResetsAndIsNamedOnTheModeTopic() {
        Kinetic.driveMode();
        Kinetic.driveHeading(0);
        assertEquals(Kinetic.RESET_HEADING_TOPIC, meta(Kinetic.DRIVE_MODE_TOPIC, "reset"));
        assertEquals("button", topic(Kinetic.RESET_HEADING_TOPIC).kind());
        dashboardSet(Kinetic.RESET_HEADING_TOPIC, true);
        assertEquals(0, Kinetic.driveHeading(2.0), EPS);
        assertEquals(Boolean.FALSE, value(Kinetic.RESET_HEADING_TOPIC));
        assertEquals(-0.5, Kinetic.driveHeading(1.5), EPS);
    }

    @Test
    public void aResetLastsForItsOpModeOnly() {
        KineticCore core = KineticCore.get();
        core.setOpModeState("TeleOp", "INIT");
        Kinetic.resetHeading();
        assertEquals(0, Kinetic.driveHeading(1.0), EPS);
        core.setOpModeState("TeleOp", "RUNNING");
        assertEquals("a reset in INIT carries into the run", 0.25, Kinetic.driveHeading(1.25), EPS);
        core.setOpModeState("TeleOp", "STOPPED");
        core.setOpModeState("TeleOp", "INIT");
        assertEquals("a new OpMode goes back to the alliance rule", 1.25, Kinetic.driveHeading(1.25), EPS);
    }

    @Test
    public void aHeadingThatIsNotANumberGivesZero() {
        assertEquals(0, Kinetic.driveHeading(Double.NaN), EPS);
        assertEquals(0, Kinetic.driveHeading(Double.POSITIVE_INFINITY), EPS);
    }
}
