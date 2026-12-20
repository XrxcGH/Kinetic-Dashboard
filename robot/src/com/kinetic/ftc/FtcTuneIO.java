// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.KineticCore;
import com.kinetic.tuning.MechanismTests;
import com.kinetic.tuning.TuneIO;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The motors, encoder, and limit switch a mechanism test sees on a real robot (MECHANISM-TOOLS-SPEC §3.6, task T6):
 * {@link TuneIO} over the SDK's {@code DcMotorEx}, {@code DigitalChannel} (or {@code TouchSensor}), and
 * {@code VoltageSensor}. {@link Devices} opens one per test from the names in the test's {@code params}
 * ({@link MechanismTests.Channels}). Internal: not a team API. Java 8, no lambdas, the SDK by its public API only.
 *
 * <p><b>Motor setup.</b> {@link #prepareForTest} records each motor's run mode, direction, and zero-power behavior
 * (once per test), then sets RUN_WITHOUT_ENCODER, BRAKE, and the direction the team's code uses for that motor
 * ({@link MechanismTests.Channels#reversed}); {@link #setFloat} switches between FLOAT and BRAKE during the test (SWEEP,
 * HOLD PROBE); {@link #restore} zeroes the motors and puts all three back (STOP_AND_RESET_ENCODER is never put back:
 * it would reset the encoder), and logs a warning naming any motor that does not read back as before. The first
 * {@code prepareForTest} also sets every hub's bulk caching to AUTO and {@code restore} puts the previous mode back.
 *
 * <p><b>Cost per loop.</b> With bulk caching AUTO, the procedure's reads ({@code MechanismTests} reads each motor's
 * position once, then the encoder motor's velocity) take one bulk read per hub. The procedure asks for the battery every
 * 5th loop ({@code MechanismTests.BATTERY_EVERY}); each ask reads the hubs' {@code VoltageSensor}s and returns the lowest
 * input. Unchanged nonzero motor powers are not re-sent; zero is always sent.
 *
 * <p><b>Limit switch.</b> Digital channel 0. A {@code DigitalChannel} reads pressed when its line is low (the REV Touch
 * Sensor and REV Magnetic Limit Switch pull it low when pressed or near the magnet); a device configured as a
 * {@code TouchSensor} reads {@code isPressed()}. A switch wired the other way reads backward; the Check step's Homing
 * check reports that. A channel set to OUTPUT is set to INPUT for the test and put back.
 *
 * <p><b>Phase 2</b> ({@link TuneIO.Extras}): the zero-power behavior now and as recorded, the motor current
 * ({@code getCurrent}, one hub read each, so the tests read it only every 5th loop and only with the current check on),
 * the hub's current alert ({@code setCurrentAlert}, recorded first and put back by {@link #restore}: set only inside
 * Kinetic Mechanism Tuning, DIAGNOSTICS-SPEC G2) and {@code isOverCurrent}, and BURST's feeder servo
 * ({@link MechanismTests.Channels#feederServo}).
 *
 * <p><b>Threads.</b> Every method is synchronized: the runner steps on the OpMode thread, and a STOP, a lost client, or
 * the OpMode's end may zero the motors and restore from another thread. Methods never throw (a missing reading is
 * {@code NaN}, or {@code false} for {@link #digital}).
 */
final class FtcTuneIO implements TuneIO, TuneIO.Extras {
    private final HardwareMap hm;
    private final Battery battery;
    private final DcMotorEx[] motors;
    private final String[] names;
    private final DcMotorSimple.Direction[] directions;
    private final double[] lastPower;
    private final DigitalChannel channel;
    private final TouchSensor touch;
    private final String switchName;
    private final Servo feeder;

    // recorded by prepareForTest, put back by restore
    private final boolean[] prepared;
    private final DcMotor.RunMode[] savedModes;
    private final DcMotorSimple.Direction[] savedDirections;
    private final DcMotor.ZeroPowerBehavior[] savedBrakes;
    private final double[] savedAlerts;
    private List<LynxModule> hubs = Collections.emptyList();
    private LynxModule.BulkCachingMode[] savedBulk = new LynxModule.BulkCachingMode[0];
    private boolean hubsPrepared;
    private DigitalChannel.Mode savedChannelMode;

    FtcTuneIO(HardwareMap hm, Battery battery, DcMotorEx[] motors, String[] names, boolean[] reversed,
            DigitalChannel channel, TouchSensor touch, String switchName) {
        this(hm, battery, motors, names, reversed, channel, touch, switchName, null);
    }

    FtcTuneIO(HardwareMap hm, Battery battery, DcMotorEx[] motors, String[] names, boolean[] reversed,
            DigitalChannel channel, TouchSensor touch, String switchName, Servo feeder) {
        this.hm = hm;
        this.battery = battery;
        this.motors = motors;
        this.names = names;
        int n = motors.length;
        this.directions = new DcMotorSimple.Direction[n];
        for (int i = 0; i < n; i++) {
            directions[i] = reversed != null && i < reversed.length && reversed[i]
                    ? DcMotorSimple.Direction.REVERSE : DcMotorSimple.Direction.FORWARD;
        }
        this.lastPower = new double[n];
        Arrays.fill(lastPower, Double.NaN);
        this.channel = channel;
        this.touch = touch;
        this.switchName = switchName;
        this.feeder = feeder;
        this.prepared = new boolean[n];
        this.savedModes = new DcMotor.RunMode[n];
        this.savedDirections = new DcMotorSimple.Direction[n];
        this.savedBrakes = new DcMotor.ZeroPowerBehavior[n];
        this.savedAlerts = new double[n];
        Arrays.fill(savedAlerts, Double.NaN);
    }

    /** One phrase for the Driver Station line: the motors and the limit switch. */
    synchronized String summary() {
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
    public synchronized void setPower(int ch, double power) {
        if (ch < 0 || ch >= motors.length) return;
        double p = Double.isNaN(power) || Double.isInfinite(power) ? 0 : Math.max(-1, Math.min(1, power));
        if (p != 0 && p == lastPower[ch]) return; // zero is always sent
        try {
            motors[ch].setPower(p);
            lastPower[ch] = p;
        } catch (Throwable e) {
            lastPower[ch] = Double.NaN;
        }
    }

    @Override
    public synchronized double position(int ch) {
        if (ch < 0 || ch >= motors.length) return Double.NaN;
        try {
            return motors[ch].getCurrentPosition();
        } catch (Throwable e) {
            return Double.NaN;
        }
    }

    @Override
    public synchronized double velocity(int ch) {
        if (ch < 0 || ch >= motors.length) return Double.NaN;
        try {
            return motors[ch].getVelocity();
        } catch (Throwable e) {
            return Double.NaN;
        }
    }

    @Override
    public double batteryVolts() {
        return battery.read();
    }

    @Override
    public synchronized boolean digital(int ch) {
        if (ch != 0) return false;
        try {
            if (channel != null) return !channel.getState(); // pulled low when pressed
            if (touch != null) return touch.isPressed();
        } catch (Throwable ignored) {
            // unknown reads as not pressed
        }
        return false;
    }

    @Override
    public long nanoTime() {
        return System.nanoTime();
    }

    @Override
    public synchronized void prepareForTest(int ch) {
        if (ch < 0 || ch >= motors.length) return;
        if (!hubsPrepared) prepareShared();
        DcMotorEx m = motors[ch];
        if (!prepared[ch]) {
            try {
                savedModes[ch] = m.getMode();
            } catch (Throwable ignored) {
                // null is skipped on restore
            }
            try {
                savedDirections[ch] = m.getDirection();
            } catch (Throwable ignored) {
                // null is skipped on restore
            }
            try {
                savedBrakes[ch] = m.getZeroPowerBehavior();
            } catch (Throwable ignored) {
                // null is skipped on restore
            }
            prepared[ch] = true;
        }
        try {
            m.setPower(0);
            lastPower[ch] = 0;
        } catch (Throwable e) {
            lastPower[ch] = Double.NaN;
        }
        try {
            m.setDirection(directions[ch]);
        } catch (Throwable ignored) {
            // the Check step reports a direction that did not take
        }
        try {
            m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        } catch (Throwable ignored) {
            // the Check step reports the run mode
        }
        try {
            m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        } catch (Throwable ignored) {
            // a motor that refuses keeps its behavior
        }
    }

    /** Hubs to bulk caching AUTO and the limit switch to INPUT, recording both (first prepare of the test). */
    private void prepareShared() {
        hubsPrepared = true;
        try {
            hubs = hm.getAll(LynxModule.class);
        } catch (Throwable e) {
            hubs = Collections.emptyList();
        }
        savedBulk = new LynxModule.BulkCachingMode[hubs.size()];
        for (int i = 0; i < hubs.size(); i++) {
            try {
                savedBulk[i] = hubs.get(i).getBulkCachingMode();
                hubs.get(i).setBulkCachingMode(LynxModule.BulkCachingMode.AUTO);
            } catch (Throwable ignored) {
                // left as it was
            }
        }
        savedChannelMode = null;
        if (channel != null) {
            try {
                DigitalChannel.Mode mode = channel.getMode();
                if (mode != DigitalChannel.Mode.INPUT) {
                    savedChannelMode = mode;
                    channel.setMode(DigitalChannel.Mode.INPUT);
                }
            } catch (Throwable ignored) {
                // read as it is
            }
        }
    }

    @Override
    public synchronized void setFloat(int ch, boolean on) {
        if (ch < 0 || ch >= motors.length || !prepared[ch]) return;
        try {
            motors[ch].setZeroPowerBehavior(on ? DcMotor.ZeroPowerBehavior.FLOAT : DcMotor.ZeroPowerBehavior.BRAKE);
        } catch (Throwable ignored) {
            // a motor that refuses keeps its behavior
        }
    }

    @Override
    public synchronized String previousRunMode(int ch) {
        if (ch < 0 || ch >= motors.length || !prepared[ch] || savedModes[ch] == null) return null;
        return savedModes[ch].name();
    }

    // ------------------------------------------------------------------------------------------------ Extras

    @Override
    public synchronized String zeroPowerBehavior(int ch) {
        if (ch < 0 || ch >= motors.length) return null;
        try {
            DcMotor.ZeroPowerBehavior z = motors[ch].getZeroPowerBehavior();
            return z == null ? null : z.name();
        } catch (Throwable e) {
            return null;
        }
    }

    @Override
    public synchronized String previousZeroPowerBehavior(int ch) {
        if (ch < 0 || ch >= motors.length || !prepared[ch] || savedBrakes[ch] == null) return null;
        return savedBrakes[ch].name();
    }

    @Override
    public synchronized double current(int ch) {
        if (ch < 0 || ch >= motors.length) return Double.NaN;
        try {
            double a = motors[ch].getCurrent(CurrentUnit.AMPS);
            return Double.isNaN(a) || Double.isInfinite(a) ? Double.NaN : a;
        } catch (Throwable e) {
            return Double.NaN;
        }
    }

    @Override
    public synchronized void currentAlert(int ch, double amps) {
        if (ch < 0 || ch >= motors.length || !prepared[ch] || !(amps > 0) || Double.isInfinite(amps)) return;
        try {
            if (Double.isNaN(savedAlerts[ch])) savedAlerts[ch] = motors[ch].getCurrentAlert(CurrentUnit.AMPS);
            motors[ch].setCurrentAlert(amps, CurrentUnit.AMPS);
        } catch (Throwable ignored) {
            // the Stall check keeps its velocity rule
        }
    }

    @Override
    public synchronized boolean currentAlert(int ch) {
        if (ch < 0 || ch >= motors.length) return false;
        try {
            return motors[ch].isOverCurrent();
        } catch (Throwable e) {
            return false;
        }
    }

    @Override
    public synchronized boolean feederServo(double position) {
        if (feeder == null) return false;
        if (!(position >= 0 && position <= 1)) return true;
        try {
            feeder.setPosition(position);
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    @Override
    public synchronized void restore() {
        for (int i = 0; i < motors.length; i++) {
            try {
                motors[i].setPower(0);
            } catch (Throwable ignored) {
                // keep going
            }
        }
        Arrays.fill(lastPower, Double.NaN);
        List<String> problems = new ArrayList<String>();
        for (int i = 0; i < motors.length; i++) {
            if (!prepared[i]) continue;
            prepared[i] = false;
            DcMotorEx m = motors[i];
            DcMotor.RunMode mode = savedModes[i] == DcMotor.RunMode.STOP_AND_RESET_ENCODER ? null : savedModes[i];
            if (!Double.isNaN(savedAlerts[i])) {
                try {
                    m.setCurrentAlert(savedAlerts[i], CurrentUnit.AMPS);
                } catch (Throwable e) {
                    problems.add(names[i]);
                }
                savedAlerts[i] = Double.NaN;
            }
            try {
                if (savedDirections[i] != null) m.setDirection(savedDirections[i]);
                if (savedBrakes[i] != null) m.setZeroPowerBehavior(savedBrakes[i]);
                // the hub refuses to run a RUN_TO_POSITION motor that has no target: keep the one it had
                if (mode == DcMotor.RunMode.RUN_TO_POSITION) m.setTargetPosition(m.getTargetPosition());
                if (mode != null) m.setMode(mode);
                if ((savedDirections[i] != null && m.getDirection() != savedDirections[i])
                        || (savedBrakes[i] != null && m.getZeroPowerBehavior() != savedBrakes[i])
                        || (mode != null && m.getMode() != mode)) {
                    problems.add(names[i]);
                }
            } catch (Throwable e) {
                problems.add(names[i]);
            }
        }
        if (hubsPrepared) {
            hubsPrepared = false;
            for (int i = 0; i < hubs.size() && i < savedBulk.length; i++) {
                try {
                    if (savedBulk[i] != null) hubs.get(i).setBulkCachingMode(savedBulk[i]);
                } catch (Throwable ignored) {
                    // the next OpMode sets its own
                }
            }
            if (channel != null && savedChannelMode != null) {
                try {
                    channel.setMode(savedChannelMode);
                } catch (Throwable ignored) {
                    // the next OpMode sets its own
                }
            }
            savedChannelMode = null;
        }
        if (!problems.isEmpty()) {
            try {
                KineticCore.get().logInternal("warn", "Mechanism tuning restored the motors, but these did not read back"
                        + " as before: " + KineticCore.joinList(problems) + ". INIT your OpMode again before driving.");
            } catch (Throwable ignored) {
                // never throws
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ battery

    /** The lowest hub input volts over every {@code VoltageSensor}, or NaN. The sensor list is looked up once. */
    static final class Battery {
        private final HardwareMap hm;
        private List<VoltageSensor> sensors;

        Battery(HardwareMap hm) {
            this.hm = hm;
        }

        synchronized double read() {
            try {
                if (sensors == null) sensors = hm.getAll(VoltageSensor.class);
                double best = Double.NaN;
                for (VoltageSensor s : sensors) {
                    double v = s.getVoltage();
                    if (v > 0 && (Double.isNaN(best) || v < best)) best = v;
                }
                return best;
            } catch (Throwable e) {
                return Double.NaN;
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ devices

    /**
     * Opens a {@link FtcTuneIO} per test over the hardware map ({@link MechanismTests.Devices}). Call {@link #bind} on
     * the OpMode thread (the tuning OpMode runs {@code testStart} there). Keeps the last one bound so the OpMode can
     * put everything back when it stops ({@link #restoreLast}).
     */
    static final class Devices implements MechanismTests.Devices {
        private final HardwareMap hm;
        private final Battery battery;
        private volatile FtcTuneIO last;

        Devices(HardwareMap hm) {
            this.hm = hm;
            this.battery = new Battery(hm);
        }

        @Override
        public TuneIO bind(MechanismTests.Channels ch) throws Exception {
            if (ch == null) throw new IllegalArgumentException("The test named no devices.");
            int n = ch.motorCount();
            DcMotorEx[] ms = new DcMotorEx[n];
            String[] names = new String[n];
            boolean[] rev = new boolean[n];
            for (int i = 0; i < n; i++) {
                String name = ch.motor(i);
                DcMotorEx m = motor(name);
                if (m == null) {
                    throw new IllegalArgumentException("No motor named " + name + " in the active configuration: check"
                            + " the name on the Driver Station's Configure Robot screen.");
                }
                ms[i] = m;
                names[i] = name;
                rev[i] = ch.reversed(i);
            }
            DigitalChannel dc = null;
            TouchSensor ts = null;
            String sw = ch.limitSwitch();
            if (sw != null) {
                dc = digital(sw);
                if (dc == null) ts = touch(sw);
                if (dc == null && ts == null) {
                    throw new IllegalArgumentException("No digital device or touch sensor named " + sw + " in the"
                            + " active configuration: check the limit switch's name on the Driver Station's Configure"
                            + " Robot screen.");
                }
            }
            Servo feed = null;
            String fs = ch.feederServo();
            if (fs != null) {
                feed = servo(fs);
                if (feed == null) {
                    throw new IllegalArgumentException("No servo named " + fs + " in the active configuration: check the"
                            + " feeder's name on the Driver Station's Configure Robot screen.");
                }
            }
            FtcTuneIO io = new FtcTuneIO(hm, battery, ms, names, rev, dc, ts, sw, feed);
            last = io;
            return io;
        }

        @Override
        public long nanoTime() {
            return System.nanoTime();
        }

        @Override
        public double batteryVolts() {
            return battery.read();
        }

        /** Zeroes and restores the last bound devices (a backstop when the OpMode stops; restore is idempotent). */
        void restoreLast() {
            FtcTuneIO io = last;
            if (io != null) io.restore();
        }

        /** The last bound devices, for the Driver Station line, or null. */
        String summary() {
            FtcTuneIO io = last;
            return io == null ? null : io.summary();
        }

        private DcMotorEx motor(String name) {
            try {
                return name == null ? null : hm.tryGet(DcMotorEx.class, name);
            } catch (Throwable e) {
                return null;
            }
        }

        private Servo servo(String name) {
            try {
                return hm.tryGet(Servo.class, name);
            } catch (Throwable e) {
                return null;
            }
        }

        private DigitalChannel digital(String name) {
            try {
                return hm.tryGet(DigitalChannel.class, name);
            } catch (Throwable e) {
                return null;
            }
        }

        private TouchSensor touch(String name) {
            try {
                return hm.tryGet(TouchSensor.class, name);
            } catch (Throwable e) {
                return null;
            }
        }
    }
}
