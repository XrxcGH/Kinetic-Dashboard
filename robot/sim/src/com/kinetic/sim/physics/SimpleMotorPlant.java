// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import java.util.Collections;
import java.util.Map;
import java.util.WeakHashMap;

/**
 * A mechanism with one degree of freedom turned by one or more {@link SimMotor} ports (MECHANISM-TOOLS-SPEC §5.1):
 * inertia, viscous and Coulomb friction, optional hard stops, and optional backlash. Used as is for a flywheel, turret,
 * roller, or horizontal slide, and as the base of {@link ElevatorPlant}, {@link ArmPlant}, and {@link KvKaPlant}.
 *
 * <p>State is in the plant's native unit ({@link #units()}): radians of the mechanism shaft here (the shaft the motor's
 * {@link MotorModel#gearing} ends at, and the shaft the encoder counts are per revolution of). Every motor's voltage is
 * its power times the simulated battery volts, solved together with the battery's sag ({@link #advanceAll}). Physics
 * runs in {@link #SUBSTEP_S} (1 ms) substeps; hard stops clamp position and stop motion into the stop, so a motor driving
 * into a stop stalls and draws stall current.
 *
 * <p>Motors: port {@code i} drives physical motor {@code i}, which turns the mechanism by its mount sign
 * ({@link #mount}: +1, or -1 for a motor mounted mirrored). Correct wiring is {@code direction × mount = +1}, so positive
 * power moves the mechanism positive and every encoder counts up. Port 0 is the leader (the encoder tests read).
 *
 * <p>Mechanism faults ({@link SimFaults}, set with {@link #faults}):
 * <ul>
 * <li>{@code reversedMotor}: every motor's power leads are swapped; it turns the wrong way, and its encoder reads the
 * real (wrong-way) motion.</li>
 * <li>{@code reversedEncoder}: every encoder on the mechanism counts the wrong way.</li>
 * <li>{@code swappedMotors}: ports 0 and 1 drive each other's motors (power cables swapped; encoder cables stay).</li>
 * <li>{@code followerReversed}: every follower (port 1 and up) runs reversed, power and encoder (wrong direction in
 * code), so it fights the leader and its encoder disagrees.</li>
 * <li>{@code followerReversedNoEncoder}: the follower's power runs reversed and it has no encoder cable (reads 0).</li>
 * <li>{@code encoderDead}: the leader's encoder keeps the count it had when the fault turned on.</li>
 * <li>{@code binding}: extra Coulomb friction, the flag's fraction of the motors' stall torque.</li>
 * <li>{@code backlash}: extra play at the encoder's shaft (degrees), added to {@link #backlash}.</li>
 * <li>{@code beltSlip}: while powered, the motor side turns 1 / (1 - fraction) times as far as the mechanism (the
 * encoder over-counts and back-EMF follows the motor side); the fraction is capped at {@link #MAX_SLIP}.</li>
 * <li>{@code batterySag}: the flag's ohms are added to the battery's extra resistance while on.</li>
 * <li>{@code frictionlessFloat}: with every motor at zero power in FLOAT, the Coulomb friction (gearbox and mechanism)
 * drops to zero, so a lift falls.</li>
 * <li>{@code velocityWrap}: reported velocity wraps to 16 bits ({@link SimMotor#getVelocity}).</li>
 * <li>{@code leftInRunUsingEncoder}: read by {@link SimMotor#prepareForTest}. {@code feedJam} belongs to the flywheel
 * load (BURST, later).</li>
 * </ul>
 *
 * <p>Parameters are validated with plain-language reasons. Java 8, SDK-free; not thread-safe (one physics thread).
 */
public class SimpleMotorPlant {
    /** Physics substep (s). */
    public static final double SUBSTEP_S = 0.001;
    /** Standard gravity (m/s²). */
    public static final double GRAVITY = 9.80665;
    /** Motor-side inertia with backlash, as a fraction of the mechanism's: an estimate (no rotor data in the catalog). */
    public static final double BACKLASH_MOTOR_INERTIA_FRACTION = 0.02;
    /** The largest belt-slip fraction applied (a fraction of 1 would mean the mechanism never moves). */
    public static final double MAX_SLIP = 0.95;
    /** Speeds at or below this (native units/s) count as at rest for static friction. */
    static final double REST = 1e-9;

