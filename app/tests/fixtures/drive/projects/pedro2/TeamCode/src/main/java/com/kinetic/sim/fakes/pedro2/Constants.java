// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

import com.kinetic.sim.fakes.HardwareMap;

/**
 * A synthetic Pedro Pathing 2.x team's constants (shaped like the 2.x quickstart's builder chains, against Kinetic's
 * stand-in classes; no team's real code). Drive Tuning builds the follower with createFollower.
 */
public class Constants {
    public static FollowerConstants followerConstants = new FollowerConstants()
            .mass(10.65)
            .forwardZeroPowerAcceleration(-41.28)
            .lateralZeroPowerAcceleration(-59.79)
            .translationalPIDFCoefficients(new PIDFCoefficients(0.12, 0, 0.01, 0.06))
            .headingPIDFCoefficients(new PIDFCoefficients(1.2, 0, 0, 0.06))
            .drivePIDFCoefficients(new FilteredPIDFCoefficients(0.06, 0, 0.00001, 0.6, 0.12))
            .centripetalScaling(0.0005)
            .predictiveBrakingCoefficients(new PredictiveBrakingCoefficients(0.1, 0.05, 0.002));

    public static MecanumConstants driveConstants = new MecanumConstants()
            .xVelocity(57.8)
            .yVelocity(52.3);

    public static Follower createFollower(HardwareMap hardwareMap) {
        return new Follower(followerConstants, driveConstants, hardwareMap);
    }
}
