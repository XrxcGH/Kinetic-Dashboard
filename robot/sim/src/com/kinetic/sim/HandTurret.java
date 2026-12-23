// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;

/**
 * The mechanisms profile's turret, with a {@link Hand} for simDrag: a {@link SimpleMotorPlant} on a slip ring (no
 * stops, no gravity), position in radians of the turntable from facing forward.
 */
public final class HandTurret extends SimpleMotorPlant {
    final Hand hand = new Hand();

    HandTurret(SimMotor motor) {
        super(MechanismRig.TURRET_INERTIA, motor);
    }

    /** The turret's angle in degrees from facing forward (counting past one turn). */
    public double angleDeg() {
        return Math.toDegrees(position());
    }

    @Override
    protected double externalTorque(double position, double velocity) {
        return hand.torque(super.externalTorque(position, velocity), position, velocity);
    }
}
