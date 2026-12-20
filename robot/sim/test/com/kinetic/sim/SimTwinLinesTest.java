// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.physics.DrivePlant;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * The simulator's Driver Station lines that twin the robot library's (plan item 6 S18): the Device Tester's Last line
 * ({@code KineticDeviceTester.lastMessage}: the device and what it does, then the dead-man stop) and the ready line of
 * "Kinetic Drive Tuning" ({@code KineticDriveTuning.showLine}). Synthetic data only; no server.
 */
public class SimTwinLinesTest {
    private static KineticSim tester() {
        KineticSim s = new KineticSim();
        s.simHubs = new KineticSim.SimHubs(s, 2);
        for (String m : new String[]{Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) s.motors.put(m, new double[3]);
        s.active = KineticCore.DEVICE_TESTER_OPMODE;
        s.state = "RUNNING";
        s.testerReset();
        step(s, 1); // a first hub snapshot
        return s;
    }

    /** {@code n} sim steps of the tester: queued commands, the tester, then the hub model (as step() orders them). */
    private static void step(KineticSim s, int n) {
        for (int i = 0; i < n; i++) {
            s.simTime += KineticSim.DT;
            Runnable r;
            while ((r = s.commands.poll()) != null) r.run();
            s.applyTesterCommands(s.t());
            s.simHubs.tick(s.simTime, 12.6);
        }
    }

    @Test
    public void theLastLineNamesTheDeviceAndThenTheDeadManStop() throws Exception {
        KineticSim s = tester();
        s.testerCommand(Hardware.INTAKE_MOTOR, "power", 1.5);
        // solo-c3: the power sent stays within the output cap (0.6, the Kinetic default), as the robot's tester
        assertEquals("the robot shows the clamped power", Hardware.INTAKE_MOTOR + ": power 0.600", s.testerLast);
        s.testerCommand(Hardware.FLYWHEEL, "velocity", 1000);
        assertEquals(Hardware.FLYWHEEL + ": velocity 1000 ticks/s", s.testerLast);
        s.testerCommand(Hardware.FLYWHEEL, "velocity", 0);
        step(s, 1);
        s.applyTesterCommands(s.t() + 1.2); // the tester's clock is the wall clock: no re-send for more than 1 s
        assertEquals("only a device that was moving is named", "Dead-man stop: [" + Hardware.INTAKE_MOTOR + "]",
                s.testerLast);
    }

    @Test
    public void theDriveTuningReadyLineMatchesTheRobot() {
        KineticSim.DriveRig rig = new KineticSim.DriveRig(new DrivePlant.Truth(), null, 1, null, null);
        assertEquals("Ready (INIT): start a test on Kinetic's Drive Tuning page (4 mecanum motors, localizer pinpoint,"
                + " IMU).", rig.telemetryLine(false));
        assertEquals("Ready (running): start a test on Kinetic's Drive Tuning page (4 mecanum motors, localizer"
                + " pinpoint, IMU).", rig.telemetryLine(true));
    }
}
