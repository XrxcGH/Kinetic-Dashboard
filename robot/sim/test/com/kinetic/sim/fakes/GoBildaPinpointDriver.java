// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for the goBILDA Pinpoint driver (synthetic): the enums the configs name and the setters a team's pose
 * source calls (offsets, encoder directions, pod type).
 */
public class GoBildaPinpointDriver {
    public enum EncoderDirection { FORWARD, REVERSED }

    public enum GoBildaOdometryPods { goBILDA_SWINGARM_POD, goBILDA_4_BAR_POD }

    public double xOffsetIn, yOffsetIn;
    public EncoderDirection xDirection = EncoderDirection.FORWARD, yDirection = EncoderDirection.FORWARD;
    public GoBildaOdometryPods pods;

    public GoBildaPinpointDriver() {
    }

    public void setOffsets(double xOffset, double yOffset, DistanceUnit unit) {
        xOffsetIn = unit.toInches(xOffset);
        yOffsetIn = unit.toInches(yOffset);
    }

    public void setEncoderDirections(EncoderDirection x, EncoderDirection y) {
        xDirection = x;
        yDirection = y;
    }

    public void setEncoderResolution(GoBildaOdometryPods pods) {
        this.pods = pods;
    }
}
