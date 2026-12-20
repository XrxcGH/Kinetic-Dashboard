// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.Kinetic;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.TestHandler;
import com.kinetic.sim.physics.ArmPlant;
import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.ElevatorPlant;
import com.kinetic.sim.physics.FixtureGen;
import com.kinetic.sim.physics.FlywheelLoad;
import com.kinetic.sim.physics.KvKaPlant;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimFaults;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;
import com.kinetic.tuning.KineticTestRunner;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * FixtureGen's mechanism section (plan item 7a S3; MECHANISM-TOOLS-SPEC §5.4, §7 "Fixtures"): the real mechanism tests
 * (HOLD_PROBE, RAMP, STEP) run end to end through {@link SimTuneIO} and {@code KineticTestRunner.forMechanism} on
 * plants with known gains, written as {@code lift-*.json}, {@code arm-*.json}, and {@code flywheel-*.json} with the
 * plant's true values, the test's params, the sample table exactly as {@code testSamples} sent it, and the
 * {@code testResult}; {@code characterize-index.json} lists them. The plants: {@link KvKaPlant} (the truth is its gains)
 * for a lift, an arm, and a flywheel; and the physics plants ({@link ElevatorPlant}, {@link ArmPlant},
 * {@link SimpleMotorPlant}) with their truth from the plant. Variants sweep the loop period (5, 20, and 50 ms with
 * jitter; one uniform run), encoder resolution ({@code lowres}), the hub velocity window and step ({@code hub}), process
 * noise ({@code noise}), battery sag ({@code sag}), backlash ({@code backlash}), and velocity wrap ({@code wrap}); two
 * faulted runs ({@code encoder-dead}, {@code reversed-encoder}) are data the app must refuse. Synthetic: no team data;
 * the same seed writes the same files.
 *
 * <p>Phase 2 (plan item 10 S21): the flywheel tools' runs on a physics launcher (a {@link SimpleMotorPlant} on the
 * synthetic bare motor): a first-order STEP held to steady speed, MAX_SPEED, COAST, EXERCISE, and BURST with game pieces
 * ({@link FlywheelLoad.Plant}, fed by a feeder motor through {@link SimTuneIO.Loads}) at every loop period plus one with
 * a feed jam; and Measure automatically's runs on the KvKa lift and arm in both directions, back to back on one bench
 * the way the panel runs them (§4.4.1: the quasistatic RAMP forward and reverse, then STEP forward, then STEP in
 * reverse).
 *
 * <p>{@link Bench} is also what the fault-matrix and homing tests drive a mechanism with.
 */
public final class MechanismFixtures implements FixtureGen.Section {
    /** The loop period of the base set (s). */
    static final double BASE_DT = 0.020;
    /** Current (A) the hubs and sensors draw besides the motors. */
    static final double OTHER_LOAD_A = 0.5;
    /** Simulated-time cap per test (s); every test here ends on its own well before it. */
    static final double MAX_S = 60;
    static final double IN = 0.0254;

    // ------------------------------------------------------------------------------------------------ the bench

    /**
     * One mechanism on the bench: a plant and its motors behind {@link SimTuneIO.Devices}, a limit switch (optional),
     * the battery, the fault switches, and a fresh {@code KineticTestRunner.forMechanism} (no hub reader), driven the
     * way the simulator and the app drive it: {@code testStart}, a held heartbeat every loop, the plant advanced by the
     * loop period, then the runner's step. Loops are {@code dt × (1 ± jitter)} from a seeded random. A bench may also
     * hold a feeder (BURST's feeder motor on its own small plant, advanced with the mechanism); when the plant is a
     * {@link FlywheelLoad.Plant}, the bench is the {@link SimTuneIO.Loads} that feeds it.
     */
    public static final class Bench implements SimTuneIO.Resolver, SimTuneIO.Loads {
        public final SimpleMotorPlant plant;
        /** BURST's feeder motor on its own plant, or null. */
        public final SimpleMotorPlant feeder;
        public final BatteryModel battery = new BatteryModel();
        public final SimFaults faults;
        public final SimTuneIO.Devices devices;
        public final KineticTestRunner runner;
        public final DriveHarness.Sink sink = new DriveHarness.Sink();
        public double dt = BASE_DT, jitter;
        /** Tests this bench has run. */
        public int runs;
        private final Random loopRnd;
        private final String switchName;
        private final SimTuneIO.Switch limit;

        /**
         * A bench for {@code plant} with {@code faults} (also set on the plant), the limit switch {@code switchName}
         * reading {@code limit} (both may be null), and the loop seed.
         */
        public Bench(SimpleMotorPlant plant, SimFaults faults, String switchName, SimTuneIO.Switch limit, long seed) {
            this(plant, null, faults, switchName, limit, seed);
        }

        /** The same, with BURST's {@code feeder} plant (may be null; its motors resolve by name after the plant's). */
        public Bench(SimpleMotorPlant plant, SimpleMotorPlant feeder, SimFaults faults, String switchName,
                SimTuneIO.Switch limit, long seed) {
            this.plant = plant;
            this.feeder = feeder;
            this.faults = faults == null ? new SimFaults() : faults;
            plant.faults(this.faults);
            this.switchName = limit == null ? null : switchName;
            this.limit = limit;
            final SimpleMotorPlant p = plant;
            devices = new SimTuneIO.Devices(null, this, battery, this.faults, new SimTuneIO.Clock() {
                @Override
                public long nanoTime() {
                    return p.nanoTime();
                }
            });
            runner = KineticTestRunner.forMechanism(devices, KineticCore.MECHANISM_TUNING_OPMODE, null);
            runner.attach(sink);
            loopRnd = new Random(seed * 31 + 11);
        }

