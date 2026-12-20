// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import com.kinetic.KineticTestGuard;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * Setup and localizer tests (DRIVE-TUNING-SPEC §3.2, §3.3, §3.5): IMU, DIRECTIONS, PUSH_FORWARD, PUSH_LATERAL,
 * SPIN_OFFSETS, OTOS, ODOMETRY_CHECK, LOCALIZATION, and OCTOQUAD (Phase 3). Each streams its readings; the app does the
 * math (axis and sign, ticks per inch, offsets, scalars, pass rules). Hand tests (pushes and hand spins) run the motors
 * at zero power and end when the robot was moved and then held still; a STOP also ends them, and the result then keeps
 * everything measured so far (with {@code stopped: true}). In a solo run ({@code params.run}, SOLO-TESTING-SPEC §5
 * Phase C) a push ends by the push end rule instead ({@link PushRule}), DIRECTIONS skips the stall and frozen-localizer
 * rules (on blocks the wheels spin in the air), and LOCALIZATION takes its marks from a person's A. Package-private.
 */
final class DriveSetupTests {
    private DriveSetupTests() {
    }

    /** Seconds the robot must be still after a hand move before a hand test ends by itself. */
    static final double STILL_S = 1.5;
    /** A spin counts when the heading changed by more than this (RR's OTOS tuner rule). */
    static final double SPIN_ACCEPT_RAD = Math.toRadians(175);

    /**
     * The push end rule of a solo run (SOLO-TESTING-SPEC §5 Phase C), for PUSH_FORWARD, PUSH_LATERAL, and the OTOS push
     * modes: once the robot has moved, a person's A ("I'm at the mark") ends the push, or holding still for 2 s at 90% of
     * the tape or more, or for 10 s anywhere else. The D-pad adjusts the tape (up and down, 0.5 in a press, from 0.5 in
     * to twice the lane) when the robot did not stop exactly on it. Result: {@code tapeIn} and {@code endReason}
     * ("mark", "still", "timeCap", or "stopped"). No allocation per loop.
     */
    static final class PushRule {
        double tapeIn;
        String endReason;

        void begin(DriveTests.Proc p) {
            tapeIn = p.distanceIn;
        }

        int step(DriveTests.Proc p) {
            if (p.pressedNow(KineticTestGuard.DPAD_UP)) tapeIn = Math.min(tapeIn + DriveTests.Proc.TAPE_STEP_IN, 2 * p.distanceIn);
            if (p.pressedNow(KineticTestGuard.DPAD_DOWN)) {
                tapeIn = Math.max(tapeIn - DriveTests.Proc.TAPE_STEP_IN, DriveTests.Proc.TAPE_STEP_IN);
            }
            if (!p.moved) return TestProcedure.RUNNING;
            if (p.pressedNow(KineticTestGuard.A)) {
                endReason = "mark";
                return TestProcedure.DONE;
            }
            boolean near = p.hasPose && Math.hypot(p.pose[0] - p.start[0], p.pose[1] - p.start[1])
                    >= DriveTests.Proc.PUSH_NEAR_SHARE * tapeIn;
            if (p.stillFor() >= (near ? DriveTests.Proc.PUSH_NEAR_STILL_S : DriveTests.Proc.PUSH_FAR_STILL_S)) {
                endReason = "still";
                return TestProcedure.DONE;
            }
            return TestProcedure.RUNNING;
        }

        /** The phase words; "waiting for a push" and "hold still" keep the app's push and still views. */
        String phase(DriveTests.Proc p) {
            String tape = Math.abs(tapeIn - p.distanceIn) > 1e-9 ? " (tape " + TuneLimits.oneDecimal(tapeIn) + " in)" : "";
            return (p.moved ? "pushed: press A at the mark, or hold still to finish" : "waiting for a push") + tape;
        }

        void addResult(DriveTests.Proc p, Map<String, Object> r) {
            r.put("tapeIn", tapeIn);
            r.put("endReason", endReason != null ? endReason : p.stopped ? "stopped" : "timeCap");
        }
    }

    // ------------------------------------------------------------------------------------------------ IMU

