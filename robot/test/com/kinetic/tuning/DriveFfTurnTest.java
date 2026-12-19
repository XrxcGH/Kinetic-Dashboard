package com.kinetic.tuning;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeDriveIO;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.List;
import java.util.Map;

import static com.kinetic.tuning.DriveTestsTest.assertEnded;
import static com.kinetic.tuning.DriveTestsTest.assertSigns;
import static com.kinetic.tuning.DriveTestsTest.error;
import static com.kinetic.tuning.DriveTestsTest.list;
import static com.kinetic.tuning.DriveTestsTest.map;
import static com.kinetic.tuning.DriveTestsTest.num;
import static com.kinetic.tuning.DriveTestsTest.params;
import static com.kinetic.tuning.DriveTestsTest.run;
import static com.kinetic.tuning.DriveTestsTest.start;
import static com.kinetic.tuning.DriveTestsTest.steps;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * FF_CHECK's turn variant (DRIVE-TUNING-SPEC §3.5 FF_CHECK, Phase 3; item 11 S44) on the ideal fake drive: the variant
 * parse, the profile shape and its sign reversal, the wheel power against {@link KineticMecanum}'s feedforward, the
 * turning-circle fence and the overrun stop, reposition (plain and solo), tank, and that the linear check is unchanged.
 */
public class DriveFfTurnTest {
    /** Power-unit kV of the fake (power 1 = 66.9 in/s at the wheel surface). */
    static final double KV = 1 / 66.9;

    static Map<String, Object> turn(Object... kv) {
        Map<String, Object> p = params(kv);
        p.put("variant", "turn");
        if (!p.containsKey("feedforward")) p.put("feedforward", Json.obj("kV", KV, "kA", 0.0, "kStatic", 0.0));
        return p;
    }

    DriveSoloRulesTest.Pads pads;

    @Before
    public void setUp() {
        Kinetic.competitionMode(false);
        TuneLimits.setTeamMax(Double.NaN);
        pads = new DriveSoloRulesTest.Pads();
        GamepadFeedback.setPlatform(pads);
    }

    @After
    public void tearDown() {
        GamepadFeedback.setPlatform(null);
        TuneLimits.setTeamMax(Double.NaN);
    }

    @Test
    public void theVariantIsLinearOrTurnAndAnythingElseIsRefused() throws Exception {
        DriveFollowTests.FfCheck p = (DriveFollowTests.FfCheck) start(new DriveTests(new FakeDriveIO(4)), "FF_CHECK", turn());
        assertTrue(p.turn);
        assertTrue(Arrays.asList(p.columns()).containsAll(Arrays.asList("pass", "rv", "ra", "mv", "rw", "rwa", "mw")));
        p.stopOutputs();
        try {
            start(new DriveTests(new FakeDriveIO(4)), "FF_CHECK", params("variant", "spin",
                    "feedforward", Json.obj("kV", KV)));
            fail();
        } catch (IllegalArgumentException e) {
            assertEquals("variant must be linear or turn.", e.getMessage());
        }
    }

    @Test
    public void theLinearCheckIsUnchanged() throws Exception {
        FakeDriveIO a = new FakeDriveIO(4), b = new FakeDriveIO(4);
        Map<String, Object> ff = Json.obj("kV", KV, "kA", 0.002, "kStatic", 0.05);
        DriveTests.Proc pa = start(new DriveTests(a), "FF_CHECK", params("passes", 2.0, "feedforward", ff));
        DriveTests.Proc pb = start(new DriveTests(b), "FF_CHECK", params("passes", 2.0, "feedforward", ff,
                "variant", "linear"));
        assertEquals(TestProcedure.DONE, run(pa, a, 20));
        assertEquals(TestProcedure.DONE, run(pb, b, 20));
        assertEquals(a.history.size(), b.history.size());
        for (int i = 0; i < a.history.size(); i++) assertArrayEquals(a.history.get(i), b.history.get(i), 0);
        assertEquals(Arrays.asList("pass", "rv", "ra", "mv"),
                Arrays.asList(DriveFollowTests.FfCheck.COLS));
        assertFalse(pa.result().containsKey("variant"));
        assertTrue(pa.result().containsKey("peakVelocity"));
        assertFalse(pa.result().containsKey("leverIn"));
    }

