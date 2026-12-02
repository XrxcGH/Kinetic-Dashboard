// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Not stubbed: the deprecated setMode(DigitalChannelController.Mode).
package com.qualcomm.robotcore.hardware;

public interface DigitalChannel extends HardwareDevice {
    enum Mode {
        INPUT, OUTPUT
    }

    Mode getMode();

    void setMode(Mode mode);

    boolean getState();

    void setState(boolean state);
}
