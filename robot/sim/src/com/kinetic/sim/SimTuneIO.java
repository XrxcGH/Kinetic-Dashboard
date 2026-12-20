// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneIO;

import java.util.Arrays;

/**
 * The motors, encoder, and limit switch a mechanism test sees in the simulator (MECHANISM-TOOLS-SPEC §5.2): the
 * {@link TuneIO} over {@link SimMotor} ports and the physics plants that turn them, so {@code com.kinetic.tuning} runs
 * unchanged against known physics. It mirrors the robot's {@code ftc/FtcTuneIO}: {@link #prepareForTest} records each
 * motor's run mode, direction, and zero-power behavior (once per test), then sets RUN_WITHOUT_ENCODER, BRAKE, and the
 * direction the test's params name ({@link MechanismTests.Channels#reversed}); {@link #setFloat} switches between FLOAT
 * and BRAKE; {@link #restore} zeroes the motors and puts all three back (a recorded STOP_AND_RESET_ENCODER is not put
 * back, because it would reset the encoder: the motor stays in RUN_WITHOUT_ENCODER, as on a robot). Readings are the
 * hub's: {@link #position} is {@code getCurrentPosition()} (an unplugged encoder reads 0, as on a hub) and
 * {@link #velocity} is {@code getVelocity()} with the hub's window, step, and wrap.
 *
 * <p>Faults ({@link SimFaults}) act where they would on a robot: the plants turn motors the wrong way or bind, the
 * encoders count wrong, and {@code leftInRunUsingEncoder} makes {@link #previousRunMode} report RUN_USING_ENCODER (and
 * {@link #restore} put it back), as if the team's code had left the motor there.
 *
 * <p>The limit switch is digital channel 0 ({@link Switch}): true when pressed.
 *
 * <p><b>Phase 2</b> ({@link TuneIO.Extras}): the zero-power behavior now and as the team's code left it (recorded here
 * before {@link SimMotor#prepareForTest}), the motor current ({@link SimMotor#getCurrent}), and a current alert kept
 * in this object (flagged while the current is above it; {@link #restore} clears it, as the robot puts back the team's
 * alert). The simulator has no feeder servo: a test that names one is refused when it binds; a feeder motor binds like
 * any motor.
 *
 * <p><b>Flywheel load</b> (plan item 10 S20): when the {@link Resolver} is also {@link Loads} and the wheel (channel 0)
 * has a {@link FlywheelLoad}, each time BURST's feeder motor channel goes from zero to non-zero power one ball goes into
 * the wheel ({@link FlywheelLoad#feed}), so the encoder sees the dips a real burst makes.
 *
 * <p><b>Threads.</b> Every method takes the simulator's physics lock (given at construction), so a {@code testStart} on
 * the server thread and the physics step on the sim thread never touch a {@link SimMotor} at once. Methods never throw
 * (an unknown reading is {@code NaN}, or {@code false} for {@link #digital}). Java 8, no lambdas.
 */
public final class SimTuneIO implements TuneIO, TuneIO.Extras {
    /** A simulated digital input (limit switch): true when pressed. Called under the physics lock. */
    public interface Switch {
        boolean pressed();
    }

    /** The simulated clock (nanoseconds), the same one the physics advances. */
    public interface Clock {
        long nanoTime();
    }

    /**
     * A {@link Resolver} that also knows each wheel's {@link FlywheelLoad} (the simulator with {@code --physics-flywheel},
     * or a test bench). Called under the physics lock.
     */
    public interface Loads {
        /** The load on the flywheel {@code wheel} drives, or null for none. */
        FlywheelLoad flywheelLoad(SimMotor wheel);
    }

    /**
     * Finds the simulated devices a test's params name. Implemented by the simulator's mechanism rig. Each method throws
     * {@link IllegalArgumentException} with a readable message when the name is not a device of that kind ("No motor
     * named liftLeft in the configuration."). Called under the physics lock.
     */
    public interface Resolver {
        /** The port of the motor {@code name} (a motor without its own mechanism gets a default plant). */
        SimMotor motor(String name);

        /** The digital input {@code name}. */
        Switch digital(String name);
    }

