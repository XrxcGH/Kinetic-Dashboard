// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.BeforeClass;
import org.junit.Test;

import java.util.Map;
import java.util.Random;
import java.util.TreeMap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The demo profile with no flags publishes exactly what it did before the physics profiles existed: run the demo robot's
 * setup (what {@code KineticSim.run} does before the server starts) and three seconds of idle steps, then compare every
 * topic name and type with the pinned list. Also pins the flag defaults ({@code --profile demo}, {@code --seed} =
 * {@link KineticSim#SIM_SEED}) and that the default seed leaves both noise generators exactly as they were.
 *
 * <p>A new demo topic is a deliberate change: add it to {@link #DEMO_TOPICS} in the same commit. Other profiles add
 * their own names in their own lists; they never change these. The topic registry is one per JVM, so the run-sim-tests
 * scripts run this class first (a test that publishes other topics would otherwise show up here), and the demo's names
 * are read before the mechanisms profile runs ({@link #MECHANISM_TOPICS}: the demo's names and types plus new names
 * only).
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
            // the Drive mode card's topics (Kinetic.driveMode and Kinetic.driveHeading in the demo's TeleOp code)
            {"Drive/Mode", "string"},
            {"Drive/Mode request", "string"},
            {"Drive/Reset heading", "boolean"},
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
            // the demo robot's setRobotSize, published on its own as well (role robotSize)
            {"Kinetic/RobotSize", "double[]"},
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
            // the match-wide alliance (Kinetic.alliance, read by the sim's Auto/Alliance chooser)
            {"Match/Alliance", "string"},
            {"Robot/Battery", "double"},
            // the odometry builder's heading (role heading); Drive/HeadingDeg stays for saved layouts, with no role
            {"Robot/HeadingDeg", "double"},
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
            // the fault toggles and the loop jitter number
            {"Sim/Fault/brownout", "boolean"},
            {"Sim/Fault/hubUnresponsive", "boolean"},
            {"Sim/Fault/hubWarning", "boolean"},
            {"Sim/Fault/oldFirmware", "boolean"},
            {"Sim/Fault/overCurrent", "boolean"},
            {"Sim/Loop delay ms", "double"},
            // the Robot Check's sim sensor inputs
            {"Sim/Sensor/distance mm", "double"},
            {"Sim/Sensor/touch", "boolean"}};

    /**
     * What the mechanisms profile adds to the demo's topics with its TeleOp running: the Lift and Arm
     * live gains, the lift's target number (the arm's, "Arm/Target deg", is the demo's own), and the two controllers'
     * readouts. Only new names: every demo topic keeps its name and type.
     */
    static final String[][] MECHANISM_TOPICS = {
            {"Arm/AppliedVolts", "double"},
            {"Arm/AtTarget", "boolean"},
            {"Arm/Error", "double"},
            {"Arm/Goal", "double"},
            {"Arm/Measured", "double"},
            {"Arm/Output", "double"},
            {"Arm/Setpoint", "double"},
            {"Arm/Velocity", "double"},
            {"Arm/kA", "double"},
            {"Arm/kD", "double"},
            {"Arm/kG", "double"},
            {"Arm/kI", "double"},
            {"Arm/kP", "double"},
            {"Arm/kS", "double"},
            {"Arm/kV", "double"},
            {"Lift/AppliedVolts", "double"},
            {"Lift/AtTarget", "boolean"},
            {"Lift/Error", "double"},
            {"Lift/Goal", "double"},
            {"Lift/Measured", "double"},
            {"Lift/Output", "double"},
            {"Lift/Setpoint", "double"},
            {"Lift/Target in", "double"},
            {"Lift/Velocity", "double"},
            {"Lift/kA", "double"},
            {"Lift/kD", "double"},
            {"Lift/kG", "double"},
            {"Lift/kI", "double"},
            {"Lift/kP", "double"},
            {"Lift/kS", "double"},
            {"Lift/kV", "double"},
            {"Sim/Wrist on arm", "boolean"}};

    static KineticSim sim;
    /** Every topic name and type after the idle demo (read before the mechanisms profile adds its own). */
    static Map<String, String> demoPublished;
    /** Every topic after three more seconds with the demo's TeleOp running (OpMode state and telemetry lines). */
    static Map<String, String> demoTeleOpPublished;
    /** The same after the mechanisms profile's setup and three seconds of its TeleOp. */
    static Map<String, String> mechanismsPublished;
    static KineticSim mech;

    /** The demo robot with default flags: KineticSim.main's seed step, then run()'s registrations, then idle steps. */
    @BeforeClass
    public static void setUpDemo() {
        sim = newDemo();
        Kinetic.setFieldFrame("pedro");
        Kinetic.tunables(DemoConstants.class);
        SimRoute.route();
        SimRoute.alliance();
        Kinetic.button("Shooter/Record row");
        Kinetic.toggle("Drive/Slow mode", false);
        Kinetic.number("Shooter/Offset tps", 0);
        Kinetic.number("Arm/Target deg", 0, 0, 90, 1);
        KineticSim.declareControls();
        sim.setUpRoleTopics();
        sim.simHubs.readToggles();
        KineticSim.loopDelayMs();
        for (int tick = 0; tick < 150; tick++) sim.step(tick);
        demoPublished = published();

        // the demo's TeleOp (a second demo robot, so the idle one above stays idle): what any running OpMode adds
        KineticSim demoRun = newDemo();
        demoRun.setUpRoleTopics();
        demoRun.simHubs.readToggles();
        KineticSim.SimOpModeControl demoOps = demoRun.new SimOpModeControl();
        demoOps.init(KineticSim.TELEOP);
        demoRun.step(0);
        demoOps.start(KineticSim.TELEOP);
        for (int tick = 1; tick < 150; tick++) demoRun.step(tick);
        demoTeleOpPublished = published();
        demoOps.stop();
        demoRun.step(150);

        // --profile mechanisms: the same setup plus the rig (KineticSim.main and run()), then its TeleOp for 3 s
        mech = new KineticSim();
        mech.applySeed(SimOptions.defaultSeed(SimOptions.PROFILE_MECHANISMS));
        mech.mechRig = new MechanismRig(null, SimDevices.configuredDevices());
        mech.simHubs = new SimHubs(mech, SimOptions.defaultHubs(SimOptions.PROFILE_MECHANISMS));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            mech.motors.put(m, new double[3]);
        }
        for (String s : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            mech.crServos.put(s, new double[3]);
        }
        mech.mechRig.addDevices(mech.motors, mech.servos);
        mech.setUpRoleTopics();
        mech.mechRig.setUpTopics();
        mech.simHubs.readToggles();
        KineticSim.SimOpModeControl ops = mech.new SimOpModeControl();
        ops.init(KineticSim.TELEOP);
        mech.step(0);
        ops.start(KineticSim.TELEOP);
        for (int tick = 1; tick < 150; tick++) mech.step(tick);
        mechanismsPublished = published();
        ops.stop();
        mech.step(150);
    }

    /** A demo robot's motors and servos (what {@code KineticSim.run} maps before its setup). */
    private static KineticSim newDemo() {
        KineticSim s = new KineticSim();
        s.applySeed(SimOptions.defaultSeed(SimOptions.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        return s;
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
        Map<String, String> now = demoPublished;
        for (String[] r : LEGACY) {
            assertNotNull("missing legacy topic " + r[0], now.get(r[0]));
            assertEquals("type of " + r[0], r[1], now.get(r[0]));
        }
    }

    @Test
    public void idleDemoPublishesExactlyThePinnedTopics() {
        Map<String, String> now = demoPublished;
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
    public void demoRobotPublishesItsSizeWithoutAPose() {
        Topic t = KineticCore.get().topics().get(Kinetic.ROBOT_SIZE_TOPIC);
        assertNotNull(t);
        assertEquals("robotSize", t.meta().get("role"));
        double w = DemoConstants.Robot.WIDTH_IN, l = DemoConstants.Robot.LENGTH_IN;
        double[] v = (double[]) t.value();
        assertEquals(6, v.length);
        double[] want = {w, l, l / 2, l / 2, w / 2, w / 2};
        for (int i = 0; i < 6; i++) assertEquals("entry " + i, want[i], v[i], 1e-12);
    }

    @Test
    public void theDriveDeclaresItsType() {
        assertEquals("mecanum", KineticCore.get().topics().get("Drive/frontLeft/power").meta().get("driveType"));
    }

    @Test
    public void theHeadingRoleIsOnRobotHeadingOnly() {
        Topic robot = KineticCore.get().topics().get("Robot/HeadingDeg");
        Topic drive = KineticCore.get().topics().get("Drive/HeadingDeg");
        assertEquals(KineticRoles.HEADING, robot.meta().get("role"));
        assertEquals("deg", robot.meta().get("units"));
        assertNull(drive.meta().get("role"));
        assertEquals("deg", drive.meta().get("units"));
        // with no odometry error the two read the same heading
        assertEquals((Double) drive.value(), (Double) robot.value(), 1e-9);
    }

    @Test
    public void flagDefaultsKeepTheDemoAsItWas() {
        assertEquals(KineticSim.SIM_SEED, SimOptions.defaultSeed(SimOptions.PROFILE_DEMO));
        assertEquals(1L, SimOptions.defaultSeed(SimOptions.PROFILE_DRIVE));
        assertEquals(1L, SimOptions.defaultSeed(SimOptions.PROFILE_MECHANISMS));
        assertEquals(5045L, KineticSim.visionSeed(KineticSim.SIM_SEED));
        assertTrue(SimOptions.isProfile("demo"));
        assertTrue(SimOptions.isProfile("drive"));
        assertTrue(SimOptions.isProfile("mechanisms"));
        assertFalse(SimOptions.isProfile("Demo"));
        assertFalse(SimOptions.isProfile(null));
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
    public void theMechanismsProfileDefaultsToThreeHubs() {
        assertEquals(2, SimOptions.defaultHubs(SimOptions.PROFILE_DEMO));
        assertEquals(2, SimOptions.defaultHubs(SimOptions.PROFILE_DRIVE));
        assertEquals(3, SimOptions.defaultHubs(SimOptions.PROFILE_MECHANISMS));
    }

    @Test
    public void theMechanismsProfileKeepsEveryDemoTopicAndAddsOnlyNewNames() {
        // compared with the demo running its own TeleOp, so the OpMode state and telemetry lines count as the demo's
        Map<String, String> now = mechanismsPublished;
        assertTrue(demoTeleOpPublished.keySet().containsAll(demoPublished.keySet()));
        for (Map.Entry<String, String> e : demoTeleOpPublished.entrySet()) {
            assertEquals("demo topic " + e.getKey() + " kept with its type", e.getValue(), now.get(e.getKey()));
        }
        Map<String, String> added = new TreeMap<String, String>(now);
        added.keySet().removeAll(demoTeleOpPublished.keySet());
        assertEquals(pinned(MECHANISM_TOPICS), added);
        for (String name : added.keySet()) assertFalse(name, pinned(DEMO_TOPICS).containsKey(name));
    }

    @Test
    public void theMechanismsTeleOpHoldsTheLiftAndArmAtTheirTargets() {
        // targets 0: the lift rests at the bottom (its switch pressed) and the arm on its rest stop
        assertTrue(mech.mechRig.liftDown());
        assertEquals(MechanismRig.ARM_REST_DEG, mech.mechRig.armPlant.angleDeg(), 1.0);
        // the plant-backed motors report into the device maps (power, position, velocity, amps) and the wrist holds
        assertEquals(4, mech.motors.get(MechanismRig.LIFT_LEFT).length);
        assertEquals(0.5, mech.servos.get(MechanismRig.WRIST)[0], 0);
        assertEquals(0, sim.servos.size());
    }
}
