// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

import java.util.function.Consumer;

/** Stand-in for Pedro Pathing 3's MecanumConfig (synthetic): motor names and directions, brake mode, threshold. */
public final class MecanumConfig {
    public final ConfigVar<String> frontLeftName = new ConfigVar<String>("fl");
    public final ConfigVar<String> frontRightName = new ConfigVar<String>("fr");
    public final ConfigVar<String> backLeftName = new ConfigVar<String>("bl");
    public final ConfigVar<String> backRightName = new ConfigVar<String>("br");
    public final ConfigVar<DcMotorSimple.Direction> frontLeftDirection = new ConfigVar<DcMotorSimple.Direction>(DcMotorSimple.Direction.REVERSE);
    public final ConfigVar<DcMotorSimple.Direction> frontRightDirection = new ConfigVar<DcMotorSimple.Direction>(DcMotorSimple.Direction.FORWARD);
    public final ConfigVar<DcMotorSimple.Direction> backLeftDirection = new ConfigVar<DcMotorSimple.Direction>(DcMotorSimple.Direction.REVERSE);
    public final ConfigVar<DcMotorSimple.Direction> backRightDirection = new ConfigVar<DcMotorSimple.Direction>(DcMotorSimple.Direction.FORWARD);
    public final ConfigVar<Boolean> manualBrakeMode = new ConfigVar<Boolean>(true);
    public final ConfigVar<Double> powerThreshold = new ConfigVar<Double>(0.01, new ConfigVar.Check<Double>() {
        @Override
        public String problem(Double v) {
            return v != null && v >= 0 && v <= 1 ? null : "powerThreshold must be from 0 to 1.";
        }
    });

    public MecanumConfig(Consumer<MecanumConfig> setup) {
        if (setup != null) setup.accept(this);
    }
}
