package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code LLResultTypes} with the nested {@code FiducialResult}. */
public class LLResultTypes {
    public static class FiducialResult {
        private final int id;
        private final Pose3D targetPoseRobotSpace;
        private final double txDeg;

        public FiducialResult(int id, Pose3D targetPoseRobotSpace, double txDeg) {
            this.id = id;
            this.targetPoseRobotSpace = targetPoseRobotSpace;
            this.txDeg = txDeg;
        }

        public int getFiducialId() {
            return id;
        }

        public String getFamily() {
            return "36h11";
        }

        public Pose3D getTargetPoseRobotSpace() {
            return targetPoseRobotSpace;
        }

        public double getTargetXDegrees() {
            return txDeg;
        }
    }
}
