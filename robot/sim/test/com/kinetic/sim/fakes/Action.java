// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for Road Runner 1.0's Action (synthetic): run once per loop until it returns false. */
public interface Action {
    boolean run(TelemetryPacket p);
}
