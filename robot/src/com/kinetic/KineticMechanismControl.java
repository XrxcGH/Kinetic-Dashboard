// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.auto.KineticCommands;

import java.util.Locale;

/**
 * A mechanism controller: motion profile, feedforward, PID, and limits in volts, turned into a motor power with the
 * battery voltage. It publishes its readouts through {@link Kinetic#mechanism(String)} under the same name, so the app's
 * graphs, tuners, and Mechanisms page find them.
 *
 * <pre>
 *   KineticMechanismControl lift = new KineticMechanismControl("Lift", KineticMechanismControl.Type.LIFT)
 *           .units("in").ticksPerUnit(TICKS_PER_IN).softLimits(0, 30).maxPower(0.9).tolerance(0.5)
 *           .profile(30, 60);
 *   lift.gains().gravity(KineticGains.Gravity.STATIC);
 *   // every loop:
 *   lift.gains().set(KP, KI, KD, KS, KV, KA, KG);
 *   motor.setPower(lift.update(motor.getCurrentPosition(), motor.getVelocity(), battery()));
 * </pre>
 *
 * <p><b>Run the motor in RUN_WITHOUT_ENCODER.</b> In RUN_USING_ENCODER or RUN_TO_POSITION, setPower is a request to the
 * hub's own loop, and the two loops stack.
 *
 * <p>Each loop ({@link #update(double, double, double)}): positions and velocities arrive in encoder ticks and are
 * converted with {@link #ticksPerUnit(double)}; the hub's 16-bit velocity is unwrapped against the position change; the
 * battery reading is filtered (a reading of 0 or less, or NaN, keeps the last good value, or 12 V before the first);
 * the profile (when set) steps toward the goal; volts = feedforward + P + I + D (I clamped to
 * {@link #integralLimit(double)} and reset by {@link #stop()} and a new goal; D is kD·(velocityRef − velocity) while a
 * profile runs, else kD·(−velocity)); power = volts ÷ battery, clamped to ±{@link #maxPower(double)} and 0 toward a
 * blocked direction. Then Setpoint, Goal (profiled moves only), Measured, Output, AtTarget, Error, Velocity, and
 * AppliedVolts are published with one send.
 *
 * <p>Options for special mechanisms: {@link #continuous(double)} takes the shortest way around for a turret on a slip
 * ring; {@link #velocityRamp(double)} limits how fast a speed target changes (flywheels and rollers);
 * {@link #bangBang(boolean, double)} drives a flywheel at full power below its target and with scaled feedforward
 * above it; and {@link #atSpeedBand(double, double, double)} gives a flywheel a different AtTarget band below and above
 * its target.
 *
 * <p><b>Bang-bang needs FLOAT.</b> Set the flywheel motor's zero-power behavior to FLOAT before turning on
 * {@link #bangBang(boolean, double)}. With BRAKE, the motor brakes whenever the controller sends less power and
 * fights the controller. Bang-bang never sends reverse power. The Check step of Kinetic Mechanism
 * Tuning verifies the zero-power behavior.
 *
 * <p><b>Competition mode.</b> The control math always runs (matches need it); only publishing and app edits of live
 * gains stop.
 *
 * <p>One instance per mechanism, used from one thread (the OpMode thread). No allocation per loop in the controller;
 * publishing a changed value costs what any Kinetic put costs. Never throws.
 */
public final class KineticMechanismControl {
    /** What the mechanism is; sets the app's labels and drawing, and whether Measured shows position or speed. */
    public enum Type {
        LIFT, ARM, TURRET, FLYWHEEL, ROLLER;

        /** Flywheels and rollers are speed mechanisms (Measured is their velocity). */
        boolean spins() {
            return this == FLYWHEEL || this == ROLLER;
        }
    }

