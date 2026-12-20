package com.kinetic.desktop.drive;

import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchDevice;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchImplOnSimple;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchSimple;

/**
 * Builds the odometry chips as the SDK builds them from a configuration, with FIRST's real driver classes over a
 * simulated chip: {@code GoBildaPinpointDriver} (XML tag {@code goBILDAPinpoint}) and {@code SparkFunOTOS} (XML tag
 * {@code SparkFunOTOS}). The host (FS2) calls these when its configuration names one of these tags; tests call them
 * directly. {@link #model} finds the chip behind a driver.
 */
public final class SimOdometryDevices {
    private SimOdometryDevices() {
    }

    /** A Pinpoint on {@code module}'s I2C {@code bus}, named {@code name} and added to {@code map}. */
    public static GoBildaPinpointDriver pinpoint(HardwareMap map, LynxModule module, int bus, String name,
                                                 PinpointModel chip) {
        SimLynxI2cClient client = new SimLynxI2cClient(module, bus, chip);
        client.setUserConfiguredName(name);
        GoBildaPinpointDriver d = new GoBildaPinpointDriver(client, true);
        if (map != null) map.put(name, d);
        return d;
    }

    /** An OTOS on {@code module}'s I2C {@code bus}, named {@code name} and added to {@code map}. */
    public static SparkFunOTOS otos(HardwareMap map, LynxModule module, int bus, String name, OtosModel chip) {
        SimLynxI2cClient client = new SimLynxI2cClient(module, bus, chip);
        client.setUserConfiguredName(name);
        // the SDK wraps a Lynx port in I2cDeviceSynchImplOnSimple for drivers that take an I2cDeviceSynch
        I2cDeviceSynchImplOnSimple synch = new I2cDeviceSynchImplOnSimple(client, true);
        SparkFunOTOS d = new SparkFunOTOS(synch);
        if (map != null) map.put(name, d);
        return d;
    }

    /** The simulated chip behind an I2C driver built here, or null (another device, or one the SDK built). */
    public static SimI2cRegisters model(HardwareDevice device) {
        if (!(device instanceof I2cDeviceSynchDevice)) return null;
        Object client = ((I2cDeviceSynchDevice<?>) device).getDeviceClient();
        if (client instanceof I2cDeviceSynchImplOnSimple) client = simpleOf((I2cDeviceSynchImplOnSimple) client);
        return client instanceof SimLynxI2cClient ? ((SimLynxI2cClient) client).registers() : null;
    }

    private static I2cDeviceSynchSimple simpleOf(I2cDeviceSynchImplOnSimple synch) {
        try {
            java.lang.reflect.Field f = I2cDeviceSynchImplOnSimple.class.getDeclaredField("i2cDeviceSynchSimple");
            f.setAccessible(true);
            return (I2cDeviceSynchSimple) f.get(synch);
        } catch (Exception e) {
            return null;
        }
    }
}