    @Test
    public void aTurnGoesLeftHalfATurnThenBackAndTracksTheProfile() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveFollowTests.FfCheck p = (DriveFollowTests.FfCheck) start(new DriveTests(io), "FF_CHECK", turn("passes", 2.0));
        steps(p, io, 20);
        assertSigns(new double[]{-1, 1, -1, 1}, io.power); // counter-clockwise first
        // pass 1 ends half a turn to the left
        for (int i = 0; i < 2000 && p.pass == 0; i++) {
            assertEquals(TestProcedure.RUNNING, p.step(io.nanoTime()));
            io.step(DriveTestsTest.DT);
        }
        assertEquals(Math.PI, io.pose[2], 0.15);
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        assertEquals(0, io.pose[2], 0.2);
        assertEquals(0, Math.hypot(io.pose[0], io.pose[1]), 0.01); // in place
        List<Object> passes = list(p.result().get("passes"));
        assertEquals(2, passes.size());
        assertEquals(1.0, num(map(passes.get(0)).get("sign")), 0);
        assertEquals(-1.0, num(map(passes.get(1)).get("sign")), 0);
        for (Object o : passes) assertTrue(String.valueOf(o), num(map(o).get("rmsAngularVelocityError")) < 0.5);
        assertEquals("turn", p.result().get("variant"));
        assertEquals(13.5, num(p.result().get("leverIn")), 1e-9); // (14 + 13) / 2, the default project
        assertEquals(Math.hypot(9, 9) + DriveFollowTests.FfCheck.TURN_DRIFT_IN, num(p.result().get("fenceRadiusIn")), 1e-9);
        assertEnded(io);
    }

    @Test
    public void thePeakTurnRateStaysWithinWhatTheFeedforwardReaches() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveFollowTests.FfCheck p = (DriveFollowTests.FfCheck) start(new DriveTests(io), "FF_CHECK", turn());
        // power cap 0.9: reach 0.9 / kV in/s; 75% of it over the 13.5 in lever, below the default 270°/s
        double cap = DriveFollowTests.FfCheck.TURN_SPEED_SHARE * 0.9 / KV / 13.5;
        assertTrue(cap < Math.toRadians(270));
        assertEquals(cap, p.prof.peak, 1e-9);
        assertEquals(cap, num(p.result().get("peakAngularVelocity")), 1e-9);
        // and the speed-up takes at least TURN_MIN_RAMP_S, below the default 540°/s²
        assertEquals(cap / DriveFollowTests.FfCheck.TURN_MIN_RAMP_S, p.prof.accel, 1e-9);
        p.stopOutputs();
        // a gentle limit from params.constraints is kept as it is
        io = new FakeDriveIO(4);
        p = (DriveFollowTests.FfCheck) start(new DriveTests(io), "FF_CHECK", turn("constraints",
                Json.obj("maxAngVelDeg", 90.0, "maxAngAccDeg", 90.0)));
        assertEquals(Math.toRadians(90), p.prof.peak, 1e-9);
        assertEquals(Math.toRadians(90), p.prof.accel, 1e-9);
        p.stopOutputs();
    }

    @Test
    public void theWheelPowerIsKineticMecanumsFeedforward() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveFollowTests.FfCheck p = (DriveFollowTests.FfCheck) start(new DriveTests(io), "FF_CHECK", turn(
                "feedforward", Json.obj("kV", 0.012, "kA", 0.003, "kStatic", 0.06)));
        KineticMecanum m = new KineticMecanum(60, 14, 13).feedforward(0.012, 0.003, 0.06);
        for (double[] wa : new double[][]{{2.0, 5.0}, {-1.5, 3.0}, {0.5, -8.0}, {0, 0}, {6.0, 10.0}}) {
            double[] pw = m.robotRelative(0, 0, wa[0], 0, 0, wa[1]);
            assertEquals(pw[1], p.turnPower(wa[0] * p.leverIn, wa[1] * p.leverIn), 1e-12); // front right: +ω·lever
            assertEquals(pw[0], -p.turnPower(wa[0] * p.leverIn, wa[1] * p.leverIn), 1e-12);
        }
        p.stopOutputs();
    }

    @Test
    public void leavingTheTurningCircleStopsTheTest() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTests.Proc p = start(new DriveTests(io), "FF_CHECK", turn());
        steps(p, io, 20);
        io.teleport(DriveFollowTests.FfCheck.TURN_DRIFT_IN + 1, 0);
        assertEquals(TestProcedure.FAULT, run(p, io, 1));
        assertTrue(error(p), error(p).contains("turning circle"));
        assertEnded(io);
    }

    @Test
    public void turningTheWrongWayStopsTheTest() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        io.inverted = true; // every motor reversed: the robot turns right when told left
        DriveTests.Proc p = start(new DriveTests(io), "FF_CHECK", turn());
        assertEquals(TestProcedure.FAULT, run(p, io, 10));
        assertTrue(error(p), error(p).contains("past the reference turn"));
        assertEnded(io);
    }

    @Test
    public void repositionPausesAndResumesAndKeepsTheCircle() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTestsTest.Pad pad = new DriveTestsTest.Pad();
        DriveTests.Proc p = start(new DriveTests(io, pad), "FF_CHECK", turn());
        steps(p, io, 20);
        pad.buttons = GamepadSnapshot.BIT_Y;
        steps(p, io, 2);
        assertEquals(DriveFollowTests.FfCheck.REPOSITION, p.phase);
        pad.buttons = 0;
        pad.rx = 1; // turn back clockwise by hand
        steps(p, io, 2);
        assertSigns(new double[]{1, -1, 1, -1}, io.power);
        pad.rx = 0;
        pad.buttons = GamepadSnapshot.BIT_B;
        steps(p, io, 2);
        assertEquals(DriveFollowTests.FfCheck.RUN, p.phase);
        assertEquals("pass 1, turning left", p.progress().get("message"));
        // driving out of the circle while repositioning stops it too
        pad.buttons = GamepadSnapshot.BIT_Y;
        steps(p, io, 2);
        pad.buttons = 0;
        io.teleport(0, DriveFollowTests.FfCheck.TURN_DRIFT_IN + 1);
        assertEquals(TestProcedure.FAULT, run(p, io, 1));
        assertTrue(error(p), error(p).contains("turning circle"));
        assertEnded(io);
    }

    @Test
    public void aSoloTurnPausesOnYAndResumesOnAPersonsA() throws Exception {
        FakeDriveIO io = new FakeDriveIO(4);
        DriveTestsTest.Pad gamepad = new DriveTestsTest.Pad();
        Map<String, Object> p0 = turn();
        p0.put("run", Json.obj("attend", "stand", "countdownS", 3.0));
        DriveTests.Proc p = start(new DriveTests(io, gamepad), "FF_CHECK", p0);
        DriveSoloRulesTest.steps(p, io, 0.3);
        assertEquals(TestProcedure.RUNNING, DriveSoloRulesTest.tap(p, io, pads.g1, "y"));
        assertEquals("repositioning: press A to resume", DriveSoloRulesTest.phase(p));
        DriveSoloRulesTest.tap(p, io, pads.g1, "a");
        assertEquals("pass 1, turning left", DriveSoloRulesTest.phase(p));
        assertTrue(p.guardTurnRate() == p.guardTurnRate()); // the guard sees a turn rate (not NaN) while it turns
        p.stopOutputs();
    }

    @Test
    public void aTankTurnsWithHalfItsTrackWidth() throws Exception {
        FakeDriveIO io = new FakeDriveIO(2);
        DriveFollowTests.FfCheck p = (DriveFollowTests.FfCheck) start(new DriveTests(io), "FF_CHECK", turn("passes", 2.0));
        assertEquals(7, p.leverIn, 1e-9); // the default project's 14 in track
        steps(p, io, 20);
        assertSigns(new double[]{-1, 1}, io.power);
        assertEquals(TestProcedure.DONE, run(p, io, 20));
        assertEquals(0, io.pose[2], 0.2);
        for (Object o : list(p.result().get("passes"))) {
            assertTrue(String.valueOf(o), num(map(o).get("rmsAngularVelocityError")) < 0.5);
        }
        assertEnded(io);
    }

    @Test
    public void aProjectWithoutAWheelbaseIsRefusedOnMecanum() throws Exception {
        Map<String, Object> robot = Json.obj("widthIn", 18.0, "lengthIn", 18.0, "trackWidthIn", 14.0, "wheelbaseIn", 0.0,
                "drivetrain", "mecanum");
        try {
            start(new DriveTests(new FakeDriveIO(4)), "FF_CHECK", turn("project", Json.obj("version", 1.0, "robot", robot)));
            fail();
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("wheelbase"));
        }
    }
}
