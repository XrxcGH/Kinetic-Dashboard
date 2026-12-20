// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Speed, coasting, and braking tests (DRIVE-TUNING-SPEC §3.5, Pedro 3 Foresight order): VMAX, DECEL, HEADING_BRAKE,
 * HEADING_ID, BRAKE, and TRANSLATIONAL_ID. Every phase has its own time cap, so no loop waits on a speed that may
 * never come; the geofence (distance + 24 in, 48 in of cross-drift) runs every loop. Multi-trial tests add a
 * {@code trial} column. The app computes the written values (last-10 mean, finite differences, first-order ID, and
 * the through-origin quadratics). In a solo run ({@code params.run}, SOLO-TESTING-SPEC §5 Phase C) the full-power tests
 * (VMAX, DECEL, HEADING_BRAKE, and BRAKE) wait for a person's A before every trial
 * ({@link DriveTests.Proc#gateTrial(String)}). Package-private.
 */
final class DriveCoastTests {
    private DriveCoastTests() {
    }

    static final String[] TRIAL_COLUMN = {"trial"};

    /** Mean of the last {@code k} finite entries of a ring buffer filled {@code count} times. */
    static double ringMean(double[] ring, int count) {
        int k = Math.min(count, ring.length);
        if (k == 0) return Double.NaN;
        double s = 0;
        for (int i = 0; i < k; i++) s += ring[i];
        return s / k;
    }

    static String speedText(double v) {
        return DriveTests.round(v) + " in/s";
    }

    // ------------------------------------------------------------------------------------------------ VMAX

    /**
     * VMAX: full power forward, then strafing LEFT (mecanum), until the distance (default 48 in) is passed. Forward
     * drives in BRAKE when {@code manualBrakeMode} (default true), the strafe in FLOAT, and both end with a stop that
     * brakes when {@code manualBrakeMode} is on (Pedro 3). Written value: the mean of the last 10 abs(robot-frame
     * velocity) samples before the distance was passed; fewer than 10 samples is refused.
     */
    static final class Vmax extends DriveTests.Proc {
        static final int DRIVE = 0, STOP = 1;
        static final int SAMPLES = 10;
        boolean manualBrake;
        double phaseTimeoutS, stopTimeoutS;
        int[] dirs;
        int dirIndex;
        final double[] ring = new double[SAMPLES];
        int ringCount;
        double driveS;
        final Map<String, Object> results = Json.obj();

        Vmax(DriveTests owner) {
            super(owner, "VMAX");
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 20; }
        @Override boolean needsPose() { return true; }
        @Override boolean gatedTrials() { return true; }
        @Override String[] extraColumns() { return TRIAL_COLUMN; }

        @Override
        void parse() {
            manualBrake = DriveTests.bool(params, "manualBrakeMode", true);
            phaseTimeoutS = DriveTests.num(params, "phaseTimeoutS", 4);
            stopTimeoutS = DriveTests.num(params, "stopTimeoutS", 2);
            String only = DriveTests.str(params, "direction", null);
            if ("forward".equals(only)) dirs = new int[]{0};
            else if ("left".equals(only)) dirs = new int[]{1};
            else if (only != null) throw new IllegalArgumentException("direction must be forward or left.");
            else dirs = tank ? new int[]{0} : new int[]{0, 1};
            if (tank && dirs[0] == 1) throw new IllegalArgumentException("A tank drive does not strafe.");
        }

        @Override
        void begin() {
            startDirection();
        }

        private void startDirection() {
            int d = dirs[dirIndex];
            fenceFrom(d == 0 ? FENCE_X : FENCE_Y);
            setBrake(d == 0 && manualBrake);
            ringCount = 0;
            trial = dirIndex;
            enter(DRIVE);
            gateTrial(d == 0 ? "the forward run" : "the left run");
        }

        @Override
        String phaseName() {
            return (dirs[Math.min(dirIndex, dirs.length - 1)] == 0 ? "forward" : "left")
                    + (phase == DRIVE ? ", full power" : ", stopping");
        }

        @Override
        int tick() {
            extra[0] = trial;
            int d = dirs[dirIndex];
            double v = speed(d);
            if (!DriveTests.finite(v)) return fail("The localizer gave no velocity; VMAX needs one.");
            if (phase == DRIVE) {
                double along = d == 0 ? fwdFrom(fenceOrigin) : leftFrom(fenceOrigin);
                if (along >= distanceIn) {
                    if (ringCount < SAMPLES) {
                        return fail("Only " + ringCount + " velocity samples before " + DriveTests.round(distanceIn)
                                + " in (10 needed): use a longer lane or a faster loop.");
                    }
                    driveS = inPhase();
                    results.put(d == 0 ? "forward" : "left", Json.obj("maxVelocity", ringMean(ring, ringCount),
                            "samples", ringCount, "timeS", driveS, "batteryV", vbatt));
                    setBrake(manualBrake);
                    enter(STOP);
                    return RUNNING;
                }
                if (inPhase() >= phaseTimeoutS) {
                    return fail("Did not pass " + DriveTests.round(distanceIn) + " in within "
                            + DriveTests.round(phaseTimeoutS) + " s: check the drive and the localizer.");
                }
                ring[ringCount % SAMPLES] = Math.abs(v);
                ringCount++;
                if (d == 0) drive(1, 0, 0);
                else drive(0, 1, 0);
                return RUNNING;
            }
            if (Math.abs(v) > 1 && inPhase() < stopTimeoutS) return RUNNING;
            dirIndex++;
            if (dirIndex >= dirs.length) return DONE;
            startDirection();
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.putAll(results);
            r.put("manualBrakeMode", manualBrake);
            r.put("distanceIn", distanceIn);
        }
    }

    // ------------------------------------------------------------------------------------------------ DECEL

    /**
     * DECEL: full power until abs(v) passes the trigger (default 30 in/s), then FLOAT coast, sampled until abs(v) is at
     * most 1 in/s. Time caps on both phases (3 s each): never reaching the trigger is a fault; a coast that does not
     * slow to the floor ends at its cap. Three trials, alternating out and back. Result per trial: the cutoff speed,
     * the coast time and distance, and the end reason.
     */
    static final class Decel extends DriveTests.Proc {
        static final int ACCEL = 0, COAST = 1, REST = 2;
        double trigger, floor, accelTimeoutS, coastTimeoutS, restS;
        int trials, axis;
        double sign = 1, vCut;
        final double[] cut = new double[3];
        final List<Object> results = new ArrayList<Object>();

        Decel(DriveTests owner) {
            super(owner, "DECEL");
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 30; }
        @Override double defaultDistanceIn() { return 36; }
        @Override boolean needsPose() { return true; }
        @Override boolean gatedTrials() { return true; }
        @Override String[] extraColumns() { return TRIAL_COLUMN; }

        @Override
        void parse() {
            trigger = DriveTests.num(params, "triggerInPerS", 30);
            floor = DriveTests.num(params, "floorInPerS", 1);
            trials = (int) DriveTests.num(params, "trials", 3);
            accelTimeoutS = DriveTests.num(params, "accelTimeoutS", 3);
            coastTimeoutS = DriveTests.num(params, "coastTimeoutS", 3);
            restS = DriveTests.num(params, "restS", 0.5);
            String dir = DriveTests.str(params, "direction", "forward");
            if (!"forward".equals(dir) && !"left".equals(dir)) {
                throw new IllegalArgumentException("direction must be forward or left.");
            }
            axis = "left".equals(dir) ? 1 : 0;
            if (axis == 1 && tank) throw new IllegalArgumentException("A tank drive does not strafe.");
            if (trigger <= floor || floor < 0) throw new IllegalArgumentException("triggerInPerS must be above floorInPerS.");
            if (trials < 1 || trials > 20) throw new IllegalArgumentException("trials must be 1 to 20.");
        }

        @Override
        void begin() {
            fenceFrom(axis == 0 ? FENCE_X : FENCE_Y);
            setBrake(false);
            enter(ACCEL);
            gateTrial("trial 1 of " + trials);
        }

        @Override
        String phaseName() {
            return "trial " + (trial + 1) + " of " + trials + (phase == ACCEL ? ", speeding up"
                    : phase == COAST ? ", coasting" : ", resting");
        }

        @Override
        int tick() {
            extra[0] = trial;
            double v = speed(axis);
            if (!DriveTests.finite(v)) return fail("The localizer gave no velocity; DECEL needs one.");
            if (phase == ACCEL) {
                if (Math.abs(v) > trigger) {
                    vCut = v;
                    System.arraycopy(pose, 0, cut, 0, 3);
                    enter(COAST);
                    return RUNNING;
                }
                if (inPhase() >= accelTimeoutS) {
                    return fail("Never reached " + speedText(trigger) + " within " + DriveTests.round(accelTimeoutS)
                            + " s: lower the trigger speed, or check the drive.");
                }
                if (axis == 0) drive(sign, 0, 0);
                else drive(0, sign, 0);
                return RUNNING;
            }
            if (phase == COAST) {
                boolean slow = Math.abs(v) <= floor;
                boolean capped = inPhase() >= coastTimeoutS;
                if (!slow && !capped) return RUNNING;
                results.add(Json.obj("trial", trial, "sign", sign, "cutoffSpeed", vCut, "coastS", inPhase(),
                        "coastIn", Math.hypot(pose[0] - cut[0], pose[1] - cut[1]),
                        "endReason", slow ? "floor" : "timeCap"));
                enter(REST);
                return RUNNING;
            }
            if (inPhase() < restS) return RUNNING;
            trial++;
            if (trial >= trials) return DONE;
            sign = -sign;
            enter(ACCEL);
            gateTrial("trial " + (trial + 1) + " of " + trials);
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("trials", results);
            r.put("triggerInPerS", trigger);
            r.put("direction", axis == 0 ? "forward" : "left");
        }
    }

    // ------------------------------------------------------------------------------------------------ HEADING_BRAKE

    /**
     * HEADING_BRAKE: 12 trials alternating counter-clockwise and clockwise at turn powers from 1.0 down to 0.2 (biased
     * toward high power, bias 1.5); each spins 2 s (FLOAT), records abs(omega), then a tiny opposite power (0.001)
     * until abs(omega) is at most 0.001 rad/s or 3 s, recording the unwrapped angle. This measures coasting.
     */
    static final class HeadingBrake extends DriveTests.Proc {
        static final int SPIN = 0, BRAKE = 1;
        int trials;
        double maxP, minP, bias, spinS, brakePower, stopRate, brakeTimeoutS;
        double sign = 1, omegaCut, angle0, power;
        final double[] ring = new double[5];
        int ringCount;
        final List<Object> results = new ArrayList<Object>();

        HeadingBrake(DriveTests owner) {
            super(owner, "HEADING_BRAKE");
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 80; }
        @Override double defaultDistanceIn() { return 12; }
        @Override boolean needsPose() { return true; }
        @Override boolean gatedTrials() { return true; }
        @Override String[] extraColumns() { return TRIAL_COLUMN; }

        @Override
        void parse() {
            trials = (int) DriveTests.num(params, "trials", 12);
            maxP = DriveTests.num(params, "maxPower", 1.0);
            minP = DriveTests.num(params, "minPower", 0.2);
            bias = DriveTests.num(params, "bias", 1.5);
            spinS = DriveTests.num(params, "spinS", 2);
            brakePower = DriveTests.num(params, "brakePower", 0.001);
            stopRate = DriveTests.num(params, "stopRadPerS", 0.001);
            brakeTimeoutS = DriveTests.num(params, "brakeTimeoutS", 3);
            if (trials < 2 || trials > 40) throw new IllegalArgumentException("trials must be 2 to 40.");
            if (minP <= 0 || maxP < minP || maxP > 1) throw new IllegalArgumentException("Need 0 < minPower <= maxPower <= 1.");
            if (spinS <= 0 || brakeTimeoutS <= 0 || bias <= 0) throw new IllegalArgumentException("spinS, brakeTimeoutS, and bias must be above 0.");
        }

        /** Turn power of trial i: from maxPower down to minPower, biased toward high power. */
        static double powerOf(int i, int trials, double maxP, double minP, double bias) {
            double u = trials <= 1 ? 0 : (double) i / (trials - 1);
            return maxP - (maxP - minP) * Math.pow(u, bias);
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            setBrake(false);
            startTrial();
        }

        private void startTrial() {
            power = powerOf(trial, trials, maxP, minP, bias);
            ringCount = 0;
            enter(SPIN);
            gateTrial("trial " + (trial + 1) + " of " + trials);
        }

        @Override
        String phaseName() {
            return "trial " + (trial + 1) + " of " + trials + (phase == SPIN ? ", spinning" : ", coasting");
        }

        @Override
        int tick() {
            extra[0] = trial;
            double w = speed(2);
            if (!DriveTests.finite(w)) return fail("No turn rate from the localizer or the IMU; HEADING_BRAKE needs one.");
            if (phase == SPIN) {
                if (inPhase() >= spinS) {
                    omegaCut = ringMean(ring, ringCount);
                    angle0 = turned;
                    enter(BRAKE);
                    drive(0, 0, -sign * brakePower);
                    return RUNNING;
                }
                ring[ringCount % ring.length] = Math.abs(w);
                ringCount++;
                drive(0, 0, sign * power);
                return RUNNING;
            }
            boolean stopped = Math.abs(w) <= stopRate;
            boolean capped = inPhase() >= brakeTimeoutS;
            if (!stopped && !capped) {
                drive(0, 0, -sign * brakePower);
                return RUNNING;
            }
            results.add(Json.obj("trial", trial, "power", power, "sign", sign, "omega", omegaCut,
                    "angle", Math.abs(turned - angle0), "brakeS", inPhase(), "endReason", stopped ? "stopped" : "timeCap"));
            trial++;
            if (trial >= trials) return DONE;
            sign = -sign;
            startTrial();
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("trials", results);
        }
    }

    // ------------------------------------------------------------------------------------------------ HEADING_ID

    /** HEADING_ID: 0.4 turn power, FLOAT, 1.2 s, then zero power for 1 s. The app runs the first-order ID. */
    static final class HeadingId extends DriveTests.Proc {
        static final int SPIN = 0, SETTLE = 1;
        double power, spinS, settleS;
        final double[] ring = new double[15];
        int ringCount;

        HeadingId(DriveTests owner) {
            super(owner, "HEADING_ID");
        }

        @Override double defaultCap() { return 0.4; }
        @Override double defaultTimeoutS() { return 6; }
        @Override double defaultDistanceIn() { return 12; }
        @Override boolean needsPose() { return true; }

        @Override
        void parse() {
            power = DriveTests.num(params, "power", 0.4);
            spinS = DriveTests.num(params, "spinS", 1.2);
            settleS = DriveTests.num(params, "settleS", 1);
            if (power <= 0 || spinS <= 0) throw new IllegalArgumentException("power and spinS must be above 0.");
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            setBrake(false);
            enter(SPIN);
        }

        @Override
        String phaseName() {
            return phase == SPIN ? "spinning" : "coasting";
        }

        @Override
        int tick() {
            double w = speed(2);
            if (!DriveTests.finite(w)) return fail("No turn rate from the localizer or the IMU; HEADING_ID needs one.");
            if (phase == SPIN) {
                if (inPhase() >= spinS) {
                    enter(SETTLE);
                    return RUNNING;
                }
                ring[ringCount % ring.length] = Math.abs(w);
                ringCount++;
                drive(0, 0, power);
                return RUNNING;
            }
            return inPhase() >= settleS ? DONE : RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("power", power);
            r.put("spinS", spinS);
            r.put("meanLastOmega", ringMean(ring, ringCount));
            r.put("samples", ringCount);
        }
    }

    // ------------------------------------------------------------------------------------------------ BRAKE

    /**
     * BRAKE: distance (default 36 in, at least 15). Forward: 5 trials at 0.7 down to 0.3, alternating out and back; a
     * trial ends at the distance outbound or within 12 in of the start on return; then an opposite power of
     * abs(heading power) + 0.001 (FLOAT) while the speed along the travel direction is over 0.25 in/s, at most 7 s,
     * then 1 s idle. Strafe ({@code direction: "left"}): 1.0 down to 0.3, ends at the distance or within 6 in. Heading
     * is held with {@code headingKP} and the braking-aware prediction {@code headingBrake: {a, b}} (from HEADING_ID and
     * HEADING_BRAKE; 0 when absent). Result per trial: power, the speed at the cut, the braking distance (start to end
     * of the brake), and the time.
     */
    static final class Brake extends DriveTests.Proc {
        static final int DRIVE = 0, BRAKE = 1, IDLE = 2;
        int axis;
        double[] powers;
        double returnIn, stopSpeed, brakeTimeoutS, idleS, driveTimeoutS, kP, a, b;
        double sign = 1, speedCut;
        final double[] cut = new double[3];
        final List<Object> results = new ArrayList<Object>();

        Brake(DriveTests owner) {
            super(owner, "BRAKE");
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 90; }
        @Override double defaultDistanceIn() { return 36; }
        @Override boolean needsPose() { return true; }
        @Override boolean gatedTrials() { return true; }
        @Override String[] extraColumns() { return TRIAL_COLUMN; }

        @Override
        void parse() {
            String dir = DriveTests.str(params, "direction", "forward");
            if (!"forward".equals(dir) && !"left".equals(dir)) {
                throw new IllegalArgumentException("direction must be forward or left.");
            }
            axis = "left".equals(dir) ? 1 : 0;
            if (axis == 1 && tank) throw new IllegalArgumentException("A tank drive does not strafe.");
            if (distanceIn < 15) throw new IllegalArgumentException("BRAKE needs a distance of at least 15 in.");
            powers = DriveTests.nums(params, "powers", axis == 0 ? new double[]{0.7, 0.6, 0.5, 0.4, 0.3}
                    : new double[]{1.0, 0.825, 0.65, 0.475, 0.3});
            for (double p : powers) {
                if (p <= 0 || p > 1) throw new IllegalArgumentException("Each of powers must be above 0 and at most 1.");
            }
            returnIn = DriveTests.num(params, "returnIn", axis == 0 ? 12 : 6);
            stopSpeed = DriveTests.num(params, "stopInPerS", 0.25);
            brakeTimeoutS = DriveTests.num(params, "brakeTimeoutS", 7);
            idleS = DriveTests.num(params, "idleS", 1);
            driveTimeoutS = DriveTests.num(params, "driveTimeoutS", 5);
            kP = DriveTests.num(params, "headingKP", 0);
            Map<String, Object> hb = DriveTests.obj(params, "headingBrake");
            a = DriveTests.num(hb, "a", 0);
            b = DriveTests.num(hb, "b", 0);
            if (returnIn >= distanceIn) throw new IllegalArgumentException("returnIn must be less than the distance.");
        }

        @Override
        void begin() {
            fenceFrom(axis == 0 ? FENCE_X : FENCE_Y);
            setBrake(false);
            enter(DRIVE);
            gateTrial("trial 1 of " + powers.length);
        }

        @Override
        String phaseName() {
            return "trial " + (trial + 1) + " of " + powers.length + (phase == DRIVE ? (sign > 0 ? ", out" : ", back")
                    : phase == BRAKE ? ", braking" : ", idle");
        }

        /** Heading hold with the braking-aware prediction: kP × (start heading − (heading + predicted stop angle)). */
        double headingPower() {
            double w = speed(2);
            double predicted = DriveTests.finite(w) ? Math.signum(w) * (a * Math.abs(w) + b * w * w) : 0;
            return kP * (0 - (turned + predicted));
        }

        private void push(double p, double w) {
            if (axis == 0) drive(p, 0, w);
            else drive(0, p, w);
        }

        @Override
        int tick() {
            extra[0] = trial;
            double v = speed(axis);
            if (!DriveTests.finite(v)) return fail("The localizer gave no velocity; BRAKE needs one.");
            double along = axis == 0 ? fwdFrom(start) : leftFrom(start);
            double hp = headingPower();
            if (!DriveTests.finite(hp)) return fail("The heading hold computed a non-finite power; the test stopped.");
            if (phase == DRIVE) {
                boolean reached = sign > 0 ? along >= distanceIn : along <= returnIn;
                if (reached) {
                    speedCut = v * sign;
                    System.arraycopy(pose, 0, cut, 0, 3);
                    enter(BRAKE);
                    push(-sign * (Math.abs(hp) + 0.001), hp);
                    return RUNNING;
                }
                if (inPhase() >= driveTimeoutS) {
                    return fail("Trial " + (trial + 1) + " did not reach its mark within " + DriveTests.round(driveTimeoutS)
                            + " s: raise the power, or check the drive.");
                }
                push(sign * powers[trial], hp);
                return RUNNING;
            }
            if (phase == BRAKE) {
                boolean slow = v * sign <= stopSpeed;
                boolean capped = inPhase() >= brakeTimeoutS;
                if (!slow && !capped) {
                    push(-sign * (Math.abs(hp) + 0.001), hp);
                    return RUNNING;
                }
                results.add(Json.obj("trial", trial, "power", powers[trial], "sign", sign, "speed", speedCut,
                        "brakeIn", Math.hypot(pose[0] - cut[0], pose[1] - cut[1]), "brakeS", inPhase(),
                        "endReason", slow ? "stopped" : "timeCap"));
                enter(IDLE);
                return RUNNING;
            }
            if (inPhase() < idleS) return RUNNING;
            trial++;
            if (trial >= powers.length) return DONE;
            sign = -sign;
            enter(DRIVE);
            gateTrial("trial " + (trial + 1) + " of " + powers.length);
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("trials", results);
            r.put("direction", axis == 0 ? "forward" : "left");
            r.put("distanceIn", distanceIn);
        }
    }

    // ------------------------------------------------------------------------------------------------ TRANSLATIONAL_ID

    /**
     * TRANSLATIONAL_ID: 0.4 power, FLOAT, 1.2 s forward, then (mecanum) 1.2 s strafing left, each followed by 1 s at
     * zero power. The app runs the first-order ID on robot-frame abs(v).
     */
    static final class TranslationalId extends DriveTests.Proc {
        double power, moveS, settleS;
        int[] order;
        int step;
        boolean settling;
        final Map<String, Object> moves = Json.obj();
        final double[] ring = new double[15];
        int ringCount;

        TranslationalId(DriveTests owner) {
            super(owner, "TRANSLATIONAL_ID");
        }

        @Override double defaultCap() { return 0.4; }
        @Override double defaultTimeoutS() { return 10; }
        @Override double defaultDistanceIn() { return 48; }
        @Override boolean needsPose() { return true; }

        @Override
        void parse() {
            power = DriveTests.num(params, "power", 0.4);
            moveS = DriveTests.num(params, "moveS", 1.2);
            settleS = DriveTests.num(params, "settleS", 1);
            if (power <= 0 || moveS <= 0) throw new IllegalArgumentException("power and moveS must be above 0.");
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            setBrake(false);
            order = tank ? new int[]{0} : new int[]{0, 1};
            enter(order[0]);
        }

        @Override
        String phaseName() {
            return (order[Math.min(step, order.length - 1)] == 0 ? "forward" : "left") + (settling ? ", coasting" : "");
        }

        @Override
        int tick() {
            int m = order[step];
            if (!settling) {
                if (inPhase() < moveS) {
                    double v = speed(m);
                    if (!DriveTests.finite(v)) return fail("The localizer gave no velocity; TRANSLATIONAL_ID needs one.");
                    ring[ringCount % ring.length] = Math.abs(v);
                    ringCount++;
                    if (m == 0) drive(power, 0, 0);
                    else drive(0, power, 0);
                    return RUNNING;
                }
                moves.put(m == 0 ? "forward" : "left", Json.obj("meanLastSpeed", ringMean(ring, ringCount),
                        "samples", ringCount));
                settling = true;
                phaseT0 = t;
                return RUNNING;
            }
            if (inPhase() < settleS) return RUNNING;
            step++;
            if (step >= order.length) return DONE;
            settling = false;
            ringCount = 0;
            enter(order[step]);
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.putAll(moves);
            r.put("power", power);
        }
    }
}