    private final Object lock;
    private final SimMotor[] motors;
    private final String[] names;
    private final boolean[] reversed;
    private final Switch limit;
    private final String switchName;
    private final BatteryModel battery;
    private final SimFaults faults;
    private final Clock clock;
    private final boolean[] prepared;
    private final SimMotor.ZeroPowerBehavior[] savedZeroPower;
    private final double[] alertAmps;
    /** BURST's feeder channel and the wheel's load it feeds (-1 and null: none), and the feeder's last state. */
    private int feederCh = -1;
    private FlywheelLoad feedLoad;
    private boolean feederOn;

    /**
     * A test's devices: {@code motors} by channel with the directions the team's code uses ({@code reversed}), the
     * limit switch ({@code limit}, may be null), the battery the plants solve, the fault switches (may be null), and the
     * physics clock. {@code lock} is the physics lock (null: this object).
     */
    public SimTuneIO(Object lock, SimMotor[] motors, boolean[] reversed, Switch limit, String switchName,
            BatteryModel battery, SimFaults faults, Clock clock) {
        if (motors == null) throw new IllegalArgumentException("SimTuneIO needs its motors (an empty list for none).");
        for (int i = 0; i < motors.length; i++) {
            if (motors[i] == null) throw new IllegalArgumentException("Motor channel " + i + " has no simulated motor.");
            for (int j = 0; j < i; j++) {
                if (motors[j] == motors[i]) {
                    throw new IllegalArgumentException("The motor " + motors[i].name() + " is listed twice.");
                }
            }
        }
        if (battery == null) throw new IllegalArgumentException("SimTuneIO needs the simulated battery.");
        if (clock == null) throw new IllegalArgumentException("SimTuneIO needs the simulated clock.");
        this.lock = lock == null ? this : lock;
        this.motors = motors.clone();
        this.names = new String[motors.length];
        for (int i = 0; i < motors.length; i++) names[i] = motors[i].name();
        this.reversed = new boolean[motors.length];
        for (int i = 0; i < motors.length && reversed != null && i < reversed.length; i++) this.reversed[i] = reversed[i];
        this.limit = limit;
        this.switchName = limit == null ? null : switchName;
        this.battery = battery;
        this.faults = faults;
        this.clock = clock;
        this.prepared = new boolean[motors.length];
        this.savedZeroPower = new SimMotor.ZeroPowerBehavior[motors.length];
        this.alertAmps = new double[motors.length];
        Arrays.fill(alertAmps, Double.NaN);
    }

    /** Channel count. */
    public int motorCount() {
        return motors.length;
    }

    /** The port of channel {@code ch}. */
    public SimMotor motor(int ch) {
        return motors[ch];
    }

    /**
     * Feeds {@code load} one ball each time channel {@code feederChannel} goes from zero to non-zero power (BURST's
     * feeder motor). A null load or a channel out of range turns feeding off. Returns this.
     */
    public SimTuneIO feedsInto(int feederChannel, FlywheelLoad load) {
        synchronized (lock) {
            boolean ok = load != null && feederChannel >= 0 && feederChannel < motors.length;
            feederCh = ok ? feederChannel : -1;
            feedLoad = ok ? load : null;
            feederOn = false;
        }
        return this;
    }

    /** The load BURST's feeder feeds, or null. */
    public FlywheelLoad feedLoad() {
        synchronized (lock) {
            return feedLoad;
        }
    }

    /** True between {@link #prepareForTest} and {@link #restore} for channel {@code ch}. */
    public boolean prepared(int ch) {
        synchronized (lock) {
            return ch >= 0 && ch < prepared.length && prepared[ch];
        }
    }