    /** The battery volts used before the first good reading. */
    static final double DEFAULT_BATTERY = 12.0;
    /** A hub's velocity register is 16 bits: a reading can be off by a multiple of this. */
    static final double VELOCITY_WRAP = 65536.0;
    /** The bang-bang feedforward scale used when none (or NaN) is given. */
    static final double DEFAULT_BANG_SCALE = 0.9;
    private static final int IDLE = 0, POSITION = 1, VELOCITY = 2, POWER = 3;

    private final String name;
    private final Type type;
    private final String typeName;
    private final KineticMechanism mech;
    private final KineticGains ownGains = new KineticGains();
    private KineticGains gains = ownGains;

    // setup
    private String units = "ticks";
    private double ticksPerUnit = 1;
    private double softMin = Double.NaN, softMax = Double.NaN;
    private double maxPower = 1;
    private double tolerance = Double.NaN;
    private KineticProfile profile;
    private double batteryTau = 0.5;
    private double integralLimit = 2;
    private double period = Double.NaN;
    private double rampAccel = Double.NaN;
    private boolean bangBang;
    private double bangScale = DEFAULT_BANG_SCALE;
    private double bandBelow = Double.NaN, bandAbove = Double.NaN, bandFloor;
    private boolean metaDirty = true;

    // commands
    private int mode = IDLE;
    private double goal = Double.NaN, velocityTarget, powerCommand;
    private boolean blockedForward, blockedReverse;
    private boolean seedProfile = true;
    private boolean seedRamp = true;

    // state
    private double rampRef;
    private double goalRef = Double.NaN;
    private double lastTimeS;
    private boolean haveTime;
    private double lastPosTicks;
    private boolean havePos;
    private double lastVel;
    private boolean haveVel;
    private double battery = DEFAULT_BATTERY;
    private boolean haveBattery, warnedBattery;
    private double integral;

    // readouts (from the last update)
    private double position, velocity, setpoint = Double.NaN, error, appliedVolts, power;
    private boolean atTarget;

    /** A controller named like its {@link Kinetic#mechanism(String)} topics. Also {@link Kinetic#mechanismControl}. */
    public KineticMechanismControl(String name, Type type) {
        this.name = name;
        this.type = type;
        this.typeName = type == null ? null : type.name().toLowerCase(Locale.ROOT);
        this.mech = Kinetic.mechanism(name);
    }

    /** The name given to the constructor. */
    public String name() {
        return name;
    }

    /** The type given to the constructor. */
    public Type type() {
        return type;
    }

    // ------------------------------------------------------------------------------------------------ setup (once)

    /** The mechanism unit for positions: "in", "deg", "rev", or "ticks" (default "ticks"). */
    public KineticMechanismControl units(String unit) {
        String u = unit == null || unit.trim().isEmpty() ? "ticks" : unit.trim();
        if (!u.equals(units)) {
            units = u;
            metaDirty = true;
        }
        return this;
    }

    /** Encoder ticks per mechanism unit (default 1). Positions passed to update() are in TICKS. 0 or NaN is ignored. */
    public KineticMechanismControl ticksPerUnit(double t) {
        if (t != 0 && !Double.isNaN(t) && !Double.isInfinite(t)) ticksPerUnit = t;
        return this;
    }

    /**
     * Travel limits in mechanism units: goals are clamped inside them, and power() does not push past them (NaN = open).
     * Not used while {@link #continuous(double)} is on.
     */
    public KineticMechanismControl softLimits(double min, double max) {
        double lo = min, hi = max;
        if (!Double.isNaN(lo) && !Double.isNaN(hi) && lo > hi) {
            lo = max;
            hi = min;
        }
        softMin = lo;
        softMax = hi;
        if (!Double.isNaN(goal)) goal = clampGoal(goal);
        metaDirty = true;
        return this;
    }

    /** Largest |power| sent to the motor, 0..1 (default 1.0). */
    public KineticMechanismControl maxPower(double p) {
        if (!Double.isNaN(p)) maxPower = Math.min(1, Math.abs(p));
        return this;
    }

