package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.hardware.Gamepad;

// Fixture for tests/controlScan.test.mjs: a helper class (not an OpMode) with a Gamepad passed in.
public class DriverControls {
    private final Gamepad driver;

    public DriverControls(Gamepad driver) {
        this.driver = driver;
    }

    public boolean shootRequested() {
        return driver.yWasPressed();
    }
}
