package com.kinetic.adapt.fakes.sdk;

import java.util.ArrayList;
import java.util.List;

/**
 * Fake of the FTC SDK {@code LLResult} (the getters the adapter reads). {@code getStddevMt1()} and
 * {@code getStddevMt2()} return 6 values (x, y, z in meters, then roll, pitch, yaw in degrees), as in SDK 12.
 */
public class LLResult {
    public boolean valid = true;
    public double tx = 4, ty = -2, ta = 1.5, capture = 20, targeting = 5;
    public long staleness = 3, stamp = 1000;
    public List<LLResultTypes.FiducialResult> fiducials = new ArrayList<LLResultTypes.FiducialResult>();
    public Pose3D botpose, botposeMt2;
    public int botposeTagCount;
    public double[] stddevMt1 = new double[6], stddevMt2 = new double[6];
    public int pipelineIndex;

    public boolean isValid() {
        return valid;
    }

    public double getTx() {
        return tx;
    }

    public double getTy() {
        return ty;
    }

    public double getTa() {
        return ta;
    }

    public List<LLResultTypes.FiducialResult> getFiducialResults() {
        return fiducials;
    }

    public double getCaptureLatency() {
        return capture;
    }

    public double getTargetingLatency() {
        return targeting;
    }

    public long getStaleness() {
        return staleness;
    }

    public long getControlHubTimeStamp() {
        return stamp;
    }

    public int getBotposeTagCount() {
        return botposeTagCount;
    }

    public Pose3D getBotpose() {
        return botpose;
    }

    public Pose3D getBotpose_MT2() {
        return botposeMt2;
    }

    public double[] getStddevMt1() {
        return stddevMt1;
    }

    public double[] getStddevMt2() {
        return stddevMt2;
    }

    public int getPipelineIndex() {
        return pipelineIndex;
    }
}