    /**
     * IMU orientation: a 3 s in-place counter-clockwise spin at 0.3 turn power, FLOAT, reading the hub IMU's three
     * rates with the configured orientation, then 0.5 s to settle. Result: mean rates while spinning, the dominant
     * axis and its sign (the app proposes the logo and USB pair).
     */
    static final class Imu extends DriveTests.Proc {
        static final int SPIN = 0, SETTLE = 1;
        double power, spinS;
        final double[] sum = new double[3];
        int count;

        Imu(DriveTests owner) {
            super(owner, "IMU");
        }

        @Override double defaultCap() { return 0.3; }
        @Override double defaultTimeoutS() { return 8; }
        @Override double defaultDistanceIn() { return 12; }
        @Override double defaultHeadingLimitRad() { return 20 * Math.PI; }
        @Override boolean needsImu() { return true; }

        @Override
        void parse() {
            power = DriveTests.num(params, "power", 0.3);
            spinS = DriveTests.num(params, "spinS", 3);
            if (power <= 0 || spinS <= 0) throw new IllegalArgumentException("power and spinS must be above 0.");
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            enter(SPIN);
        }

        @Override
        String phaseName() {
            return phase == SPIN ? "spinning" : "settling";
        }

        @Override
        int tick() {
            if (phase == SPIN) {
                if (inPhase() >= spinS) {
                    enter(SETTLE);
                    return RUNNING;
                }
                drive(0, 0, power);
                if (inPhase() >= 0.5) { // skip the spin-up
                    for (int i = 0; i < 3; i++) sum[i] += imu[i];
                    count++;
                }
                return RUNNING;
            }
            return inPhase() >= 0.5 ? DONE : RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            double[] mean = new double[3];
            int axis = 0;
            for (int i = 0; i < 3; i++) {
                mean[i] = count > 0 ? sum[i] / count : Double.NaN;
                if (Math.abs(mean[i]) > Math.abs(mean[axis])) axis = i;
            }
            r.put("meanRate", mean);
            r.put("samples", count);
            r.put("dominantAxis", count > 0 ? new String[]{"x", "y", "z"}[axis] : null);
            r.put("sign", count > 0 ? Math.signum(mean[axis]) : Double.NaN);
            r.put("power", power);
            r.put("turnedRad", turned);
        }
    }

    // ------------------------------------------------------------------------------------------------ DIRECTIONS

    /**
     * DIRECTIONS (§3.3): each motor alone at 0.25 power for 0.5 s (the others FLOAT at zero), then the chassis
     * patterns forward, strafe left (mecanum), and turn counter-clockwise, 0.4 s each at 0.25 power, with 0.3 s to
     * settle after each. {@code blocks: true} (robot on blocks) skips the chassis patterns, as does a missing pose.
     * The localizer runs with FORWARD directions and zero offsets (restored after). Result: per motor the wheel and
     * pod deltas; per pattern the robot-frame pose delta and the wheel and pod deltas. The app diagnoses.
     */
    static final class Directions extends DriveTests.Proc {
        double power, motorS, patternS, settleS;
        boolean blocks;
        boolean settling;
        int motorIndex, pattern;
        double[] w0, p0;
        final double[] o = new double[3];
        double h0;
        final List<Object> motors = new ArrayList<Object>();
        final Map<String, Object> patterns = Json.obj();
        int[] patternOrder;

        Directions(DriveTests owner) {
            super(owner, "DIRECTIONS");
        }

        @Override double defaultCap() { return 0.25; }
        @Override double defaultTimeoutS() { return 20; }
        @Override double defaultDistanceIn() { return 24; }
        @Override double defaultHeadingLimitRad() { return 2 * Math.PI; }
        @Override boolean motionExempt() { return true; }

        @Override
        void parse() {
            power = DriveTests.num(params, "power", 0.25);
            motorS = DriveTests.num(params, "motorS", 0.5);
            patternS = DriveTests.num(params, "patternS", 0.4);
            settleS = DriveTests.num(params, "settleS", 0.3);
            blocks = DriveTests.bool(params, "blocks", false);
            if (power <= 0 || motorS <= 0 || patternS <= 0 || settleS < 0) {
                throw new IllegalArgumentException("power, motorS, and patternS must be above 0.");
            }
        }

        @Override
        void configureLocalizer() {
            io.configureLocalizerForTest(true, true);
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            patternOrder = tank ? new int[]{0, 2} : new int[]{0, 1, 2};
            mark();
            phase = 0;
        }