    /** One phrase naming the devices ("liftLeft, liftRight, switch liftDown"), for logs. */
    public String summary() {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < names.length; i++) {
            if (i > 0) b.append(", ");
            b.append(names[i]);
        }
        if (switchName != null) b.append(names.length > 0 ? ", switch " : "switch ").append(switchName);
        return b.toString();
    }

    // ------------------------------------------------------------------------------------------------ TuneIO

    @Override
    public void setPower(int ch, double power) {
        if (ch < 0 || ch >= motors.length) return;
        double p = Double.isNaN(power) || Double.isInfinite(power) ? 0 : Math.max(-1, Math.min(1, power));
        synchronized (lock) {
            try {
                motors[ch].setPower(p);
                if (ch == feederCh && feedLoad != null) {
                    // the feeder starts a push: one ball goes into the wheel
                    if (p != 0 && !feederOn) feedLoad.feed();
                    feederOn = p != 0;
                }
            } catch (RuntimeException e) {
                // a mode the simulator does not drive (RUN_USING_ENCODER, RUN_TO_POSITION): the motor stays stopped
            }
        }
    }

    @Override
    public double position(int ch) {
        if (ch < 0 || ch >= motors.length) return Double.NaN;
        synchronized (lock) {
            return motors[ch].getCurrentPosition();
        }
    }

    @Override
    public double velocity(int ch) {
        if (ch < 0 || ch >= motors.length) return Double.NaN;
        synchronized (lock) {
            double v = motors[ch].getVelocity();
            return Double.isNaN(v) || Double.isInfinite(v) ? Double.NaN : v;
        }
    }

    @Override
    public double batteryVolts() {
        synchronized (lock) {
            double v = battery.volts();
            return v > 0 && !Double.isInfinite(v) ? v : Double.NaN;
        }
    }

    @Override
    public boolean digital(int ch) {
        if (ch != 0 || limit == null) return false;
        synchronized (lock) {
            try {
                return limit.pressed();
            } catch (RuntimeException e) {
                return false; // unknown reads as not pressed
            }
        }
    }

    @Override
    public long nanoTime() {
        return clock.nanoTime();
    }

    @Override
    public void prepareForTest(int ch) {
        if (ch < 0 || ch >= motors.length) return;
        synchronized (lock) {
            SimMotor m = motors[ch];
            try {
                // the team's zero-power behavior, before the motor's own recording (which has no getter)
                if (!prepared[ch] && !m.prepared()) savedZeroPower[ch] = m.zeroPowerBehavior();
                // records mode, direction, and zero-power once, then RUN_WITHOUT_ENCODER, power 0, BRAKE
                m.prepareForTest(false, faults);
                m.setDirection(reversed[ch] ? SimMotor.Direction.REVERSE : SimMotor.Direction.FORWARD);
                prepared[ch] = true;
            } catch (RuntimeException e) {
                // never throws: the Check step reports a mode or direction that did not take
            }
        }
    }

    @Override
    public void setFloat(int ch, boolean on) {
        if (ch < 0 || ch >= motors.length) return;
        synchronized (lock) {
            if (!prepared[ch]) return;
            try {
                motors[ch].setZeroPowerBehavior(on ? SimMotor.ZeroPowerBehavior.FLOAT : SimMotor.ZeroPowerBehavior.BRAKE);
            } catch (RuntimeException ignored) {
                // keeps its behavior
            }
        }
    }

    @Override
    public String previousRunMode(int ch) {
        if (ch < 0 || ch >= motors.length) return null;
        synchronized (lock) {
            if (!prepared[ch]) return null;
            SimMotor.RunMode m = motors[ch].previousRunMode();
            return m == null ? null : m.name();
        }
    }

    // ------------------------------------------------------------------------------------------------ Extras

    @Override
    public String zeroPowerBehavior(int ch) {
        if (ch < 0 || ch >= motors.length) return null;
        synchronized (lock) {
            SimMotor.ZeroPowerBehavior z = motors[ch].zeroPowerBehavior();
            return z == null ? null : z.name();
        }
    }

    @Override
    public String previousZeroPowerBehavior(int ch) {
        if (ch < 0 || ch >= motors.length) return null;
        synchronized (lock) {
            return prepared[ch] && savedZeroPower[ch] != null ? savedZeroPower[ch].name() : null;
        }
    }

    @Override
    public double current(int ch) {
        if (ch < 0 || ch >= motors.length) return Double.NaN;
        synchronized (lock) {
            double a = motors[ch].getCurrent();
            return Double.isNaN(a) || Double.isInfinite(a) ? Double.NaN : a;
        }
    }

    @Override
    public void currentAlert(int ch, double amps) {
        if (ch < 0 || ch >= motors.length || !(amps > 0) || Double.isInfinite(amps)) return;
        synchronized (lock) {
            if (prepared[ch]) alertAmps[ch] = amps;
        }
    }

    @Override
    public boolean currentAlert(int ch) {
        if (ch < 0 || ch >= motors.length) return false;
        synchronized (lock) {
            return alertAmps[ch] > 0 && motors[ch].getCurrent() > alertAmps[ch];
        }
    }

    @Override
    public boolean feederServo(double position) {
        return false; // refused at bind
    }

    @Override
    public void restore() {
        synchronized (lock) {
            feederOn = false;
            for (SimMotor m : motors) {
                try {
                    m.setPower(0);
                } catch (RuntimeException ignored) {
                    // zero is always accepted
                }
            }
            for (int i = 0; i < motors.length; i++) {
                alertAmps[i] = Double.NaN;
                if (!prepared[i]) continue;
                prepared[i] = false;
                savedZeroPower[i] = null;
                SimMotor m = motors[i];
                try {
                    SimMotor.RunMode was = m.previousRunMode();
                    m.restore();
                    // a recorded STOP_AND_RESET_ENCODER is not put back (it would hold the motor stopped and was only a
                    // reset): RUN_WITHOUT_ENCODER, as FtcTuneIO leaves it
                    if (was == SimMotor.RunMode.STOP_AND_RESET_ENCODER) m.setMode(SimMotor.RunMode.RUN_WITHOUT_ENCODER);
                } catch (RuntimeException ignored) {
                    // never throws
                }
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ devices

    /**
     * The {@link MechanismTests.Devices} the simulator's mechanism runner binds tests through: each {@link #bind} opens a
     * new {@link SimTuneIO} over the devices the params name, found by the {@link Resolver}.
     */
    public static final class Devices implements MechanismTests.Devices {
        private final Object lock;
        private final Resolver resolver;
        private final BatteryModel battery;
        private final SimFaults faults;
        private final Clock clock;
        private volatile SimTuneIO last;

        public Devices(Object lock, Resolver resolver, BatteryModel battery, SimFaults faults, Clock clock) {
            if (resolver == null) throw new IllegalArgumentException("SimTuneIO.Devices needs a resolver.");
            if (battery == null) throw new IllegalArgumentException("SimTuneIO.Devices needs the simulated battery.");
            if (clock == null) throw new IllegalArgumentException("SimTuneIO.Devices needs the simulated clock.");
            this.lock = lock == null ? this : lock;
            this.resolver = resolver;
            this.battery = battery;
            this.faults = faults;
            this.clock = clock;
        }

        @Override
        public TuneIO bind(MechanismTests.Channels c) throws Exception {
            if (c == null) throw new IllegalArgumentException("The test named no devices.");
            if (c.feederServo() != null) {
                throw new IllegalArgumentException("The simulator has no feeder servo (" + c.feederServo() + "): name a"
                        + " feeder motor, or feed by hand.");
            }
            synchronized (lock) {
                int n = c.motorCount();
                SimMotor[] ms = new SimMotor[n];
                boolean[] rev = new boolean[n];
                for (int i = 0; i < n; i++) {
                    ms[i] = resolver.motor(c.motor(i));
                    rev[i] = c.reversed(i);
                }
                Switch sw = c.limitSwitch() == null ? null : resolver.digital(c.limitSwitch());
                SimTuneIO io = new SimTuneIO(lock, ms, rev, sw, c.limitSwitch(), battery, faults, clock);
                if (c.feederChannel() >= 0 && n > 0 && resolver instanceof Loads) {
                    io.feedsInto(c.feederChannel(), ((Loads) resolver).flywheelLoad(ms[0]));
                }
                last = io;
                return io;
            }
        }

        @Override
        public long nanoTime() {
            return clock.nanoTime();
        }

        @Override
        public double batteryVolts() {
            synchronized (lock) {
                double v = battery.volts();
                return v > 0 && !Double.isInfinite(v) ? v : Double.NaN;
            }
        }

        /** The last bound IO, or null. */
        public SimTuneIO last() {
            return last;
        }

        /** Puts back the last test's devices (a backstop when the OpMode stops; the test's own restore runs first). */
        public void restoreLast() {
            SimTuneIO io = last;
            if (io != null) io.restore();
        }
    }
}
