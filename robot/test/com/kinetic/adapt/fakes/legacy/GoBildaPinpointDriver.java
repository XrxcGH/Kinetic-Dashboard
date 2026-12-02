package com.kinetic.adapt.fakes.legacy;

/** Fake of the older goBILDA Pinpoint driver: no-argument getters in millimeters and radians. */
public class GoBildaPinpointDriver {
    public int updates;

    public void update() {
        updates++;
    }

    public double getPosX() {
        return 254;
    }

    public double getPosY() {
        return 127;
    }

    public double getHeading() {
        return 0.25;
    }

    public double getVelX() {
        return 25.4;
    }

    public double getVelY() {
        return 0;
    }

    public double getHeadingVelocity() {
        return -0.5;
    }
}