    /**
     * The AtTarget band: |goal − measured| within this (in units per second for a speed target). Without a tolerance,
     * atTarget() is always false. A FLYWHEEL with {@link #atSpeedBand(double, double, double)} uses that band for speed
     * targets instead.
     */
    public KineticMechanismControl tolerance(double t) {
        tolerance = t >= 0 ? t : Double.NaN;
        return this;
    }

    /**
     * A trapezoid motion profile for position moves (units per second, and per second squared). 0 or less turns it off:
     * the reference jumps to the goal.
     */
    public KineticMechanismControl profile(double maxVelocity, double maxAcceleration) {
        if (!(maxVelocity > 0) || !(maxAcceleration > 0)) {
            profile = null;
            return this;
        }
        if (profile == null) {
            profile = new KineticProfile(maxVelocity, maxAcceleration);
            seedProfile = true;
        } else {
            profile.constraints(maxVelocity, maxAcceleration);
        }
        return this;
    }

    /** Time constant of the battery filter in seconds (default 0.5); 0 or less uses each good reading as it is. */
    public KineticMechanismControl batteryFilter(double tauSeconds) {
        if (!Double.isNaN(tauSeconds)) batteryTau = tauSeconds;
        return this;
    }

    /** Largest |I term| in volts (default 2); 0 turns the integral off. */
    public KineticMechanismControl integralLimit(double volts) {
        if (!Double.isNaN(volts)) {
            integralLimit = Math.abs(volts);
            integral = clamp(integral, integralLimit);
        }
        return this;
    }

    /**
     * Makes positions wrap every {@code periodUnits} (for example 360 for a turret in degrees on a slip ring). A goTo
     * then takes the shortest way around: from 350 to 10 it moves 20 forward, not 340 back. The error and AtTarget use
     * the wrapped distance, while position() keeps counting past one turn. Soft limits do not apply while it is on
     * (a slip ring has no end stops). Meant for TURRET. 0 or less, or NaN, turns it off.
     */
    public KineticMechanismControl continuous(double periodUnits) {
        period = periodUnits > 0 && !Double.isInfinite(periodUnits) ? periodUnits : Double.NaN;
        return this;
    }

    /**
     * Limits how fast the speed target of {@link #velocity(double)} changes, in units per second squared: the
     * reference starts from the measured speed and moves toward the target at most this fast, and its rate goes into
     * the kA feedforward. AtTarget waits until the reference reaches the target. Meant for FLYWHEEL and ROLLER.
     * 0 or less, or NaN, turns it off (the reference jumps to the target).
     */
    public KineticMechanismControl velocityRamp(double maxAccel) {
        boolean on = maxAccel > 0 && !Double.isInfinite(maxAccel);
        if (on && !(rampAccel > 0)) seedRamp = true;
        rampAccel = on ? maxAccel : Double.NaN;
        return this;
    }

    /**
     * Bang-bang speed control for a FLYWHEEL (ignored on other types): full power (up to maxPower) while the measured
     * speed is below the reference, otherwise {@code feedforwardScale} times the feedforward volts. It never sends
     * reverse power, and a target of 0 or less sends 0. P, I, and D are not used while it is on.
     *
     * <p>Set the motor's zero-power behavior to FLOAT first: with BRAKE, the motor brakes between pulses and fights
     * the controller.
     *
     * @param on               true turns bang-bang on, false goes back to feedforward plus PID
     * @param feedforwardScale the share of the feedforward used above the target (NaN uses 0.9; below 0 uses 0)
     */
    public KineticMechanismControl bangBang(boolean on, double feedforwardScale) {
        bangBang = on;
        if (Double.isNaN(feedforwardScale) || Double.isInfinite(feedforwardScale)) bangScale = DEFAULT_BANG_SCALE;
        else bangScale = Math.max(0, feedforwardScale);
        if (on) integral = 0;
        if (on && type != Type.FLYWHEEL) {
            Kinetic.logOnce("mechanismControl-bangBang:" + name, "warn", "Kinetic mechanism " + name
                    + ": bang-bang works only on a FLYWHEEL, so it is ignored here");
        }
        return this;
    }