    private final SimMotor[] ports;
    private final int[] mount;
    private double inertia, viscous, coulomb, backlash;
    private double minPos = Double.NaN, maxPos = Double.NaN;
    private SimFaults faults;

    // state: mechanism (load) side, motor side (differs only with backlash), and the encoder side (adds belt slip)
    private long nanos;
    private double pos, vel, motorPos, motorVel, encoderPos;
    private boolean placed;

    /** The {@code batterySag} ohms applied to each battery (identity keys: BatteryModel keeps Object equality). */
    private static final Map<BatteryModel, Double> SAG_APPLIED =
            Collections.synchronizedMap(new WeakHashMap<BatteryModel, Double>());

    // per physical motor, refreshed each substep
    private final double[] physPower, physVolts;
    private final boolean[] physFloat;
    private final int[] source;
    private double slip = 1;

    /**
     * {@code inertia}: kg·m² at the mechanism shaft (more than zero). {@code motors}: one or more ports, each used by only
     * this mechanism.
     */
    public SimpleMotorPlant(double inertia, SimMotor... motors) {
        checkInertia(inertia);
        if (motors == null || motors.length == 0) {
            throw new IllegalArgumentException("A simulated mechanism needs at least one motor.");
        }
        for (int i = 0; i < motors.length; i++) {
            if (motors[i] == null) throw new IllegalArgumentException("Motor " + (i + 1) + " of the mechanism is missing.");
            for (int j = 0; j < i; j++) {
                if (motors[j] == motors[i]) {
                    throw new IllegalArgumentException("The motor " + motors[i].name() + " is listed twice.");
                }
            }
        }
        // every port is checked before any is claimed, so a refused mechanism leaves all of its motors free
        for (SimMotor m : motors) m.checkFree(this);
        for (SimMotor m : motors) m.attach(this);
        this.ports = motors.clone();
        this.mount = new int[motors.length];
        for (int i = 0; i < mount.length; i++) mount[i] = 1;
        this.physPower = new double[motors.length];
        this.physVolts = new double[motors.length];
        this.physFloat = new boolean[motors.length];
        this.source = new int[motors.length];
        setInertia(inertia);
    }

    // ------------------------------------------------------------------------------------------- parameters

    /** The native unit of position, for messages ("rad" here). */
    public String units() {
        return "rad";
    }

    /** Inertia in native units (kg·m² at the mechanism shaft here). */
    public double inertia() {
        return inertia;
    }

    /** Replaces the inertia (more than zero). */
    public SimpleMotorPlant setInertia(double value) {
        inertia = checkInertia(value);
        return this;
    }

    private static double checkInertia(double value) {
        if (!(value > 0) || Double.isInfinite(value)) {
            throw new IllegalArgumentException("The mechanism's inertia must be more than zero, got " + value + ".");
        }
        return value;
    }

    /** Viscous friction (torque per native unit/s; N·m·s/rad here), zero or more. */
    public SimpleMotorPlant viscous(double value) {
        viscous = nonNegative(value, "viscous friction");
        return this;
    }

    /** Coulomb (dry) friction torque in native units (N·m here), zero or more. The gearbox's own friction is extra. */
    public SimpleMotorPlant coulomb(double value) {
        coulomb = nonNegative(value, "dry friction");
        return this;
    }

    /** Hard stops in native units (NaN for none on that side); the minimum must be below the maximum. */
    public SimpleMotorPlant limits(double min, double max) {
        if (Double.isInfinite(min) || Double.isInfinite(max)) {
            throw new IllegalArgumentException("Hard stops must be finite numbers (use NaN for no stop).");
        }
        if (!Double.isNaN(min) && !Double.isNaN(max) && !(min < max)) {
            throw new IllegalArgumentException("The lower hard stop (" + min + " " + units()
                    + ") must be below the upper one (" + max + " " + units() + ").");
        }
        minPos = min;
        maxPos = max;
        if (placed) clampToStops();
        return this;
    }

    public double lowerStop() {
        return minPos;
    }

    public double upperStop() {
        return maxPos;
    }

    /** Play between the motor and the mechanism, in native units (rad here), zero or more. */
    public SimpleMotorPlant backlash(double value) {
        backlash = nonNegative(value, "backlash");
        return this;
    }

    public double backlash() {
        return backlash;
    }

