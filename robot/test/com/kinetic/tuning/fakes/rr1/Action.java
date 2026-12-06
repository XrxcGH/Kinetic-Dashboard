package com.kinetic.tuning.fakes.rr1;

/** Road Runner 1.0's Action shape (synthetic): run once per loop until it returns false. */
public interface Action {
    boolean run(TelemetryPacket p);
}
