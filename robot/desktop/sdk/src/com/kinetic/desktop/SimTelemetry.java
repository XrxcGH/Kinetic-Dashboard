package com.kinetic.desktop;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

import org.firstinspires.ftc.robotcore.internal.opmode.TelemetryImpl;

/**
 * An OpMode's telemetry on the desktop: FIRST's own {@link TelemetryImpl} (its lines, its log, and its transmission
 * interval, which runs on the simulator's clock through the desktop {@code ElapsedTime}), plus the lockstep hook a
 * LinearOpMode needs: each {@code telemetry.update()} its code calls is exactly one
 * {@link SimTime.Yield#TELEMETRY_UPDATE} yield point, reported after the update ran. Iterative OpModes already yield once
 * per {@code loop()}, and the SDK's own update after each of their calls is not a yield, so their loop period does not
 * change.
 * <p>
 * When a library has wrapped the OpMode's telemetry (Kinetic's {@code KineticTelemetry} holds its lock while it calls
 * this {@code update()}, and FIRST's event loop thread takes that lock every cycle), parking here would deadlock the
 * lockstep host. So a wrapped update defers its yield: the OpMode thread takes it at its next yield point, just before
 * that one, or when {@code runOpMode()} returns (see {@link SimTime#deferTelemetryYield}).
 */
public class SimTelemetry extends TelemetryImpl {
    private final OpMode opMode;
    private final boolean linear;

    public SimTelemetry(OpMode opMode) {
        super(opMode);
        this.opMode = opMode;
        this.linear = opMode instanceof LinearOpMode;
    }

    @Override
    public boolean update() {
        boolean sent = super.update();
        if (linear) {
            if (opMode.telemetry == this) SimTime.yieldQuietly(SimTime.Yield.TELEMETRY_UPDATE);
            else SimTime.deferTelemetryYield();
        }
        return sent;
    }
}