        @Override
        public SimMotor motor(String name) {
            for (int i = 0; i < plant.motorCount(); i++) if (plant.motor(i).name().equals(name)) return plant.motor(i);
            if (feeder != null) {
                for (int i = 0; i < feeder.motorCount(); i++) {
                    if (feeder.motor(i).name().equals(name)) return feeder.motor(i);
                }
            }
            throw new IllegalArgumentException("No motor named " + name + " in the configuration.");
        }

        /** The game-piece load of the wheel {@code wheel} drives: the plant's, when it is a loaded flywheel. */
        @Override
        public FlywheelLoad flywheelLoad(SimMotor wheel) {
            if (!(plant instanceof FlywheelLoad.Plant)) return null;
            for (int i = 0; i < plant.motorCount(); i++) {
                if (plant.motor(i) == wheel) return ((FlywheelLoad.Plant) plant).load();
            }
            return null;
        }

        @Override
        public SimTuneIO.Switch digital(String name) {
            if (switchName != null && switchName.equals(name)) return limit;
            throw new IllegalArgumentException("No digital channel or touch sensor named " + name
                    + " in the configuration.");
        }

        /** The next loop period. */
        double nextDt() {
            return jitter <= 0 ? dt : dt * (1 + jitter * (2 * loopRnd.nextDouble() - 1));
        }

        /** Advances the plant {@code seconds} with whatever the motors are set to (no test), in loop-sized steps. */
        public void advance(double seconds) {
            for (double t = 0; t < seconds - 1e-9; t += dt) physics(dt);
        }

        /** The plant (and the feeder, when there is one) on the battery for {@code seconds}. */
        private void physics(double seconds) {
            if (feeder == null) SimpleMotorPlant.advanceAll(seconds, battery, OTHER_LOAD_A, plant);
            else SimpleMotorPlant.advanceAll(seconds, battery, OTHER_LOAD_A, plant, feeder);
        }

        /** One loop: a held heartbeat, the plant, then the runner (the simulator's order). */
        public void loop(double loopDt) {
            runner.heartbeat(true);
            physics(loopDt);
            runner.step();
        }

        /**
         * Runs {@code test} on a {@code group} mechanism with {@code params} until it ends (or {@code maxS} of simulated
         * time, then STOP); returns the run. Throws with the runner's message when it refuses the test.
         */
        public DriveHarness.Run run(String test, String group, Map<String, Object> params, double maxS) throws Exception {
            Kinetic.competitionMode(false);
            sink.clear();
            runs++;
            runner.start(test, Json.obj("kind", TestHandler.KIND_MECHANISM, "group", group), params);
            double t0 = plant.timeS();
            while (runner.running() && plant.timeS() - t0 < maxS) loop(nextDt());
            if (runner.running()) runner.stop("Stopped.");
            return collect(test, params);
        }

        /** The samples and result the sink holds now. */
        DriveHarness.Run collect(String test, Map<String, Object> params) {
            Map<String, Object> result = sink.last("testResult");
            if (result == null) result = Json.obj("t", "testResult", "test", test, "ok", false, "message", "no result");
            String[] columns = new String[0];
            List<double[]> rows = new ArrayList<double[]>();
            Map<Integer, Map<String, Object>> bySeq = new LinkedHashMap<Integer, Map<String, Object>>();
            for (Map<String, Object> m : sink.of("testSamples")) bySeq.put(((Number) m.get("seq")).intValue(), m);
            for (int seq = 0; bySeq.containsKey(seq); seq++) {
                Map<String, Object> m = bySeq.get(seq);
                Object cols = m.get("columns");
                if (cols instanceof List) {
                    List<?> l = (List<?>) cols;
                    columns = new String[l.size()];
                    for (int i = 0; i < columns.length; i++) columns[i] = String.valueOf(l.get(i));
                }
                for (Object r : (List<?>) m.get("rows")) {
                    List<?> l = (List<?>) r;
                    double[] d = new double[l.size()];
                    for (int i = 0; i < d.length; i++) {
                        Object o = l.get(i);
                        d[i] = o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
                    }
                    rows.add(d);
                }
            }
            return new DriveHarness.Run(test, params, result, columns, rows);
        }
    }

    // ------------------------------------------------------------------------------------------------ plants

    /** The built-in motor (the plants' gains, not the motor, set the motion of a {@link KvKaPlant}). */
    static MotorModel m312() {
        return MotorModel.Catalog.builtInOnly().get(MotorModel.FALLBACK_ID);
    }

    /** A synthetic 6000 RPM bare motor (28 counts per turn) for the physics flywheel. */
    static MotorModel bare6000() {
        return new MotorModel("sim-bare-6000", "Synthetic", "bare motor, 6000 RPM", 6000, 1.47 * MotorModel.NM_PER_KG_CM,
                9.2, 0.25, 12, 28, "", MotorModel.ESTIMATE, 1, 1);
    }