        private void mark() {
            w0 = wheelSnapshot();
            p0 = podSnapshot();
            System.arraycopy(pose, 0, o, 0, 3);
            h0 = turned;
            phaseT0 = t;
            settling = false;
        }

        private boolean chassis() {
            return !blocks && hasPose;
        }

        @Override
        String phaseName() {
            if (phase == 0) return "motor " + motorIndex + (settling ? ", settling" : "");
            return "pattern " + PATTERNS[patternOrder[Math.min(pattern, patternOrder.length - 1)]]
                    + (settling ? ", settling" : "");
        }

        static final String[] PATTERNS = {"forward", "left", "turn"};

        @Override
        int tick() {
            if (phase == 0) {
                trial = motorIndex;
                if (!settling) {
                    if (inPhase() < motorS) {
                        cmd[motorIndex] = power;
                        return RUNNING;
                    }
                    settling = true;
                    phaseT0 = t;
                    return RUNNING;
                }
                if (inPhase() < settleS) return RUNNING;
                Map<String, Object> m = delta(o, h0, w0, p0);
                m.put("motor", motorIndex);
                double[] w = (double[]) m.get("wheels");
                int most = 0;
                for (int i = 1; i < w.length; i++) if (Math.abs(w[i]) > Math.abs(w[most])) most = i;
                m.put("mostMoved", most);
                motors.add(m);
                motorIndex++;
                if (motorIndex < n) {
                    mark();
                    return RUNNING;
                }
                if (!chassis()) return DONE;
                phase = 1;
                pattern = 0;
                mark();
                return RUNNING;
            }
            int p = patternOrder[pattern];
            trial = pattern;
            if (!settling) {
                if (inPhase() < patternS) {
                    if (p == 0) drive(power, 0, 0);
                    else if (p == 1) drive(0, power, 0);
                    else drive(0, 0, power);
                    return RUNNING;
                }
                settling = true;
                phaseT0 = t;
                return RUNNING;
            }
            if (inPhase() < settleS) return RUNNING;
            patterns.put(PATTERNS[p], delta(o, h0, w0, p0));
            pattern++;
            if (pattern >= patternOrder.length) return DONE;
            mark();
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("motors", motors);
            r.put("patterns", patterns);
            r.put("chassisPatterns", chassis());
            r.put("tank", tank);
            r.put("power", power);
        }
    }

    // ------------------------------------------------------------------------------------------------ pushes

    /**
     * PUSH_FORWARD and PUSH_LATERAL, and the OTOS push modes: motors FLOAT at zero power while the student pushes the
     * robot (forward, or LEFT for lateral); ends 1.5 s after the robot stops moving, at STOP, or at the time cap (60 s;
     * done when it moved, else a fault). {@code rawLocalizer: true} sets the localizer's offsets to zero and scalars to
     * 1.0 for the measurement (Pinpoint custom pods). Result: wheel and pod deltas and the robot-frame pose delta. A solo
     * run ends by the {@link PushRule} instead of {@code stillS}.
     */
    static final class Push extends DriveTests.Proc {
        final boolean lateral;
        boolean raw;
        double stillS;
        final PushRule rule = new PushRule();

        Push(DriveTests owner, String kind, boolean lateral) {
            super(owner, kind);
            this.lateral = lateral;
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 60; }
        @Override boolean defaultBrake() { return false; }
        @Override public boolean powered() { return false; }

        @Override
        void parse() {
            raw = DriveTests.bool(params, "rawLocalizer", false);
            stillS = DriveTests.num(params, "stillS", STILL_S);
            if (lateral && tank) {
                throw new IllegalArgumentException("PUSH_LATERAL needs a mecanum drive: a tank drive does not strafe.");
            }
        }

        @Override
        void configureLocalizer() {
            if (raw) io.configureLocalizerForTest(true, false);
        }

        @Override
        void begin() {
            setBrake(false); // a push always coasts, whatever zeroPower says
            rule.begin(this);
        }

        @Override
        String phaseName() {
            if (solo) return rule.phase(this);
            return moved ? "pushed: hold still to finish" : "waiting for a push";
        }

        @Override
        int tick() {
            if (solo) return rule.step(this);
            return moved && stillFor() >= stillS ? DONE : RUNNING;
        }

