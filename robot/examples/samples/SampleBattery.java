package org.firstinspires.ftc.teamcode.mechanisms;

// Sample code, independently written for Kinetic (no SDK sample code is copied). Copy it with any Sample*Mechanism.
//
// Reads the battery voltage at most every 100 ms, because a VoltageSensor read is slow, and keeps the last good value
// between reads. The controller needs the volts to turn its gains (volts) into motor power.

import com.kinetic.auto.KineticCommands;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.VoltageSensor;

public class SampleBattery {
    private VoltageSensor sensor;
    private double volts = 12.0, readS = Double.NEGATIVE_INFINITY;

    /** Finds the first voltage sensor (the Control Hub's). Call once, in init. */
    public void init(HardwareMap hw) {
        for (VoltageSensor v : hw.voltageSensor) {
            sensor = v;
            break;
        }
    }

    /** The battery volts, 12 until the first good reading. */
    public double volts() {
        double now = KineticCommands.nowS();
        if (sensor != null && now - readS >= 0.1) {
            readS = now;
            double v = sensor.getVoltage();
            if (v > 0) volts = v;
        }
        return volts;
    }
}