    /** A {@link KvKaPlant} with seeded process noise: a random torque (volts) each 1 ms substep. */
    static final class NoisyKvKa extends KvKaPlant {
        final double sigma;
        final Random rnd;

        NoisyKvKa(Gravity g, double kS, double kV, double kA, double kG, double cpu, double sigma, long seed,
                SimMotor... motors) {
            super(g, kS, kV, kA, kG, cpu, motors);
            this.sigma = sigma;
            this.rnd = new Random(seed * 17 + 5);
        }

        @Override
        protected double externalTorque(double position, double velocity) {
            return super.externalTorque(position, velocity) + sigma * rnd.nextGaussian();
        }
    }

    /** One mechanism: its plant, its params, its true values, and the limit switch (lift). */
    static final class Mech {
        final String kind, group;
        final SimpleMotorPlant plant;
        final Map<String, Object> params;
        final Map<String, Object> truth;
        final String switchName;
        final SimTuneIO.Switch limit;
        /** BURST's feeder motor on its own plant, or null. */
        final SimpleMotorPlant feeder;

        Mech(String kind, String group, SimpleMotorPlant plant, Map<String, Object> params, Map<String, Object> truth,
                String switchName, SimTuneIO.Switch limit) {
            this(kind, group, plant, params, truth, switchName, limit, null);
        }

        Mech(String kind, String group, SimpleMotorPlant plant, Map<String, Object> params, Map<String, Object> truth,
                String switchName, SimTuneIO.Switch limit, SimpleMotorPlant feeder) {
            this.kind = kind;
            this.group = group;
            this.plant = plant;
            this.params = params;
            this.truth = truth;
            this.switchName = switchName;
            this.limit = limit;
            this.feeder = feeder;
        }
    }

    /** Synthetic truth of the KvKa lift (V, V per in/s, V per in/s², V), its travel (in), and its soft limits. */
    static final double LIFT_KS = 0.3, LIFT_KV = 0.45, LIFT_KA = 0.03, LIFT_KG = 1.1, LIFT_TRAVEL_IN = 30,
            LIFT_SOFT_MIN = 1, LIFT_SOFT_MAX = 28, LIFT_SWITCH_IN = 0.25;
    /** A 1.5 in spool on a 537.7 counts-per-turn encoder. */
    static final double LIFT_TPI = 537.7 / (Math.PI * 1.5);
    /** Synthetic truth of the KvKa arm (V, V per deg/s, V per deg/s², V), its stops (deg from its rest), horizontal. */
    static final double ARM_KS = 0.2, ARM_KV = 0.05, ARM_KA = 0.002, ARM_KG = 1.0, ARM_TRAVEL_DEG = 135,
            ARM_HORIZONTAL_DEG = 45, ARM_SOFT_MIN = 5, ARM_SOFT_MAX = 125;
    /** A 2:1 chain after a 1425.1 counts-per-turn motor. */
    static final double ARM_TPD = 1425.1 * 2 / 360;
    /** Synthetic truth of the KvKa flywheel (V, V per rev/s, V per rev/s²) on a 28 counts-per-turn encoder. */
    static final double FLY_KS = 0.15, FLY_KV = 0.12, FLY_KA = 0.02, FLY_TPR = 28;

    static Map<String, Object> kvkaTruth(KvKaPlant p, String units, double tpu) {
        Map<String, Object> t = new LinkedHashMap<String, Object>();
        t.put("plant", "KvKaPlant");
        t.put("gravity", p.gravity().name());
        t.put("kS", p.kS());
        t.put("kV", p.kV());
        t.put("kA", p.kA());
        t.put("kG", p.kG());
        t.put("units", units);
        t.put("ticksPerUnit", tpu);
        return t;
    }

    /** The lift's params (as kinetic.project.json stores the mechanism) with travel and soft limits in inches. */
    static Map<String, Object> liftParams(double tpi, double travelIn, double softMin, double softMax) {
        return Json.obj("type", "lift", "name", "Lift", "motors", Arrays.asList(
                Json.obj("name", "liftLeft", "direction", "FORWARD", "encoder", true),
                Json.obj("name", "liftRight", "direction", "FORWARD", "follower", true)),
                "limitSwitch", "liftDown", "units", "in", "ticksPerUnit", tpi,
                "calibration", Json.obj("zeroTicks", 0.0, "topTicks", Math.floor(travelIn * tpi), "encoderSign", 1.0),
                "limits", Json.obj("min", softMin, "max", softMax));
    }