    /** How motor {@code i} is mounted: +1, or -1 when it turns the mechanism the other way (a mirrored pair). */
    public SimpleMotorPlant mount(int i, int sign) {
        if (i < 0 || i >= ports.length) {
            throw new IllegalArgumentException("This mechanism has motors 0 to " + (ports.length - 1) + ", not " + i + ".");
        }
        if (sign != 1 && sign != -1) {
            throw new IllegalArgumentException("A motor's mount is +1 or -1, got " + sign + ".");
        }
        mount[i] = sign;
        return this;
    }

    public int mount(int i) {
        return mount[i];
    }

    /** The fault switches this mechanism obeys (null for none). */
    public SimpleMotorPlant faults(SimFaults f) {
        faults = f;
        return this;
    }

    public SimFaults faults() {
        return faults;
    }

    protected final double nonNegative(double v, String what) {
        if (!(v >= 0) || Double.isInfinite(v)) {
            throw new IllegalArgumentException("The mechanism's " + what + " must be zero or more, got " + v + ".");
        }
        return v;
    }

    // ------------------------------------------------------------------------------------------- hooks

    /** Torque from gravity, springs, and other loads (native torque units) at {@code position} and {@code velocity}. */
    protected double externalTorque(double position, double velocity) {
        return 0;
    }

    /**
     * Torque motor {@code j} puts on the mechanism shaft (native torque units, in the motor's own frame) at
     * {@code volts} while the motor side turns at {@code motorSpeed} (native units/s, the motor's frame). Must be linear
     * in {@code motorSpeed}. Here: the motor model's electrical torque; its free-current friction is
     * {@link #gearboxFriction}.
     */
    protected double driveTorque(int j, double volts, double motorSpeed) {
        MotorModel m = ports[j].motor();
        return m.count * m.gearing * m.ktNmPerAmp * m.currentPerMotorA(volts, motorSpeed);
    }

    /** Current motor {@code j} draws (A, signed) at {@code volts} and {@code motorSpeed}. */
    protected double motorCurrent(int j, double volts, double motorSpeed) {
        return ports[j].motor().currentA(volts, motorSpeed);
    }

    /** Motor {@code j}'s gearbox friction at the mechanism shaft (native torque units). */
    protected double gearboxFriction(int j) {
        MotorModel m = ports[j].motor();
        return m.count * m.gearing * m.ktNmPerAmp * m.freeCurrentA;
    }

    /** Motor {@code j}'s stall torque at the mechanism shaft at nominal volts (native torque units). */
    protected double stallTorque(int j) {
        MotorModel m = ports[j].motor();
        return m.count * m.gearing * m.stallTorqueNm;
    }

    /** Encoder shaft radians per native unit for motor {@code j} (1 here: native units are mechanism-shaft radians). */
    protected double encoderRadPerUnit(int j) {
        return 1;
    }

    // ------------------------------------------------------------------------------------------- derived truth

    /** Encoder counts per native unit for port {@code i} (with correct wiring). */
    public double countsPerUnit(int i) {
        return ports[i].countsPerRev() * encoderRadPerUnit(i) / (2 * Math.PI);
    }

    /**
     * Volts on every motor (correctly wired, at rest) that make {@code torque} (native torque units): the truth for a hold
     * probe's kG (gravity torque) and kS (friction torque).
     */
    public double voltsForTorque(double torque) {
        double perVolt = 0;
        for (int j = 0; j < ports.length; j++) perVolt += Math.abs(driveTorque(j, 1, 0) - driveTorque(j, 0, 0));
        return torque / perVolt;
    }

    /** Coulomb friction with no faults (mechanism plus gearbox), native torque units. */
    public double staticFriction() {
        double f = coulomb;
        for (int j = 0; j < ports.length; j++) f += gearboxFriction(j);
        return f;
    }

    /** The truth kS: volts that just overcome {@link #staticFriction()}. */
    public double staticFrictionVolts() {
        return voltsForTorque(staticFriction());
    }

    // ------------------------------------------------------------------------------------------- state

    public int motorCount() {
        return ports.length;
    }

    public SimMotor motor(int i) {
        return ports[i];
    }

    /** Simulated time (s) since the plant was made. */
    public double timeS() {
        return nanos / 1e9;
    }

    /** {@link #timeS()} in nanoseconds (the clock {@code TuneIO.nanoTime} reports in the simulator). */
    public long nanoTime() {
        return nanos;
    }

    /** Mechanism position (native units). */
    public double position() {
        return pos;
    }

