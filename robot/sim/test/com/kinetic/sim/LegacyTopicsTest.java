package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.sim.BioBuzzConstants.Hardware;

import org.junit.BeforeClass;
import org.junit.Test;

import java.util.Map;
import java.util.Random;
import java.util.TreeMap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The demo profile with no flags publishes exactly what it did before the physics profiles existed: run the demo robot's
 * setup (what {@code KineticSim.run} does before the server starts) and three seconds of idle steps, then compare every
 * topic name and type with the pinned list. Also pins the flag defaults ({@code --profile demo}, {@code --seed} =
 * {@link KineticSim#SIM_SEED}) and that the default seed leaves both noise generators exactly as they were.
 *
 * <p>A new demo topic is a deliberate change: add it to {@link #DEMO_TOPICS} in the same commit. Other profiles add
 * their own names in their own lists; they never change these. The topic registry is one per JVM, so the run-sim-tests
 * scripts run this class first (a test that publishes other topics would otherwise show up here).
 */
public class LegacyTopicsTest {
    /**
     * The 21 legacy topics (the sim's idle topics before the role API: plain {@code Kinetic.put}, {@code pose},
     * {@code chooser}, {@code button}, {@code toggle}, {@code number}, {@code field}, and {@code pathPoints}), then
     * {@code Aim/kP} to {@code Aim/kF}: names and types that saved layouts depend on. {@code Shooter/Rows} (string[])
     * appears only after "Record row" is pressed.
     */
    static final String[][] LEGACY = {
            {"Shooter/TargetTps", "double"}, {"Shooter/VelocityTps", "double"}, {"Shooter/RangeIn", "double"},
            {"Shooter/AtSpeed", "boolean"}, {"Shooter/Shots", "double"}, {"Limelight/tx", "double"},
            {"Limelight/ty", "double"}, {"Limelight/ta", "double"}, {"Limelight/valid", "boolean"},
            {"Limelight/tags", "string[]"}, {"Limelight/rangeIn", "double"}, {"Drive/HeadingDeg", "double"},
            {"Field/Robot", "double[]"}, {"Robot/Battery", "double"}, {"Auto/Route", "string"},
            {"Auto/Alliance", "string"}, {"Shooter/Record row", "boolean"}, {"Drive/Slow mode", "boolean"},
            {"Shooter/Offset tps", "double"}, {"Field/Overlay", "json"}, {"Field/Trail", "double[]"},
            {"Aim/kP", "double"}, {"Aim/kI", "double"}, {"Aim/kD", "double"}, {"Aim/kF", "double"}};

    /** Every topic the idle demo robot publishes today (names and types). */
    static final String[][] DEMO_TOPICS = {
            {"Aim/kD", "double"},
            {"Aim/kF", "double"},
            {"Aim/kI", "double"},
            {"Aim/kP", "double"},
            {"Arm/Target deg", "double"},
            {"Auto/Alliance", "string"},
            {"Auto/Route", "string"},
            {"Drive/Chassis", "double[]"},
            {"Drive/Command", "double[]"},
            {"Drive/HeadingDeg", "double"},
            {"Drive/Slow mode", "boolean"},
            {"Drive/backLeft/power", "double"},
            {"Drive/backLeft/velocity", "double"},
            {"Drive/backRight/power", "double"},
            {"Drive/backRight/velocity", "double"},
            {"Drive/frontLeft/power", "double"},
            {"Drive/frontLeft/velocity", "double"},
            {"Drive/frontRight/power", "double"},
            {"Drive/frontRight/velocity", "double"},
            {"Field/Auto", "json"},
            {"Field/AutoStep", "double"},
            {"Field/Limelight", "double[]"},
            {"Field/Overlay", "json"},
            {"Field/Robot", "double[]"},
            {"Field/Trail", "double[]"},
            {"Kinetic/Controls/Default", "json"},
            {"Limelight/ageMs", "double"},
            {"Limelight/bearingDeg", "double"},
            {"Limelight/fps", "double"},
            {"Limelight/rangeIn", "double"},
            {"Limelight/status", "string"},
            {"Limelight/ta", "double"},
            {"Limelight/tagCount", "double"},
            {"Limelight/tagId", "double"},
            {"Limelight/tags", "string[]"},
            {"Limelight/tx", "double"},
            {"Limelight/ty", "double"},
            {"Limelight/valid", "boolean"},
            {"Limelight/yawDeg", "double"},
            {"Robot/Battery", "double"},
            {"Robot/Status", "string"},
            {"Robot/StatusLevel", "string"},
            {"Robot/Velocity", "double[]"},
            {"Shooter/AtSpeed", "boolean"},
            {"Shooter/Error", "double"},
            {"Shooter/Offset tps", "double"},
            {"Shooter/Output", "double"},
            {"Shooter/RangeIn", "double"},
            {"Shooter/Record row", "boolean"},
            {"Shooter/Shots", "double"},
            {"Shooter/TargetTps", "double"},
            {"Shooter/VelocityTps", "double"},
            {"Sim/Demo gamepad", "boolean"},
            // DIAGNOSTICS-SPEC §5 (6b T4): the fault toggles and the loop jitter number
            {"Sim/Fault/brownout", "boolean"},
            {"Sim/Fault/hubUnresponsive", "boolean"},
            {"Sim/Fault/hubWarning", "boolean"},
            {"Sim/Fault/oldFirmware", "boolean"},
            {"Sim/Fault/overCurrent", "boolean"},
            {"Sim/Loop delay ms", "double"}};

    static KineticSim sim;

    /** The demo robot with default flags: KineticSim.main's seed step, then run()'s registrations, then idle steps. */
    @BeforeClass
    public static void setUpDemo() {
        sim = new KineticSim();
        sim.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            sim.motors.put(m, new double[3]);
        }
        for (String s : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            sim.crServos.put(s, new double[3]);
        }
        Kinetic.setFieldFrame("pedro");
        Kinetic.tunables(BioBuzzConstants.class);
        KineticSim.route();
        KineticSim.alliance();
        Kinetic.button("Shooter/Record row");
        Kinetic.toggle("Drive/Slow mode", false);
        Kinetic.number("Shooter/Offset tps", 0);
        Kinetic.number("Arm/Target deg", 0, 0, 90, 1);
        KineticSim.declareControls();
        sim.setUpRoleTopics();
        sim.simHubs.readToggles();
        KineticSim.loopDelayMs();
        for (int tick = 0; tick < 150; tick++) sim.step(tick);
    }

    private static Map<String, String> published() {
        Map<String, String> m = new TreeMap<String, String>();
        for (Topic t : KineticCore.get().topics().all()) m.put(t.name, t.type());
        return m;
    }

    private static Map<String, String> pinned(String[][] rows) {
        Map<String, String> m = new TreeMap<String, String>();
        for (String[] r : rows) m.put(r[0], r[1]);
        return m;
    }

    @Test
    public void legacyTopicsKeepTheirNamesAndTypes() {
        assertEquals(21 + 4, pinned(LEGACY).size());
        Map<String, String> now = published();
        for (String[] r : LEGACY) {
            assertNotNull("missing legacy topic " + r[0], now.get(r[0]));
            assertEquals("type of " + r[0], r[1], now.get(r[0]));
        }
    }

    @Test
    public void idleDemoPublishesExactlyThePinnedTopics() {
        Map<String, String> now = published();
        Map<String, String> want = pinned(DEMO_TOPICS);
        Map<String, String> extra = new TreeMap<String, String>(now);
        extra.keySet().removeAll(want.keySet());
        Map<String, String> missing = new TreeMap<String, String>(want);
        missing.keySet().removeAll(now.keySet());
        assertTrue("new topics: " + extra, extra.isEmpty());
        assertTrue("missing topics: " + missing, missing.isEmpty());
        assertEquals(want, now);
    }

    @Test
    public void flagDefaultsKeepTheDemoAsItWas() {
        assertEquals(KineticSim.SIM_SEED, KineticSim.defaultSeed(KineticSim.PROFILE_DEMO));
        assertEquals(1L, KineticSim.defaultSeed(KineticSim.PROFILE_DRIVE));
        assertEquals(1L, KineticSim.defaultSeed(KineticSim.PROFILE_MECHANISMS));
        assertEquals(5045L, KineticSim.visionSeed(KineticSim.SIM_SEED));
        assertTrue(KineticSim.isProfile("demo"));
        assertTrue(KineticSim.isProfile("drive"));
        assertTrue(KineticSim.isProfile("mechanisms"));
        assertFalse(KineticSim.isProfile("Demo"));
        assertFalse(KineticSim.isProfile(null));
    }

    @Test
    public void defaultSeedLeavesBothGeneratorsUnchanged() {
        KineticSim a = new KineticSim();
        KineticSim b = new KineticSim();
        b.applySeed(KineticSim.SIM_SEED);
        Random rnd = new Random(KineticSim.SIM_SEED), vision = new Random(5045);
        for (int i = 0; i < 100; i++) {
            long r = rnd.nextLong();
            assertEquals(r, a.rnd.nextLong());
            assertEquals(r, b.rnd.nextLong());
            double g = vision.nextGaussian();
            assertEquals(g, a.visionRnd.nextGaussian(), 0);
            assertEquals(g, b.visionRnd.nextGaussian(), 0);
        }
    }

    @Test
    public void anotherSeedChangesEveryNoiseSourceRepeatably() {
        KineticSim a = new KineticSim(), b = new KineticSim(), base = new KineticSim();
        a.applySeed(7);
        b.applySeed(7);
        assertEquals(a.rnd.nextLong(), b.rnd.nextLong());
        assertEquals(a.visionRnd.nextLong(), b.visionRnd.nextLong());
        a.applySeed(7);
        assertNotEquals(base.rnd.nextLong(), a.rnd.nextLong());
        assertNotEquals(base.visionRnd.nextLong(), a.visionRnd.nextLong());
    }

    @Test
    public void unbuiltProfilesSayWhatToDoInstead() {
        assertTrue(KineticSim.isBuilt(KineticSim.PROFILE_DEMO));
        assertTrue(KineticSim.isBuilt(KineticSim.PROFILE_DRIVE));
        assertFalse(KineticSim.isBuilt(KineticSim.PROFILE_MECHANISMS));
        String mech = KineticSim.notBuiltYet(KineticSim.PROFILE_MECHANISMS);
        assertTrue(mech.startsWith("The mechanisms profile is not built yet"));
        assertTrue(mech.contains("mechanism tools"));
        assertTrue(mech.contains("Run without --profile for the demo robot"));
        assertTrue(mech.endsWith("--profile drive for Drive Tuning."));
    }
}