    /** The KvKa lift: two motors, a switch at the bottom; {@code tpi} counts per inch, {@code noise} volts (0: none). */
    static Mech kvkaLift(double tpi, double noise, long seed, double windowS, double quantumCps) {
        SimMotor l = new SimMotor("liftLeft", m312(), 537.7, windowS, quantumCps);
        SimMotor r = new SimMotor("liftRight", m312(), 537.7, windowS, quantumCps);
        final KvKaPlant p = noise > 0
                ? new NoisyKvKa(KvKaPlant.Gravity.STATIC, LIFT_KS, LIFT_KV, LIFT_KA, LIFT_KG, tpi, noise, seed, l, r)
                : new KvKaPlant(KvKaPlant.Gravity.STATIC, LIFT_KS, LIFT_KV, LIFT_KA, LIFT_KG, tpi, l, r);
        p.limits(0, LIFT_TRAVEL_IN);
        Map<String, Object> truth = kvkaTruth(p, "in", tpi);
        truth.put("travel", LIFT_TRAVEL_IN);
        truth.put("noiseVolts", noise);
        truth.put("velocityWindowS", windowS);
        truth.put("velocityQuantumCps", quantumCps);
        SimTuneIO.Switch sw = new SimTuneIO.Switch() {
            @Override
            public boolean pressed() {
                return p.position() <= LIFT_SWITCH_IN;
            }
        };
        return new Mech("lift", "Lift", p, liftParams(tpi, LIFT_TRAVEL_IN, LIFT_SOFT_MIN, LIFT_SOFT_MAX), truth,
                "liftDown", sw);
    }

    static Mech kvkaLift() {
        return kvkaLift(LIFT_TPI, 0, 0, 0.05, 20);
    }

    /** The arm's params: Zero at its rest, Horizontal 45 degrees above it, soft limits in degrees. */
    static Map<String, Object> armParams(double tpd, double travelDeg, double horizontalDeg, double softMin,
            double softMax) {
        return Json.obj("type", "arm", "name", "Arm", "motors", Arrays.asList(
                Json.obj("name", "arm", "direction", "FORWARD", "encoder", true)), "units", "deg", "ticksPerUnit", tpd,
                "calibration", Json.obj("zeroTicks", 0.0, "topTicks", Math.floor(travelDeg * tpd), "encoderSign", 1.0,
                        "horizontalTicks", horizontalDeg * tpd),
                "limits", Json.obj("min", softMin, "max", softMax));
    }

    /** The KvKa arm: cosine gravity, horizontal 45 degrees above its rest stop. */
    static Mech kvkaArm() {
        KvKaPlant p = new KvKaPlant(KvKaPlant.Gravity.COSINE, ARM_KS, ARM_KV, ARM_KA, ARM_KG, ARM_TPD,
                new SimMotor("arm", m312()));
        p.cosine(ARM_HORIZONTAL_DEG, 180 / Math.PI);
        p.limits(0, ARM_TRAVEL_DEG);
        Map<String, Object> truth = kvkaTruth(p, "deg", ARM_TPD);
        truth.put("travel", ARM_TRAVEL_DEG);
        truth.put("horizontal", ARM_HORIZONTAL_DEG);
        truth.put("unitsPerRadian", 180 / Math.PI);
        return new Mech("arm", "Arm", p, armParams(ARM_TPD, ARM_TRAVEL_DEG, ARM_HORIZONTAL_DEG, ARM_SOFT_MIN,
                ARM_SOFT_MAX), truth, null, null);
    }

    static Map<String, Object> flywheelParams(double tpr) {
        return Json.obj("type", "flywheel", "name", "Launcher", "motors", Arrays.asList(
                Json.obj("name", "launcher", "direction", "FORWARD", "encoder", true)), "units", "rev",
                "ticksPerUnit", tpr);
    }

    /** The KvKa flywheel ({@code tpr} counts per turn). */
    static Mech kvkaFlywheel(double tpr) {
        KvKaPlant p = new KvKaPlant(KvKaPlant.Gravity.NONE, FLY_KS, FLY_KV, FLY_KA, 0, tpr,
                new SimMotor("launcher", m312()));
        Map<String, Object> truth = kvkaTruth(p, "rev", tpr);
        return new Mech("flywheel", "Launcher", p, flywheelParams(tpr), truth, null, null);
    }

    /** The physics lift ({@link ElevatorPlant}): truth kG and kS in volts from the plant. */
    static Mech elevatorLift() {
        SimMotor l = new SimMotor("liftLeft", m312());
        SimMotor r = new SimMotor("liftRight", m312());
        final double radius = 0.019;
        final ElevatorPlant p = new ElevatorPlant(2.5, radius, 0, 0.70, l, r);
        p.friction(4, 4);
        double tpi = p.countsPerUnit(0) * IN / radius;
        Map<String, Object> truth = new LinkedHashMap<String, Object>();
        truth.put("plant", "ElevatorPlant");
        truth.put("gravity", "STATIC");
        truth.put("kG", p.gravityHoldVolts());
        truth.put("kS", p.staticFrictionVolts());
        truth.put("units", "in");
        truth.put("ticksPerUnit", tpi);
        truth.put("massKg", p.massKg());
        truth.put("spoolRadiusM", radius);
        final double switchRad = LIFT_SWITCH_IN * IN / radius;
        SimTuneIO.Switch sw = new SimTuneIO.Switch() {
            @Override
            public boolean pressed() {
                return p.position() <= switchRad;
            }
        };
        double travelIn = 0.70 / IN;
        return new Mech("lift", "Lift", p, liftParams(tpi, travelIn, 1, travelIn - 2), truth, "liftDown", sw);
    }