    /** Mechanism velocity (native units/s). */
    public double velocity() {
        return vel;
    }

    /** Motor-side position (differs from {@link #position()} only inside the backlash). */
    public double motorPosition() {
        return motorPos;
    }

    public boolean atLowerStop() {
        return !Double.isNaN(minPos) && pos <= minPos + 1e-12;
    }

    public boolean atUpperStop() {
        return !Double.isNaN(maxPos) && pos >= maxPos - 1e-12;
    }

    /**
     * Places the mechanism at rest at {@code position} (native units) and zeroes every encoder there. Call before
     * advancing; it does not move simulated time.
     */
    public SimpleMotorPlant place(double position) {
        if (Double.isNaN(position) || Double.isInfinite(position)) {
            throw new IllegalArgumentException("The starting position must be a number, got " + position + ".");
        }
        if (!Double.isNaN(minPos) && position < minPos - 1e-12) {
            throw new IllegalArgumentException("The starting position " + position + " " + units()
                    + " is below the lower hard stop (" + minPos + " " + units() + ").");
        }
        if (!Double.isNaN(maxPos) && position > maxPos + 1e-12) {
            throw new IllegalArgumentException("The starting position " + position + " " + units()
                    + " is above the upper hard stop (" + maxPos + " " + units() + ").");
        }
        pos = position;
        motorPos = position;
        encoderPos = position;
        vel = 0;
        motorVel = 0;
        placed = true;
        for (int k = 0; k < ports.length; k++) ports[k].resetEncoder(timeS(), encoderAngle(k));
        return this;
    }

    private void ensurePlaced() {
        if (placed) return;
        double p = 0;
        if (!Double.isNaN(minPos) && p < minPos) p = minPos;
        if (!Double.isNaN(maxPos) && p > maxPos) p = maxPos;
        place(p);
    }

    private double encoderAngle(int k) {
        return encoderPos * mount[k] * encoderRadPerUnit(k);
    }

    // ------------------------------------------------------------------------------------------- stepping

    /** Advances this mechanism alone by {@code seconds} in 1 ms substeps, solving {@code battery} each substep. */
    public void advance(double seconds, BatteryModel battery) {
        advanceAll(seconds, battery, 0, this);
    }

    /**
     * Advances {@code plants} together by {@code seconds} in 1 ms substeps. Each substep solves one battery voltage for
     * every motor of every plant (plus {@code otherA} amps drawn by everything else), so mechanisms sag each other.
     */
    public static void advanceAll(double seconds, BatteryModel battery, double otherA, SimpleMotorPlant... plants) {
        if (battery == null) throw new IllegalArgumentException("Simulated mechanisms need a battery model.");
        if (!(seconds >= 0) || Double.isInfinite(seconds)) {
            throw new IllegalArgumentException("Time to advance must be zero or more seconds, got " + seconds + ".");
        }
        if (plants == null || plants.length == 0) return;
        for (SimpleMotorPlant p : plants) p.ensurePlaced();
        applyBatterySag(battery, plants);
        // whole nanoseconds, so sample times are exact and every plant's clock stays in step
        long left = Math.round(seconds * 1e9);
        long sub = Math.round(SUBSTEP_S * 1e9);
        while (left > 0) {
            long n = Math.min(sub, left);
            for (SimpleMotorPlant p : plants) p.prepareInputs();
            double v = solveBattery(battery, otherA, plants);
            for (SimpleMotorPlant p : plants) p.step(n, v);
            left -= n;
        }
    }

    /**
     * {@code batterySag}: the first plant with faults sets the fault's ohms on {@code battery}. What is applied is kept
     * per battery (not per plant), so mechanisms advanced one at a time on the same battery add the sag once; it is
     * added and removed on change, and any other extra resistance a fixture set is kept.
     */
    private static void applyBatterySag(BatteryModel battery, SimpleMotorPlant[] plants) {
        for (SimpleMotorPlant p : plants) {
            if (p.faults == null) continue;
            double want = p.faults.value(SimFaults.BATTERY_SAG, 0);
            Double had = SAG_APPLIED.get(battery);
            double applied = had == null ? 0 : had;
            if (want != applied) {
                battery.setExtraOhms(Math.max(0, battery.extraOhms() - applied + want));
                SAG_APPLIED.put(battery, want);
            }
            return;
        }
    }

