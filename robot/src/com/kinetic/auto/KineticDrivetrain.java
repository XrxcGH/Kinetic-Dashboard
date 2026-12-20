// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/**
 * What the auto runner needs from a drivetrain: where the robot is and a way to drive it field-relative. Coordinates
 * are the Auto Builder PROJECT frame (kinetic.project.json "frame": pedro or ftc), inches and radians,
 * counter-clockwise positive, measured at the tracking point (the robot block's trackingOffset).
 * Wrap a robot-relative drive with {@link KineticDrivetrains#robotRelative}, or four mecanum motors with
 * {@link KineticDrivetrains#mecanum}.
 */
public interface KineticDrivetrain {
    /** {x, y, headingRad} of the tracking point in the project frame (inches). Called once per update(). */
    double[] pose();

    /** Resets the localizer to this pose (project frame, inches, radians). */
    void setPose(double x, double y, double headingRad);

    /** Field-relative command in the project frame: in/s, in/s, rad/s (counter-clockwise positive). */
    void driveFieldRelative(double vxInPerS, double vyInPerS, double omegaRadPerS);
}
