package com.kinetic.desktop.drive;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * The register side of a simulated I2C chip (its firmware): what a register read returns and what a write does. FIRST's
 * own driver class stays the real one (for example {@code GoBildaPinpointDriver} or {@code SparkFunOTOS}) and talks to
 * these registers through {@link SimLynxI2cClient}, byte for byte as it talks to the chip on a robot, so every driver
 * method keeps its real behavior. Reads and writes come from the OpMode's threads; {@link #advance} comes from the
 * physics thread, so implementations synchronize on themselves.
 */
public abstract class SimI2cRegisters {
    /** The bytes a read of {@code count} bytes starting at {@code register} returns (never null, exactly that long). */
    public abstract byte[] read(int register, int count);

    /** A write of {@code data} starting at {@code register}. */
    public abstract void write(int register, byte[] data);

    /** A short name for messages ("Pinpoint", "OTOS"). */
    public abstract String chipName();

    // ------------------------------------------------------------------------------------------------ helpers

    static byte[] int32(int v) {
        return ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(v).array();
    }

    static byte[] float32(float v) {
        return ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putFloat(v).array();
    }

    static int int32(byte[] b, int off) {
        if (b == null || b.length < off + 4) return 0;
        return ByteBuffer.wrap(b, off, 4).order(ByteOrder.LITTLE_ENDIAN).getInt();
    }

    static float float32(byte[] b, int off) {
        if (b == null || b.length < off + 4) return 0f;
        return ByteBuffer.wrap(b, off, 4).order(ByteOrder.LITTLE_ENDIAN).getFloat();
    }

    static short int16(byte[] b, int off) {
        if (b == null || b.length < off + 2) return 0;
        return (short) ((b[off] & 0xFF) | (b[off + 1] << 8));
    }

    static void putInt16(byte[] into, int off, short v) {
        into[off] = (byte) (v & 0xFF);
        into[off + 1] = (byte) ((v >> 8) & 0xFF);
    }
}
