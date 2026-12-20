// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.KineticPoseEstimator;

/**
 * The simulator's pose estimator (VISION plan item 7c S24): a {@link KineticPoseEstimator} named {@value #NAME}, in
 * SHADOW (its default), with odometry in the Pedro frame and vision in the FTC frame, fed once per sim loop the way team
 * code feeds it: first the odometry pose the sim publishes on "Field/Robot" (the drifted one while "Sim/odometryDrift"
 * is above 0), then, on a loop with a new vision frame, the pose the sim publishes on "Field/Limelight" (FTC frame,
 * exactly as published: the estimator converts it, the sim never does), then {@link KineticPoseEstimator#send()}. So
 * the estimator's own topics appear: "Field/Fused" (role fusedPose, meta.frame pedro), "Fused/decision" (role
 * visionDecision), "Fused/correction", "Fused/counts", "Fused/mode" ("shadow"), and "Fused/stdDevs" (vision x, y, and
 * heading, then odometry x, y, and heading, in inches and radians).
 *
 * <p>Times are the sim clock in nanoseconds. The sim's vision pose is the true pose of the loop it was made in plus
 * noise (not a PnP solve of an older image), so its capture time is that loop's time; subtracting the published
 * latency would compare it with an older odometry pose and add an error the sim never made. The estimator's field size
 * is the sim's field ({@link #fieldBounds}), so its FTC-to-Pedro conversion matches the one the sim published with.
 *
 * <p>SHADOW: nothing is ever applied to the sim robot or to its odometry; {@link #applied()} stays false. The estimator
 * draws no random numbers, so every other topic keeps its values. Not thread-safe: the sim thread only.
 */
final class SimFusion {
    /** The estimator's name: its topics are "Field/Fused" and "Fused/...". */
    static final String NAME = "Fused";
    /** How far outside the field a vision pose may land before it is OUT_OF_FIELD, inches. */
    static final double FIELD_MARGIN_IN = 6;

    final KineticPoseEstimator estimator;
    private final double[] vision = new double[3];
    private boolean visionFresh;
    private int visionTags;
    private double visionRangeIn, visionArea;
    private boolean applied;

    /** An estimator for a square field {@code fieldIn} inches on a side (the sim's {@link KineticSim#FIELD}). */
    SimFusion(double fieldIn) {
        estimator = new KineticPoseEstimator(NAME).frame("pedro").visionFrame("ftc");
        fieldBounds(estimator, fieldIn);
    }

    /** Field bounds of a square field: they also set the field size the estimator converts frames with. */
    static void fieldBounds(KineticPoseEstimator est, double fieldIn) {
        est.fieldBounds(fieldIn / 2, fieldIn / 2, FIELD_MARGIN_IN);
    }

    /**
     * The vision pose published on "Field/Limelight" this loop (FTC frame: x, y in inches, heading in radians), seen
     * with {@code tags} tags {@code rangeIn} inches away and target area {@code areaPct}. Call it only on a loop that
     * published a pose (not on a dropped frame); {@link #step} uses it once.
     */
    void vision(double ftcX, double ftcY, double ftcHeadingRad, int tags, double rangeIn, double areaPct) {
        vision[0] = ftcX;
        vision[1] = ftcY;
        vision[2] = ftcHeadingRad;
        visionTags = tags;
        visionRangeIn = rangeIn;
        visionArea = areaPct;
        visionFresh = true;
    }

    /**
     * One sim loop at {@code simTimeSec}: the published odometry pose (Pedro frame), the vision pose staged by
     * {@link #vision} on this loop if any, then the estimator's topics (its decision for the frame is on
     * "Fused/decision").
     */
    void step(double simTimeSec, double odoX, double odoY, double odoHeadingRad) {
        long ns = Math.round(simTimeSec * 1e9);
        estimator.addOdometry(odoX, odoY, odoHeadingRad, ns);
        if (visionFresh) {
            visionFresh = false;
            estimator.addVision(vision[0], vision[1], vision[2], ns, visionTags, visionRangeIn, visionArea);
        }
        // SHADOW: a correction is never applied (a team would call its localizer's setPose here in APPLY)
        if (estimator.correctedThisLoop()) applied = true;
        estimator.send();
    }

    /** True if the estimator ever asked for a correction to be applied (never in SHADOW). */
    boolean applied() {
        return applied;
    }
}
