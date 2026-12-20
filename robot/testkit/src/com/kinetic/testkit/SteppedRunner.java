package com.kinetic.testkit;

import com.kinetic.auto.KineticClock;
import com.kinetic.auto.KineticCommands;

import java.util.function.BooleanSupplier;

/**
 * The testkit's {@link SimTestRunner}: fixed loop periods on a {@link KineticSimHardware}. It is also a
 * {@link KineticClock}: {@link #install()} makes simulated time Kinetic's clock ({@code KineticCommands.nowS()}, which
 * Kinetic's controllers, profiles, and auto commands read), and {@link #uninstall()} puts the system clock back (call it
 * in the test's {@code @After}).
 *
 * <p>Java 8, SDK-free, not thread-safe.
 */
public final class SteppedRunner implements SimTestRunner, KineticClock {
    private final KineticSimHardware hardware;
    private final double loopS;

    /** Steps {@code hardware} every {@code loopS} seconds (more than zero; robot loops are often 0.01 to 0.05 s). */
    public SteppedRunner(KineticSimHardware hardware, double loopS) {
        if (hardware == null) throw new IllegalArgumentException("A runner needs the simulated hardware.");
        if (!(loopS > 0) || Double.isInfinite(loopS)) {
            throw new IllegalArgumentException("The loop period must be more than zero seconds, got " + loopS + ".");
        }
        this.hardware = hardware;
        this.loopS = loopS;
    }

    public KineticSimHardware hardware() {
        return hardware;
    }

    /** Makes simulated time Kinetic's clock; returns this. */
    public SteppedRunner install() {
        KineticCommands.setClock(this);
        return this;
    }

    /** Puts the system clock back as Kinetic's clock. */
    public static void uninstall() {
        KineticCommands.setClock(null);
    }

    @Override
    public double nowS() {
        return hardware.timeS();
    }

    @Override
    public double loopS() {
        return loopS;
    }

    @Override
    public double timeS() {
        return hardware.timeS();
    }

    @Override
    public void step(Runnable loop) {
        if (loop != null) loop.run();
        hardware.advance(loopS);
    }

    @Override
    public void run(double seconds, Runnable loop) {
        long loops = (long) Math.ceil(seconds / loopS - 1e-9);
        for (long i = 0; i < loops; i++) step(loop);
    }

    @Override
    public boolean runUntil(BooleanSupplier done, double timeoutS, Runnable loop) {
        if (done == null) throw new IllegalArgumentException("runUntil needs a condition to wait for.");
        double end = timeS() + timeoutS;
        while (true) {
            if (done.getAsBoolean()) return true;
            if (timeS() >= end - 1e-9) return false;
            step(loop);
        }
    }
}
