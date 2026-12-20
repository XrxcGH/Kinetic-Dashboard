// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.KineticTopic;
import com.kinetic.sim.DemoConstants.Hardware;

import java.util.Locale;
import java.util.Random;

/**
 * The simulator's demo scoring model with a season pack (plan item 10 S52, PRACTICE-MATCH-SPEC §4.12 and §5). It
 * publishes facts, never points: the app scores them with the pack.
 * <ul>
 *   <li>{@code Sim/Held} (role {@code heldCount}, meta {@code element} from the pack's preload): pieces the robot holds
 *   now. In the "Kinetic Auto" OpMode it is {@link SimAuto}'s count; otherwise the robot starts each autonomous with the
 *   preload, each launch takes one, and the intake adds one every {@code INTAKE_SEC_PER_PIECE} up to the possession
 *   max.</li>
 *   <li>The CELL model, on only when the pack's {@code tipThreshold} is set and the pack has the {@code hiveTip}
 *   achievement (BIOBUZZ): each launched piece aimed at the up CELL (the shooter within {@link #AIM_LIMIT_DEG} of the
 *   goal) goes in with a probability from the range ({@link #inProbability}: a logistic around the demo shot table's
 *   range). The first tip of a match comes after {@code firstTipLaunches} pieces go in, each later tip after
 *   {@code tipThreshold}; a tip empties the CELL. {@code Sim/Score/Tips} (role {@code scoreCount}, meta
 *   {@code achievement=hiveTip}) counts the tips of the OpMode, from 0 at each INIT, so it only goes up while an OpMode
 *   runs; {@code Sim/Score/CellCount} (a gauge: a plain double with meta {@code achievement=cellLeftover}) is the pieces
 *   in the up CELL now, the {@link #STARTING_NECTAR} starting NECTAR included, and 0 right after a tip. The CELL starts
 *   full again when an autonomous OpMode starts INIT (a new match); a TeleOp keeps it.</li>
 * </ul>
 * Its random numbers come from its own generator, seeded from --seed, so it is deterministic under --headless and the
 * sim's other noise is unchanged. It is a demo model: nothing here claims to match a real field.
 */
final class SimCellModel {
    static final String TIPS = "Sim/Score/Tips";
    static final String CELL_COUNT = "Sim/Score/CellCount";
    static final String HELD = "Sim/Held";
    /** The pack's achievement ids the model reports. */
    static final String HIVE_TIP = "hiveTip", CELL_LEFTOVER = "cellLeftover";
    /** NECTAR of the robot's alliance in its up CELL when a match starts (BIOBUZZ staging). */
    static final int STARTING_NECTAR = 3;
    /** A launched piece counts as aimed at the up CELL when the shooter points within this of the goal (degrees). */
    static final double AIM_LIMIT_DEG = 20;
    /** Chance that a piece launched from very close goes in. */
    static final double MAX_IN_PROBABILITY = 0.95;
    /** XOR mask from --seed to this model's generator seed. */
    static final long SEED_MASK = 0x0CE11L;

    /** True when the CELL model runs (tipThreshold set and the pack has hiveTip). */
    final boolean cellOn;
    final int firstTipLaunches, tipThreshold;
    /** The possession max (or {@link SimAuto#CAPACITY}) and the preload the robot starts an autonomous with. */
    final int capacity, preload;
    /** The preload's element id for meta {@code element} (null when the pack does not name one). */
    final String element;
    final Random rnd;
    /** The pack has no {@code hiveTip} achievement, so the CELL model is not for its game (the start line says so). */
    boolean noHiveTip;

    /** Tips since the OpMode's INIT (Sim/Score/Tips). */
    int tips;
    /** Tips since the match started (the first one needs {@link #firstTipLaunches}). */
    int matchTips;
    /** Starting NECTAR still in the up CELL (until the first tip). */
    int nectar = STARTING_NECTAR;
    /** Launched pieces in the up CELL since the last tip (or the match start). */
    int inCell;
    /** Pieces launched and pieces that went in, since the model was made (for messages and tests). */
    int launched, made;
    /** Pieces held outside "Kinetic Auto" (fractional while the intake pulls one in). */
    double held;
    private int lastShots;
    private KineticTopic tipsTopic, cellTopic, heldTopic;

    /** A model for a loaded pack; the CELL part is on when the pack's tipThreshold is set. */
    SimCellModel(SeasonPack pack, long seed) {
        this(pack.hasAchievement(HIVE_TIP) ? pack.firstTipLaunches() : null,
                pack.hasAchievement(HIVE_TIP) ? pack.tipThreshold() : null,
                SimAuto.capacityOf(pack), SimAuto.preloadOf(pack), pack.preloadElement, seed);
        this.noHiveTip = !pack.hasAchievement(HIVE_TIP);
    }

    /** A model with these tip counts (null tipThreshold: the CELL model is off; null first: tipThreshold). */
    SimCellModel(Integer firstTipLaunches, Integer tipThreshold, int capacity, int preload, String element, long seed) {
        this.cellOn = tipThreshold != null && tipThreshold > 0;
        this.tipThreshold = cellOn ? tipThreshold : 0;
        this.firstTipLaunches = cellOn ? (firstTipLaunches != null && firstTipLaunches > 0 ? firstTipLaunches
                : tipThreshold) : 0;
        this.capacity = capacity;
        this.preload = preload;
        this.element = element;
        this.rnd = new Random(seed ^ SEED_MASK);
        this.held = preload;
    }

    // ------------------------------------------------------------------------------------------------ the CELL