    /** The physics arm ({@link ArmPlant}): a 2:1 chain, rest 45 degrees below horizontal; truth kG and kS in volts. */
    static Mech physicsArm() {
        ArmPlant p = new ArmPlant(0.8, 0.18, Math.toRadians(-45), Math.toRadians(90), Math.toRadians(-45),
                new SimMotor("arm", m312().withGearing(2)));
        p.coulomb(0.1);
        p.viscous(0.02);
        double tpd = p.countsPerUnit(0) * Math.PI / 180;
        Map<String, Object> truth = new LinkedHashMap<String, Object>();
        truth.put("plant", "ArmPlant");
        truth.put("gravity", "COSINE");
        truth.put("kG", p.gravityHoldVolts());
        truth.put("kS", p.staticFrictionVolts());
        truth.put("units", "deg");
        truth.put("ticksPerUnit", tpd);
        truth.put("horizontal", 45.0);
        truth.put("unitsPerRadian", 180 / Math.PI);
        return new Mech("arm", "Arm", p, armParams(tpd, 135, 45, 5, 125), truth, null, null);
    }

    /**
     * The physics flywheel ({@link SimpleMotorPlant} on the synthetic bare motor): its feedforward truth from the motor
     * and the plant, in volts per rev/s (kV: back-EMF plus viscous friction; kA: the inertia) and volts (kS: friction).
     */
    static Mech physicsFlywheel() {
        MotorModel m = bare6000();
        SimMotor s = new SimMotor("launcher", m);
        double inertia = 2.5e-5, viscous = 2e-6;
        SimpleMotorPlant p = new SimpleMotorPlant(inertia, s).viscous(viscous);
        return new Mech("flywheel", "Launcher", p, flywheelParams(m.countsPerShaftRev()),
                motorFlywheelTruth(p, m, inertia, viscous), null, null);
    }

    /** The feedforward truth of a flywheel {@code p} on motor {@code m} (see {@link #physicsFlywheel}). */
    static Map<String, Object> motorFlywheelTruth(SimpleMotorPlant p, MotorModel m, double inertia, double viscous) {
        double perRad = m.count * m.gearing * m.ktNmPerAmp * (m.currentPerMotorA(0, 0) - m.currentPerMotorA(0, 1));
        double revPerRad = 2 * Math.PI;
        Map<String, Object> truth = new LinkedHashMap<String, Object>();
        truth.put("plant", "SimpleMotorPlant");
        truth.put("gravity", "NONE");
        truth.put("kS", p.staticFrictionVolts());
        truth.put("kV", p.voltsForTorque(perRad + viscous) * revPerRad);
        truth.put("kA", p.voltsForTorque(inertia) * revPerRad);
        truth.put("kG", 0.0);
        truth.put("units", "rev");
        truth.put("ticksPerUnit", m.countsPerShaftRev());
        truth.put("motor", m.toJson());
        return truth;
    }

    // ------------------------------------------------------------------------------------------------ the launcher

    /**
     * The launcher's truth (Phase 2): a heavier wheel than {@link #physicsFlywheel}'s, the same as the simulator's
     * mechanisms profile (kg·m² and N·m·s per radian at the wheel shaft), so a game piece dips it by about a sixth.
     */
    static final double LAUNCHER_INERTIA = 2.5e-4, LAUNCHER_VISCOUS = 1e-5;
    /** The launcher's flywheel-test settings: the mentor's power cap and the shot speed (rev/s). */
    static final double LAUNCHER_POWER_CAP = 1.0, LAUNCHER_SETPOINT = 40;
    /** The flywheel-test gains (kS and kV rounded from the truth; kP in volts per rev/s). */
    static final double LAUNCHER_KP = 1.0;
    /** BURST: game pieces per run, and the at-speed band (wider than the hub's 20 ticks/s steps, narrower than a dip). */
    static final int BURST_BALLS = 3;
    static final double BURST_BAND = 0.08;
    /** BURST's feeder: a roller on the built-in motor. */
    static final double FEEDER_INERTIA = 2e-4, FEEDER_VISCOUS = 1e-4;

    static double round3(double v) {
        return Math.round(v * 1000) / 1000.0;
    }

    /**
     * The launcher (the synthetic bare motor on {@link #LAUNCHER_INERTIA}) with its truth: the feedforward gains, the
     * first-order model (above kS, steady speed K rev/s per volt, time constant τ s), and the FLOAT coast-down (the
     * deceleration in rev/s² is {@code viscousPerS × v + coulombRevPerS2}, no v² term). With {@code load}, the plant is
     * a {@link FlywheelLoad.Plant}, BURST's feeder motor comes with it, and the truth adds the load and the dip a ball
     * makes at the shot speed. Params carry the mentor's power cap, "on blocks or into a net", and the gains the closed
     * loop tests need.
     */
    static Mech launcher(FlywheelLoad load) {
        MotorModel m = bare6000();
        SimMotor s = new SimMotor("launcher", m);
        SimpleMotorPlant p = load == null ? new SimpleMotorPlant(LAUNCHER_INERTIA, s)
                : new FlywheelLoad.Plant(LAUNCHER_INERTIA, load, s);
        p.viscous(LAUNCHER_VISCOUS);
        Map<String, Object> truth = motorFlywheelTruth(p, m, LAUNCHER_INERTIA, LAUNCHER_VISCOUS);
        double kS = (Double) truth.get("kS"), kV = (Double) truth.get("kV"), kA = (Double) truth.get("kA");
        truth.put("inertiaKgM2", LAUNCHER_INERTIA);
        truth.put("viscousNmsPerRad", LAUNCHER_VISCOUS);
        truth.put("firstOrder", Json.obj("K", 1 / kV, "tauS", kA / kV, "kS", kS));
        truth.put("coast", Json.obj("viscousPerS", LAUNCHER_VISCOUS / LAUNCHER_INERTIA, "coulombRevPerS2",
                p.staticFriction() / LAUNCHER_INERTIA / (2 * Math.PI), "quadraticPerRev", 0.0));
        Map<String, Object> params = flywheelParams(m.countsPerShaftRev());
        params.put("limits", Json.obj("powerCap", LAUNCHER_POWER_CAP));
        params.put("onBlocks", Boolean.TRUE);
        params.put("gains", Json.obj("kS", round3(kS), "kV", round3(kV), "kP", LAUNCHER_KP));
        SimpleMotorPlant feeder = null;
        if (load != null) {
            truth.put("load", Json.obj("massKg", load.massKg(), "wheelRadiusM", load.wheelRadiusM(), "surfaceRatio",
                    load.surfaceRatio(), "efficiency", load.efficiency(), "feedInMps", load.feedInMps(), "contactS",
                    load.contactS()));
            truth.put("dipAtSetpointFrac",
                    load.exchange(LAUNCHER_INERTIA, LAUNCHER_SETPOINT * 2 * Math.PI).dropFraction());
            feeder = new SimpleMotorPlant(FEEDER_INERTIA, new SimMotor("feeder", m312())).viscous(FEEDER_VISCOUS);
        }
        return new Mech("flywheel", "Launcher", p, params, truth, null, null, feeder);
    }

