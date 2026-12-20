package com.kinetic.desktop.drive;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Random;

/**
 * The seeded sensor errors of a simulated drivetrain (FTC-SIM-SPEC §4.5): wheel slip under acceleration, odometry scale
 * error, and gyro drift. Every error is off in {@link #NONE} (the default, and what tests use unless they test errors),
 * so a sensor then reads the truth exactly, apart from whole encoder counts. {@link #seeded} draws one robot's errors
 * from a seed: the same seed always gives the same errors, and each error is drawn between half and all of its maximum,
 * with a random sign, so a seeded robot never reads clean by chance.
 *
 * <ul>
 *   <li><b>Slip</b> (drive wheel encoders only): while a wheel's surface speed grows, its encoder reads
 *   {@code slipAccelS × Δspeed} extra (it spins ahead of the ground); while it shrinks, {@code slipBrakeS × Δspeed}
 *   (it skids). So a stop-to-stop move over-reads by {@code (slipAccelS - slipBrakeS) × top speed}.</li>
 *   <li><b>Scale</b>: a pod's true counts per distance differ from its nominal value by the factor
 *   {@code 1 + scale} (dead wheels, the Pinpoint's two pods), and the OTOS's optical and gyro readings by
 *   {@code 1 + otosLinearScale} and {@code 1 + otosAngularScale}, beyond the scalars in the sim file.</li>
 *   <li><b>Drift</b>: a constant yaw-rate bias (rad/s) on each gyro: the hub IMU, the Pinpoint's IMU, and the
 *   OTOS's IMU, each its own.</li>
 * </ul>
 * Immutable.
 */
public final class DriveErrors {
    /** Largest error {@link #seeded(long)} draws, per kind. */
    public static final class Max {
        /** Wheel slip while speeding up and while slowing down (s: inches of slip per in/s of speed change). */
        public double slipAccelS = 0.01, slipBrakeS = 0.004;
        /** Pod scale error (fraction: 0.01 = a pod reads 1% long or short). */
        public double podScale = 0.01;
        /** OTOS optical and gyro scale error (fraction). */
        public double otosLinearScale = 0.01, otosAngularScale = 0.005;
        /** Gyro drift (rad/s): 1° per minute for the hub IMU, 0.5° per minute for the Pinpoint and OTOS. */
        public double hubImuDrift = Math.toRadians(1.0) / 60, pinpointDrift = Math.toRadians(0.5) / 60,
                otosDrift = Math.toRadians(0.5) / 60;
    }

    /** No errors: every sensor reads the truth. */
    public static final DriveErrors NONE = new DriveErrors(0, new double[4], new double[4], new double[3],
            new double[2], 0, 0, 0, 0, 0, false);

    /** The seed the errors were drawn from (0 for {@link #NONE}). */
    public final long seed;
    private final double[] slipAccelS, slipBrakeS, podScale, pinpointPodScale;
    public final double otosLinearScale, otosAngularScale;
    /** Yaw-rate biases (rad/s, counterclockwise positive). */
    public final double hubImuDrift, pinpointDrift, otosDrift;
    private final boolean on;

    private DriveErrors(long seed, double[] slipAccelS, double[] slipBrakeS, double[] podScale, double[] pinpointPodScale,
                        double otosLinearScale, double otosAngularScale, double hubImuDrift, double pinpointDrift,
                        double otosDrift, boolean on) {
        this.seed = seed;
        this.slipAccelS = slipAccelS;
        this.slipBrakeS = slipBrakeS;
        this.podScale = podScale;
        this.pinpointPodScale = pinpointPodScale;
        this.otosLinearScale = otosLinearScale;
        this.otosAngularScale = otosAngularScale;
        this.hubImuDrift = hubImuDrift;
        this.pinpointDrift = pinpointDrift;
        this.otosDrift = otosDrift;
        this.on = on;
    }

    /** One robot's errors, drawn from {@code seed} with the default maximums. */
    public static DriveErrors seeded(long seed) {
        return seeded(seed, new Max());
    }

    /** One robot's errors, drawn from {@code seed} within {@code max}. */
    public static DriveErrors seeded(long seed, Max max) {
        if (max == null) max = new Max();
        Random r = new Random(seed ^ 0x6B696E65L); // its own stream: other seeded parts of the sim keep their draws
        double[] accel = new double[4], brake = new double[4], pods = new double[3], pinpoint = new double[2];
        for (int i = 0; i < 4; i++) {
            accel[i] = (0.5 + 0.5 * r.nextDouble()) * max.slipAccelS;
            brake[i] = (0.5 + 0.5 * r.nextDouble()) * max.slipBrakeS;
        }
        for (int i = 0; i < pods.length; i++) pods[i] = draw(r, max.podScale);
        for (int i = 0; i < pinpoint.length; i++) pinpoint[i] = draw(r, max.podScale);
        double lin = draw(r, max.otosLinearScale), ang = draw(r, max.otosAngularScale);
        double hub = draw(r, max.hubImuDrift), pp = draw(r, max.pinpointDrift), otos = draw(r, max.otosDrift);
        return new DriveErrors(seed, accel, brake, pods, pinpoint, lin, ang, hub, pp, otos, true);
    }

    /** Half to all of {@code max}, with a random sign. */
    private static double draw(Random r, double max) {
        double v = (0.5 + 0.5 * r.nextDouble()) * max;
        return r.nextBoolean() ? v : -v;
    }

    /** True when any error is on. */
    public boolean on() {
        return on;
    }

    /** Wheel {@code i}'s slip while speeding up (s); wheels in plant port order (front left, front right, back left, back right). */
    public double slipAccelS(int wheel) {
        return at(slipAccelS, wheel);
    }

    /** Wheel {@code i}'s slip while slowing down (s). */
    public double slipBrakeS(int wheel) {
        return at(slipBrakeS, wheel);
    }

    /** Dead-wheel pod {@code i}'s scale error (in the sim file's pod order). */
    public double podScale(int pod) {
        return at(podScale, pod);
    }

    /** The Pinpoint's X (forward, 0) and Y (strafe, 1) pod scale errors. */
    public double pinpointPodScale(int pod) {
        return at(pinpointPodScale, pod);
    }

    private static double at(double[] a, int i) {
        return i >= 0 && i < a.length ? a[i] : 0;
    }

    /** Every drawn value, for reports and the app. */
    public Map<String, Object> toJson() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("on", on);
        m.put("seed", seed);
        m.put("slipAccelS", slipAccelS.clone());
        m.put("slipBrakeS", slipBrakeS.clone());
        m.put("podScale", podScale.clone());
        m.put("pinpointPodScale", pinpointPodScale.clone());
        m.put("otosLinearScale", otosLinearScale);
        m.put("otosAngularScale", otosAngularScale);
        m.put("hubImuDriftRadPerSec", hubImuDrift);
        m.put("pinpointDriftRadPerSec", pinpointDrift);
        m.put("otosDriftRadPerSec", otosDrift);
        return m;
    }
}
