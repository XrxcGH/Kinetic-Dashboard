// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Not stubbed: getController (ServoController is not stubbed).
package com.qualcomm.robotcore.hardware;

public interface Servo extends HardwareDevice {
    double MIN_POSITION = 0.0;
    double MAX_POSITION = 1.0;

    enum Direction {
        FORWARD, REVERSE
    }

    int getPortNumber();

    void setDirection(Direction direction);

    Direction getDirection();

    void setPosition(double position);

    double getPosition();

    void scaleRange(double min, double max);
}