    // ------------------------------------------------------------------------------------------------ fixtures

    /** One fixture to write. */
    static final class Spec {
        final String name, test, variant;
        final Mech mech;
        final Map<String, Object> extra;
        final double dt, jitter;
        final String[] faults;
        /**
         * Specs with the same session run back to back on one bench (and one mechanism), in order, each starting where
         * the last left the mechanism; null: a bench of its own.
         */
        String session;

        Spec(String name, String test, String variant, Mech mech, Map<String, Object> extra, double dt, double jitter,
                String... faults) {
            this.name = name;
            this.test = test;
            this.variant = variant;
            this.mech = mech;
            this.extra = extra;
            this.dt = dt;
            this.jitter = jitter;
            this.faults = faults;
        }

        Spec in(String sessionId) {
            this.session = sessionId;
            return this;
        }
    }

    static String ms(double dt) {
        return "dt" + Math.round(dt * 1000);
    }

    /** STEP params: 4 V up (the lift and arm for 1 s, the flywheel for 2 s). */
    static Map<String, Object> step(double durationS) {
        return Json.obj("volts", 4.0, "durationS", durationS);
    }

    /** STEP params: {@code volts} for {@code durationS} in {@code direction} (+1 up or forward, -1 down or in reverse). */
    static Map<String, Object> step(double volts, double durationS, double direction) {
        return Json.obj("volts", volts, "durationS", durationS, "direction", direction);
    }

    /** Measure automatically's quasistatic RAMP at {@code voltsPerS}, forward then reverse. */
    static Map<String, Object> measureRamp(double voltsPerS) {
        return Json.obj("voltsPerS", voltsPerS, "reverse", Boolean.TRUE);
    }

    /**
     * BURST params: the shot speed, the balls, the band, and the feeder motor. The shot counter names a topic nothing
     * publishes, so the result never depends on what other code in the same JVM published (Kinetic's dips stand in).
     */
    static Map<String, Object> burst() {
        return Json.obj("setpoint", LAUNCHER_SETPOINT, "balls", (double) BURST_BALLS, "bandFrac", BURST_BAND,
                "intervalS", 1.0, "feeder", Json.obj("kind", "motor", "name", "feeder", "power", 1.0, "pulseS", 0.25),
                "shotCounter", "Launcher/Shots");
    }

    /**
     * Measure automatically on {@code m}, as the panel runs it (§4.4.1), back to back on one bench: the quasistatic RAMP
     * forward and reverse at {@code voltsPerS}, then STEP forward at {@code stepVolts} for {@code stepS}, then the same
     * STEP in reverse from where the forward step left it (it ends early near the lower soft limit).
     */
    static void measureSession(List<Spec> out, String kind, Mech m, double voltsPerS, double stepVolts, double stepS) {
        String id = kind + "-measure-" + ms(BASE_DT);
        double j = FixtureGen.JITTER;
        out.add(new Spec(kind + "-measure-ramp-" + ms(BASE_DT), "RAMP", "measure", m, measureRamp(voltsPerS), BASE_DT, j)
                .in(id));
        out.add(new Spec(kind + "-measure-step-forward-" + ms(BASE_DT), "STEP", "measure", m,
                step(stepVolts, stepS, 1), BASE_DT, j).in(id));
        out.add(new Spec(kind + "-measure-step-reverse-" + ms(BASE_DT), "STEP", "measure", m,
                step(stepVolts, stepS, -1), BASE_DT, j).in(id));
    }

