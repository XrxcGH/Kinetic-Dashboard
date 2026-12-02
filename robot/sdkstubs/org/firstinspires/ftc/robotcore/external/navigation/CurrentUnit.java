// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
package org.firstinspires.ftc.robotcore.external.navigation;

public enum CurrentUnit {
    AMPS, MILLIAMPS;

    public double toAmps(double current) {
        throw new RuntimeException("Stub!");
    }

    public double toMilliAmps(double current) {
        throw new RuntimeException("Stub!");
    }

    public double convert(double current, CurrentUnit unit) {
        throw new RuntimeException("Stub!");
    }
}
