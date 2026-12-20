// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro3;

import com.kinetic.sim.fakes.Controller;
import com.kinetic.sim.fakes.DcMotorSimple;
import com.kinetic.sim.fakes.Follower;
import com.kinetic.sim.fakes.ForesightConfig;
import com.kinetic.sim.fakes.GoBildaPinpointDriver;
import com.kinetic.sim.fakes.HardwareMap;
import com.kinetic.sim.fakes.Matrix;
import com.kinetic.sim.fakes.MecanumConfig;
import com.kinetic.sim.fakes.PinpointConfig;
import com.kinetic.sim.fakes.Vector2D;

/**
 * A synthetic Pedro Pathing 3 team's constants (shaped like the quickstart, against Kinetic's stand-in classes; no
 * team's real code). Drive Tuning finds each config by its type and builds the follower with createFollower.
 */
public class Constants {
    public static ForesightConfig foresight = new ForesightConfig(c -> {
        c.maxAchievableForwardVelocity.set(55.0);
        c.maxAchievableStrafeVelocity.set(42.0);
        c.naturalForwardDeceleration.set(35.0);
        c.naturalStrafeDeceleration.set(45.0);
        c.headingBrakeCoefficients.set(Vector2D.cartesian(0.1, 0.01));
        c.headingFeedback.set(Controller.proportional(1.2));
        c.linearBrakeCoefficients.set(Matrix.diag(0.1, 0.1));
        c.quadraticBrakeCoefficients.set(Matrix.diag(0.008, 0.01));
        Controller forwardNear = Controller.proportional(0.3);
        c.forwardTranslational.set(Controller.piecewise(forwardNear, Controller.proportional(0.1)).at(2.5));
        c.strafeTranslational.set(Controller.piecewise(Controller.proportional(0.3), Controller.proportional(0.1)).at(2.5));
        c.coast.set(Controller.proportionalFeedforward(0.02));
        c.brake.set(Controller.proportionalFeedforward(0.03));
    });

    public static MecanumConfig drivetrain = new MecanumConfig(c -> {
        c.frontLeftName.set("fl");
        c.frontRightName.set("fr");
        c.backLeftName.set("bl");
        c.backRightName.set("br");
        c.frontLeftDirection.set(DcMotorSimple.Direction.REVERSE);
        c.backLeftDirection.set(DcMotorSimple.Direction.REVERSE);
        c.frontRightDirection.set(DcMotorSimple.Direction.FORWARD);
        c.backRightDirection.set(DcMotorSimple.Direction.FORWARD);
        c.manualBrakeMode.set(true);
    });

    public static PinpointConfig localizer = new PinpointConfig(c -> {
        c.hardwareMapName.set("pinpoint");
        c.podType.set(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
        c.xPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
        c.yPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
        c.xPodOffset.set(4.0);
        c.yPodOffset.set(-2.0);
    });

    public static Follower createFollower(HardwareMap hardwareMap) {
        return new Follower(hardwareMap, foresight, drivetrain, localizer);
    }
}