        @Override
        int onTimeout() {
            if (moved) {
                message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
                return DONE;
            }
            message = "No movement was seen in " + DriveTests.round(timeoutS) + " s: push the robot, or check the "
                    + "encoders and the localizer.";
            return FAULT;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.putAll(delta(start, 0, pos0, pod0));
            r.put("distanceIn", hasPose ? Math.hypot(pose[0] - start[0], pose[1] - start[1]) : Double.NaN);
            r.put("moved", moved);
            r.put("lateral", lateral);
            r.put("rawLocalizer", raw);
            if (solo) rule.addResult(this, r);
        }
    }

    // ------------------------------------------------------------------------------------------------ SPIN_OFFSETS

    /**
     * SPIN_OFFSETS: offsets at zero, directions as found. Powered (default): turn counter-clockwise at 0.3 until the
     * heading changed by 180°, then settle; by hand ({@code hand: true}): wait for a 180° hand spin and stillness.
     * Accepted when abs(heading change) is over 175°. Result: the apparent displacement in the start frame
     * ({@code dx}, {@code dy}), {@code dh}, and {@code accepted}.
     */
    static final class SpinOffsets extends DriveTests.Proc {
        static final int SPIN = 0, SETTLE = 1;
        boolean hand;
        double power, targetRad, stillS;

        SpinOffsets(DriveTests owner) {
            super(owner, "SPIN_OFFSETS");
        }

        @Override double defaultCap() { return 0.4; }
        @Override double defaultTimeoutS() { return hand ? 60 : 10; }
        @Override public boolean powered() { return !hand; }
        @Override double defaultDistanceIn() { return 24; }
        @Override double defaultHeadingLimitRad() { return 2 * Math.PI; }
        @Override boolean needsPose() { return true; }

        @Override
        void parse() {
            hand = DriveTests.bool(params, "hand", false);
            power = DriveTests.num(params, "power", 0.3);
            targetRad = DriveTests.num(params, "targetRad", Math.PI);
            stillS = DriveTests.num(params, "stillS", STILL_S);
            if (power <= 0 || targetRad < SPIN_ACCEPT_RAD) {
                throw new IllegalArgumentException("power must be above 0 and targetRad at least 175°.");
            }
            if (!DriveTests.obj(params, "limits").containsKey("timeoutS")) timeoutS = defaultTimeoutS();
        }

        @Override
        void configureLocalizer() {
            io.configureLocalizerForTest(true, false);
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            enter(SPIN);
        }

        @Override
        String phaseName() {
            if (hand) return Math.abs(turned) > SPIN_ACCEPT_RAD ? "turned: hold still to finish" : "turn the robot 180°";
            return phase == SPIN ? "spinning" : "settling";
        }

        @Override
        int tick() {
            if (hand) return Math.abs(turned) > SPIN_ACCEPT_RAD && stillFor() >= stillS ? DONE : RUNNING;
            if (phase == SPIN) {
                if (Math.abs(turned) >= targetRad) {
                    enter(SETTLE);
                    return RUNNING;
                }
                drive(0, 0, power);
                return RUNNING;
            }
            return inPhase() >= 0.75 ? DONE : RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("dx", fwdFrom(start));
            r.put("dy", leftFrom(start));
            r.put("dh", turned);
            r.put("accepted", Math.abs(turned) > SPIN_ACCEPT_RAD);
            r.put("hand", hand);
        }
    }

    // ------------------------------------------------------------------------------------------------ OTOS

    /**
     * OTOS (scalars at 1.0 and offsets at zero for the measurement). {@code mode}: "angular" (N full turns, default
     * 10, by hand by default or powered with {@code hand: false}), or "linear", "headingOffset", "positionOffset"
     * (hand pushes along a lane, a wall, or back from a corner). A hand angular run ends only on STOP or at the time
     * cap (done when the robot turned): the uncalibrated sensor's turn count cannot tell when N real turns are done,
     * and a pause to regrip must not end it. A powered angular run stops at N turns as the sensor counts them and
     * reports the hub IMU's integrated turn ({@code imuTurnedRad}) as the reference. Result: accumulated heading,
     * displacement (start frame and project frame), and the distance. The app computes the scalars and offsets.
     */
    static final class Otos extends DriveTests.Proc {
        static final int MOVE = 0, SETTLE = 1;
        String mode;
        boolean hand, angular;
        double turns, power, stillS, imuTurned, lastImuT;
        boolean imuSeen;
        final PushRule rule = new PushRule();

