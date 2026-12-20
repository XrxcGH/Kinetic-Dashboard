// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.kinetic;

import com.kinetic.sim.fakes.DistanceUnit;
import com.kinetic.sim.fakes.GoBildaPinpointDriver;
import com.kinetic.sim.fakes.HardwareMap;
import com.kinetic.sim.fakes.KineticAutoOpMode;

/**
 * A synthetic team autonomous on the Kinetic follower (against Kinetic's stand-in classes; no team's real code): its
 * pose source is a Pinpoint whose offsets and directions are set in code, where Drive Tuning writes them.
 */
public class SimAuto extends KineticAutoOpMode {
    @Override
    protected GoBildaPinpointDriver createPoseSource(HardwareMap hardwareMap) {
        GoBildaPinpointDriver pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        pinpoint.setOffsets(-2.0, 4.0, DistanceUnit.INCH);
        pinpoint.setEncoderDirections(GoBildaPinpointDriver.EncoderDirection.FORWARD,
                GoBildaPinpointDriver.EncoderDirection.REVERSED);
        pinpoint.setEncoderResolution(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
        return pinpoint;
    }
}
