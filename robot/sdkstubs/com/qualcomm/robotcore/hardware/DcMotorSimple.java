// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
package com.qualcomm.robotcore.hardware;

public interface DcMotorSimple extends HardwareDevice {
    enum Direction {
        FORWARD, REVERSE;

        public Direction inverted() {
            throw new RuntimeException("Stub!");
        }
    }

    void setDirection(Direction direction);

    Direction getDirection();

    void setPower(double power);

    double getPower();
}
