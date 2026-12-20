package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.VoltageSensor;

/**
 * A hub's battery voltage sensor, as the SDK puts one in {@code hardwareMap.voltageSensor} for every hub (under the
 * hub's name). Reads the hub's {@link SimHub#inputVoltage()}, which the battery model (FS4) sets.
 */
public class SimVoltageSensor implements VoltageSensor {
    private final LynxModule module;
    private final SimHub hub;

    public SimVoltageSensor(LynxModule module) {
        this.module = module;
        this.hub = module == null ? new SimHub(0) : SimHub.of(module);
    }

    public SimHub hub() {
        return hub;
    }

    @Override
    public double getVoltage() {
        hub.adcRead(); // an ADC command on the hub, as on a robot
        return hub.inputVoltage();
    }

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Simulated hub voltage sensor";
    }

    @Override
    public String getConnectionInfo() {
        return module != null ? module.getConnectionInfo() : "simulated";
    }

    @Override
    public int getVersion() {
        return 1;
    }

    @Override
    public void resetDeviceConfigurationForOpMode() {
    }

    @Override
    public void close() {
    }
}
