package com.kinetic.desktop.sensors;

import com.kinetic.desktop.drive.SimI2cRegisters;

/**
 * A simulated I2C chip with a plain register file: a write stores its bytes, and a read returns them, except the
 * registers a subclass answers itself ({@link #readByte}), such as an identity or a measurement. Before each read the
 * subclass may take one measurement ({@link #refresh}), so a multi-byte value read in one transaction is never torn.
 */
abstract class RegisterChip extends SimI2cRegisters {
    private final byte[] file = new byte[256];

    /** Takes the measurement a read returns (called once per read, before its bytes). */
    protected void refresh() {
    }

    /** One register's byte; by default what was last written there. */
    protected byte readByte(int register) {
        return file[register & 0xFF];
    }

    /** What was last written to a register. */
    protected final synchronized int stored(int register) {
        return file[register & 0xFF] & 0xFF;
    }

    @Override
    public synchronized byte[] read(int register, int count) {
        byte[] out = new byte[Math.max(0, count)];
        refresh();
        for (int i = 0; i < out.length; i++) out[i] = readByte((register + i) & 0xFF);
        return out;
    }

    @Override
    public synchronized void write(int register, byte[] data) {
        if (data == null) return;
        for (int i = 0; i < data.length; i++) file[(register + i) & 0xFF] = data[i];
    }

    /** {@code v} as two bytes, low first, into {@code into} at {@code offset}. */
    static void putLe16(byte[] into, int offset, int v) {
        into[offset & 0xFF] = (byte) (v & 0xFF);
        into[(offset + 1) & 0xFF] = (byte) ((v >> 8) & 0xFF);
    }

    static int clip(double v, int max) {
        if (!(v > 0)) return 0;
        return v >= max ? max : (int) Math.round(v);
    }
}
