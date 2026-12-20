// SPDX-License-Identifier: Apache-2.0
package com.kinetic.tuning;

import java.util.Map;

/**
 * Quasistatic ramps (DRIVE-TUNING-SPEC §3.5): RAMP_FORWARD, RAMP_LATERAL (strafe LEFT: front left −, front right +,
 * back left +, back right −), and RAMP_ANGULAR (left side −, right side +). Every motor's power is
 * {@code min(rampRate × t, rampMax)} (defaults 0.1 per s and 0.9, RR's), capped by {@code limits.powerCap}. The
 * linear ramps stop at the lane's distance (default 72 in; a partial ramp is accepted) and refuse to keep going the
 * wrong way; the angular ramp stops at a heading count (default 5 turns). Each row carries the powers, the battery
 * voltage, and the encoder positions and velocities with one timestamp, so the app fits kS and kV (never kA).
 * Package-private.
 */
final class DriveRampTests {
    private DriveRampTests() {
    }

    static final int FORWARD = 0, LATERAL = 1, ANGULAR = 2;
    /** A linear ramp that moved this far the wrong way stops: the directions are wrong. */
    static final double WRONG_WAY_IN = 6;

    static final class Ramp extends DriveTests.Proc {
        final int axis;
        double rate, max, turns, power, imuTurned, lastImuT;
        String endReason = "stopped";

        Ramp(DriveTests owner, String kind, int axis) {
            super(owner, kind);
            this.axis = axis;
        }

        @Override double defaultCap() { return 0.9; }
        @Override double defaultTimeoutS() { return 12; }
        @Override double defaultDistanceIn() { return axis == ANGULAR ? 12 : 72; }
        @Override boolean defaultBrake() { return true; }
        @Override boolean needsPose() { return axis != ANGULAR; }
        @Override boolean needsImu() { return axis == ANGULAR; }
        @Override boolean needsMecanum() { return axis == LATERAL; }

        @Override
        void parse() {
            rate = DriveTests.num(params, "rampRate", 0.1);
            max = DriveTests.num(params, "rampMax", 0.9);
            turns = DriveTests.num(params, "turns", 5);
            if (rate <= 0 || max <= 0 || max > 1) {
                throw new IllegalArgumentException("rampRate must be above 0, and rampMax above 0 and at most 1.");
            }
            if (turns <= 0) throw new IllegalArgumentException("turns must be above 0.");
            max = Math.min(max, powerCap);
            Map<String, Object> limits = DriveTests.obj(params, "limits");
            if (!limits.containsKey("timeoutS")) timeoutS = max / rate + 2;
            if (axis == ANGULAR && !limits.containsKey("headingRad")) headingLimitRad = (turns + 1) * 2 * Math.PI;
        }

        @Override
        void begin() {
            fenceFrom(axis == FORWARD ? FENCE_X : axis == LATERAL ? FENCE_Y : FENCE_RADIAL);
            lastImuT = t;
        }

        @Override
        String phaseName() {
            return "ramping, power " + Math.round(power * 100) / 100.0;
        }

        /** Heading change: the localizer's when there is one, else the IMU's integrated z rate. */
        double spun() {
            return hasPose ? turned : imuTurned;
        }

        @Override
        int tick() {
            if (hasImu) imuTurned += imu[2] * (t - lastImuT);
            lastImuT = t;
            if (axis != ANGULAR) {
                double along = axis == FORWARD ? fwdFrom(start) : leftFrom(start);
                if (along >= distanceIn) {
                    endReason = "distance";
                    return DONE;
                }
                if (along <= -WRONG_WAY_IN) {
                    endReason = "wrongWay";
                    message = (axis == FORWARD ? "The robot moved backward" : "The robot moved right")
                            + " during the ramp: check the motor directions (run DIRECTIONS first).";
                    return FAULT;
                }
            } else if (Math.abs(spun()) >= turns * 2 * Math.PI) {
                endReason = "heading";
                return DONE;
            }
            power = Math.min(rate * t, max);
            if (rate * t >= max + rate * 0.05) { // held max for one ramp step: the ramp is complete
                endReason = "rampDone";
                return DONE;
            }
            if (axis == FORWARD) drive(power, 0, 0);
            else if (axis == LATERAL) drive(0, power, 0);
            else drive(0, 0, power);
            return RUNNING;
        }

        @Override
        int onTimeout() {
            endReason = "timeCap";
            return super.onTimeout();
        }

        @Override
        void addResult(Map<String, Object> r) {
            r.put("endReason", endReason);
            r.put("peakPower", power);
            r.put("rampRate", rate);
            r.put("rampMax", max);
            if (axis == ANGULAR) {
                r.put("turnedRad", spun());
            } else {
                r.put("distanceIn", axis == FORWARD ? fwdFrom(start) : leftFrom(start));
                r.put("crossIn", axis == FORWARD ? leftFrom(start) : fwdFrom(start));
            }
        }
    }
}
