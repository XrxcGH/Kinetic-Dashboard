// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for the SDK's DcMotorSimple (synthetic): the direction enum the drive configs name. */
public interface DcMotorSimple {
    enum Direction { FORWARD, REVERSE }

    void setDirection(Direction direction);

    Direction getDirection();
}
