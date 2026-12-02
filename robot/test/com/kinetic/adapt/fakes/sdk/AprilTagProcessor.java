package com.kinetic.adapt.fakes.sdk;

import java.util.ArrayList;
import java.util.List;

/** Fake of SDK 12 {@code AprilTagProcessor}: getDetections() copies; getFreshDetections() is counted. */
public class AprilTagProcessor {
    public final List<AprilTagDetection> detections = new ArrayList<AprilTagDetection>();
    public int freshCalls;

    public ArrayList<AprilTagDetection> getDetections() {
        return new ArrayList<AprilTagDetection>(detections);
    }

    public ArrayList<AprilTagDetection> getFreshDetections() {
        freshCalls++;
        return null;
    }
}