    /**
     * A FLYWHEEL's AtTarget band, different below and above the speed target (ignored on other types, which use
     * {@link #tolerance(double)}). AtTarget is true when the speed is short of the target by at most
     * max(belowFrac × |target|, floor) and over it by at most max(aboveFrac × |target|, floor). For example,
     * {@code atSpeedBand(0.05, 0.10, 20)} at 1000 ticks/s accepts 950 to 1100. It replaces the tolerance for speed
     * targets. A negative or NaN argument turns the band off.
     *
     * @param belowFrac the band below the target, as a fraction of the target speed
     * @param aboveFrac the band above the target, as a fraction of the target speed
     * @param floor     the smallest band on each side, in units per second (so low targets still have a band)
     */
    public KineticMechanismControl atSpeedBand(double belowFrac, double aboveFrac, double floor) {
        if (belowFrac >= 0 && aboveFrac >= 0 && floor >= 0
                && !Double.isInfinite(belowFrac) && !Double.isInfinite(aboveFrac) && !Double.isInfinite(floor)) {
            bandBelow = belowFrac;
            bandAbove = aboveFrac;
            bandFloor = floor;
        } else {
            bandBelow = Double.NaN;
            bandAbove = Double.NaN;
            bandFloor = 0;
        }
        return this;
    }

    /**
     * Uses these gains (for example from {@link Kinetic#gains(String, KineticGains)}, whose app edits update() then
     * copies in). Null goes back to the controller's own gains, which are not linked to the app.
     */
    public KineticMechanismControl useGains(KineticGains g) {
        gains = g == null ? ownGains : g;
        if (gains.bound()) metaDirty = true; // label the gain topics with this mechanism's units
        return this;
    }

    /** The gains in use: the controller's own (not linked to the app) unless {@link #useGains} gave others. */
    public KineticGains gains() {
        return gains;
    }

    // ------------------------------------------------------------------------------------------------ per loop

    /** Moves to this position (mechanism units, clamped to the soft limits). NaN is ignored. */
    public KineticMechanismControl goTo(double position) {
        if (Double.isNaN(position) || Double.isInfinite(position)) return this;
        double g = clampGoal(position);
        if (mode != POSITION) {
            mode = POSITION;
            integral = 0;
            seedProfile = true;
            atTarget = false;
        } else if (!Kinetic.sameBits(g, goal)) {
            integral = 0;
            atTarget = false;
        }
        goal = g;
        return this;
    }

    /** Holds this speed in mechanism units per second (ticks per second when the units are "ticks"). NaN is ignored. */
    public KineticMechanismControl velocity(double unitsPerSecond) {
        if (Double.isNaN(unitsPerSecond) || Double.isInfinite(unitsPerSecond)) return this;
        if (mode != VELOCITY || !Kinetic.sameBits(unitsPerSecond, velocityTarget)) {
            integral = 0;
            atTarget = false;
        }
        if (mode != VELOCITY) seedRamp = true;
        mode = VELOCITY;
        velocityTarget = unitsPerSecond;
        return this;
    }

    /** Open loop: this power (clamped to ±maxPower; 0 toward a blocked direction or past a soft limit). */
    public KineticMechanismControl power(double p) {
        if (mode != POWER) {
            integral = 0;
            atTarget = false;
        }
        mode = POWER;
        powerCommand = Double.isNaN(p) ? 0 : p;
        return this;
    }

    /**
     * Stops driving: power 0 until the next goTo, velocity, or power. Resets the integral and forgets the last position,
     * so a zero set right after stop() (homing) is not read as motion by the velocity unwrap.
     */
    public KineticMechanismControl stop() {
        mode = IDLE;
        integral = 0;
        seedProfile = true;
        seedRamp = true;
        atTarget = false;
        havePos = false;
        haveVel = false;
        return this;
    }