        Otos(DriveTests owner) {
            super(owner, "OTOS");
        }

        @Override double defaultCap() { return 0.4; }
        @Override double defaultTimeoutS() { return angular && !hand ? 60 : 120; }
        @Override public boolean powered() { return angular && !hand; }
        @Override double defaultDistanceIn() { return angular ? 24 : 96; }
        @Override boolean needsPose() { return true; }

        @Override
        void parse() {
            mode = DriveTests.str(params, "mode", "angular");
            if (!"angular".equals(mode) && !"linear".equals(mode) && !"headingOffset".equals(mode)
                    && !"positionOffset".equals(mode)) {
                throw new IllegalArgumentException("OTOS mode must be angular, linear, headingOffset, or positionOffset.");
            }
            angular = "angular".equals(mode);
            hand = !angular || DriveTests.bool(params, "hand", true);
            turns = DriveTests.num(params, "turns", 10);
            power = DriveTests.num(params, "power", 0.3);
            stillS = DriveTests.num(params, "stillS", STILL_S);
            if (turns < 1 || power <= 0) throw new IllegalArgumentException("turns must be 1 or more and power above 0.");
            if (!DriveTests.obj(params, "limits").containsKey("timeoutS")) timeoutS = defaultTimeoutS();
            if (!DriveTests.obj(params, "limits").containsKey("distanceIn") && !params.containsKey("distanceIn")) {
                distanceIn = defaultDistanceIn();
            }
            if (angular && !DriveTests.obj(params, "limits").containsKey("headingRad")) {
                // powered: one turn past the goal; by hand the motors stay at zero, so no heading limit
                headingLimitRad = hand ? 0 : (turns + 1) * 2 * Math.PI;
            }
        }

        @Override
        void configureLocalizer() {
            io.configureLocalizerForTest(true, false);
        }

        @Override
        void begin() {
            setBrake(!hand && brakeDefault);
            if (angular) fenceFrom(FENCE_RADIAL);
            enter(MOVE);
            lastImuT = t;
            rule.begin(this);
        }

        @Override
        String phaseName() {
            if (!angular) return solo ? rule.phase(this) : moved ? "pushed: hold still to finish" : "waiting for a push";
            String count = "turned " + Math.round(Math.abs(turned) / (2 * Math.PI) * 10) / 10.0 + " of "
                    + DriveTests.round(turns) + " turns";
            return hand ? count + ": press STOP after the last one" : count;
        }

        @Override
        int tick() {
            if (hasImu) {
                imuTurned += imu[2] * (t - lastImuT);
                imuSeen = true;
            }
            lastImuT = t;
            double goal = turns * 2 * Math.PI;
            if (!angular) return solo ? rule.step(this) : moved && stillFor() >= stillS ? DONE : RUNNING;
            if (hand) return RUNNING; // ends on STOP or at the time cap
            if (phase == MOVE) {
                if (Math.abs(turned) >= goal) {
                    enter(SETTLE);
                    return RUNNING;
                }
                drive(0, 0, power);
                return RUNNING;
            }
            return inPhase() >= 0.75 ? DONE : RUNNING;
        }

        @Override
        int onTimeout() {
            if ((!angular || hand) && moved) {
                message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
                return DONE;
            }
            return super.onTimeout();
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("mode", mode);
            r.put("hand", hand);
            r.put("accumulatedRad", turned);
            r.put("imuTurnedRad", imuSeen ? imuTurned : Double.NaN);
            r.put("turns", turns);
            r.put("dx", fwdFrom(start));
            r.put("dy", leftFrom(start));
            r.put("fieldDx", pose[0] - start[0]);
            r.put("fieldDy", pose[1] - start[1]);
            r.put("dh", turned);
            r.put("distanceIn", Math.hypot(pose[0] - start[0], pose[1] - start[1]));
            r.put("moved", moved);
            if (solo && !angular) rule.addResult(this, r);
        }
    }

    // ------------------------------------------------------------------------------------------------ ODOMETRY_CHECK

