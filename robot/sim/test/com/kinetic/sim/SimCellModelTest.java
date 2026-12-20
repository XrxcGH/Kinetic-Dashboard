// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

/**
 * The demo CELL model (plan item 10 S52, PRACTICE-MATCH-SPEC §5): the first tip after firstTipLaunches pieces go in,
 * each later tip after tipThreshold, the gauge (pieces in the up CELL, the 3 starting NECTAR included) reset at a tip,
 * the same results for one seed, and nothing at all without a tipThreshold. Pure: no topics are made here.
 */
public class SimCellModelTest {
    /** A model with these tip counts (capacity 4, preload 4, as the BIOBUZZ pack gives). */
    static SimCellModel model(Integer first, Integer threshold, long seed) {
        return new SimCellModel(first, threshold, 4, 4, "pollen", seed);
    }

    /** Launches from close range, aimed, until {@code pieces} more went in; returns the launches it took. */
    static int launchUntilIn(SimCellModel m, int pieces) {
        int want = m.made + pieces, n = 0;
        while (m.made < want) {
            m.launch(0, 0);
            assertTrue("too many misses", ++n < 1000);
        }
        return n;
    }

    @Test
    public void tipsComeAfterFirstTipLaunchesThenTipThreshold() {
        SimCellModel m = model(5, 10, 1);
        assertTrue(m.cellOn);
        assertEquals(0, m.tips);
        assertEquals(SimCellModel.STARTING_NECTAR, m.cellCount());
        launchUntilIn(m, 4);
        assertEquals("not yet: 4 of the first 5", 0, m.tips);
        assertEquals(3 + 4, m.cellCount());
        launchUntilIn(m, 1);
        assertEquals(1, m.tips);
        assertEquals("a tip empties the CELL, the starting NECTAR too", 0, m.cellCount());
        launchUntilIn(m, 9);
        assertEquals(1, m.tips);
        assertEquals(9, m.cellCount());
        launchUntilIn(m, 1);
        assertEquals(2, m.tips);
        assertEquals(0, m.cellCount());
        launchUntilIn(m, 10);
        assertEquals(3, m.tips);
        assertEquals(15 + 10, m.made);
    }

    @Test
    public void aNullFirstTipLaunchesUsesTipThreshold() {
        SimCellModel m = model(null, 4, 2);
        assertEquals(4, m.firstTipLaunches);
        launchUntilIn(m, 3);
        assertEquals(0, m.tips);
        launchUntilIn(m, 1);
        assertEquals(1, m.tips);
    }

    @Test
    public void theGaugeResetsAtATipAndANewMatchRefillsIt() {
        SimCellModel m = model(2, 3, 3);
        launchUntilIn(m, 1);
        assertEquals(4, m.cellCount());
        launchUntilIn(m, 1);
        assertEquals(1, m.tips);
        assertEquals(0, m.cellCount());
        launchUntilIn(m, 2);
        assertEquals(2, m.cellCount());

        // a TeleOp's INIT: the tip counter restarts at 0, the CELL keeps its pieces, and the next tip is not the first
        m.held = 1;
        m.opModeInit(false);
        assertEquals(0, m.tips);
        assertEquals(2, m.cellCount());
        assertEquals(1, m.held, 0);
        assertEquals(3, m.needForTip());
        launchUntilIn(m, 1);
        assertEquals(1, m.tips);

        // an autonomous INIT: a new match with the starting NECTAR, the first-tip count, and the preload
        launchUntilIn(m, 1);
        m.opModeInit(true);
        assertEquals(0, m.tips);
        assertEquals(SimCellModel.STARTING_NECTAR, m.cellCount());
        assertEquals(2, m.needForTip());
        assertEquals(4, m.held, 0);
    }

    @Test
    public void oneSeedGivesTheSameResults() {
        List<Boolean> a = run(model(5, 10, 42)), b = run(model(5, 10, 42)), c = run(model(5, 10, 43));
        assertEquals(a, b);
        assertNotEquals("another seed gives other results", a, c);
    }

    /** 200 launches from 54 in (the logistic's center: about half go in), aimed, with a few aimed away. */
    static List<Boolean> run(SimCellModel m) {
        List<Boolean> out = new ArrayList<Boolean>();
        for (int i = 0; i < 200; i++) out.add(m.launch(54, i % 10 == 0 ? 45 : 5));
        out.add(m.tips == 0); // the counts follow the same path
        return out;
    }

    @Test
    public void offWithoutATipThreshold() {
        SimCellModel m = model(5, null, 1);
        assertFalse(m.cellOn);
        for (int i = 0; i < 50; i++) assertFalse(m.launch(0, 0));
        assertEquals(50, m.launched);
        assertEquals(0, m.made);
        assertEquals(0, m.tips);
        assertEquals(SimCellModel.STARTING_NECTAR, m.cellCount());
    }

    @Test
    public void aPieceNotAimedAtTheUpCellNeverGoesInAndDrawsNothing() {
        SimCellModel a = model(5, 10, 9), b = model(5, 10, 9);
        for (int i = 0; i < 20; i++) assertFalse(a.launch(0, SimCellModel.AIM_LIMIT_DEG + 1));
        assertEquals(0, a.made);
        // no random numbers were used, so both models now give the same results
        for (int i = 0; i < 50; i++) assertEquals(b.launch(40, 0), a.launch(40, 0));
    }

    @Test
    public void theChanceFallsWithRangeAroundTheShotTable() {
        double[][] table = DemoConstants.Shooter.SHOT_TABLE; // 24 to 48 in: center 54 in, scale 6 in
        assertEquals(SimCellModel.MAX_IN_PROBABILITY / 2, SimCellModel.inProbability(54, table), 1e-12);
        assertEquals(SimCellModel.MAX_IN_PROBABILITY / (1 + Math.exp(-5)), SimCellModel.inProbability(24, table),
                1e-12);
        double last = 1;
        for (int r = 0; r <= 120; r += 6) {
            double p = SimCellModel.inProbability(r, table);
            assertTrue(r + " in", p < last && p > 0);
            last = p;
        }
        assertTrue(SimCellModel.inProbability(100, table) < 0.01);
    }
}
