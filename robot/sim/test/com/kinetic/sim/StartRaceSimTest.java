// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;

/** Commands that reach the simulator within one step: START runs only the OpMode it names. */
public class StartRaceSimTest {
    private KineticSim s;
    private KineticSim.SimOpModeControl ops;

    @Before
    public void setUp() {
        s = new KineticSim();
        ops = s.new SimOpModeControl();
        ops.init(KineticSim.TELEOP);
        run();
    }

    private void run() {
        Runnable r;
        while ((r = s.commands.poll()) != null) r.run();
    }

    @Test
    public void anotherInitBeforeStart() {
        ops.init(KineticSim.ROUTE_AUTO);
        ops.start(KineticSim.TELEOP);
        run();
        assertEquals(KineticSim.ROUTE_AUTO, s.active);
        assertEquals("INIT", s.state);
    }

    @Test
    public void initAndStartTogether() {
        ops.init(KineticSim.ROUTE_AUTO);
        ops.start(KineticSim.ROUTE_AUTO);
        run();
        assertEquals(KineticSim.ROUTE_AUTO, s.active);
        assertEquals("RUNNING", s.state);
    }

    @Test
    public void stopBeforeStart() {
        ops.stop();
        ops.start(KineticSim.TELEOP);
        run();
        assertEquals("STOPPED", s.state);
    }
}