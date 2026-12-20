// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

import java.util.function.Consumer;

/**
 * Stand-in for Pedro Pathing 3's ForesightConfig (synthetic): the tuned fields as ConfigVars, built with a lambda
 * that sets them ({@code new ForesightConfig(c -> c.maxAchievableForwardVelocity.set(60.0))}).
 */
public final class ForesightConfig {
    public final ConfigVar<Double> maxAchievableForwardVelocity = new ConfigVar<Double>(50.0, ConfigVar.<Double>positive("maxAchievableForwardVelocity"));
    public final ConfigVar<Double> maxAchievableStrafeVelocity = new ConfigVar<Double>(40.0, ConfigVar.<Double>positive("maxAchievableStrafeVelocity"));
    public final ConfigVar<Double> naturalForwardDeceleration = new ConfigVar<Double>(30.0, ConfigVar.<Double>positive("naturalForwardDeceleration"));
    public final ConfigVar<Double> naturalStrafeDeceleration = new ConfigVar<Double>(40.0, ConfigVar.<Double>positive("naturalStrafeDeceleration"));
    public final ConfigVar<Vector2D> headingBrakeCoefficients = new ConfigVar<Vector2D>(Vector2D.cartesian(0, 0));
    public final ConfigVar<Controller> headingFeedback = new ConfigVar<Controller>(Controller.proportional(1));
    public final ConfigVar<Matrix> linearBrakeCoefficients = new ConfigVar<Matrix>(Matrix.diag(0, 0));
    public final ConfigVar<Matrix> quadraticBrakeCoefficients = new ConfigVar<Matrix>(Matrix.diag(0, 0));
    public final ConfigVar<Controller> forwardTranslational = new ConfigVar<Controller>(
            Controller.piecewise(Controller.proportional(0.1), Controller.proportional(0.1)));
    public final ConfigVar<Controller> strafeTranslational = new ConfigVar<Controller>(
            Controller.piecewise(Controller.proportional(0.1), Controller.proportional(0.1)));
    public final ConfigVar<Controller> coast = new ConfigVar<Controller>(Controller.proportionalFeedforward(0.01));
    public final ConfigVar<Controller> brake = new ConfigVar<Controller>(Controller.proportionalFeedforward(0.01));
    public final ConfigVar<Double> maxPathSpeed = new ConfigVar<Double>(60.0, ConfigVar.<Double>positive("maxPathSpeed"));
    public final ConfigVar<Boolean> brakeAtEnd = new ConfigVar<Boolean>(true);

    public ForesightConfig(Consumer<ForesightConfig> setup) {
        if (setup != null) setup.accept(this);
    }
}