    /** Every fixture, in order. Each spec builds its own plant (a session's specs share one). */
    static List<Spec> specs(long seed) {
        List<Spec> out = new ArrayList<Spec>();
        double j = FixtureGen.JITTER;
        Map<String, Object> none = Json.obj();
        // lift (KvKa): hold probe, the ramps at every loop period, one uniform ramp, a step, and the variants
        out.add(new Spec("lift-hold-probe-" + ms(BASE_DT), "HOLD_PROBE", "ideal", kvkaLift(), none, BASE_DT, j));
        for (double dt : FixtureGen.LOOP_DTS) {
            out.add(new Spec("lift-ramp-" + ms(dt), "RAMP", "ideal", kvkaLift(), none, dt, j));
        }
        out.add(new Spec("lift-ramp-uniform-dt5", "RAMP", "uniform", kvkaLift(), none, 0.005, 0));
        out.add(new Spec("lift-step-" + ms(BASE_DT), "STEP", "ideal", kvkaLift(), step(1), BASE_DT, j));
        out.add(new Spec("lift-ramp-lowres-" + ms(BASE_DT), "RAMP", "lowres", kvkaLift(145.1 / (Math.PI * 1.5), 0, 0,
                0.05, 20), none, BASE_DT, j));
        out.add(new Spec("lift-ramp-hub-" + ms(BASE_DT), "RAMP", "hub", kvkaLift(LIFT_TPI, 0, 0, 0.1, 50), none,
                BASE_DT, j));
        out.add(new Spec("lift-ramp-noise-" + ms(BASE_DT), "RAMP", "noise", kvkaLift(LIFT_TPI, 0.5, seed, 0.05, 20),
                none, BASE_DT, j));
        out.add(new Spec("lift-ramp-sag-" + ms(BASE_DT), "RAMP", "sag", kvkaLift(), none, BASE_DT, j,
                SimFaults.BATTERY_SAG));
        out.add(new Spec("lift-ramp-encoder-dead-" + ms(BASE_DT), "RAMP", "faulted", kvkaLift(), none, BASE_DT, j,
                SimFaults.ENCODER_DEAD));
        out.add(new Spec("lift-ramp-reversed-encoder-" + ms(BASE_DT), "RAMP", "faulted", kvkaLift(), none, BASE_DT, j,
                SimFaults.REVERSED_ENCODER));
        out.add(new Spec("lift-hold-probe-elevator-" + ms(BASE_DT), "HOLD_PROBE", "physics", elevatorLift(), none,
                BASE_DT, j));
        // arm (KvKa)
        out.add(new Spec("arm-hold-probe-" + ms(BASE_DT), "HOLD_PROBE", "ideal", kvkaArm(), none, BASE_DT, j));
        for (double dt : FixtureGen.LOOP_DTS) {
            out.add(new Spec("arm-ramp-" + ms(dt), "RAMP", "ideal", kvkaArm(), none, dt, j));
        }
        out.add(new Spec("arm-step-" + ms(BASE_DT), "STEP", "ideal", kvkaArm(), step(1), BASE_DT, j));
        out.add(new Spec("arm-ramp-backlash-" + ms(BASE_DT), "RAMP", "backlash", kvkaArm(), none, BASE_DT, j,
                SimFaults.BACKLASH));
        out.add(new Spec("arm-hold-probe-armplant-" + ms(BASE_DT), "HOLD_PROBE", "physics", physicsArm(), none,
                BASE_DT, j));
        // flywheel (KvKa)
        for (double dt : FixtureGen.LOOP_DTS) {
            out.add(new Spec("flywheel-ramp-" + ms(dt), "RAMP", "ideal", kvkaFlywheel(FLY_TPR), none, dt, j));
        }
        out.add(new Spec("flywheel-step-" + ms(BASE_DT), "STEP", "ideal", kvkaFlywheel(FLY_TPR), step(2), BASE_DT, j));
        // a through-bore encoder (8192 counts per turn) past the hub's 16-bit velocity
        out.add(new Spec("flywheel-ramp-wrap-" + ms(BASE_DT), "RAMP", "wrap", kvkaFlywheel(8192), none, BASE_DT, j,
                SimFaults.VELOCITY_WRAP));
        out.add(new Spec("flywheel-ramp-motor-" + ms(BASE_DT), "RAMP", "physics", physicsFlywheel(), none, BASE_DT, j));
        // Phase 2 (item 10 S21). The launcher: a first-order STEP held to steady speed (about five time constants),
        // MAX_SPEED, COAST, and EXERCISE; BURST with game pieces at every loop period, and one with a feed jam
        out.add(new Spec("flywheel-step-first-order-" + ms(BASE_DT), "STEP", "physics", launcher(null),
                step(4, 5, 1), BASE_DT, j));
        out.add(new Spec("flywheel-max-speed-" + ms(BASE_DT), "MAX_SPEED", "physics", launcher(null),
                Json.obj("power", LAUNCHER_POWER_CAP, "durationS", 5.0), BASE_DT, j));
        out.add(new Spec("flywheel-coast-" + ms(BASE_DT), "COAST", "physics", launcher(null),
                Json.obj("volts", 6.0, "spinUpS", 6.0, "coastS", 15.0), BASE_DT, j));
        out.add(new Spec("flywheel-exercise-" + ms(BASE_DT), "EXERCISE", "physics", launcher(null),
                Json.obj("setpoint", LAUNCHER_SETPOINT), BASE_DT, j));
        for (double dt : FixtureGen.LOOP_DTS) {
            out.add(new Spec("flywheel-burst-" + ms(dt), "BURST", "load", launcher(new FlywheelLoad()), burst(), dt, j));
        }
        out.add(new Spec("flywheel-burst-feed-jam-" + ms(BASE_DT), "BURST", "faulted", launcher(new FlywheelLoad()),
                burst(), BASE_DT, j, SimFaults.FEED_JAM));
        // Measure automatically in both directions on the KvKa lift and arm. The lift ramps at the panel's default
        // 1 V/s; the arm at 1.5 V/s, because at 1 V/s both of the app's fits read its kS about 7.5% high (kV and kG stay
        // within 3%), past the 5% the RAMP fixture tests allow
        measureSession(out, "lift", kvkaLift(), 1.0, 4, 1.5);
        measureSession(out, "arm", kvkaArm(), 1.5, 4, 1.5);
        return out;
    }

