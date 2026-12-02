// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Not stubbed: bVal, Pif, the float overloads, and getUnnormalized.
package org.firstinspires.ftc.robotcore.external.navigation;

public enum AngleUnit {
    DEGREES, RADIANS;

    public double fromDegrees(double degrees) {
        throw new RuntimeException("Stub!");
    }

    public double fromRadians(double radians) {
        throw new RuntimeException("Stub!");
    }

    public double fromUnit(AngleUnit them, double theirs) {
        throw new RuntimeException("Stub!");
    }

    public double toDegrees(double angle) {
        throw new RuntimeException("Stub!");
    }

    public double toRadians(double angle) {
        throw new RuntimeException("Stub!");
    }

    public double normalize(double angle) {
        throw new RuntimeException("Stub!");
    }

    public static double normalizeDegrees(double degrees) {
        throw new RuntimeException("Stub!");
    }

    public static double normalizeRadians(double radians) {
        throw new RuntimeException("Stub!");
    }
}
