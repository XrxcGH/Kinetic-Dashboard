package com.kinetic;

import com.kinetic.auto.KineticCommands;

import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import static com.kinetic.KineticTestSupport.store;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Competition mode for the KineticMechanismControl options continuous, velocityRamp, bangBang, and atSpeedBand: the
 * control math gives the same powers and AtTarget as outside competition mode, nothing is published, and the loop
 * allocates nothing.
 */
public class KineticMechanismControlCompetitionTest {
    private static final int LOOPS = 60;

    @Before
    public void setUp() {
        KineticTestSupport.reset();
    }

    @After
    public void tearDown() {
        Kinetic.competitionMode(false);
        KineticCommands.setClock(null);
        KineticTestSupport.reset();
    }

    private static KineticMechanismControl turret(String name) {
        KineticMechanismControl c = new KineticMechanismControl(name, KineticMechanismControl.Type.TURRET).units("deg")
                .tolerance(1).continuous(360).profile(180, 360);
        c.gains().set(0.05, 0.01, 0.001, 0.1, 0.01, 0.001, 0);
        return c;
    }

    private static KineticMechanismControl flywheel(String name) {
        KineticMechanismControl c = new KineticMechanismControl(name, KineticMechanismControl.Type.FLYWHEEL)
                .velocityRamp(4000).bangBang(true, 0.9).atSpeedBand(0.05, 0.10, 20);
        c.gains().set(0.001, 0, 0, 0.12, 0.0042, 0.0002, 0);
        return c;
    }

    /** Runs both controllers through a scripted loop; powers and AtTarget go into out (2 per loop each). */
    private static void run(KineticMechanismControl turret, KineticMechanismControl fly, double[] out) {
        turret.goTo(10);
        fly.velocity(1500);
        double angle = 350, speed = 0;
        for (int i = 0; i < LOOPS; i++) {
            if (i == LOOPS / 2) {
                turret.goTo(340);
                fly.velocity(1000);
            }
            double tp = turret.update(angle, 0, 12, 0.02);
            double fp = fly.update(i * 30, speed, 12, 0.02);
            angle += tp * 5;
            speed += fp * 400 - speed * 0.05;
            out[4 * i] = tp;
            out[4 * i + 1] = turret.atTarget() ? 1 : 0;
            out[4 * i + 2] = fp;
            out[4 * i + 3] = fly.atTarget() ? 1 : 0;
        }
    }

    @Test
    public void optionsComputeTheSameAndPublishNothing() {
        double[] open = new double[4 * LOOPS];
        run(turret("CompTurretRef"), flywheel("CompFlyRef"), open);
        Kinetic.competitionMode(true);
        double[] comp = new double[4 * LOOPS];
        run(turret("CompTurret"), flywheel("CompFly"), comp);
        for (int i = 0; i < open.length; i++) assertEquals("value " + i, open[i], comp[i], 0);
        boolean moved = false;
        for (int i = 0; i < LOOPS; i++) moved |= comp[4 * i] != 0 && comp[4 * i + 2] != 0;
        assertTrue("both controllers drive in competition mode", moved);
        assertNull("nothing published", store().get("CompTurret/Setpoint"));
        assertNull(store().get("CompTurret/Goal"));
        assertNull(store().get("CompFly/Output"));
        assertNull(store().get("CompFly/AtTarget"));
    }

    @Test
    public void optionsAllocateNothingPerLoop() {
        final com.sun.management.ThreadMXBean bean = KineticMechanismControlTest.allocationBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", bean != null);
        final KineticMechanismControl t = turret("AllocTurret");
        final KineticMechanismControl f = flywheel("AllocFly");
        final int[] n = {0};
        Kinetic.competitionMode(true);
        long used = KineticMechanismControlTest.allocated(bean, new Runnable() {
            @Override
            public void run() {
                int i = n[0]++;
                if (i % 200 == 0) {
                    boolean a = (i / 200) % 2 == 0;
                    t.goTo(a ? 10 : 200);
                    f.velocity(a ? 1500 : 900);
                }
                t.update(350 + (i % 400) * 0.1, 30, 12.4, 0.02);
                f.update(i * 25.0, 900 + (i % 700), 12.4 - (i % 5) * 0.01, 0.02);
            }
        }, 100000);
        assertTrue("100 000 loops of both controllers allocated " + used + " bytes", used < 1024);
    }
}
