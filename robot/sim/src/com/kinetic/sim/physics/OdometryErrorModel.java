// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import java.util.Locale;
import java.util.Random;

/**
 * Simulated odometry error (K12-23): turns the true chassis motion into what a two-pod dead-wheel localizer with an IMU
 * heading (the Pinpoint layout) would report, so the published odometry drifts the way real odometry drifts. The error
 * grows with distance and turning; only the IMU's small bias and noise add any while the robot is parked:
 * <ul>
 *   <li>pod scale error (a wrong wheel diameter or worn tread): drawn once per run for each pod;</li>
 *   <li>pod offset error (the configured mount differs from the real one): drawn once, shows as false travel in
 *   turns;</li>
 *   <li>pod scrub: noise whose spread grows with the square root of each pod's travel;</li>
 *   <li>pod slip: during hard acceleration the pods miss part of the motion;</li>
 *   <li>quantization to whole encoder counts;</li>
 *   <li>IMU heading: a scale error drawn once, a bias that wanders, and white noise that grows with the square root of
 *   time.</li>
 * </ul>
 *
 * <p>Every number in the presets is an estimate, not a measurement (VISION-TOOLS-SPEC §10, verified=false).
 * {@link #OFF} is the default: the simulator then makes no model at all, so its output stays bit-identical. All draws
 * come from the model's own {@link Random}, seeded once, so no other noise source in the simulator changes: 6 draws when
 * the model is made and exactly 4 per {@link #step}, whatever the motion.
 *
 * <p>Poses are x and y in inches and the heading in radians, counterclockwise, in any right-handed field frame (the
 * simulator passes its Pedro frame). A jump in the true pose that no robot can drive in one step (a placed start pose)
 * snaps the estimate to the truth, as a robot's {@code setPose} would. Java 8, SDK-free; not thread-safe.
 */
public final class OdometryErrorModel {
    /** One error preset. Every value is a 1-sigma estimate (or a fixed threshold) and is labeled as such. */
    public static final class Preset {
        /** Command-line id ({@code --odometry-error ID}) and the label shown to people. */
        public final String id, label;
        /** Pod scale error, as a fraction of travel (0.005 = 0.5%), drawn once per pod. */
        public final double podScale;
        /** Pod offset error (in): how far the configured mount is from the real one, drawn once per pod. */
        public final double podOffsetIn;
        /** Pod scrub (in per square root of an inch of pod travel). */
        public final double scrubInPerRootIn;
        /** Chassis acceleration (in/s²) above which the pods slip, and the fraction of that step's motion they miss. */
        public final double slipAccelInPerS2, slipFraction;
        /** Encoder counts per inch of pod travel; 0 = no quantization. */
        public final double countsPerIn;
        /** IMU scale error, as a fraction of the turn (0.001 = 0.1%), drawn once. */
        public final double imuScale;
        /** IMU white noise (deg per √s), the starting bias (deg/s), and the bias's wander (deg/s per √s). */
        public final double imuNoiseDegPerRootS, imuBiasDegPerS, imuBiasWalkDegPerSPerRootS;

        public Preset(String id, String label, double podScale, double podOffsetIn, double scrubInPerRootIn,
                double slipAccelInPerS2, double slipFraction, double countsPerIn, double imuScale,
                double imuNoiseDegPerRootS, double imuBiasDegPerS, double imuBiasWalkDegPerSPerRootS) {
            this.id = id;
            this.label = label;
            this.podScale = check(podScale, "pod scale error");
            this.podOffsetIn = check(podOffsetIn, "pod offset error");
            this.scrubInPerRootIn = check(scrubInPerRootIn, "pod scrub");
            this.slipAccelInPerS2 = check(slipAccelInPerS2, "slip acceleration");
            this.slipFraction = check(slipFraction, "slip fraction");
            if (slipFraction > 1) {
                throw new IllegalArgumentException("The slip fraction must be from 0 to 1, got " + slipFraction + ".");
            }
            this.countsPerIn = check(countsPerIn, "counts per inch");
            this.imuScale = check(imuScale, "IMU scale error");
            this.imuNoiseDegPerRootS = check(imuNoiseDegPerRootS, "IMU noise");
            this.imuBiasDegPerS = check(imuBiasDegPerS, "IMU bias");
            this.imuBiasWalkDegPerSPerRootS = check(imuBiasWalkDegPerSPerRootS, "IMU bias wander");
        }

        private static double check(double v, String what) {
            if (!(v >= 0) || Double.isInfinite(v)) {
                throw new IllegalArgumentException("The " + what + " must be zero or more, got " + v + ".");
            }
            return v;
        }

        /** True when the preset adds no error at all (the simulator then makes no model). */
        public boolean isOff() {
            return podScale == 0 && podOffsetIn == 0 && scrubInPerRootIn == 0 && slipFraction == 0 && countsPerIn == 0
                    && imuScale == 0 && imuNoiseDegPerRootS == 0 && imuBiasDegPerS == 0
                    && imuBiasWalkDegPerSPerRootS == 0;
        }

