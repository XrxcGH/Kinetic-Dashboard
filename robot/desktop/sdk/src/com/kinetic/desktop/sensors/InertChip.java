package com.kinetic.desktop.sensors;

import com.kinetic.desktop.drive.SimI2cRegisters;

/**
 * An I2C chip the simulator does not model yet, under FIRST's real driver for it (Wave 2 answer: an inert stand-in of the
 * requested type): every register reads zero and every write is dropped, so the driver builds and reads zeros. The first
 * read or write after {@link #arm} (once the driver is built) calls the notice, so the team hears once, when their code
 * first uses the device, that it is not simulated yet.
 */
public final class InertChip extends SimI2cRegisters {
    private final String name;
    private volatile Runnable onFirstUse;
    private volatile boolean armed;
    private volatile long reads, writes;

    public InertChip(String name) {
        this.name = name == null ? "" : name;
    }

    /** From now on, the first read or write runs {@code notice} (once). */
    public void arm(Runnable notice) {
        onFirstUse = notice;
        armed = true;
    }

    private void used() {
        if (!armed) return;
        Runnable r;
        synchronized (this) {
            r = onFirstUse;
            onFirstUse = null;
        }
        if (r != null) r.run();
    }

    @Override
    public byte[] read(int register, int count) {
        reads++;
        used();
        return new byte[Math.max(0, count)];
    }

    @Override
    public void write(int register, byte[] data) {
        writes++;
        used();
    }

    @Override
    public String chipName() {
        return "inert " + name;
    }

    public long reads() {
        return reads;
    }

    public long writes() {
        return writes;
    }
}
