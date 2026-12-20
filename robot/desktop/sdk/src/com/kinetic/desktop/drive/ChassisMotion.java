package com.kinetic.desktop.drive;

/**
 * A sensor that rides on the chassis and senses its true motion (odometry chips, dead-wheel pods, gyros).
 * {@link SimDrivetrain} calls it once per physics substep with the robot center's true motion over that substep.
 */
public interface ChassisMotion {
    /**
     * The chassis moved: {@code dxIn} forward and {@code dyIn} left (inches, in the robot's frame at the middle of the
     * substep) and turned {@code dThetaRad} counterclockwise, during the {@code dtS} seconds that end at {@code timeS}.
     */
    void sense(double timeS, double dtS, double dxIn, double dyIn, double dThetaRad);
}