    /** True blocks positive power (for example a limit switch at the top). Stays until called again: call every loop. */
    public KineticMechanismControl limitForward(boolean blocked) {
        blockedForward = blocked;
        return this;
    }

    /** True blocks negative power (for example a limit switch at the bottom). Stays until called again. */
    public KineticMechanismControl limitReverse(boolean blocked) {
        blockedReverse = blocked;
        return this;
    }

    /**
     * Runs one loop and returns the motor power. Position in encoder ticks, velocity in ticks per second (the hub's
     * getVelocity()), battery in volts. The time step comes from the auto clock ({@code KineticCommands.nowS()}: the
     * system clock on a robot, the simulator's clock in the simulator).
     */
    public double update(double positionTicks, double velocityTicksPerSec, double batteryVolts) {
        double now = KineticCommands.nowS();
        double dt = haveTime ? now - lastTimeS : 0;
        lastTimeS = now;
        haveTime = true;
        return update(positionTicks, velocityTicksPerSec, batteryVolts, dt);
    }

    /** Same as {@link #update(double, double, double)} with the time step given (seconds). */
    public double update(double positionTicks, double velocityTicksPerSec, double batteryVolts, double dtSeconds) {
        try {
            return step(positionTicks, velocityTicksPerSec, batteryVolts, dtSeconds);
        } catch (Throwable t) {
            Kinetic.failOnce("mechanismControl.update", name, t);
            power = 0;
            appliedVolts = 0;
            return 0;
        }
    }