    /**
     * Chance that a piece aimed at the up CELL from {@code rangeIn} goes in: {@link #MAX_IN_PROBABILITY} over
     * 1 + e^((range - center) / scale), where the center is a quarter of the table's span past its farthest row and
     * the scale is a quarter of the span (the demo table, 24 to 48 in: center 54 in, scale 6 in).
     */
    static double inProbability(double rangeIn, double[][] table) {
        double near = 24, far = 48;
        if (table != null && table.length > 0) {
            near = table[0][0];
            far = table[table.length - 1][0];
        }
        double scale = Math.max(1, (far - near) / 4);
        double center = far + scale;
        return MAX_IN_PROBABILITY / (1 + Math.exp((rangeIn - center) / scale));
    }

    /** Pieces in the up CELL now: the starting NECTAR (until the first tip) and the launched pieces since the last tip. */
    int cellCount() {
        return nectar + inCell;
    }

    /** Launched pieces in the up CELL that the next tip needs. */
    int needForTip() {
        return matchTips == 0 ? firstTipLaunches : tipThreshold;
    }

    /**
     * One launched piece. Returns true when it went into the up CELL (counting a tip when it was the last one the tip
     * needed). Off, or not aimed at the up CELL: false, and no random number is drawn.
     */
    boolean launch(double rangeIn, double aimErrorDeg) {
        launched++;
        if (!cellOn || !(aimErrorDeg <= AIM_LIMIT_DEG)) return false;
        if (rnd.nextDouble() >= inProbability(rangeIn, DemoConstants.Shooter.SHOT_TABLE)) return false;
        made++;
        inCell++;
        if (inCell >= needForTip()) {
            tips++;
            matchTips++;
            inCell = 0;
            nectar = 0; // a tip empties the CELL
        }
        return true;
    }

    /** A new match: the up CELL holds the starting NECTAR again and the next tip is the first. */
    void newMatch() {
        matchTips = 0;
        nectar = STARTING_NECTAR;
        inCell = 0;
    }

    /**
     * An OpMode's INIT (the sim resets Shooter/Shots then too): the tip counter counts from 0; an autonomous starts a
     * new match, with the preload in the robot.
     */
    void opModeInit(boolean autonomous) {
        tips = 0;
        lastShots = 0;
        if (autonomous) {
            newMatch();
            held = preload;
        }
    }

    // ------------------------------------------------------------------------------------------------ topics

    /** Creates the topics (before the server starts, like a team's init code) and publishes their first values. */
    void setUpTopics() {
        heldTopic = Kinetic.topic(HELD).role(KineticRoles.HELD_COUNT)
                .description("Game pieces the simulated robot holds now.");
        if (element != null) heldTopic.meta(KineticRoles.META_ELEMENT, element);
        if (cellOn) {
            tipsTopic = Kinetic.topic(TIPS).role(KineticRoles.SCORE_COUNT)
                    .meta(KineticRoles.META_ACHIEVEMENT, HIVE_TIP)
                    .meta(SeasonPack.FIRST_TIP_LAUNCHES, firstTipLaunches)
                    .meta(SeasonPack.TIP_THRESHOLD, tipThreshold)
                    .description("Tips of the up CELL in the simulator's demo model, counted from 0 at each INIT.");
            cellTopic = Kinetic.topic(CELL_COUNT).meta(KineticRoles.META_ACHIEVEMENT, CELL_LEFTOVER)
                    .description("Pieces in the up CELL now in the simulator's demo model, the 3 starting NECTAR"
                            + " included.");
        }
        publish();
    }

    /**
     * One pass of the sim's loop, after its shots: new launches go to the CELL model, the held count follows the
     * robot, and the topics are published.
     */
    void step(KineticSim sim, boolean kineticAuto) {
        int shots = sim.shots;
        if (shots < lastShots) lastShots = 0; // INIT reset the shot count
        int n = shots - lastShots;
        lastShots = shots;
        if (n > 0) {
            double range = sim.rangeToGoal();
            double aim = sim.simAuto.aimErrorDeg();
            for (int i = 0; i < n; i++) {
                if (!kineticAuto) held = Math.max(0, held - 1);
                int tipsBefore = tips;
                launch(range, aim);
                if (tips > tipsBefore) {
                    Kinetic.log("info", "sim", String.format(Locale.US, "Demo model: the up CELL tipped (%d this"
                            + " OpMode); the next tip needs %d pieces in", tips, tipThreshold));
                }
            }
        }
        if (kineticAuto) {
            held = sim.simAuto.pieces();
        } else {
            double[] intake = sim.motors.get(Hardware.INTAKE_MOTOR);
            if (intake != null && intake[0] > 0.5 && held < capacity) {
                held = Math.min(capacity, held + KineticSim.DT
                        / Math.max(0.05, DemoConstants.Auto.INTAKE_SEC_PER_PIECE));
            }
        }
        publish();
    }

    /** Whole pieces held now. */
    int heldPieces() {
        return (int) Math.floor(held + 1e-9);
    }

    private void publish() {
        if (heldTopic != null) heldTopic.put(heldPieces());
        if (tipsTopic != null) tipsTopic.put(tips);
        if (cellTopic != null) cellTopic.put(cellCount());
    }

    /** One line for the simulator's start output. */
    String summary() {
        if (noHiveTip) {
            return "Demo scoring model: off (it models the BIOBUZZ HIVE, and this pack has no " + HIVE_TIP
                    + " achievement); Sim/Held follows the robot";
        }
        if (!cellOn) {
            return "Demo scoring model: off (the pack's " + SeasonPack.TIP_THRESHOLD + " is not set; pass --season-param "
                    + SeasonPack.TIP_THRESHOLD + "=N to turn it on); Sim/Held follows the robot";
        }
        return String.format(Locale.US, "Demo scoring model: the first tip after %d pieces in the up CELL, then every %d"
                + " (seeded; not a measurement)", firstTipLaunches, tipThreshold);
    }
}
