// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/**
 * Stand-in for Kinetic's {@code KineticAutoOpMode} (synthetic): the real one extends the SDK's OpMode, which the
 * simulator does not have. The fake Kinetic-follower team classes extend this.
 */
public abstract class KineticAutoOpMode {
    /** The pose source the team sets up (the real class builds its drivetrain from it). */
    protected abstract GoBildaPinpointDriver createPoseSource(HardwareMap hardwareMap);

    public final GoBildaPinpointDriver init(HardwareMap hardwareMap) {
        return createPoseSource(hardwareMap);
    }
}
