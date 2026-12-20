// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for the SDK's DcMotorEx (synthetic): remembers its direction and nothing else. */
public class DcMotorEx implements DcMotorSimple {
    private Direction direction = Direction.FORWARD;

    public DcMotorEx() {
    }

    @Override
    public void setDirection(Direction direction) {
        this.direction = direction;
    }

    @Override
    public Direction getDirection() {
        return direction;
    }
}