    @Override
    public String name() {
        return "mechanism";
    }

    /**
     * Runs one spec; returns the fixture. A spec in a session runs on that session's bench in {@code sessions} (made
     * by its first spec), so it starts where the session's last run left the mechanism.
     */
    static Map<String, Object> fixture(Spec s, long seed, Map<String, Bench> sessions) throws Exception {
        Mech m = s.mech;
        Bench b = s.session == null ? null : sessions.get(s.session);
        if (b == null) {
            SimFaults faults = new SimFaults();
            for (String f : s.faults) faults.set(f, true, Double.NaN);
            // a session's loops come from their own seed, so its RAMP is not a copy of the single run's
            b = new Bench(m.plant, m.feeder, faults, m.switchName, m.limit, s.session == null ? seed : seed + 1);
            if (s.session != null) sessions.put(s.session, b);
        }
        b.dt = s.dt;
        b.jitter = s.jitter;
        Map<String, Object> params = new LinkedHashMap<String, Object>(m.params);
        params.putAll(s.extra);
        DriveHarness.Run r = b.run(s.test, m.group, params, MAX_S);
        Map<String, Object> f = new LinkedHashMap<String, Object>();
        f.put("kind", "mechanismTest");
        f.put("synthetic", true);
        f.put("name", s.name);
        f.put("mechanism", m.kind);
        f.put("test", s.test);
        f.put("variant", s.variant);
        f.put("params", params);
        f.put("seed", seed);
        f.put("loopDtS", s.dt);
        f.put("jitter", s.jitter);
        f.put("substepS", SimpleMotorPlant.SUBSTEP_S);
        f.put("faults", Arrays.asList(s.faults));
        if (s.session != null) f.put("session", Json.obj("id", s.session, "run", (double) b.runs));
        Map<String, Object> truth = new LinkedHashMap<String, Object>(m.truth);
        double sag = 0, backlash = 0;
        for (String fl : s.faults) {
            if (SimFaults.BATTERY_SAG.equals(fl)) sag = SimFaults.flag(fl).defaultValue;
            if (SimFaults.BACKLASH.equals(fl)) backlash = SimFaults.flag(fl).defaultValue;
        }
        truth.put("sagOhms", sag);
        truth.put("backlashDeg", backlash);
        truth.put("openCircuitVolts", b.battery.openCircuitVolts());
        if (m.plant instanceof FlywheelLoad.Plant) {
            FlywheelLoad load = ((FlywheelLoad.Plant) m.plant).load();
            truth.put("ballsLaunched", (double) load.launched());
            truth.put("ballsJammed", (double) load.jammed());
        }
        f.put("truth", truth);
        f.put("columns", Arrays.asList(r.columns));
        List<Object> rows = new ArrayList<Object>(r.rows.size());
        for (double[] row : r.rows) {
            double[] q = new double[row.length];
            for (int i = 0; i < row.length; i++) q[i] = DriveFixtures.round(row[i]);
            rows.add(q);
        }
        f.put("rows", rows);
        Map<String, Object> result = new LinkedHashMap<String, Object>();
        result.put("ok", r.ok());
        result.put("message", r.message());
        result.put("values", r.values());
        result.put("fault", r.fault());
        f.put("result", result);
        return f;
    }

    @Override
    public List<String> write(File dir, long seed) throws IOException {
        List<String> names = new ArrayList<String>();
        List<Object> index = new ArrayList<Object>();
        Map<String, Bench> sessions = new LinkedHashMap<String, Bench>();
        for (Spec s : specs(seed)) {
            Map<String, Object> f;
            try {
                f = fixture(s, seed, sessions);
            } catch (Exception e) {
                throw new IOException("The mechanism fixture " + s.name + " failed: " + e.getMessage(), e);
            }
            String file = s.name + ".json";
            FixtureGen.writeJson(new File(dir, file), f);
            names.add(file);
            @SuppressWarnings("unchecked")
            Map<String, Object> result = (Map<String, Object>) f.get("result");
            index.add(Json.obj("file", file, "mechanism", s.mech.kind, "test", s.test, "variant", s.variant,
                    "loopDtS", s.dt, "faults", Arrays.asList(s.faults), "ok", result.get("ok"),
                    "rows", ((List<?>) f.get("rows")).size()));
        }
        FixtureGen.writeJson(new File(dir, "characterize-index.json"), Json.obj("kind", "characterizeIndex",
                "synthetic", true, "seed", seed, "fixtures", index));
        names.add("characterize-index.json");
        return names;
    }
}
