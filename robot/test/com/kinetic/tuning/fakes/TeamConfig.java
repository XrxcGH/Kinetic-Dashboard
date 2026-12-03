package com.kinetic.tuning.fakes;

/** A team configuration object whose members are ConfigVar-like holders (synthetic). */
public final class TeamConfig {
    public final ConfigVar<Double> maxSpeed = new ConfigVar<Double>(10.0);
    public final ConfigVar<Direction> frontLeftDirection = new ConfigVar<Direction>(Direction.FORWARD);
    public final ConfigVar<Controller> heading = new ConfigVar<Controller>(Controller.proportional(1));
}
