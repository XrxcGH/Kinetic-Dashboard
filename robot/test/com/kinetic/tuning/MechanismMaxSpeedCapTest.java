package com.kinetic.tuning;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import com.kinetic.Kinetic;
import com.kinetic.KineticTestGuard;
import com.kinetic.core.Json;
import com.kinetic.tuning.fakes.FakeFlywheelIO;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * Max speed and the Kinetic default output cap (user decision 2026-12-14): a flywheel or roller Max speed run spins in
 * place, so the Kinetic default (0.6) does not apply to it; a cap the team's code sets with
 * {@code Kinetic.tuning.maxPower} still does. Every other mechanism test keeps the default.
 */
public class MechanismMaxSpeedCapTest {
    static final double DT = 0.01;

    FakeFlywheelIO io;
    MechanismTests tests;

    @Before
    public void setUp() {
        io = new FakeFlywheelIO(1);
        tests = new MechanismTests(io);
        Kinetic.competitionMode(false);
        TuneLimits.setTeamMax(Double.NaN); // no team cap: the Kinetic default
    }

    @After
    public void tearDown() {
        TuneLimits.setTeamMax(Double.NaN);
    }

    static Map<String, Object> shooter(double cap, Object... kv) {
        List<Object> m = new ArrayList<Object>();
        m.add(Json.obj("name", "m0", "direction", "FORWARD", "encoder", true));
        Map<String, Object> p = Json.obj("type", "flywheel", "name", "Shooter", "motors", m, "units", "ticks");
        p.put("limits", Json.obj("powerCap", cap));
        p.put("onBlocks", Boolean.TRUE);
        for (int i = 0; i + 1 < kv.length; i += 2) p.put(String.valueOf(kv[i]), kv[i + 1]);
        return p;
    }

    int run(TestProcedure p, int maxLoops) {
        int r = TestProcedure.RUNNING;
        for (int i = 0; i < maxLoops; i++) {
            r = p.step(io.now);
            if (r != TestProcedure.RUNNING) return r;
            io.step(DT);
        }
        return r;
    }

    @Test
    public void maxSpeedRunsAtFullPowerWithNoTeamCap() throws Exception {
        TestProcedure p = tests.create("MAX_SPEED");
        p.start(shooter(1.0, "power", 1.0), io.now);
        assertEquals(TestProcedure.DONE, run(p, 1000));
        assertEquals(1.0, io.maxWheelPower, 1e-9);
    }