    private double step(double posTicks, double velTicks, double batteryVolts, double dtSeconds) {
        double rawDt = dtSeconds > 0 && !Double.isInfinite(dtSeconds) ? dtSeconds : 0;
        double dt = Math.min(rawDt, KineticProfile.MAX_DT);
        double batt = filterBattery(batteryVolts, rawDt);
        if (Double.isNaN(posTicks) || Double.isInfinite(posTicks)) {
            // no position: drive nothing this loop
            power = 0;
            appliedVolts = 0;
            atTarget = false;
            publish(Double.NaN);
            return 0;
        }

        // 1-2. measured state in mechanism units; unwrap the 16-bit hub velocity against the position change
        double vTicks = velTicks;
        if (havePos && rawDt > 0) {
            double est = (posTicks - lastPosTicks) / rawDt;
            if (Double.isNaN(vTicks) || Double.isInfinite(vTicks)) vTicks = est;
            else vTicks += Math.rint((est - vTicks) / VELOCITY_WRAP) * VELOCITY_WRAP;
        } else if (Double.isNaN(vTicks) || Double.isInfinite(vTicks)) {
            vTicks = 0;
        }
        lastPosTicks = posTicks;
        havePos = true;
        position = posTicks / ticksPerUnit;
        velocity = vTicks / ticksPerUnit;
        double accel = haveVel && rawDt > 0 ? (velocity - lastVel) / rawDt : 0;
        lastVel = velocity;
        haveVel = true;

        KineticGains g = gains;
        if (g != ownGains) g.poll(); // app edits of live gains (no-op in competition mode)

        // 3-5. reference, volts, power
        double volts = 0, out;
        boolean rampDone = true;
        error = 0;
        setpoint = Double.NaN;
        goalRef = goal;
        if (mode == POSITION) {
            double vRef = 0, aRef = 0, ref;
            boolean wraps = period > 0;
            KineticProfile p = profile;
            if (p != null) {
                if (seedProfile) {
                    p.reset(position, velocity);
                    seedProfile = false;
                }
                // continuous: the goal nearest the profile's reference (stable once the move has started)
                if (wraps) goalRef = nearest(goal, p.position());
                p.goal(goalRef);
                p.step(dt);
                ref = p.position();
                vRef = p.velocity();
                aRef = p.acceleration();
            } else {
                if (wraps) goalRef = nearest(goal, position);
                ref = goalRef;
            }
            setpoint = ref;
            error = ref - position;
            integral = clamp(integral + g.kI() * error * dt, integralLimit);
            double d = p != null ? g.kD() * (vRef - velocity) : -g.kD() * velocity;
            volts = g.feedforwardVolts(position, vRef, aRef, error) + g.kP() * error + integral + d;
            out = volts / batt;
        } else if (mode == VELOCITY) {
            double vRef = velocityTarget, aRef = 0;
            if (rampAccel > 0) {
                if (seedRamp) {
                    rampRef = velocity;
                    seedRamp = false;
                }
                double prev = rampRef, maxStep = rampAccel * dt, diff = velocityTarget - prev;
                rampRef = diff > maxStep ? prev + maxStep : diff < -maxStep ? prev - maxStep : velocityTarget;
                vRef = rampRef;
                aRef = dt > 0 ? (rampRef - prev) / dt : 0;
                rampDone = rampRef == velocityTarget;
            } else {
                seedRamp = true;
            }
            setpoint = vRef;
            error = vRef - velocity;
            if (bangBang && type == Type.FLYWHEEL) {
                // full forward below the reference, scaled feedforward at or above it, never reverse
                integral = 0;
                if (!(velocityTarget > 0) || !(vRef > 0)) {
                    out = 0;
                } else if (velocity < vRef) {
                    out = maxPower;
                } else {
                    volts = bangScale * g.feedforwardVolts(position, vRef, aRef, error);
                    out = volts > 0 ? volts / batt : 0;
                }
            } else {
                integral = clamp(integral + g.kI() * error * dt, integralLimit);
                volts = g.feedforwardVolts(position, vRef, aRef, error) + g.kP() * error + integral
                        + g.kD() * (aRef - accel);
                out = volts / batt;
            }
        } else if (mode == POWER) {
            out = powerCommand;
            if (!(period > 0)) {
                if (out > 0 && !Double.isNaN(softMax) && position >= softMax) out = 0;
                if (out < 0 && !Double.isNaN(softMin) && position <= softMin) out = 0;
            }
        } else {
            out = 0;
        }
        if (Double.isNaN(out)) out = 0;
        out = clamp(out, maxPower);
        if ((out > 0 && blockedForward) || (out < 0 && blockedReverse)) out = 0;
        power = out;
        appliedVolts = out * batt;

        // at target
        boolean at = false;
        if (!Double.isNaN(tolerance)) {
            if (mode == POSITION) {
                KineticProfile p = profile;
                double dist = period > 0 ? wrap(goal - position) : goal - position;
                at = (p == null || p.finished()) && Math.abs(dist) <= tolerance;
            } else if (mode == VELOCITY && !bandOn()) {
                at = rampDone && Math.abs(velocityTarget - velocity) <= tolerance;
            }
        }
        if (mode == VELOCITY && bandOn()) {
            double mag = Math.abs(velocityTarget);
            double below = Math.max(bandBelow * mag, bandFloor), above = Math.max(bandAbove * mag, bandFloor);
            double over = velocityTarget < 0 ? velocityTarget - velocity : velocity - velocityTarget;
            at = rampDone && over >= -below && over <= above;
        }
        atTarget = at;

        // 6. publish (skipped in competition mode)
        publish(vTicks);
        return out;
    }

    private double filterBattery(double v, double dt) {
        if (v > 0 && !Double.isInfinite(v)) {
            if (!haveBattery || !(batteryTau > 0)) {
                battery = v;
                haveBattery = true;
            } else if (dt > 0) {
                battery += (v - battery) * (dt / (batteryTau + dt));
            }
        } else if (!haveBattery && !warnedBattery) {
            warnedBattery = true;
            Kinetic.logOnce("mechanismControl-battery:" + name, "warn", "Kinetic mechanism " + name
                    + ": no battery reading yet (got " + v + "); using 12 V until a good one arrives");
        }
        return battery;
    }

