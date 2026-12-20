// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes.pedro2;

/** Drivetrain constants with a builder chain shaped like Pedro Pathing 2.x's mecanum one (synthetic). */
public class MecanumConstants {
    public double xVelocity = 57.8, yVelocity = 52.3, maxPower = 1;

    public MecanumConstants xVelocity(double v) {
        xVelocity = v;
        return this;
    }

    public MecanumConstants yVelocity(double v) {
        yVelocity = v;
        return this;
    }

    public MecanumConstants maxPower(double p) {
        maxPower = p;
        return this;
    }
}
