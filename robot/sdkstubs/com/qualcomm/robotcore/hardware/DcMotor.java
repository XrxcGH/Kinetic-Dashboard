// Compile-only stub of an FTC SDK type for robot/examples/check-examples (signatures from the public SDK API; every
// body throws). Not the SDK: never copy it into TeamCode. See robot/sdkstubs/README.md.
// Not stubbed: getMotorType, setMotorType, and getController (their types are not stubbed).
package com.qualcomm.robotcore.hardware;

public interface DcMotor extends DcMotorSimple {
    enum ZeroPowerBehavior {
        UNKNOWN, BRAKE, FLOAT
    }

    enum RunMode {
        RUN_WITHOUT_ENCODER, RUN_USING_ENCODER, RUN_TO_POSITION, STOP_AND_RESET_ENCODER,
        @Deprecated RUN_WITHOUT_ENCODERS,
        @Deprecated RUN_USING_ENCODERS,
        @Deprecated RESET_ENCODERS;

        public RunMode migrate() {
            throw new RuntimeException("Stub!");
        }

        public boolean isPIDMode() {
            throw new RuntimeException("Stub!");
        }
    }

    int getPortNumber();

    void setZeroPowerBehavior(ZeroPowerBehavior zeroPowerBehavior);

    ZeroPowerBehavior getZeroPowerBehavior();

    @Deprecated
    void setPowerFloat();

    boolean getPowerFloat();

    void setTargetPosition(int position);

    int getTargetPosition();

    boolean isBusy();

    int getCurrentPosition();

    void setMode(RunMode mode);

    RunMode getMode();
}