    @Test
    public void aTeamCapStillLimitsMaxSpeed() throws Exception {
        Kinetic.tuning.maxPower(0.8);
        try {
            tests.create("MAX_SPEED").start(shooter(1.0, "power", 1.0), io.now);
            fail("power 1.0 is above the team's 0.8 cap");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("0.80"));
            assertTrue(e.getMessage(), e.getMessage().contains("Kinetic.tuning.maxPower"));
        }
        assertFalse(tests.busy());
        TestProcedure p = tests.create("MAX_SPEED");
        p.start(shooter(1.0), io.now); // power defaults to the cap in effect
        assertEquals(TestProcedure.DONE, run(p, 1000));
        assertEquals(0.8, io.maxWheelPower, 1e-9);
    }

    @Test
    public void otherTestsKeepTheKineticDefault() {
        assertEquals(TuneLimits.KINETIC_DEFAULT_MAX_POWER, TuneLimits.teamMax(false), 0);
        assertEquals(TuneLimits.KINETIC_DEFAULT_MAX_POWER, TuneLimits.clampPower(1.0, 1.0), 0);
        assertEquals(TuneLimits.KINETIC_DEFAULT_MAX_POWER, TuneLimits.powerCap(Json.obj("powerCap", 1.0), 0.5), 0);
    }

    @Test
    public void theExemptionHelpersAndCapNote() {
        assertEquals(1.0, TuneLimits.teamMax(true), 0);
        assertEquals(1.0, TuneLimits.clampPower(1.0, 1.0, true), 0);
        assertEquals(1.0, TuneLimits.powerCap(Json.obj("powerCap", 1.0), 0.5, true), 0);
        assertEquals(0.6, TuneLimits.powerCap(Json.obj("powerCap", 1.0), 0.5, false), 0);
        assertEquals("Output cap 0.6 (Kinetic default) does not apply to Max speed: this test runs at up to 1.0.",
                TuneLimits.capNote(Json.obj("powerCap", 1.0), true));
        assertNull(TuneLimits.capNote(Json.obj("powerCap", 0.5), true)); // at or under the default: nothing to say
        assertTrue(TuneLimits.capNote(Json.obj("powerCap", 1.0), false).startsWith("Output cap 0.6 (Kinetic default)"));
        Kinetic.tuning.maxPower(0.7);
        assertEquals("Output cap 0.7: this test runs at 0.7, not 1.0.", TuneLimits.capNote(Json.obj("powerCap", 1.0), true));
        assertEquals(0.7, TuneLimits.teamMax(true), 1e-9);
        assertEquals(0.7, TuneLimits.clampPower(1.0, 1.0, true), 1e-9);
    }

    @Test
    public void theGuardExemptionSkipsOnlyTheKineticDefault() {
        KineticTestGuard g = KineticTestGuard.mechanism(KineticTestGuard.Tier.HOLD, 2000).maxPower(1.0);
        assertEquals(0.6, g.maxPower(), 1e-9);
        g.exemptFromDefaultCap(true);
        assertEquals(1.0, g.maxPower(), 1e-9);
        KineticTestGuard d = KineticTestGuard.drive(KineticTestGuard.Tier.HOLD).maxPower(1.0).exemptFromDefaultCap(true);
        assertEquals(0.6, d.maxPower(), 1e-9); // a drive guard ignores the exemption
        Kinetic.tuning.maxPower(0.9);
        assertEquals(0.9, g.maxPower(), 1e-9);
    }

    @Test
    public void aDriveGuardAllowsFullPowerOnlyWhenAskedAndOnlyAwayFromHands() {
        KineticTestGuard d = KineticTestGuard.drive(KineticTestGuard.Tier.STAND);
        assertEquals(0.6, d.maxPower(), 1e-9);
        assertTrue(d.arm());
        assertTrue(d.mustStop(null, null, 1.0, 40));
        assertEquals(KineticTestGuard.STOP_OVER_CAP, d.reason());

        KineticTestGuard full = KineticTestGuard.drive(KineticTestGuard.Tier.STAND).allowFullDrivePower(true);
        assertEquals(1.0, full.maxPower(), 1e-9);
        com.kinetic.core.GamepadState pad = new com.kinetic.core.GamepadState();
        full.confirmed(pad, null);
        pad.a = true;
        assertTrue(full.confirmed(pad, null));
        assertTrue(full.arm());
        assertFalse(full.mustStop(null, null, 1.0, 40));
        assertEquals(1.0, full.clamp(1.5), 1e-9);
        assertTrue(full.mustStop(null, null, 1.1, 40)); // still never above full power
        assertEquals(KineticTestGuard.STOP_OVER_CAP, full.reason());
        assertEquals(0.6, full.allowFullDrivePower(false).maxPower(), 1e-9);

        assertEquals(1.0, KineticTestGuard.drive(KineticTestGuard.Tier.HOLD).allowFullDrivePower(true).maxPower(), 1e-9);
        assertEquals(0.8, KineticTestGuard.drive(KineticTestGuard.Tier.HOLD).allowFullDrivePower(true).maxPower(0.8).maxPower(), 1e-9);
        assertEquals(0.5, KineticTestGuard.drive(KineticTestGuard.Tier.WALK).allowFullDrivePower(true).maxPower(), 1e-9);
        assertEquals(0.5, KineticTestGuard.drive(KineticTestGuard.Tier.WALK).allowFullDrivePower(true).maxPower(1).maxPower(), 1e-9);
        assertEquals(0.0, KineticTestGuard.drive(KineticTestGuard.Tier.HAND).allowFullDrivePower(true).maxPower(), 1e-9);
        KineticTestGuard m = KineticTestGuard.mechanism(KineticTestGuard.Tier.HOLD, 2000).allowFullDrivePower(true);
        assertEquals(0.6, m.maxPower(), 1e-9); // a mechanism guard ignores it
        Kinetic.tuning.maxPower(0.7);
        assertEquals(0.7, full.allowFullDrivePower(true).maxPower(), 1e-9);
    }
}
