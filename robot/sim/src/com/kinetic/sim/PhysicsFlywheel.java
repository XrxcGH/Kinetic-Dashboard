// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.KineticGains;
import com.kinetic.KineticMechanismControl;
import com.kinetic.KineticTopic;
import com.kinetic.core.DeviceInfo;
import com.kinetic.sim.DemoConstants.Hardware;
import com.kinetic.sim.DemoConstants.Shooter;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;

import java.util.Map;

import static com.kinetic.sim.SimMath.clamp;
import static com.kinetic.sim.SimMath.round3;

/**
 * {@code --physics-flywheel}: the demo's {@code flywheel} on a {@link FlywheelLoad.Plant} (a {@link SimpleMotorPlant}
 * whose game pieces take energy and momentum from it) on a {@link BatteryModel} (the mechanisms profile's battery when
 * it runs, so the plants sag each other), held at the demo's targets by {@code KineticMechanismControl} with the live
 * gains {@code Kinetic.gains("Flywheel")} (defaults from the plant's truth). RUN_WITHOUT_ENCODER only: the simulator
 * has no hub velocity loop, so the motor refuses power in any other mode and stays stopped.
 *
 * <p>A hood servo ({@link #HOOD}) is the second output of the demo's shot table: the robot code sets it from the
 * range ({@link #hoodTable}), the Device Tester can move it. Each ball that leaves publishes
 * {@link #EXIT_SPEED} (m/s) and is a hit when the wheel was within {@link #HIT_BAND_FRAC} of the shot table's speed
 * for the range and the hood within {@link #HOOD_TOLERANCE} of the hood table ({@link #HITS} counts hits since
 * INIT). Synthetic values only. Sim thread only, except under the physics lock.
 */
final class PhysicsFlywheel {
    /** The catalog motor; a bare 6000 RPM estimate stands in when the catalog lacks it. */
    static final String MOTOR_ID = "gobilda-5203-6000";
    static final String HOOD = "hood", CONTROL = "Flywheel", EXIT_SPEED = "Sim/Shooter/ExitSpeed",
            HITS = "Sim/Shooter/Hits";
    /** The hood's position at rest, at the shot table's nearest and farthest rows, and the hit tolerance. */
    static final double HOOD_REST = 0.5, HOOD_NEAR = 0.35, HOOD_FAR = 0.65, HOOD_TOLERANCE = 0.05;
    /** A ball hits when the wheel speed it met is within this fraction of the shot table's speed. */
    static final double HIT_BAND_FRAC = 0.08;
    /** The default proportional gain (volts per tick/s of error). */
    static final double DEFAULT_KP = 0.03;

    final Object lock;
    final BatteryModel battery;
    final SimMotor motor;
    final FlywheelLoad.Plant plant;
    final KineticMechanismControl control;
    final double ticksPerRad;
    int hits;
    private double lastPower;
    private KineticTopic exitTopic, hitsTopic;

    /** The flywheel with motors from {@code catalog} (null: built-in), on {@code rig}'s battery (null: its own). */
    PhysicsFlywheel(MotorModel.Catalog catalog, MechanismRig rig) {
        MotorModel.Catalog c = catalog == null ? MotorModel.Catalog.builtInOnly() : catalog;
        MotorModel m = c.find(MOTOR_ID);
        if (m == null) {
            m = new MotorModel(MOTOR_ID, "goBILDA", "5203 series bare motor (6000 RPM)", 6000,
                    1.47 * MotorModel.NM_PER_KG_CM, 9.2, 0.25, 12, 28, "", MotorModel.ESTIMATE, 1, 1);
        }
        motor = new SimMotor(Hardware.FLYWHEEL, m);
        plant = new FlywheelLoad.Plant(MechanismRig.LAUNCHER_INERTIA, new FlywheelLoad(), motor);
        plant.viscous(MechanismRig.LAUNCHER_VISCOUS);
        if (rig != null) plant.faults(rig.faults);
        lock = rig != null ? rig.lock : new Object();
        battery = rig != null ? rig.battery : new BatteryModel();
        ticksPerRad = plant.countsPerUnit(0);
        control = new KineticMechanismControl(CONTROL, KineticMechanismControl.Type.FLYWHEEL).units("ticks")
                .maxPower(1).atSpeedBand(Shooter.AT_SPEED_BELOW_FRAC, Shooter.AT_SPEED_ABOVE_FRAC,
                        Shooter.AT_SPEED_FLOOR_TPS);
        teamInit();
    }