    /**
     * ODOMETRY_CHECK: 1 s forward, 1 s left (mecanum), and a 1 s counter-clockwise turn at 0.5 power (FLOAT), each
     * followed by 0.75 s to settle, then 5 s still for the drift at rest. Result per move {dx, dy, dh} in the frame of
     * the move's start, and {@code rest}. The app applies Pedro's pass rules.
     */
    static final class OdometryCheck extends DriveTests.Proc {
        double power, moveS, settleS, restS;
        boolean settling;
        int step;
        int[] order;
        final double[] o = new double[3];
        double h0;
        double[] w0, p0;
        final Map<String, Object> moves = Json.obj();
        static final String[] NAMES = {"forward", "left", "turn", "rest"};

        OdometryCheck(DriveTests owner) {
            super(owner, "ODOMETRY_CHECK");
        }

        @Override double defaultCap() { return 0.5; }
        @Override double defaultTimeoutS() { return 20; }
        @Override double defaultDistanceIn() { return 60; }
        @Override double defaultHeadingLimitRad() { return 3 * Math.PI; }
        @Override boolean needsPose() { return true; }

        @Override
        void parse() {
            power = DriveTests.num(params, "power", 0.5);
            moveS = DriveTests.num(params, "moveS", 1);
            settleS = DriveTests.num(params, "settleS", 0.75);
            restS = DriveTests.num(params, "restS", 5);
            if (power <= 0 || moveS <= 0 || restS <= 0) throw new IllegalArgumentException("power, moveS, and restS must be above 0.");
        }

        @Override
        void begin() {
            fenceFrom(FENCE_RADIAL);
            order = tank ? new int[]{0, 2, 3} : new int[]{0, 1, 2, 3};
            mark();
        }

        private void mark() {
            System.arraycopy(pose, 0, o, 0, 3);
            h0 = turned;
            w0 = wheelSnapshot();
            p0 = podSnapshot();
            phaseT0 = t;
            settling = false;
            phase = order[step];
            trial = step;
        }

        @Override
        String phaseName() {
            return NAMES[phase] + (settling ? ", settling" : "");
        }

        @Override
        int tick() {
            int m = order[step];
            if (m == 3) {
                if (inPhase() < restS) return RUNNING;
                moves.put("rest", delta(o, h0, w0, p0));
                return DONE;
            }
            if (!settling) {
                if (inPhase() < moveS) {
                    if (m == 0) drive(power, 0, 0);
                    else if (m == 1) drive(0, power, 0);
                    else drive(0, 0, power);
                    return RUNNING;
                }
                settling = true;
                phaseT0 = t;
                return RUNNING;
            }
            if (inPhase() < settleS) return RUNNING;
            moves.put(NAMES[m], delta(o, h0, w0, p0));
            step++;
            mark();
            return RUNNING;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.putAll(moves);
            r.put("power", power);
        }
    }

    // ------------------------------------------------------------------------------------------------ LOCALIZATION

    /**
     * LOCALIZATION: the student drives with gamepad1 (left stick moves, right stick x turns; robot-centric, at the
     * power cap, 0.5 by default) while the app shows the pose. Gamepad1 A records a "return to mark" pose. Runs until
     * STOP or the time cap (300 s); a STOP is its normal end. No geofence unless {@code limits.distanceIn} is given. In a
     * solo run a mark takes a person's A (on either gamepad; a Kinetic virtual gamepad's A does not mark).
     */
    static final class Localization extends DriveTests.Proc {
        final List<Object> marks = new ArrayList<Object>();
        boolean lastA;
        boolean fenced;

        Localization(DriveTests owner) {
            super(owner, "LOCALIZATION");
        }

        @Override double defaultCap() { return 0.5; }
        @Override double defaultTimeoutS() { return 300; }
        @Override boolean needsPose() { return true; }
        @Override boolean defaultBrake() { return true; }

        @Override
        void parse() {
            if (owner.gamepad() == null) {
                throw new IllegalStateException("LOCALIZATION needs gamepad1, and this robot gave Kinetic no gamepad.");
            }
            fenced = DriveTests.obj(params, "limits").containsKey("distanceIn") || params.containsKey("distanceIn");
        }

        @Override
        void begin() {
            if (fenced) fenceFrom(FENCE_RADIAL);
        }

        @Override
        String phaseName() {
            return "driving (" + marks.size() + " marks)";
        }