    /**
     * One battery voltage for every motor of {@code plants} plus {@code otherA}: {@link BatteryModel#solve(BatteryModel.Load,
     * double)}'s Newton step, which stays between zero and the open-circuit volts at any sag (a plain fixed point
     * oscillates once the battery's resistance times the motors' current slope passes 1), and sets the load the answer
     * draws.
     */
    private static double solveBattery(BatteryModel battery, double otherA, final SimpleMotorPlant[] plants) {
        return battery.solve(new BatteryModel.Load() {
            @Override
            public double currentA(double batteryVolts) {
                double total = 0;
                for (SimpleMotorPlant p : plants) total += p.batteryCurrent(batteryVolts);
                return total;
            }
        }, otherA);
    }

    private boolean on(String flag) {
        return faults != null && faults.isOn(flag);
    }

    /** Which port drives each physical motor, each motor's signed power, FLOAT state, and the belt-slip factor. */
    private void prepareInputs() {
        int n = ports.length;
        boolean swapped = on(SimFaults.SWAPPED_MOTORS) && n >= 2;
        boolean reversed = on(SimFaults.REVERSED_MOTOR);
        boolean followerReversed = on(SimFaults.FOLLOWER_REVERSED) || on(SimFaults.FOLLOWER_REVERSED_NO_ENCODER);
        boolean powered = false;
        for (int j = 0; j < n; j++) {
            int src = swapped && j < 2 ? 1 - j : j;
            source[j] = src;
            SimMotor port = ports[src];
            double p = port.drivePower() * port.directionSign();
            if (reversed) p = -p;
            if (followerReversed && j >= 1) p = -p;
            physPower[j] = p;
            physFloat[j] = p == 0 && port.zeroPowerBehavior() == SimMotor.ZeroPowerBehavior.FLOAT;
            if (p != 0) powered = true;
        }
        double f = faults == null ? 0 : Math.min(MAX_SLIP, faults.value(SimFaults.BELT_SLIP, 0));
        slip = powered && f > 0 ? 1 / (1 - f) : 1;
    }

    private double motorSpeed(int j) {
        return motorVel * mount[j] * slip;
    }

    private double batteryCurrent(double batteryVolts) {
        double total = 0;
        for (int j = 0; j < ports.length; j++) {
            double p = physPower[j];
            if (p == 0) continue;
            // the H-bridge draws power times the motor current from the battery (BatteryModel.solve's rule)
            total += p * motorCurrent(j, MotorModel.volts(p, batteryVolts), motorSpeed(j));
        }
        return total;
    }

    private void step(long stepNanos, double batteryVolts) {
        double h = stepNanos / 1e9;
        int n = ports.length;
        // motor side: torque at zero motor speed (t0m) and the linear back-EMF damping (bm), both on the motor side
        double t0m = 0, bm = 0, fcm = 0, stall = 0;
        boolean allFloat = true;
        for (int j = 0; j < n; j++) {
            physVolts[j] = MotorModel.volts(physPower[j], batteryVolts);
            fcm += gearboxFriction(j);
            stall += stallTorque(j);
            if (physFloat[j]) continue;
            allFloat = false;
            double at0 = driveTorque(j, physVolts[j], 0);
            double at1 = driveTorque(j, physVolts[j], 1);
            t0m += mount[j] * at0;
            bm += (at0 - at1) * slip;
        }
        double fcl = coulomb;
        if (on(SimFaults.FRICTIONLESS_FLOAT) && allFloat) {
            fcm = 0;
            fcl = 0;
        }
        if (faults != null) fcl += faults.value(SimFaults.BINDING, 0) * stall;
        double tl = externalTorque(pos, vel);
        double half = (backlash + faultBacklash()) / 2;

        double oldMotor = motorPos;
        if (half <= 0) {
            vel = frictionStep(vel, inertia, t0m + tl, bm + viscous, fcm + fcl, h);
            pos += vel * h;
            motorPos = pos;
            motorVel = vel;
            clampToStops();
        } else {
            stepWithBacklash(h, half, t0m, bm, fcm, tl, fcl);
        }
        encoderPos += (motorPos - oldMotor) * slip;
        nanos += stepNanos;
        double time = timeS();

        // currents (after the step, at the new speed) and encoders, per port
        for (int j = 0; j < n; j++) {
            double amps = physFloat[j] ? 0 : motorCurrent(j, physVolts[j], motorSpeed(j));
            ports[source[j]].setCurrent(amps);
        }
        boolean revEnc = on(SimFaults.REVERSED_ENCODER);
        boolean follRev = on(SimFaults.FOLLOWER_REVERSED);
        boolean follMissing = on(SimFaults.FOLLOWER_REVERSED_NO_ENCODER);
        boolean dead = on(SimFaults.ENCODER_DEAD);
        boolean wrap = on(SimFaults.VELOCITY_WRAP);
        for (int k = 0; k < n; k++) {
            int sign = (revEnc ? -1 : 1) * (follRev && k >= 1 ? -1 : 1);
            ports[k].encoderFaults(sign, dead && k == 0, follMissing && k >= 1, wrap);
            ports[k].sense(time, encoderAngle(k));
        }
    }

