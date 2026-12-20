package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.HardwareDeviceHealth;
import com.qualcomm.robotcore.hardware.I2cAddr;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchSimple;
import com.qualcomm.robotcore.hardware.I2cWaitControl;
import com.qualcomm.robotcore.hardware.TimestampedData;

import java.util.Locale;

/**
 * The I2C client a simulated I2C device (the IMU, later the other sensors of FS7) is built on, in place of the hub's
 * {@code LynxI2cDeviceSynch}. Register reads return zeros and writes are dropped: a simulated device answers from its
 * model, not from registers. It keeps the address, name, and health the SDK's device classes read, and the connection
 * text Kinetic parses ("USB (embedded); module 173; bus 0; addr7=0x28").
 */
public class SimI2cDevice implements I2cDeviceSynchSimple {
    private final LynxModule module;
    private final int bus;
    private volatile I2cAddr address;
    private volatile String name = "";
    private volatile HardwareDeviceHealth.HealthStatus health = HardwareDeviceHealth.HealthStatus.HEALTHY;
    private volatile boolean logging, coalescing;
    private volatile String loggingTag = "SimI2c";

    public SimI2cDevice(LynxModule module, int bus, I2cAddr address) {
        this.module = module;
        this.bus = bus;
        this.address = address == null ? I2cAddr.zero() : address;
    }

    public LynxModule getModule() {
        return module;
    }

    public int getBus() {
        return bus;
    }

    @Override public byte read8() { return 0; }
    @Override public byte read8(int ireg) { return 0; }
    @Override public byte[] read(int creg) { return new byte[Math.max(0, creg)]; }
    @Override public byte[] read(int ireg, int creg) { return new byte[Math.max(0, creg)]; }

    @Override
    public TimestampedData readTimeStamped(int creg) {
        return readTimeStamped(0, creg);
    }

    @Override
    public TimestampedData readTimeStamped(int ireg, int creg) {
        TimestampedData d = new TimestampedData();
        d.data = new byte[Math.max(0, creg)];
        d.nanoTime = System.nanoTime();
        return d;
    }

    @Override public void write8(int bVal) { }
    @Override public void write8(int ireg, int bVal) { }
    @Override public void write(byte[] data) { }
    @Override public void write(int ireg, byte[] data) { }
    @Override public void write8(int bVal, I2cWaitControl waitControl) { }
    @Override public void write8(int ireg, int bVal, I2cWaitControl waitControl) { }
    @Override public void write(byte[] data, I2cWaitControl waitControl) { }
    @Override public void write(int ireg, byte[] data, I2cWaitControl waitControl) { }
    @Override public void waitForWriteCompletions(I2cWaitControl waitControl) { }
    @Override public void enableWriteCoalescing(boolean enable) { coalescing = enable; }
    @Override public boolean isWriteCoalescingEnabled() { return coalescing; }
    @Override public boolean isArmed() { return true; }

    @Override
    @SuppressWarnings("deprecation")
    public void setI2cAddr(I2cAddr i2cAddr) {
        setI2cAddress(i2cAddr);
    }

    @Override
    @SuppressWarnings("deprecation")
    public I2cAddr getI2cAddr() {
        return getI2cAddress();
    }

    @Override public void setI2cAddress(I2cAddr newAddress) { address = newAddress; }
    @Override public I2cAddr getI2cAddress() { return address; }
    @Override public void setLogging(boolean enabled) { logging = enabled; }
    @Override public boolean getLogging() { return logging; }
    @Override public void setLoggingTag(String tag) { loggingTag = tag; }
    @Override public String getLoggingTag() { return loggingTag; }
    @Override public void setHealthStatus(HealthStatus status) { health = status; }
    @Override public HealthStatus getHealthStatus() { return health; }
    @Override public void setUserConfiguredName(String userConfiguredName) { name = userConfiguredName; }
    @Override public String getUserConfiguredName() { return name; }

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Simulated I2C device";
    }

    @Override
    public String getConnectionInfo() {
        String hub = module != null ? module.getConnectionInfo() : "simulated";
        return String.format(Locale.US, "%s; bus %d; addr7=0x%02x", hub, bus, address.get7Bit());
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