        @Override
        public String toString() {
            return label;
        }
    }

    /** goBILDA-style odometry pod: 2000 counts per turn of a 32 mm wheel (about 505 counts per inch). */
    public static final double POD_COUNTS_PER_IN = 2000 / (Math.PI * 32 / 25.4);
    /** One g (in/s²), the slip threshold of the typical preset. */
    static final double G_IN_PER_S2 = 386.09;

    /** No error: the published odometry is the true pose (the default). */
    public static final Preset OFF = new Preset("off", "Off", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    /** Pods and IMU calibrated with care: small scale and offset errors, no slip. Estimates. */
    public static final Preset CALIBRATED = new Preset("calibrated", "Calibrated (estimate)", 0.001, 0.04, 0.002, 0, 0,
            POD_COUNTS_PER_IN, 0.0002, 0.005, 0.0005, 0.0002);
    /** A typical robot: about 0.5% pod scale error, a few millimeters of offset error, slip above 1 g. Estimates. */
    public static final Preset TYPICAL = new Preset("typical", "Typical (estimate)", 0.005, 0.2, 0.005, G_IN_PER_S2,
            0.03, POD_COUNTS_PER_IN, 0.001, 0.01, 0.002, 0.0005);
    /** Worn or uncalibrated pods and IMU: large scale and offset errors, slip under hard acceleration. Estimates. */
    public static final Preset ROUGH = new Preset("rough", "Rough (estimate)", 0.015, 0.5, 0.015, 300, 0.1,
            POD_COUNTS_PER_IN, 0.005, 0.03, 0.01, 0.002);
    /** Every preset, Off first. */
    public static final Preset[] PRESETS = {OFF, CALIBRATED, TYPICAL, ROUGH};

    /** The preset with this id (case and surrounding spaces ignored), or null. */
    public static Preset preset(String id) {
        if (id == null) return null;
        String k = id.trim().toLowerCase(Locale.ROOT);
        for (Preset p : PRESETS) {
            if (p.id.equals(k)) return p;
        }
        return null;
    }

    /** The preset ids for messages: "off, calibrated, typical, or rough". */
    public static String ids() {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < PRESETS.length; i++) {
            if (i > 0) b.append(i == PRESETS.length - 1 ? (PRESETS.length > 2 ? ", or " : " or ") : ", ");
            b.append(PRESETS[i].id);
        }
        return b.toString();
    }

    /** Nominal pod mounts (in, robot frame, x forward, y left): the forward pod's y and the strafe pod's x. */
    static final double FORWARD_POD_Y_IN = 4, STRAFE_POD_X_IN = -4;
    /** A true-pose step longer or a turn larger than these in one step is a placed pose, not motion. */
    static final double JUMP_IN = 12, JUMP_RAD = 1;

    private final Preset preset;
    private final Random rnd;
    /** Errors drawn once per run. */
    private final double forwardScale, strafeScale, forwardOffsetErrIn, strafeOffsetErrIn, imuScaleErr;
    /** IMU bias (rad/s), wandering. */
    private double biasRadPerS;
    /** The estimate. */
    private double ex, ey, eh;
    /** The true pose and robot-frame velocity at the last step. */
    private double tx, ty, th, vxPrev, vyPrev;
    /** False until a step after a snap has measured the velocity (a snap does not know how fast the robot moves). */
    private boolean started, velocityKnown;
    /** Continuous pod travel and the whole counts already reported. */
    private double forwardTravel, strafeTravel;
    private long forwardCounts, strafeCounts;

    /** A model with this preset whose own generator starts from {@code seed}. */
    public OdometryErrorModel(Preset preset, long seed) {
        if (preset == null) throw new IllegalArgumentException("The odometry error model needs a preset.");
        this.preset = preset;
        this.rnd = new Random(seed);
        forwardScale = rnd.nextGaussian() * preset.podScale;
        strafeScale = rnd.nextGaussian() * preset.podScale;
        forwardOffsetErrIn = rnd.nextGaussian() * preset.podOffsetIn;
        strafeOffsetErrIn = rnd.nextGaussian() * preset.podOffsetIn;
        imuScaleErr = rnd.nextGaussian() * preset.imuScale;
        biasRadPerS = Math.toRadians(rnd.nextGaussian() * preset.imuBiasDegPerS);
    }

    public Preset preset() {
        return preset;
    }

    /** The modeled estimate: x and y (in) and heading (rad, wrapped to ±π). */
    public double x() {
        return ex;
    }

    public double y() {
        return ey;
    }

    public double heading() {
        return eh;
    }

    /** This run's drawn errors (fractions and inches), for tests and the startup line. */
    public double forwardPodScale() {
        return forwardScale;
    }

