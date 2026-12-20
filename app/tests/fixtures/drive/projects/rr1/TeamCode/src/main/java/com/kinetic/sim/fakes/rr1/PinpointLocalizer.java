// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.rr1;

import com.kinetic.sim.fakes.DistanceUnit;
import com.kinetic.sim.fakes.GoBildaPinpointDriver;
import com.kinetic.sim.fakes.HardwareMap;
import com.kinetic.sim.fakes.Pose2d;

/**
 * A synthetic Road Runner 1.0 Pinpoint localizer (shaped like the quickstart's, against Kinetic's stand-in classes; no
 * team's real code): pod offsets in ticks in its own Params.
 */
public final class PinpointLocalizer {
    public static class Params {
        public double parYTicks = 0.0; // y position of the parallel encoder (in tick units)
        public double perpXTicks = 0.0; // x position of the perpendicular encoder (in tick units)
    }

    public static Params PARAMS = new Params();

    public final GoBildaPinpointDriver driver;
    public final double inPerTick;
    public Pose2d pose;

    public PinpointLocalizer(HardwareMap hardwareMap, double inPerTick, Pose2d initialPose) {
        driver = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        this.inPerTick = inPerTick;
        double mmPerTick = inPerTick * 25.4;
        driver.setOffsets(mmPerTick * PARAMS.parYTicks, mmPerTick * PARAMS.perpXTicks, DistanceUnit.MM);
        driver.setEncoderDirections(GoBildaPinpointDriver.EncoderDirection.FORWARD,
                GoBildaPinpointDriver.EncoderDirection.FORWARD);
        pose = initialPose;
    }
}