    private void publish(double velocityTicks) {
        if (name == null || Kinetic.off()) return;
        KineticMechanism m = mech;
        if (metaDirty) {
            metaDirty = false;
            boolean spins = type != null && type.spins();
            m.units(spins ? units + "/s" : units);
            m.describe(typeName, units, softMin, softMax);
            if (gains.bound()) gains.labelUnits(units, spins);
        }
        boolean spins = type != null && type.spins();
        if (mode == POSITION || mode == VELOCITY) {
            m.setpoint(setpoint).error(error);
            if (mode == POSITION && profile != null) m.goal(goalRef);
        }
        double measured = mode == VELOCITY || (mode != POSITION && spins) ? velocity : position;
        m.measured(measured).output(power).appliedVolts(appliedVolts).atTarget(atTarget);
        if (!Double.isNaN(velocityTicks)) m.velocity(velocityTicks);
        m.send();
    }

    /** The at-speed band applies: set, and the mechanism is a flywheel. */
    private boolean bandOn() {
        return !Double.isNaN(bandBelow) && type == Type.FLYWHEEL;
    }

    /**
     * The copy of target (plus or minus whole periods) nearest ref: the shortest way around a continuous mechanism.
     * Written as target plus whole periods so the result keeps the same bits from loop to loop while ref moves.
     */
    private double nearest(double target, double ref) {
        return target - period * Math.floor((target - ref) / period + 0.5);
    }

    /** d wrapped into [−period/2, period/2): the shortest signed distance around a continuous mechanism. */
    private double wrap(double d) {
        return d - period * Math.floor(d / period + 0.5);
    }

    private double clampGoal(double g) {
        if (period > 0) return g; // continuous: no end stops
        if (!Double.isNaN(softMin) && g < softMin) return softMin;
        if (!Double.isNaN(softMax) && g > softMax) return softMax;
        return g;
    }

    private static double clamp(double v, double limit) {
        if (v > limit) return limit;
        if (v < -limit) return -limit;
        return v;
    }

    // ------------------------------------------------------------------------------------------------ readouts

    /** Measured position in mechanism units (last update). */
    public double position() {
        return position;
    }

    /** Measured velocity in mechanism units per second (last update; the hub reading unwrapped). */
    public double velocity() {
        return velocity;
    }

    /**
     * The reference of the last update: the profile's moving position, the goal, or the speed target (its ramped value
     * with velocityRamp); NaN when idle.
     */
    public double setpoint() {
        return setpoint;
    }

    /**
     * The final target: the goal of goTo (clamped to the soft limits unless continuous) or the speed of velocity(); NaN
     * before either.
     */
    public double goal() {
        return mode == VELOCITY ? velocityTarget : goal;
    }

    /** Reference − measured (the profile reference when profiled, else the goal); 0 when idle or open loop. */
    public double error() {
        return error;
    }

    /**
     * True when the measured value is within the tolerance (or a flywheel's at-speed band) of the goal and the profile
     * or speed ramp finished. False after a new goal until an update confirms it, when idle or open loop, and when no
     * tolerance or band was set.
     */
    public boolean atTarget() {
        return atTarget;
    }

    /** The volts sent (power times the filtered battery volts). */
    public double appliedVolts() {
        return appliedVolts;
    }

    /** The power returned by the last update. */
    public double power() {
        return power;
    }

    /** Seconds until the profile reaches the goal (0 without a profile or when not moving to a position). */
    public double timeLeft() {
        KineticProfile p = profile;
        if (mode != POSITION || p == null) return 0;
        if (seedProfile) return 0; // not started yet: known after the first update
        return p.timeLeft();
    }

    /** The {@link KineticMechanism} it publishes through (same name). */
    public KineticMechanism mechanism() {
        return mech;
    }

    @Override
    public String toString() {
        return "KineticMechanismControl(" + name + ", " + type + ")";
    }
}