        @Override
        int tick() {
            if (solo && pressedNow(KineticTestGuard.A)) mark();
            if (!readPad()) return RUNNING; // no data this loop: motors stay at zero
            padDrive();
            if (!solo) {
                boolean a = padButton(GamepadSnapshot.BIT_A);
                if (a && !lastA) mark();
                lastA = a;
            }
            return RUNNING;
        }

        private void mark() {
            marks.add(Json.obj("t", t, "x", pose[0], "y", pose[1], "h", pose[2]));
            trial = marks.size();
        }

        @Override
        int onTimeout() {
            message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s).";
            return DONE;
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("marks", marks);
            r.put("start", start.clone());
            r.put("end", pose.clone());
            r.put("turnedRad", turned);
        }
    }

    // ------------------------------------------------------------------------------------------------ OCTOQUAD

    /**
     * OCTOQUAD (Phase 3, item 11 S43; not yet hub-tested with an OctoQuad): each OctoQuad pod's direction and ticks per
     * inch from two hand pushes, with the motors at zero power (FLOAT; it drives no motor). The student pushes the robot
     * straight forward the lane distance ({@code distanceIn}, 48 in by default, measured with a tape) and holds it still,
     * then pushes it the same distance to its LEFT and holds it still. A tank drive, or {@code forwardOnly: true}, skips
     * the push to the left. Each push ends 1.5 s ({@code stillS}) after the robot stops moving.
     *
     * <p>It reads only {@link DriveIO#pods} (FtcDriveIO's OctoQuad channels, in the order par0, par, par1, perp) and the
     * pose when there is one; the OctoQuad's own localizer and its encoder directions are left as they are, so a
     * direction is relative to the one the OctoQuad has now. With no pods it ends on its first loop with one plain fault
     * message (never a throw). A {@code localizer.kind} other than {@code octoquad} is refused at the start.
     *
     * <p>Result: per pod ({@code pods}) the ticks of each push, the axis it follows ({@code x} forward or {@code y} left:
     * the push it moved most in; null when it moved less than 200 ticks in both), its direction ({@code FORWARD} when it
     * counts up as the robot moves forward for an x pod, or left for a y pod), and its ticks per inch over
     * {@code distanceIn}; {@code podDirection} and {@code ticksPerInch} by axis (the first pod on each axis); and the
     * localizer's own distances when it gave a pose. The app redoes the math with the tape distance.
     */
    static final class OctoQuadPods extends DriveTests.Proc {
        static final int FORWARD = 0, LEFT = 1;
        /** The message when the localizer reads no pod channels. */
        static final String NO_PODS = "No OctoQuad pod channels were read. Name the parallel and perpendicular pod "
                + "channels (0 to 7) of the OctoQuad in Setup, then run it again.";
        boolean lateral, forwardDone, leftDone, leftMoved;
        double stillS, forwardPoseIn = Double.NaN, leftPoseIn = Double.NaN;
        /** Pods seen at the start (the count the result reports); 0 ends the test. */
        int podsAtStart;
        final double[] forward = new double[MAX_PODS], left = new double[MAX_PODS], leftStart = new double[MAX_PODS];
        final double[] leftPose = new double[3];

        OctoQuadPods(DriveTests owner) {
            super(owner, "OCTOQUAD");
        }

        @Override double defaultCap() { return 1; }
        @Override double defaultTimeoutS() { return 120; }
        @Override boolean defaultBrake() { return false; }
        @Override public boolean powered() { return false; }

        @Override
        void parse() {
            String loc = DriveTests.str(DriveTests.obj(params, "localizer"), "kind", null);
            if (loc != null && !"octoquad".equals(loc)) {
                throw new IllegalArgumentException("OCTOQUAD calibrates an OctoQuad's pods, and the localizer in Setup is "
                        + loc + ". Pick the OctoQuad localizer in Setup first.");
            }
            stillS = DriveTests.num(params, "stillS", STILL_S);
            lateral = !tank && !DriveTests.bool(params, "forwardOnly", false);
        }

        @Override
        void begin() {
            setBrake(false); // a push always coasts, whatever zeroPower says
            podsAtStart = podCount;
            enter(FORWARD);
        }

        @Override
        String phaseName() {
            if (podsAtStart == 0) return "no pods";
            String d = DriveTests.round(distanceIn) + " in";
            if (phase == FORWARD) return moved ? "pushed forward: hold still" : "push the robot " + d + " forward";
            return leftMoved ? "pushed left: hold still to finish" : "push the robot " + d + " to its left";
        }

        @Override
        int tick() {
            if (podsAtStart == 0) {
                message = NO_PODS;
                return FAULT;
            }
            if (podCount < podsAtStart) return RUNNING; // a missed read: wait for the next one
            if (phase == FORWARD) {
                if (!moved || stillFor() < stillS) return RUNNING;
                for (int i = 0; i < podsAtStart; i++) forward[i] = podPos[i] - pod0[i];
                if (hasPose) forwardPoseIn = Math.hypot(pose[0] - start[0], pose[1] - start[1]);
                forwardDone = true;
                if (!lateral) return DONE;
                System.arraycopy(podPos, 0, leftStart, 0, MAX_PODS);
                System.arraycopy(pose, 0, leftPose, 0, 3);
                enter(LEFT);
                return RUNNING;
            }
            if (!leftMoved) {
                for (int i = 0; i < podsAtStart; i++) {
                    if (DriveTests.finite(podPos[i]) && DriveTests.finite(leftStart[i])
                            && Math.abs(podPos[i] - leftStart[i]) > MOVED_TICKS) {
                        leftMoved = true;
                    }
                }
                if (hasPose && Math.hypot(pose[0] - leftPose[0], pose[1] - leftPose[1]) > MOVED_IN) leftMoved = true;
            }
            if (!leftMoved || stillFor() < stillS) return RUNNING;
            for (int i = 0; i < podsAtStart; i++) left[i] = podPos[i] - leftStart[i];
            if (hasPose) leftPoseIn = Math.hypot(pose[0] - leftPose[0], pose[1] - leftPose[1]);
            leftDone = true;
            return DONE;
        }

        @Override
        int onTimeout() {
            if (forwardDone) {
                message = "Ended at the time cap (" + DriveTests.round(timeoutS) + " s) before the push to the left "
                        + "finished.";
                return DONE;
            }
            message = "No push finished in " + DriveTests.round(timeoutS) + " s. Push the robot forward and hold it "
                    + "still, or check the OctoQuad's pod channels in Setup.";
            return FAULT;
        }

        /** The axis a pod follows: the push it moved most in; null when it moved less than MOVED_TICKS in both. */
        static String axis(double fwd, double lft) {
            double f = DriveTests.finite(fwd) ? Math.abs(fwd) : 0;
            double l = DriveTests.finite(lft) ? Math.abs(lft) : 0;
            if (Math.max(f, l) <= MOVED_TICKS) return null;
            return f >= l ? "x" : "y";
        }

        @Override
        void addResult(Map<String, Object> r) {
            int k = podsAtStart;
            List<Object> list = new ArrayList<Object>();
            Map<String, Object> dirs = Json.obj();
            Map<String, Object> perInch = Json.obj();
            for (int i = 0; i < k; i++) {
                double f = forwardDone ? forward[i] : Double.NaN;
                double l = leftDone ? left[i] : Double.NaN;
                String a = axis(f, l);
                double ticks = "x".equals(a) ? f : "y".equals(a) ? l : Double.NaN;
                String dir = a == null ? null : ticks >= 0 ? "FORWARD" : "REVERSE";
                double tpi = a == null || !(distanceIn > 0) ? Double.NaN : Math.abs(ticks) / distanceIn;
                list.add(Json.obj("pod", i, "forwardTicks", f, "leftTicks", l, "axis", a, "direction", dir,
                        "ticksPerInch", tpi));
                if (a != null && !dirs.containsKey(a)) {
                    dirs.put(a, dir);
                    perInch.put(a, tpi);
                }
            }
            r.put("podCount", k);
            r.put("pods", list);
            r.put("podDirection", dirs);
            r.put("ticksPerInch", perInch);
            r.put("forwardPods", forwardDone ? Arrays.copyOf(forward, k) : null);
            r.put("leftPods", leftDone ? Arrays.copyOf(left, k) : null);
            r.put("forwardDone", forwardDone);
            r.put("leftDone", leftDone);
            r.put("lateral", lateral);
            r.put("distanceIn", distanceIn);
            r.put("forwardPoseIn", forwardPoseIn);
            r.put("leftPoseIn", leftPoseIn);
            r.put("moved", moved);
        }
    }
}
