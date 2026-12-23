// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.SimMotor;

/** The mechanisms profile's arm, with a {@link Hand} for simDrag. */
public final class HandArm extends ArmPlant {
    final Hand hand = new Hand();

    HandArm(SimMotor motor) {
        super(MechanismRig.ARM_MASS_KG, MechanismRig.ARM_COM_M, Math.toRadians(MechanismRig.ARM_REST_DEG),
                Math.toRadians(MechanismRig.ARM_TOP_DEG), Math.toRadians(MechanismRig.ARM_REST_DEG), motor);
    }

    @Override
    protected double externalTorque(double position, double velocity) {
        return hand.torque(super.externalTorque(position, velocity), position, velocity);
    }
}
