package org.firstinspires.ftc.teamcode;

// Synthetic test fixture: team code that sets up pose sources with calls and constructor assignments.
public class PoseSources {
    private final GoBildaPinpointDriver odo;
    private final SparkFunOTOS otos;
    public GoBildaPinpointDriver.EncoderDirection initialParDirection;
    public double scale;

    public PoseSources(HardwareMap hardwareMap) {
        odo = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        otos = hardwareMap.get(SparkFunOTOS.class, "otos");
        odo.setOffsets(-84.0, -168.0, DistanceUnit.MM);
        odo.setEncoderDirections(GoBildaPinpointDriver.EncoderDirection.FORWARD, GoBildaPinpointDriver.EncoderDirection.REVERSE);
        otos.setLinearScalar(1.0);
        initialParDirection = GoBildaPinpointDriver.EncoderDirection.FORWARD;
        this.scale = 1.5;
    }

    public void setLinearScalar(double s) {
        otos.setAngularScalar(s);
    }
}