    /** Extra backlash from the {@code backlash} fault, converted from degrees at the encoder's shaft to native units. */
    private double faultBacklash() {
        if (faults == null) return 0;
        double deg = faults.value(SimFaults.BACKLASH, 0);
        return deg <= 0 ? 0 : Math.toRadians(deg) / encoderRadPerUnit(0);
    }

    /**
     * Two bodies (motor side and mechanism) with play of {@code 2 * half} between them. In contact and pressing together,
     * they move as one (friction combined, so a held load stays held); otherwise each moves alone and an inelastic
     * contact merges their speeds when the play closes.
     */
    private void stepWithBacklash(double h, double half, double t0m, double bm, double fcm, double tl, double fcl) {
        double jm = Math.max(BACKLASH_MOTOR_INERTIA_FRACTION * inertia, 10 * h * bm);
        double jl = inertia;
        double gap = motorPos - pos;
        boolean plus = gap >= half - 1e-12;
        boolean minus = gap <= -half + 1e-12;
        double am = (t0m - bm * motorVel) / jm;
        double al = (tl - viscous * vel) / jl;
        if ((plus && am >= al) || (minus && am <= al)) {
            double w = (jm * motorVel + jl * vel) / (jm + jl);
            w = frictionStep(w, jm + jl, t0m + tl, bm + viscous, fcm + fcl, h);
            motorVel = w;
            vel = w;
            motorPos += w * h;
            pos += w * h;
        } else {
            motorVel = frictionStep(motorVel, jm, t0m, bm, fcm, h);
            vel = frictionStep(vel, jl, tl, viscous, fcl, h);
            motorPos += motorVel * h;
            pos += vel * h;
            gap = motorPos - pos;
            if (gap > half || gap < -half) {
                double edge = gap > half ? half : -half;
                double excess = gap - edge;
                if ((motorVel - vel) * excess > 0) {
                    double w = (jm * motorVel + jl * vel) / (jm + jl);
                    motorVel = w;
                    vel = w;
                }
                motorPos -= excess * jl / (jm + jl);
                pos += excess * jm / (jm + jl);
            }
        }
        // hard stops hold the mechanism; the motor side can still take up the play, then stops against it
        clampToStops();
        if (motorPos > pos + half) {
            motorPos = pos + half;
            if (motorVel > vel) motorVel = vel;
        } else if (motorPos < pos - half) {
            motorPos = pos - half;
            if (motorVel < vel) motorVel = vel;
        }
    }

    private void clampToStops() {
        if (!Double.isNaN(minPos) && pos < minPos) {
            pos = minPos;
            if (vel < 0) vel = 0;
        }
        if (!Double.isNaN(maxPos) && pos > maxPos) {
            pos = maxPos;
            if (vel > 0) vel = 0;
        }
        if (backlash <= 0 && faultBacklash() <= 0) {
            motorPos = pos;
            motorVel = vel;
        }
    }

    /**
     * One substep of {@code J dw/dt = t0 - b w - fc sign(w)}, implicit in the linear damping {@code b} (stable at any
     * inertia) and with static friction: from rest it moves only when {@code |t0| > fc}, and friction never reverses the
     * motion (a sign change stops it for this substep).
     */
    static double frictionStep(double w, double inertia, double t0, double b, double fc, double h) {
        if (Math.abs(w) <= REST) {
            if (Math.abs(t0) <= fc) return 0;
            return h * (t0 - fc * Math.signum(t0)) / (inertia + h * b);
        }
        double s = Math.signum(w);
        double w2 = (inertia * w + h * (t0 - fc * s)) / (inertia + h * b);
        return Math.signum(w2) != s ? 0 : w2;
    }
}