    /** The hood servo's configuration entry (a positional servo on the Control Hub). */
    static DeviceInfo hoodDevice() {
        return new DeviceInfo(HOOD, "Servo", "com.qualcomm.robotcore.hardware.ServoImplEx", "Control Hub, servo port 4",
                4);
    }

    /**
     * The hood position the robot code sets for {@code rangeIn}: a straight line across the shot table's rows, held
     * at its ends.
     */
    static double hoodTable(double rangeIn) {
        double[][] t = Shooter.SHOT_TABLE;
        double near = t.length > 0 ? t[0][0] : 24, far = t.length > 1 ? t[t.length - 1][0] : near + 24;
        double f = clamp((rangeIn - near) / Math.max(1e-6, far - near), 0, 1);
        return HOOD_NEAR + f * (HOOD_FAR - HOOD_NEAR);
    }

    /** The flywheel as a plant-backed motor ({power, position, velocity, amps}) and the hood servo. */
    void addDevices(Map<String, double[]> motors, Map<String, double[]> servos) {
        motors.put(Hardware.FLYWHEEL, new double[MechanismRig.AMPS + 1]);
        servos.put(HOOD, new double[]{HOOD_REST});
    }

    /** The live gains (defaults from the plant: volts per tick/s) and the shot topics. */
    void setUpTopics() {
        double radPerTick = 1 / ticksPerRad;
        MotorModel m = motor.motor();
        double emf = m.count * m.gearing * m.ktNmPerAmp * (m.currentPerMotorA(0, 0) - m.currentPerMotorA(0, 1));
        double kV = plant.voltsForTorque(emf + MechanismRig.LAUNCHER_VISCOUS) * radPerTick;
        double kA = plant.voltsForTorque(plant.inertia()) * radPerTick;
        KineticGains g = new KineticGains().pid(DEFAULT_KP, 0, 0)
                .feedforward(round3(plant.staticFrictionVolts()), round5(kV), round5(kA), 0);
        control.useGains(Kinetic.gains(CONTROL, g));
        exitTopic = Kinetic.topic(EXIT_SPEED).group("Shooter").units("m/s")
                .description("Exit speed of the last game piece the simulated flywheel launched.");
        hitsTopic = Kinetic.topic(HITS).group("Shooter")
                .description("Game pieces since INIT that left at the shot table's speed with the hood set right.");
    }

    static double round5(double v) {
        return Math.round(v * 1e5) / 1e5;
    }

    /**
     * The robot code's init(): RUN_WITHOUT_ENCODER, power 0, FLOAT (a flywheel coasts), the controller reset, balls
     * left from the last run forgotten, and hits 0 (published once the topics exist).
     */
    void teamInit() {
        synchronized (lock) {
            try {
                motor.setMode(SimMotor.RunMode.RUN_WITHOUT_ENCODER);
                motor.setPower(0);
                motor.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
            } catch (RuntimeException ignored) {
                // a refused setting keeps its value
            }
            plant.load().clear();
        }
        control.stop();
        hits = 0;
        if (hitsTopic != null) hitsTopic.put(0);
    }

    /**
     * Drives the motor for one step of {@code dt} seconds (the Device Tester's {@code testerPower} while it runs,
     * else the controller toward {@code targetTps}, or power 0 for a target of 0, so the wheel coasts), then advances
     * the plant with {@code otherA} amps of other load on the battery. Returns the power sent.
     */
    double step(double dt, boolean tester, double testerPower, double targetTps, double otherA) {
        double power;
        if (tester) {
            power = clamp(testerPower, -1, 1);
        } else {
            double pos, vel, volts;
            synchronized (lock) {
                pos = motor.getCurrentPosition();
                vel = motor.getVelocity();
                volts = battery.volts();
            }
            if (targetTps > 0) control.velocity(targetTps);
            else control.stop();
            power = control.update(pos, vel, volts, dt); // outside the lock: it publishes its topics
        }
        synchronized (lock) {
            try {
                motor.setPower(power);
            } catch (RuntimeException e) {
                power = 0; // a mode the simulator does not drive: the motor stays stopped
            }
            lastPower = power;
            SimpleMotorPlant.advanceAll(dt, battery, otherA, plant);
        }
        return power;
    }