    public double strafePodScale() {
        return strafeScale;
    }

    public double forwardPodOffsetErrorIn() {
        return forwardOffsetErrIn;
    }

    public double strafePodOffsetErrorIn() {
        return strafeOffsetErrIn;
    }

    public double imuScaleError() {
        return imuScaleErr;
    }

    /** The next {@link #step} snaps the estimate to the truth (a robot setting its start pose). */
    public void reset() {
        started = false;
    }

    /**
     * One step: the robot truly moved to ({@code x}, {@code y}, {@code heading}) over {@code dt} seconds. The pods and
     * IMU read that motion with their errors, and the estimate integrates what they read. Always draws 4 values.
     */
    public void step(double x, double y, double heading, double dt) {
        double nForward = rnd.nextGaussian(), nStrafe = rnd.nextGaussian(), nImu = rnd.nextGaussian(),
                nBias = rnd.nextGaussian();
        double dx = x - tx, dy = y - ty, dh = wrap(heading - th);
        if (!started || !(dt > 0) || Math.hypot(dx, dy) > JUMP_IN || Math.abs(dh) > JUMP_RAD) {
            ex = x;
            ey = y;
            eh = wrap(heading);
            tx = x;
            ty = y;
            th = heading;
            vxPrev = 0;
            vyPrev = 0;
            started = true;
            velocityKnown = false;
            return;
        }
        tx = x;
        ty = y;
        th = heading;
        // the true motion in the robot frame (midpoint heading)
        double hm = th - dh / 2, c = Math.cos(hm), s = Math.sin(hm);
        double dxr = dx * c + dy * s, dyr = -dx * s + dy * c;
        // slip: the pods miss part of a hard-acceleration step
        double vx = dxr / dt, vy = dyr / dt;
        double accel = velocityKnown ? Math.hypot(vx - vxPrev, vy - vyPrev) / dt : 0; // no slip on the first step
        vxPrev = vx;
        vyPrev = vy;
        velocityKnown = true;
        double keep = preset.slipFraction > 0 && accel > preset.slipAccelInPerS2 ? 1 - preset.slipFraction : 1;
        // what each pod truly travels at its mount, then what it reads
        double f = dxr - FORWARD_POD_Y_IN * dh, st = dyr + STRAFE_POD_X_IN * dh;
        double fRead = f * keep * (1 + forwardScale) + nForward * preset.scrubInPerRootIn * Math.sqrt(Math.abs(f));
        double sRead = st * keep * (1 + strafeScale) + nStrafe * preset.scrubInPerRootIn * Math.sqrt(Math.abs(st));
        fRead = quantize(fRead, true);
        sRead = quantize(sRead, false);
        // the IMU heading: scale error, bias, and white noise
        double dhRead = dh * (1 + imuScaleErr) + biasRadPerS * dt
                + Math.toRadians(preset.imuNoiseDegPerRootS) * Math.sqrt(dt) * nImu;
        biasRadPerS += Math.toRadians(preset.imuBiasWalkDegPerSPerRootS) * Math.sqrt(dt) * nBias;
        // the localizer's math with the configured (slightly wrong) pod mounts
        double dxe = fRead + (FORWARD_POD_Y_IN + forwardOffsetErrIn) * dhRead;
        double dye = sRead - (STRAFE_POD_X_IN + strafeOffsetErrIn) * dhRead;
        double em = eh + dhRead / 2, ec = Math.cos(em), es = Math.sin(em);
        ex += dxe * ec - dye * es;
        ey += dxe * es + dye * ec;
        eh = wrap(eh + dhRead);
    }

    /** Whole encoder counts: the travel the pod reports this step (the remainder carries to the next step). */
    private double quantize(double travel, boolean forward) {
        double cpi = preset.countsPerIn;
        if (!(cpi > 0)) return travel;
        if (forward) {
            forwardTravel += travel;
            long counts = (long) Math.floor(forwardTravel * cpi);
            double read = (counts - forwardCounts) / cpi;
            forwardCounts = counts;
            return read;
        }
        strafeTravel += travel;
        long counts = (long) Math.floor(strafeTravel * cpi);
        double read = (counts - strafeCounts) / cpi;
        strafeCounts = counts;
        return read;
    }

    /** One line for the simulator's startup output. */
    public String summary() {
        return String.format(Locale.ROOT, "%s: pod scale %+.2f%% and %+.2f%%, pod offset %+.2f in and %+.2f in,"
                        + " IMU scale %+.3f%%, IMU bias %+.4f deg/s", preset.label, 100 * forwardScale,
                100 * strafeScale, forwardOffsetErrIn, strafeOffsetErrIn, 100 * imuScaleErr,
                Math.toDegrees(biasRadPerS));
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a < -Math.PI) a += 2 * Math.PI;
        return a;
    }
}
