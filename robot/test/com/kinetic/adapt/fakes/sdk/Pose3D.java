package com.kinetic.adapt.fakes.sdk;

/** Fake of the FTC SDK {@code Pose3D}: getPosition(), getOrientation(). */
public class Pose3D {
    private final Position position;
    private final YawPitchRollAngles orientation;

    public Pose3D(Position position, YawPitchRollAngles orientation) {
        this.position = position;
        this.orientation = orientation;
    }

    public Position getPosition() {
        return position;
    }

    public YawPitchRollAngles getOrientation() {
        return orientation;
    }
}
