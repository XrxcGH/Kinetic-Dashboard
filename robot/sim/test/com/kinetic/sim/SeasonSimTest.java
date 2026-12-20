// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.AfterClass;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * The simulator with --season (plan item 10 S52): the demo robot's autonomous route stops at the pack's AUTO seconds,
 * the four topics carry their roles and meta (Sim/Score/Tips, Sim/Score/CellCount, Shooter/Shots with launchCount, and
 * Sim/Held), their values follow the model, the run is the same for one --seed, and the Kinetic Auto robot logs once
 * per auto when its intake would go over the possession max. The topic registry is one per JVM, so the launchCount
 * role and element meta this class puts on Shooter/Shots are removed afterwards.
 */
public class SeasonSimTest {
    /** A demo robot set up like {@code KineticSim.main} and {@code run} with --headless, --seed, and a pack. */
    static KineticSim withSeason(SeasonPack pack, long seed) {
        KineticSim s = new KineticSim();
        s.applySeed(seed);
        s.simClock = true;
        s.speed = KineticSim.SPEED_MAX;
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.season = pack;
        s.simAuto.useSeason(pack);
        s.cellModel = new SimCellModel(pack, seed);
        Kinetic.setFieldFrame("pedro");
        Kinetic.tunables(DemoConstants.class);
        KineticSim.route();
        KineticSim.alliance();
        KineticSim.declareControls();
        s.setUpRoleTopics();
        s.simHubs.readToggles();
        KineticSim.loopDelayMs();
        return s;
    }

    /** A made-up pack: AUTO 12 s, preload 4, at most 4 held (rule X7), and these tip counts. */
    static SeasonPack pack(String tipThreshold, String firstTipLaunches) {
        String json = "{\"format\": \"kinetic.season/1\", \"id\": \"test-sim\", \"name\": \"TEST\","
                + " \"periods\": [{\"id\": \"auto\", \"seconds\": 12}, {\"id\": \"teleop\", \"seconds\": 60}],"
                + " \"staging\": {\"preload\": {\"element\": \"pollen\", \"count\": 4, \"rule\": \"X6\"}},"
                + " \"rules\": [{\"id\": \"X7\", \"check\": {\"kind\": \"possession\", \"max\": 4}}],"
                + " \"achievements\": [{\"id\": \"hiveTip\"}, {\"id\": \"cellLeftover\"}],"
                + " \"params\": [{\"id\": \"tipThreshold\", \"default\": " + tipThreshold + "},"
                + " {\"id\": \"firstTipLaunches\", \"default\": " + firstTipLaunches + "}]}";
        List<String> notes = new ArrayList<String>();
        SeasonPack p = SeasonPack.parse(json, null, notes);
        assertTrue(notes.toString(), notes.isEmpty());
        return p;
    }

    /** Runs the demo's route autonomous until it stops (at most 20 s); returns the trace and the tick it stopped. */
    static List<String> runAuto(KineticSim s, int[] stoppedTick) {
        List<String> out = new ArrayList<String>();
        KineticSim.SimOpModeControl ops = s.new SimOpModeControl();
        ops.init(KineticSim.ROUTE_AUTO);
        s.loopOnce(0);
        ops.start();
        for (int tick = 1; tick < 1000; tick++) {
            s.loopOnce(tick);
            out.add(tick + " " + s.shots + " " + s.cellModel.tips + " " + s.cellModel.cellCount() + " "
                    + s.cellModel.heldPieces() + " " + s.poseX + " " + s.poseY);
            if ("STOPPED".equals(s.state)) {
                stoppedTick[0] = tick;
                break;
            }
        }
        return out;
    }

    static double value(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull(name, t);
        return ((Number) t.value()).doubleValue();
    }

    static Map<String, Object> meta(String name) {
        Topic t = KineticCore.get().topics().get(name);
        assertNotNull(name, t);
        return t.meta();
    }

    @AfterClass
    public static void restoreShooterShots() {
        // the registry outlives this class: later tests see Shooter/Shots as the sim without --season publishes it
        Kinetic.topic("Shooter/Shots").role(null).meta(KineticRoles.META_ELEMENT, (String) null);
    }

