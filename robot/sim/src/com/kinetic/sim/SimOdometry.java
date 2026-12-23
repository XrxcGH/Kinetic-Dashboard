// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticOdometry;
import com.kinetic.KineticTopic;
import com.kinetic.sim.physics.OdometryErrorModel;

import static com.kinetic.sim.SimMath.wrap;

/**
 * The demo robot's odometry: the true pose, or what --odometry-error and "Sim/odometryDrift" make of it, published as
 * "Field/Robot" with "Robot/Velocity", and the pose estimator that reads it. The two error sources draw from their own
 * generators, so every other value of a seeded run stays the same.
 */
final class SimOdometry {
    static final String DRIFT = "Sim/odometryDrift";
    /** How fast the drift direction wanders (1 sigma per loop, radians). */
    static final double DRIFT_TURN_SIGMA_RAD = 0.05;

    private final KineticSim sim;
    /** "Field/Robot" (the pose) and "Robot/Velocity" (field-relative chassis speeds). */
    private KineticOdometry handle;
    private KineticTopic headingTopic;
    /** --odometry-error: the modeled odometry that "Field/Robot" publishes, or null (off, the default). */
    OdometryErrorModel error;
    /** The odometry drift so far (Pedro frame, inches) and its direction (radians). */
    double driftX, driftY, driftDir;
    /** The pose estimator in SHADOW ({@link SimFusion}): null until {@link #setUpFusion} (run() calls it). */
    SimFusion fusion;
    /** Pose at the previous tick, for the measured velocity. */
    private double prevPoseX = Double.NaN, prevPoseY, prevHeading;

    SimOdometry(KineticSim sim) {
        this.sim = sim;
    }

    void setUpTopics() {
        // "Robot/HeadingDeg" (role heading) from the odometry builder, matching Field/Robot; the older name,
        // Drive/HeadingDeg, is still published (the true heading) for saved layouts, with no role
        handle = Kinetic.odometry("Robot").publishHeading(true);
        headingTopic = Kinetic.topic("Drive/HeadingDeg").group("Robot").units("deg");
    }

    /** Turns the odometry error model on with this preset (from the seed --seed gave it), or off. */
    void useError(OdometryErrorModel.Preset preset) {
        error = preset == null || preset.isOff() ? null : new OdometryErrorModel(preset, sim.odometryErrorSeed);
    }

    /**
     * Creates the pose estimator (every profile): from the next loop it is fed the published odometry and vision poses
     * and publishes "Field/Fused" and "Fused/...". It draws no random numbers and applies nothing (SHADOW).
     */
    void setUpFusion() {
        fusion = new SimFusion(KineticSim.FIELD);
    }

    /**
     * Publishes this loop's pose. {@code tagCount} is the AprilTags the pose is checked against now (0: odometry only).
     */
    void step(int tagCount) {
        headingTopic.put(Math.toDegrees(sim.heading));
        double odoX = sim.poseX, odoY = sim.poseY, odoH = sim.heading;
        if (error != null) {
            error.step(sim.poseX, sim.poseY, sim.heading, KineticSim.DT);
            odoX = error.x();
            odoY = error.y();
            odoH = error.heading();
        }
        if (sim.vision.simCamera != null) {
            stepDrift(drift());
            if (driftX != 0 || driftY != 0) {
                odoX += driftX;
                odoY += driftY;
            }
            Kinetic.pose("Truth", sim.poseX, sim.poseY, sim.heading, "pedro"); // the true pose (sim only, no role)
        }
        handle.pose(odoX, odoY, odoH).tagsInView(tagCount);
        if (!Double.isNaN(prevPoseX)) {
            handle.velocity((sim.poseX - prevPoseX) / KineticSim.DT, (sim.poseY - prevPoseY) / KineticSim.DT,
                    wrap(sim.heading - prevHeading) / KineticSim.DT);
        }
        handle.send();
        if (fusion != null) fusion.step(sim.simTime, odoX, odoY, odoH); // after the odometry and vision updates
        prevPoseX = sim.poseX;
        prevPoseY = sim.poseY;
        prevHeading = sim.heading;
    }

    /** "Sim/odometryDrift": how fast the published odometry drifts away from the true pose (0 = none). */
    static double drift() {
        return Kinetic.topic(DRIFT).description("Makes the demo robot's odometry (Field/Robot) drift away from"
                + " its true pose (Field/Truth) by about this much per minute, so a pose estimator has something to"
                + " correct. 0 turns it off and clears the drift.").units("in/min").min(0).max(60).step(0.5).number(0);
    }

    /**
     * One loop of odometry drift at {@code inPerMin}: the drift grows along a slowly wandering direction; 0 (or less)
     * clears it. Always draws 1 value from {@link KineticSim#simCameraRnd}, whatever the setting.
     */
    void stepDrift(double inPerMin) {
        double turn = sim.simCameraRnd.nextGaussian();
        if (!(inPerMin > 0)) {
            driftX = 0;
            driftY = 0;
            return;
        }
        driftDir = wrap(driftDir + turn * DRIFT_TURN_SIGMA_RAD);
        double stepIn = inPerMin / 60 * KineticSim.DT;
        driftX += stepIn * Math.cos(driftDir);
        driftY += stepIn * Math.sin(driftDir);
    }
}