    /** One ball goes in (false when it jams). */
    boolean feed() {
        synchronized (lock) {
            return plant.load().feed();
        }
    }

    /** The oldest launched ball not published yet, or null. */
    FlywheelLoad.Shot poll() {
        synchronized (lock) {
            return plant.load().poll();
        }
    }

    /**
     * The demo's shot model: a hit when the wheel speed the ball met is within {@link #HIT_BAND_FRAC} of the shot
     * table's speed for {@code rangeIn} and the {@code hood} position within {@link #HOOD_TOLERANCE} of
     * {@link #hoodTable}.
     */
    boolean hit(FlywheelLoad.Shot s, double rangeIn, double hood) {
        double want = KineticSim.shotTable(rangeIn);
        double met = Math.abs(s.entryRadS) * ticksPerRad;
        return want > 0 && Math.abs(met - want) <= HIT_BAND_FRAC * want
                && Math.abs(hood - hoodTable(rangeIn)) <= HOOD_TOLERANCE;
    }

    /** Publishes one ball's exit speed and the hit count (after {@link #setUpTopics}). */
    void publish(FlywheelLoad.Shot s) {
        if (exitTopic != null) exitTopic.put(round3(s.exitSpeedMps));
        if (hitsTopic != null) hitsTopic.put(hits);
    }

    /** The encoder's velocity (ticks/s, hub-style). */
    double velocityTps() {
        synchronized (lock) {
            return motor.getVelocity();
        }
    }

    /** The motor's current (A). */
    double currentA() {
        synchronized (lock) {
            return motor.getCurrent();
        }
    }

    /** What the flywheel draws from the battery (A): the power times the motor current (the H-bridge duty). */
    double batteryA() {
        synchronized (lock) {
            return Math.abs(lastPower * motor.getCurrent());
        }
    }

    /** Everything else the shared battery fed at its last solve (A, zero or more). */
    double otherLoadA() {
        synchronized (lock) {
            return Math.max(0, battery.loadA() - Math.abs(lastPower * motor.getCurrent()));
        }
    }

    /** The battery's terminal volts. */
    double batteryVolts() {
        synchronized (lock) {
            return battery.volts();
        }
    }

    /**
     * The flywheel part of one sim step with --physics-flywheel: the robot code aims the hood from the range, a ball
     * goes in when the demo feeds (at speed, one per "Time per shot"), the controller (or the Device Tester's power)
     * drives the motor, the plant advances on the battery, and every ball that left publishes its exit speed and counts
     * as a hit or a miss ({@link #hit}).
     */
    void robotStep(KineticSim sim, boolean tester, double now, double range, boolean kineticAuto) {
        double[] fly = sim.motors.get(Hardware.FLYWHEEL);
        double[] hood = sim.servos.get(HOOD);
        if (!tester && hood != null) hood[0] = hoodTable(range); // the robot code aims the hood
        double otherA;
        if (sim.mechRig != null) {
            otherA = otherLoadA(); // everything else on the mechanisms profile's battery, from its last solve
        } else {
            otherA = MechanismRig.OTHER_LOAD_A;
            for (Map.Entry<String, double[]> e : sim.motors.entrySet()) {
                if (!Hardware.FLYWHEEL.equals(e.getKey())) otherA += Math.abs(e.getValue()[0]) * 4.2 + 0.05;
            }
        }
        double power = step(KineticSim.DT, tester, fly[0], sim.targetTps, otherA);
        if (!tester) fly[0] = power;
        if (fly.length > MechanismRig.AMPS) fly[MechanismRig.AMPS] = currentA();
        sim.flywheelTps = velocityTps();
        sim.atSpeed = KineticSim.atSpeed(sim.flywheelTps, sim.targetTps);
        boolean gated = Shooter.FEED_MODE == Shooter.FeedMode.CONTINUOUS || sim.atSpeed;
        if (sim.feeding && gated && now - sim.lastShotT >= Shooter.FEED_SECONDS_PER_SHOT) {
            sim.lastShotT = now;
            sim.shots++;
            feed(); // it touches the wheel on the next step
            if (kineticAuto) sim.simAuto.onShot();
        }
        FlywheelLoad.Shot s;
        while ((s = poll()) != null) {
            if (hit(s, range, hood == null ? HOOD_REST : hood[0])) hits++;
            publish(s);
        }
    }
}