    @Test
    public void theRouteAutoStopsAtThePacksAutoSecondsAndTheTopicsFollowTheModel() {
        KineticSim s = withSeason(pack("2", "1"), 7);
        int[] stopped = {-1};
        List<String> trace = runAuto(s, stopped);
        assertTrue("the route auto stopped", stopped[0] > 0);
        double stopS = stopped[0] * KineticSim.DT;
        assertTrue("stopped at " + stopS + " s", stopS > 12 && stopS < 12.2);

        // roles and meta
        assertEquals(KineticRoles.SCORE_COUNT, meta(SimCellModel.TIPS).get("role"));
        assertEquals("hiveTip", meta(SimCellModel.TIPS).get(KineticRoles.META_ACHIEVEMENT));
        assertEquals(1.0, ((Number) meta(SimCellModel.TIPS).get(SeasonPack.FIRST_TIP_LAUNCHES)).doubleValue(), 0);
        assertEquals(2.0, ((Number) meta(SimCellModel.TIPS).get(SeasonPack.TIP_THRESHOLD)).doubleValue(), 0);
        assertNull("the gauge has no role", meta(SimCellModel.CELL_COUNT).get("role"));
        assertEquals("cellLeftover", meta(SimCellModel.CELL_COUNT).get(KineticRoles.META_ACHIEVEMENT));
        assertEquals(KineticRoles.LAUNCH_COUNT, meta("Shooter/Shots").get("role"));
        assertEquals("pollen", meta("Shooter/Shots").get(KineticRoles.META_ELEMENT));
        assertEquals("Shooter", meta("Shooter/Shots").get("group"));
        assertEquals("double", KineticCore.get().topics().get("Shooter/Shots").type());
        assertEquals(KineticRoles.HELD_COUNT, meta(SimCellModel.HELD).get("role"));
        assertEquals("pollen", meta(SimCellModel.HELD).get(KineticRoles.META_ELEMENT));

        // values: the model's, every launched piece seen once
        assertTrue("the route launched pieces", s.shots > 0);
        assertEquals(s.shots, s.cellModel.launched);
        assertEquals(s.shots, value("Shooter/Shots"), 0);
        assertEquals(s.cellModel.tips, value(SimCellModel.TIPS), 0);
        assertEquals(s.cellModel.cellCount(), value(SimCellModel.CELL_COUNT), 0);
        assertEquals(s.cellModel.heldPieces(), value(SimCellModel.HELD), 0);
        assertTrue("pieces went in", s.cellModel.made > 0);
        assertEquals("first tip after 1, then every 2", (s.cellModel.made + 1) / 2, s.cellModel.tips);

        // the tip count never goes down during the OpMode
        int lastTips = 0;
        for (String line : trace) {
            int tips = Integer.parseInt(line.split(" ")[2]);
            assertTrue(line, tips >= lastTips && tips <= lastTips + 1);
            lastTips = tips;
        }

        // one seed, one run
        KineticSim again = withSeason(pack("2", "1"), 7);
        int[] stopped2 = {-1};
        assertEquals(trace, runAuto(again, stopped2));
        assertEquals(stopped[0], stopped2[0]);
    }

    @Test
    public void withoutTipThresholdOnlyHeldAndTheLaunchRoleArePublished() {
        KineticSim s = withSeason(pack("null", "null"), 3);
        assertFalse(s.cellModel.cellOn);
        assertEquals(4, s.cellModel.heldPieces());
        int[] stopped = {-1};
        runAuto(s, stopped);
        assertEquals(s.cellModel.heldPieces(), value(SimCellModel.HELD), 0);
        assertEquals(0, s.cellModel.made);
        assertEquals(0, s.cellModel.tips);
    }

    @Test
    public void theKineticAutoRobotHoldsThePacksMaxAndLogsOnceWhenFull() {
        KineticSim s = new KineticSim();
        SimAuto auto = s.simAuto;
        assertEquals(SimAuto.CAPACITY, auto.capacity);
        assertNull(auto.possessionRule);
        auto.useSeason(pack("null", "null"));
        assertEquals(4, auto.capacity);
        assertEquals(4, auto.preload);
        assertEquals(4, auto.pieces());
        assertEquals("X7", auto.possessionRule);

        final List<String> lines = new ArrayList<String>();
        KineticCore core = KineticCore.get();
        core.setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                if (msg.startsWith("Intake would hold")) lines.add(level + " " + src + ": " + msg);
            }
        });
        try {
            auto.new IntakeCommand().initialize(); // full: one more would be 5 of 4
            auto.new IntakeCommand().initialize(); // once per auto
            assertEquals(1, lines.size());
            assertEquals("warn auto: Intake would hold 5 of 4 pieces (risk of X7)", lines.get(0));
            auto.overLogged = false; // a new auto's init() clears it
            auto.held = 2;
            auto.new IntakeCommand().initialize(); // not full: nothing
            assertEquals(1, lines.size());
        } finally {
            core.setLogSink(null);
        }

        // without a pack: the old 3, and nothing logged when full
        SimAuto plain = new KineticSim().simAuto;
        plain.useSeason(null);
        assertEquals(3, plain.capacity);
        assertEquals(3, plain.pieces());
        assertNull(plain.possessionRule);
    }

    @Test
    public void withoutASeasonTheAutoKeepsThirtySeconds() {
        KineticSim s = new KineticSim();
        assertNull(s.season);
        assertEquals(30, s.autoSeconds(), 0);
        assertEquals("30", s.autoSecondsText());
        assertNull(s.cellModel);
    }
}
