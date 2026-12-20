package com.kinetic.desktop.drive;

import com.qualcomm.hardware.lynx.LynxI2cDeviceSynch;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.I2cAddr;
import com.qualcomm.robotcore.hardware.I2cWaitControl;
import com.qualcomm.robotcore.hardware.TimestampedData;

import java.util.Locale;

/**
 * A hub's I2C port with a simulated chip on it: FIRST's own {@link LynxI2cDeviceSynch} (so drivers that require one, as
 * {@code GoBildaPinpointDriver.doInitialize} does with a cast, work unchanged) whose reads and writes go to a
 * {@link SimI2cRegisters} model instead of Lynx commands. Bus speed changes are recorded, not sent.
 *
 * <p>Build the device the way the SDK does: {@code new GoBildaPinpointDriver(new SimLynxI2cClient(module, bus,
 * model), true)}; {@link SimOdometryDevices} does this for the odometry chips.
 */
public class SimLynxI2cClient extends LynxI2cDeviceSynch {
    private final SimI2cRegisters registers;
    private volatile BusSpeed busSpeed = BusSpeed.STANDARD_100K;
    private volatile int lastRegister;

    public SimLynxI2cClient(LynxModule module, int bus, SimI2cRegisters registers) {
        super(null, module, bus);
        if (registers == null) throw new IllegalArgumentException("a simulated I2C client needs its chip's registers");
        this.registers = registers;
    }

    /** The simulated chip behind this port. */
    public SimI2cRegisters registers() {
        return registers;
    }

    public BusSpeed busSpeed() {
        return busSpeed;
    }

    public int bus() {
        return bus;
    }

    @Override
    protected String getTag() {
        return "SimLynxI2c";
    }

    @Override
    public String getDeviceName() {
        return "Simulated I2C port (" + registers.chipName() + ")";
    }

    @Override
    public String getConnectionInfo() {
        I2cAddr a = getI2cAddress();
        Object m = getModule();
        String hub = m instanceof LynxModule ? ((LynxModule) m).getConnectionInfo() : "simulated";
        return String.format(Locale.US, "%s; bus %d; addr7=0x%02x", hub, bus, a == null ? 0 : a.get7Bit());
    }

    // ------------------------------------------------------------------------------------------------ reads

    @Override
    public synchronized TimestampedData readTimeStamped(int ireg, int creg) {
        TimestampedData d = new TimestampedData();
        d.data = read(ireg, creg);
        d.nanoTime = System.nanoTime();
        return d;
    }

    @Override
    public synchronized TimestampedData readTimeStamped(int creg) {
        return readTimeStamped(lastRegister, creg);
    }

    @Override
    public byte[] read(int ireg, int creg) {
        lastRegister = ireg;
        byte[] b = registers.read(ireg, Math.max(0, creg));
        if (b.length == creg) return b;
        byte[] out = new byte[Math.max(0, creg)];
        System.arraycopy(b, 0, out, 0, Math.min(b.length, out.length));
        return out;
    }

    @Override
    public byte[] read(int creg) {
        return read(lastRegister, creg);
    }

    @Override
    public synchronized byte read8(int ireg) {
        return read(ireg, 1)[0];
    }

    @Override
    public synchronized byte read8() {
        return read(lastRegister, 1)[0];
    }

    // ------------------------------------------------------------------------------------------------ writes

    @Override
    public void write(int ireg, byte[] data) {
        lastRegister = ireg;
        registers.write(ireg, data == null ? new byte[0] : data.clone());
    }

    @Override
    public synchronized void write(int ireg, byte[] data, I2cWaitControl waitControl) {
        write(ireg, data);
    }

    @Override
    public synchronized void write8(int ireg, int bVal) {
        write(ireg, new byte[]{(byte) bVal});
    }

    @Override
    public synchronized void write8(int ireg, int bVal, I2cWaitControl waitControl) {
        write8(ireg, bVal);
    }

    /** A write with no register: the first byte names the register, as on the wire. */
    @Override
    public synchronized void write(byte[] data) {
        if (data == null || data.length == 0) return;
        byte[] rest = new byte[data.length - 1];
        System.arraycopy(data, 1, rest, 0, rest.length);
        write(data[0] & 0xFF, rest);
    }

    @Override
    public synchronized void write(byte[] data, I2cWaitControl waitControl) {
        write(data);
    }

    @Override
    public synchronized void write8(int bVal) {
        lastRegister = bVal & 0xFF; // a bare byte sets the register pointer
    }

    @Override
    public synchronized void write8(int bVal, I2cWaitControl waitControl) {
        write8(bVal);
    }

    @Override
    public synchronized void waitForWriteCompletions(I2cWaitControl waitControl) {
    }

    @Override
    public void setBusSpeed(BusSpeed speed) {
        busSpeed = speed == null ? BusSpeed.STANDARD_100K : speed;
    }

    @Override
    public void resetDeviceConfigurationForOpMode() {
        busSpeed = BusSpeed.STANDARD_100K;
    }

    @Override
    public void close() {
    }
}
