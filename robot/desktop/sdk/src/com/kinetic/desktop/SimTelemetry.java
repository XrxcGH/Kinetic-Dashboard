package com.kinetic.desktop;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

import org.firstinspires.ftc.robotcore.internal.opmode.TelemetryImpl;

/**
 * An OpMode's telemetry on the desktop: FIRST's own {@link TelemetryImpl} (its lines, its log, and its transmission
 * interval, which runs on the simulator's clock through the desktop {@code ElapsedTime}), plus the lockstep hook a
 * LinearOpMode needs: each {@code telemetry.update()} its code calls is a {@link SimTime.Yield#TELEMETRY_UPDATE} yield
 * point, reported after the update ran. Iterative OpModes already yield once per {@code loop()}, and the SDK's own update
 * after each of their calls is not a yield, so their loop period does not change.
 */
public class SimTelemetry extends TelemetryImpl {
    private final boolean linear;

    public SimTelemetry(OpMode opMode) {
        super(opMode);
        this.linear = opMode instanceof LinearOpMode;
    }

    @Override
    public boolean update() {
        boolean sent = super.update();
        if (linear) SimTime.yieldQuietly(SimTime.Yield.TELEMETRY_UPDATE);
        return sent;
    }
}
