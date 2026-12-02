// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
package com.qualcomm.robotcore.hardware;

public interface PwmControl {
    class PwmRange {
        public static final double usFrameDefault = 20000.0;
        public static final double usPulseUpperDefault = 2400.0;
        public static final double usPulseLowerDefault = 600.0;
        /** Stub: null here; in the SDK it is the 600 to 2400 microsecond range. */
        public static final PwmRange defaultRange = null;

        public final double usPulseLower;
        public final double usPulseUpper;
        public final double usFrame;

        public PwmRange(double usPulseLower, double usPulseUpper) {
            throw new RuntimeException("Stub!");
        }

        public PwmRange(double usPulseLower, double usPulseUpper, double usFrame) {
            throw new RuntimeException("Stub!");
        }
    }

    void setPwmRange(PwmRange range);

    PwmRange getPwmRange();

    void setPwmEnable();

    void setPwmDisable();

    boolean isPwmEnabled();

    void setPulseWidth(double usPulse);

    double getPulseWidth();
}
