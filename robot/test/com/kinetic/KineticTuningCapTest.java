package com.kinetic;

import com.kinetic.core.KineticCore;
import com.kinetic.core.Json;
import com.kinetic.tuning.TuneLimits;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * Kinetic.tuning (SOLO-TESTING-SPEC §5 Phase C, decision S3): maxPower's 0.1 to 1.0 range (clamped), the
 * Kinetic default cap of 0.6 and its INIT line, TuneLimits applying min(cap, teamMax), and requireHold in
 * hello.features.soloRun.
 */
public class KineticTuningCapTest {
    @Before
    public void setUp() {
        KineticTestSupport.reset();
        TuneLimits.setTeamMax(Double.NaN);
        Kinetic.tuning.requireHold(false);
    }

    @After
    public void tearDown() {
        TuneLimits.setTeamMax(Double.NaN);
        Kinetic.tuning.requireHold(false);
        Kinetic.competitionMode(false);
        KineticTestSupport.reset();
    }

    @Test
    public void withNoTeamCapTheKineticDefaultIs0_6AndTheInitLineSaysSo() {
        assertFalse(TuneLimits.teamMaxSet());
        assertEquals(0.6, Kinetic.tuning.maxPower(), 0);
        assertEquals(0.6, Kinetic.Tuning.DEFAULT_MAX_POWER, 0);
        assertEquals("Output cap 0.6 (Kinetic default)", Kinetic.tuning.outputCapLine());
        assertEquals("Output cap 0.6 (Kinetic default)", TuneLimits.outputCapLine());
    }

    @Test
    public void maxPowerSetsTheCapAndTheInitLine() {
        Kinetic.tuning.maxPower(0.8);
        assertTrue(TuneLimits.teamMaxSet());
        assertEquals(0.8, Kinetic.tuning.maxPower(), 0);
        assertEquals("Output cap 0.8", Kinetic.tuning.outputCapLine());
        Kinetic.tuning.maxPower(1.0);
        assertEquals("Output cap 1.0", Kinetic.tuning.outputCapLine());
        Kinetic.tuning.maxPower(0.75);
        assertEquals("Output cap 0.75", Kinetic.tuning.outputCapLine());
    }

    @Test
    public void maxPowerClampsTo0_1Through1_0AndIgnoresNaN() {
        assertEquals(1.0, Kinetic.tuning.maxPower(1.5).maxPower(), 0);
        assertEquals(0.1, Kinetic.tuning.maxPower(0.05).maxPower(), 0);
        assertEquals(0.1, Kinetic.tuning.maxPower(-2).maxPower(), 0);
        assertEquals(1.0, Kinetic.tuning.maxPower(Double.POSITIVE_INFINITY).maxPower(), 0);
        Kinetic.tuning.maxPower(0.5);
        assertEquals(0.5, Kinetic.tuning.maxPower(Double.NaN).maxPower(), 0); // ignored: the 0.5 stays
    }

    @Test
    public void maxPowerAppliesInCompetitionModeToo() {
        Kinetic.competitionMode(true);
        Kinetic.tuning.maxPower(0.3);
        assertEquals(0.3, Kinetic.tuning.maxPower(), 0);
    }

    @Test
    public void powerCapIsTheSmallerOfTheTestCapAndTheTeamCap() {
        Map<String, Object> high = Json.obj("powerCap", 0.9);
        Map<String, Object> low = Json.obj("powerCap", 0.3);
        assertEquals(0.6, TuneLimits.powerCap(high, 0.4), 1e-12); // the Kinetic default
        assertEquals(0.3, TuneLimits.powerCap(low, 0.4), 1e-12);
        assertEquals(0.4, TuneLimits.powerCap(null, 0.4), 1e-12);
        Kinetic.tuning.maxPower(0.8);
        assertEquals(0.8, TuneLimits.powerCap(high, 0.4), 1e-12);
        assertEquals(0.3, TuneLimits.powerCap(low, 0.4), 1e-12);
        Kinetic.tuning.maxPower(0.2);
        assertEquals(0.2, TuneLimits.powerCap(null, 0.4), 1e-12);
        try {
            TuneLimits.powerCap(Json.obj("powerCap", 1.5), 0.4); // a bad test cap is still refused
            fail("powerCap 1.5 should be refused");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage().contains("powerCap"));
        }
    }

    @Test
    public void clampPowerNeverGoesAboveTheTeamCap() {
        assertEquals(0.6, TuneLimits.clampPower(0.9, 1.0), 1e-12);
        assertEquals(-0.6, TuneLimits.clampPower(-0.9, 1.0), 1e-12);
        assertEquals(0.3, TuneLimits.clampPower(0.9, 0.3), 1e-12);
        assertEquals(0, TuneLimits.clampPower(Double.NaN, 1.0), 0);
        Kinetic.tuning.maxPower(1.0);
        assertEquals(0.9, TuneLimits.clampPower(0.9, 1.0), 1e-12);
        Kinetic.tuning.maxPower(0.25);
        assertEquals(0.25, TuneLimits.clampPower(0.9, 0.5), 1e-12);
    }

    @Test
    @SuppressWarnings("unchecked")
    public void helloAdvertisesSoloRunWithRequireHold() {
        Map<String, Object> features = (Map<String, Object>) KineticCore.get().helloPayload().get("features");
        Map<String, Object> solo = (Map<String, Object>) features.get("soloRun");
        assertEquals(1, ((Number) solo.get("version")).intValue());
        assertEquals(KineticCore.SOLO_RUN_VERSION, ((Number) solo.get("version")).intValue());
        assertEquals(Boolean.FALSE, solo.get("requireHold"));
        assertFalse(Kinetic.tuning.requireHold());

        Kinetic.tuning.requireHold(true);
        assertTrue(Kinetic.tuning.requireHold());
        features = (Map<String, Object>) KineticCore.get().helloPayload().get("features");
        solo = (Map<String, Object>) features.get("soloRun");
        assertEquals(Boolean.TRUE, solo.get("requireHold"));
        assertEquals(2, solo.size()); // version and requireHold only (protocol.ts SoloRunFeature)
    }
}
