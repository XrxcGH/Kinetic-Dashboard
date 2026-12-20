// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

import java.util.OptionalDouble;
import java.util.function.Consumer;

/** Stand-in for Pedro Pathing 3's PinpointConfig (synthetic): pod type or ticks per unit, directions, offsets. */
public final class PinpointConfig {
    public final ConfigVar<String> hardwareMapName = new ConfigVar<String>("pinpoint");
    public final ConfigVar<GoBildaPinpointDriver.GoBildaOdometryPods> podType =
            new ConfigVar<GoBildaPinpointDriver.GoBildaOdometryPods>(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
    public final ConfigVar<OptionalDouble> ticksPerUnit = new ConfigVar<OptionalDouble>(OptionalDouble.empty());
    public final ConfigVar<GoBildaPinpointDriver.EncoderDirection> xPodDirection =
            new ConfigVar<GoBildaPinpointDriver.EncoderDirection>(GoBildaPinpointDriver.EncoderDirection.FORWARD);
    public final ConfigVar<GoBildaPinpointDriver.EncoderDirection> yPodDirection =
            new ConfigVar<GoBildaPinpointDriver.EncoderDirection>(GoBildaPinpointDriver.EncoderDirection.FORWARD);
    public final ConfigVar<Double> xPodOffset = new ConfigVar<Double>(0.0);
    public final ConfigVar<Double> yPodOffset = new ConfigVar<Double>(0.0);

    public PinpointConfig(Consumer<PinpointConfig> setup) {
        if (setup != null) setup.accept(this);
    }
}
