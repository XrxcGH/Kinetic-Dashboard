// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Random;

/**
 * The simulated drivetrain (DRIVE-TUNING-SPEC §6): a mecanum or tank chassis with known true values for everything the
 * Drive Tuning tests measure, so the tests and the app's fits can be checked against the truth. Synthetic; no team
 * data. Java 8, SDK-free; not thread-safe (one physics thread owns it).
 *
 * <p><b>Frames.</b> The plant's own frame is the project frame of a test: it starts at (0, 0, 0), x forward, y left,
 * heading counter-clockwise positive. Velocities are robot-frame: vx forward and vy left (in/s), omega (rad/s).
 *
 * <p><b>Axes.</b> The four wheel powers (port order {@code fl, fr, bl, br} for mecanum; left, left, right, right for
 * tank; a positive power drives that wheel forward) become a forward, a lateral (mecanum), and a turn command, each the
 * mean the {@code DriveTests} patterns produce. Each axis is first order with static friction: while powered,
 * {@code volts = kS·sign(v) + kV·v + kA·a} with {@code volts = power × battery volts} (the turn axis in wheel-surface
 * in/s, {@code omega × (trackWidth + wheelbase) / 2} on mecanum and {@code omega × trackWidth / 2} on tank: see
 * {@link Truth#turnRadiusIn()}); below {@link #DEADBAND} an axis coasts. Coasting follows a braking-distance law
 * with known coefficients: from speed {@code v} the robot rolls {@code d = a·v + b·v²} (FLOAT) or the brake
 * coefficients (BRAKE), that is {@code dv/dt = −v / (a + 2·b·|v|)}; the heading coasts the same way in rad and rad/s.
 * So VMAX, DECEL, BRAKE, HEADING_BRAKE, and the ramps all have exact answers in {@link Truth}.
 *
 * <p><b>Sensors.</b> Wheel encoders and dead-wheel pods are {@link EncoderModel}s fed every 1 ms substep (whole counts,
 * the hub's 50 ms velocity window, 20 counts/s steps, and the 16-bit wrap; Pinpoint pods have no hub quantum or wrap).
 * The hub IMU reads the true turn rate. The localizer ({@link Localizer}) integrates the sensors with the configured
 * values in {@link LocalizerConfig} (the team's offsets, scalars, and directions, which the tests may zero for a
 * measurement), so wrong offsets and scalars show the same way they do on a robot. Mecanum wheels read
 * {@code 1 / lateralMultiplier} more than the robot moves sideways. A wheel whose motor is powered while the chassis
 * cannot move (one motor alone, or wheels fighting each other) spins in place at {@link #SCRUB} of its free speed, so
 * DIRECTIONS sees which wheel each motor turns. The battery is a {@link BatteryModel} loaded by four
 * catalog motors, so speed sags with current.
 *
 * <p><b>Faults</b> ({@link SimFaults}, DRIVE-TUNING-SPEC §6) handled here: {@code driveShortLane} (a wall),
 * {@code driveNoTrigger} (a speed cap), {@code driveDegenerateFit} (jammed), {@code drivePodReversed},
 * {@code driveImuWrongOrientation} (the hub IMU's yaw stops following turns), {@code driveVelocityNoisy}, and the
 * mechanism flag {@code batterySag}. The port faults (swapped motors, a reversed side, a reversed encoder) and the dead
 * localizer are in {@code SimDriveIO}.
 */
public final class DrivePlant {
    /** Physics substep (s). */
    public static final double SUBSTEP_S = 0.001;
    /** An axis command below this power coasts (the H-bridge deadband; Pedro's powerThreshold default). */
    public static final double DEADBAND = 0.01;
    /** Port indexes (mecanum). Tank: 0 and 1 left, 2 and 3 right. */
    public static final int FL = 0, FR = 1, BL = 2, BR = 3, MOTORS = 4;
    /** Robot-frame axes. */
    public static final int X = 0, Y = 1, W = 2;
    /** Localizer kinds (protocol.ts {@code DriveLocalizerKind}). */
    public static final String DRIVE_ENCODERS = "driveEncoders", DEAD_WHEELS_2 = "deadWheels2",
            DEAD_WHEELS_3 = "deadWheels3", PINPOINT = "pinpoint", OTOS = "otos";
    /** Pod encoder counts per pod-wheel turn (the pod's own resolution; only {@link Truth#podInPerTick} matters). */
    static final double POD_COUNTS_PER_REV = 2000;
    /**
     * A wheel spinning in place while the chassis stays put (one motor alone, as DIRECTIONS runs them) turns at this
     * fraction of its free surface speed: the roller and carpet scrub.
     */
    static final double SCRUB = 0.5;
    /** Current drawn by everything but the drive motors (hubs, sensors), A. */
    static final double OTHER_LOAD_A = 0.3;

    /**
     * The true values of one simulated robot. Defaults: a generic 15 in mecanum robot on goBILDA 312 rpm motors with
     * 104 mm wheels and goBILDA odometry pods. Every field is public so fixtures and tests can vary it.
     */
    public static final class Truth {
        public boolean tank;
        /** Forward axis: static friction (V), velocity gain (V per in/s), acceleration gain (V per in/s²). */
        public double kS = 1.2, kV = 0.18, kA = 0.012;
        /** Lateral axis (strafe efficiency 0.72: kV and kA divided by 0.72; more friction). */
        public double kSLateral = 1.5, kVLateral = 0.25, kALateral = 0.0167;
        /** Turn axis in wheel-surface units: same kS and kV as forward, its own kA (rotational inertia). */
        public double kAAngular = 0.02;
        /** Track width (in): left to right wheel contact, the distance between the wheels on opposite sides. */
        public double trackWidthIn = 14.5;
        /**
         * Wheelbase (in): front to back wheel contact. A mecanum wheel turns the robot through its rollers at 45°, so its
         * lever arm is half the track plus half the wheelbase (see {@link #turnRadiusIn()}); a tank drive ignores it.
         */
        public double wheelbaseIn = 13.0;
        /** Sideways inches the robot moves per inch the wheels' strafe combination reads (mecanum rollers slip). */
        public double lateralMultiplier = 0.85;
        /**
         * FLOAT coasting distance d = a·v + b·v² (in per in/s, in per (in/s)²; heading in rad and rad/s). Chosen so a
         * BRAKE trial at the library's default powers stops inside its lane's overrun margin (24 in).
         */
        public double coastA = 0.08, coastB = 0.006, coastALateral = 0.08, coastBLateral = 0.005,
                coastAHeading = 0.08, coastBHeading = 0.010;
        /** BRAKE coasting distance coefficients (same units as the FLOAT ones). */
        public double brakeA = 0.02, brakeB = 0.0015, brakeALateral = 0.02, brakeBLateral = 0.002,
                brakeAHeading = 0.02, brakeBHeading = 0.003;
        /** Drive wheel encoder: inches per tick (104 mm wheel on a 537.7 counts/rev motor) and counts per turn. */
        public double wheelInPerTick = Math.PI * 104 / 25.4 / 537.7, wheelCountsPerRev = 537.7;
        /** Catalog motor of the four drive motors (battery load only). */
        public String motorId = MotorModel.FALLBACK_ID;
        /** Odometry pod inches per tick (goBILDA swingarm pod, 13.26 ticks per mm). */
        public double podInPerTick = 1 / 13.26291192 / 25.4;
        /** Two-pod layout: the forward pod's lateral position (left +) and the strafe pod's forward position (in). */
        public double forwardPodY = 4.25, strafePodX = -2.5;
        /** Three-pod layout: the left and right forward pods' lateral positions (in); the strafe pod is strafePodX. */
        public double leftPodY = 6.5, rightPodY = -6.5;
        /** OTOS: the scalars that correct its readings, and its mounting offset (in, in, rad). */
        public double otosLinearScalar = 1.03, otosAngularScalar = 0.99, otosOffsetX = -3.0, otosOffsetY = 1.5,
                otosOffsetH = 0;
        /** Battery open-circuit volts and internal resistance (ohm). */
        public double openCircuitVolts = 13.0, batteryOhms = BatteryModel.DEFAULT_INTERNAL_OHMS;
        /** The localizer the robot uses. */
        public String localizer = PINPOINT;
        /** Pinpoint quirk: its pose resets to zero when a test ends (some firmware after a Stop). */
        public boolean pinpointResetAfterStop;
        /** Noise: localizer velocity (in/s, rad/s for heading scaled by 1/10), IMU rate (rad/s), battery reading (V). */
        public double velocityNoise, imuNoise, batteryNoise;
        /** True when the values were drawn by {@link #realistic(long)}. */
        public boolean realistic;

        public Truth copy() {
            Truth t = new Truth();
            t.tank = tank;
            t.kS = kS; t.kV = kV; t.kA = kA;
            t.kSLateral = kSLateral; t.kVLateral = kVLateral; t.kALateral = kALateral; t.kAAngular = kAAngular;
            t.trackWidthIn = trackWidthIn; t.wheelbaseIn = wheelbaseIn; t.lateralMultiplier = lateralMultiplier;
            t.coastA = coastA; t.coastB = coastB; t.coastALateral = coastALateral; t.coastBLateral = coastBLateral;
            t.coastAHeading = coastAHeading; t.coastBHeading = coastBHeading;
            t.brakeA = brakeA; t.brakeB = brakeB; t.brakeALateral = brakeALateral; t.brakeBLateral = brakeBLateral;
            t.brakeAHeading = brakeAHeading; t.brakeBHeading = brakeBHeading;
            t.wheelInPerTick = wheelInPerTick; t.wheelCountsPerRev = wheelCountsPerRev; t.motorId = motorId;
            t.podInPerTick = podInPerTick; t.forwardPodY = forwardPodY; t.strafePodX = strafePodX;
            t.leftPodY = leftPodY; t.rightPodY = rightPodY;
            t.otosLinearScalar = otosLinearScalar; t.otosAngularScalar = otosAngularScalar;
            t.otosOffsetX = otosOffsetX; t.otosOffsetY = otosOffsetY; t.otosOffsetH = otosOffsetH;
            t.openCircuitVolts = openCircuitVolts; t.batteryOhms = batteryOhms;
            t.localizer = localizer; t.pinpointResetAfterStop = pinpointResetAfterStop;
            t.velocityNoise = velocityNoise; t.imuNoise = imuNoise; t.batteryNoise = batteryNoise;
            t.realistic = realistic;
            return t;
        }

        /**
         * The seeded "realistic" robot: the kS, kV, and kA gains, the track width and wheelbase, the strafe slip, the FLOAT coast
         * coefficients, the forward BRAKE ones, the pod offsets, and the OTOS mount drawn within about 15% of the
         * defaults (signs kept), the OTOS scalars within 5% and 3% of 1, and the battery between 12.8 and 13.4 V, with
         * sensor noise on. The encoder resolutions and the other BRAKE coefficients keep their defaults. The same seed
         * gives the same robot.
         */
        public static Truth realistic(long seed) {
            Random r = new Random(seed ^ 0x5DEECE66DL);
            Truth t = new Truth();
            t.kS = vary(r, t.kS); t.kV = vary(r, t.kV); t.kA = vary(r, t.kA);
            t.kSLateral = vary(r, t.kSLateral); t.kVLateral = vary(r, t.kVLateral); t.kALateral = vary(r, t.kALateral);
            t.kAAngular = vary(r, t.kAAngular);
            t.trackWidthIn = vary(r, t.trackWidthIn);
            t.lateralMultiplier = Math.min(0.98, vary(r, t.lateralMultiplier));
            t.coastA = vary(r, t.coastA); t.coastB = vary(r, t.coastB);
            t.coastALateral = vary(r, t.coastALateral); t.coastBLateral = vary(r, t.coastBLateral);
            t.coastAHeading = vary(r, t.coastAHeading); t.coastBHeading = vary(r, t.coastBHeading);
            t.brakeA = vary(r, t.brakeA); t.brakeB = vary(r, t.brakeB);
            t.forwardPodY = vary(r, t.forwardPodY); t.strafePodX = vary(r, t.strafePodX);
            t.leftPodY = vary(r, t.leftPodY); t.rightPodY = vary(r, t.rightPodY);
            t.otosLinearScalar = 1 + (r.nextDouble() * 2 - 1) * 0.05;
            t.otosAngularScalar = 1 + (r.nextDouble() * 2 - 1) * 0.03;
            t.otosOffsetX = vary(r, t.otosOffsetX); t.otosOffsetY = vary(r, t.otosOffsetY);
            t.openCircuitVolts = 12.8 + r.nextDouble() * 0.6;
            t.wheelbaseIn = vary(r, t.wheelbaseIn); // drawn last, so the values above keep their earlier draws
            t.velocityNoise = 0.3;
            t.imuNoise = 0.003;
            t.batteryNoise = 0.02;
            t.realistic = true;
            return t;
        }

        private static double vary(Random r, double v) {
            return v * (1 + (r.nextDouble() * 2 - 1) * 0.15);
        }

        /** Every true value, for fixtures (the app's tests compare their fits against these). */
        public Map<String, Object> toJson() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("drive", tank ? "tank" : "mecanum");
            m.put("localizer", localizer);
            m.put("kSVolts", kS);
            m.put("kVVoltsPerInPerS", kV);
            m.put("kAVoltsPerInPerS2", kA);
            m.put("kSLateralVolts", kSLateral);
            m.put("kVLateralVoltsPerInPerS", kVLateral);
            m.put("kALateralVoltsPerInPerS2", kALateral);
            m.put("kAAngularVoltsPerInPerS2", kAAngular);
            m.put("trackWidthIn", trackWidthIn);
            m.put("wheelbaseIn", wheelbaseIn);
            m.put("turnRadiusIn", turnRadiusIn());
            m.put("rrTrackWidthIn", rrTrackWidthIn());
            m.put("lateralMultiplier", lateralMultiplier);
            m.put("strafeEfficiency", kV / kVLateral);
            m.put("coast", coeffs(coastA, coastB, coastALateral, coastBLateral, coastAHeading, coastBHeading));
            m.put("brake", coeffs(brakeA, brakeB, brakeALateral, brakeBLateral, brakeAHeading, brakeBHeading));
            m.put("wheelInPerTick", wheelInPerTick);
            m.put("wheelCountsPerRev", wheelCountsPerRev);
            m.put("motorId", motorId);
            m.put("podInPerTick", podInPerTick);
            m.put("forwardPodY", forwardPodY);
            m.put("strafePodX", strafePodX);
            m.put("leftPodY", leftPodY);
            m.put("rightPodY", rightPodY);
            m.put("otosLinearScalar", otosLinearScalar);
            m.put("otosAngularScalar", otosAngularScalar);
            m.put("otosOffset", new double[]{otosOffsetX, otosOffsetY, otosOffsetH});
            m.put("openCircuitVolts", openCircuitVolts);
            m.put("batteryOhms", batteryOhms);
            m.put("pinpointResetAfterStop", pinpointResetAfterStop);
            m.put("velocityNoise", velocityNoise);
            m.put("imuNoise", imuNoise);
            m.put("batteryNoise", batteryNoise);
            m.put("realistic", realistic);
            m.put("deadbandPower", DEADBAND);
            return m;
        }

        private static Map<String, Object> coeffs(double a, double b, double al, double bl, double ah, double bh) {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("forward", new double[]{a, b});
            m.put("lateral", new double[]{al, bl});
            m.put("heading", new double[]{ah, bh});
            return m;
        }

        /**
         * The lever arm of a turn (in): wheel surface speed = omega × this. Mecanum: (trackWidth + wheelbase) / 2, as
         * Road Runner 1.0's {@code MecanumKinematics(trackWidth, wheelbase)} and Kinetic's {@code KineticMecanum} turn;
         * tank: trackWidth / 2 ({@code TankKinematics}).
         */
        public double turnRadiusIn() {
            return tank ? trackWidthIn / 2 : (trackWidthIn + wheelbaseIn) / 2;
        }

        /**
         * The track width Road Runner 1.0 needs for this robot (in): its {@code MecanumKinematics} turns a wheel at
         * omega × trackWidth, so mecanum's is the lever arm, (trackWidth + wheelbase) / 2; its {@code TankKinematics}
         * turns a wheel at omega × trackWidth / 2, so tank's is the track width itself.
         */
        public double rrTrackWidthIn() {
            return tank ? trackWidthIn : turnRadiusIn();
        }

        /** Top speed (in/s) at {@code volts} on the forward axis, or the lateral one. */
        public double topSpeed(double volts, boolean lateral) {
            return lateral ? Math.max(0, (volts - kSLateral) / kVLateral) : Math.max(0, (volts - kS) / kV);
        }

        /** Coasting distance (in) from {@code v} on an axis (0 forward, 1 lateral; heading: rad from rad/s). */
        public double coastDistance(int axis, double v, boolean brake) {
            double a, b;
            if (axis == X) {
                a = brake ? brakeA : coastA;
                b = brake ? brakeB : coastB;
            } else if (axis == Y) {
                a = brake ? brakeALateral : coastALateral;
                b = brake ? brakeBLateral : coastBLateral;
            } else {
                a = brake ? brakeAHeading : coastAHeading;
                b = brake ? brakeBHeading : coastBHeading;
            }
            double s = Math.abs(v);
            return a * s + b * s * s;
        }
    }

    /**
     * The localizer's configured values (what the team's code or the device holds). Default: the true values (a tuned
     * robot). {@code SimDriveIO.configureLocalizerForTest} zeroes the offsets and sets the scalars to 1 for a
     * measurement, and puts them back after.
     */
    public static final class LocalizerConfig {
        public double podInPerTick, forwardPodY, strafePodX, leftPodY, rightPodY;
        /** +1 or -1: the configured pod directions (forward pod, strafe pod). */
        public double forwardPodDir = 1, strafePodDir = 1;
        public double wheelInPerTick, lateralMultiplier, trackWidthIn;
        public double otosLinearScalar, otosAngularScalar, otosOffsetX, otosOffsetY, otosOffsetH;

        static LocalizerConfig of(Truth t) {
            LocalizerConfig c = new LocalizerConfig();
            c.podInPerTick = t.podInPerTick;
            c.forwardPodY = t.forwardPodY;
            c.strafePodX = t.strafePodX;
            c.leftPodY = t.leftPodY;
            c.rightPodY = t.rightPodY;
            c.wheelInPerTick = t.wheelInPerTick;
            c.lateralMultiplier = t.lateralMultiplier;
            c.trackWidthIn = t.trackWidthIn;
            c.otosLinearScalar = t.otosLinearScalar;
            c.otosAngularScalar = t.otosAngularScalar;
            c.otosOffsetX = t.otosOffsetX;
            c.otosOffsetY = t.otosOffsetY;
            c.otosOffsetH = t.otosOffsetH;
            return c;
        }

        public LocalizerConfig copy() {
            LocalizerConfig c = new LocalizerConfig();
            c.set(this);
            return c;
        }

        public void set(LocalizerConfig o) {
            podInPerTick = o.podInPerTick;
            forwardPodY = o.forwardPodY;
            strafePodX = o.strafePodX;
            leftPodY = o.leftPodY;
            rightPodY = o.rightPodY;
            forwardPodDir = o.forwardPodDir;
            strafePodDir = o.strafePodDir;
            wheelInPerTick = o.wheelInPerTick;
            lateralMultiplier = o.lateralMultiplier;
            trackWidthIn = o.trackWidthIn;
            otosLinearScalar = o.otosLinearScalar;
            otosAngularScalar = o.otosAngularScalar;
            otosOffsetX = o.otosOffsetX;
            otosOffsetY = o.otosOffsetY;
            otosOffsetH = o.otosOffsetH;
        }
    }

    private final Truth truth;
    private final SimFaults faults;
    private final Random rnd;
    private final BatteryModel battery;
    private final MotorModel[] motors = new MotorModel[MOTORS];
    private final EncoderModel[] wheels = new EncoderModel[MOTORS];
    private final EncoderModel[] pods = new EncoderModel[3];
    private final double wheelRadiusIn, podRadiusIn;
    private final LocalizerConfig config;
    private final Localizer localizer = new Localizer();

    // state
    private double t;
    private double x, y, h;
    private final double[] v = new double[3];
    /** Mean robot-frame speeds over the last substep (what the pose, the wheels, the pods, and the localizer move by). */
    private final double[] va = new double[3];
    private final double[] power = new double[MOTORS];
    private boolean brake;
    private final double[] wheelDist = new double[MOTORS], wheelSpeed = new double[MOTORS], spin = new double[MOTORS];
    private final double[] podDist = new double[3], podSpeed = new double[3];
    private double imuRate;
    private boolean handOn;
    private final double[] hand = new double[3];
    private double laneX, laneY, laneH;
    private final double[] shafts = new double[MOTORS];
    private double volts;
    /** False when the battery is shared with other loads (the FTC simulator's hubs and mechanisms). */
    private final boolean ownBattery;
    private double otherLoadA = OTHER_LOAD_A;
    private double motorA;

    public DrivePlant(Truth truth, MotorModel motor, SimFaults faults, long seed) {
        this(truth, motor, faults, seed, null);
    }

    /**
     * A drive plant on a battery shared with the robot's other loads ({@code battery}; null: its own, from
     * {@link Truth#openCircuitVolts} and {@link Truth#batteryOhms}). Each substep solves the shared battery for the drive
     * motors plus {@link #setOtherLoadA what everything else draws}; {@link #motorCurrentA} is what the drive motors drew,
     * for the other loads' own solve. The {@code batterySag} fault is left to the battery's owner.
     */
    public DrivePlant(Truth truth, MotorModel motor, SimFaults faults, long seed, BatteryModel battery) {
        this(truth, faults, seed, battery, new MotorModel[]{motor, motor, motor, motor});
    }

    /**
     * As {@link #DrivePlant(Truth, MotorModel, SimFaults, long, BatteryModel)}, with each port's own motor model
     * ({@code wheelMotors[port]}: {@link #FL}, {@link #FR}, {@link #BL}, {@link #BR}; tank: left, left, right, right), so
     * a drivetrain of mixed motors draws each motor's own current from the battery. A null array or entry is
     * {@link Truth#motorId}'s model. The chassis's own gains stay {@link Truth}'s (the caller combines the motors there).
     */
    public DrivePlant(Truth truth, SimFaults faults, long seed, BatteryModel battery, MotorModel[] wheelMotors) {
        if (truth == null) throw new IllegalArgumentException("The drive plant needs its true values.");
        if (wheelMotors != null && wheelMotors.length != MOTORS) {
            throw new IllegalArgumentException("The drive plant needs one motor model per port (" + MOTORS + "), got "
                    + wheelMotors.length + ".");
        }
        this.truth = truth;
        this.faults = faults == null ? new SimFaults() : faults;
        this.rnd = new Random(seed);
        MotorModel fallback = null;
        for (int i = 0; i < MOTORS; i++) {
            MotorModel m = wheelMotors == null ? null : wheelMotors[i];
            if (m == null) {
                if (fallback == null) fallback = MotorModel.Catalog.builtInOnly().get(truth.motorId);
                m = fallback;
            }
            motors[i] = m;
            wheels[i] = new EncoderModel(truth.wheelCountsPerRev);
            wheels[i].update(0, 0);
        }
        boolean hub = !PINPOINT.equals(truth.localizer);
        for (int i = 0; i < pods.length; i++) {
            pods[i] = hub ? new EncoderModel(POD_COUNTS_PER_REV)
                    : new EncoderModel(POD_COUNTS_PER_REV, EncoderModel.DEFAULT_WINDOW_S, 0, 0);
            pods[i].update(0, 0);
        }
        wheelRadiusIn = truth.wheelInPerTick * truth.wheelCountsPerRev / (2 * Math.PI);
        podRadiusIn = truth.podInPerTick * POD_COUNTS_PER_REV / (2 * Math.PI);
        ownBattery = battery == null;
        this.battery = battery != null ? battery : new BatteryModel(truth.openCircuitVolts, truth.batteryOhms);
        if (ownBattery) {
            volts = this.battery.terminalVolts(OTHER_LOAD_A);
            this.battery.setLoad(OTHER_LOAD_A);
        } else {
            volts = this.battery.volts();
        }
        config = LocalizerConfig.of(truth);
    }

    public Truth truth() {
        return truth;
    }

    /** The motor model of a port ({@link #FL}, {@link #FR}, {@link #BL}, {@link #BR}). */
    public MotorModel motor(int port) {
        return motors[port];
    }

    public SimFaults faults() {
        return faults;
    }

    /** The localizer's configured values (mutable: {@code SimDriveIO} changes them for a measurement). */
    public LocalizerConfig config() {
        return config;
    }

    public boolean tank() {
        return truth.tank;
    }

    public String localizerKind() {
        return truth.localizer;
    }

    // ------------------------------------------------------------------------------------------------ inputs

    /** Sets one port's power (-1..1, a positive power drives that wheel forward); a non-finite power counts as 0. */
    public void setPower(int port, double p) {
        if (port < 0 || port >= MOTORS) return;
        power[port] = Double.isNaN(p) || Double.isInfinite(p) ? 0 : Math.max(-1, Math.min(1, p));
    }

    public double power(int port) {
        return port < 0 || port >= MOTORS ? 0 : power[port];
    }

    /** Current everything but the drive motors draws from the battery (A; default: the hubs and sensors' 0.3 A). */
    public void setOtherLoadA(double amps) {
        otherLoadA = Double.isNaN(amps) || Double.isInfinite(amps) ? 0 : amps;
    }

    /** The drive motors' battery current in the last substep (A; negative while they regenerate). */
    public double motorCurrentA() {
        return motorA;
    }

    /** Zero-power behavior: true = BRAKE, false = FLOAT. */
    public void setBrake(boolean b) {
        brake = b;
    }

    public boolean brake() {
        return brake;
    }

    /** The student's hands move the robot at this robot-frame velocity (in/s, in/s, rad/s); motors are ignored. */
    public void setHand(double forward, double left, double omega) {
        handOn = true;
        hand[0] = forward;
        hand[1] = left;
        hand[2] = omega;
    }

    public void releaseHand() {
        handOn = false;
    }

    public boolean handOn() {
        return handOn;
    }

    /** Puts the short-lane wall's origin here (each test start): the wall is {@code driveShortLane} ahead and left. */
    public void markLaneOrigin() {
        laneX = x;
        laneY = y;
        laneH = h;
    }

    /** Pinpoint's reset quirk and a re-zero: the localizer's pose estimate goes back to (0, 0, 0). */
    public void resetEstimate() {
        localizer.reset();
    }

    // ------------------------------------------------------------------------------------------------ time

    /** Advances {@code dt} seconds in {@link #SUBSTEP_S} substeps. */
    public void advance(double dt) {
        if (!(dt > 0)) return;
        double end = t + dt;
        while (t < end - 1e-12) substep(Math.min(SUBSTEP_S, end - t));
    }

    /** Simulated time (s). */
    public double time() {
        return t;
    }

    private void substep(double dt) {
        if (ownBattery) battery.setExtraOhms(faults.value(SimFaults.BATTERY_SAG, 0));
        double vb = volts;
        double pf, pl, pw;
        if (truth.tank) {
            double left = (power[0] + power[1]) / 2, right = (power[2] + power[3]) / 2;
            pf = (left + right) / 2;
            pl = 0;
            pw = (right - left) / 2;
        } else {
            pf = (power[FL] + power[FR] + power[BL] + power[BR]) / 4;
            pl = (-power[FL] + power[FR] + power[BL] - power[BR]) / 4;
            pw = (-power[FL] + power[FR] - power[BL] + power[BR]) / 4;
        }
        double half = truth.turnRadiusIn();
        double v0x = v[X], v0y = v[Y], v0w = v[W];
        if (faults.isOn(SimFaults.DRIVE_DEGENERATE_FIT)) {
            v[X] = v[Y] = v[W] = 0;
        } else if (handOn) {
            v[X] = hand[0];
            v[Y] = truth.tank ? 0 : hand[1];
            v[W] = hand[2];
        } else {
            v[X] = axis(v[X], pf, vb, truth.kS, truth.kV, truth.kA,
                    brake ? truth.brakeA : truth.coastA, brake ? truth.brakeB : truth.coastB, dt);
            v[Y] = truth.tank ? 0 : axis(v[Y], pl, vb, truth.kSLateral, truth.kVLateral, truth.kALateral,
                    brake ? truth.brakeALateral : truth.coastALateral, brake ? truth.brakeBLateral : truth.coastBLateral,
                    dt);
            if (Math.abs(pw) < DEADBAND) {
                v[W] = coast(v[W], brake ? truth.brakeAHeading : truth.coastAHeading,
                        brake ? truth.brakeBHeading : truth.coastBHeading, dt);
            } else {
                v[W] = axis(v[W] * half, pw, vb, truth.kS, truth.kV, truth.kAAngular, 1, 0, dt) / half;
            }
            if (faults.isOn(SimFaults.DRIVE_NO_TRIGGER)) {
                double cap = faults.value(SimFaults.DRIVE_NO_TRIGGER, 20);
                v[X] = clamp(v[X], cap);
                v[Y] = clamp(v[Y], cap);
                v[W] = clamp(v[W] * half, cap) / half;
            }
        }
        // pose (each axis's mean speed over the substep, midpoint heading)
        double ax = (v0x + v[X]) / 2, ay = (v0y + v[Y]) / 2, aw = (v0w + v[W]) / 2;
        va[X] = ax;
        va[Y] = ay;
        va[W] = aw;
        double hm = h + aw * dt / 2, c = Math.cos(hm), s = Math.sin(hm);
        x += (ax * c - ay * s) * dt;
        y += (ax * s + ay * c) * dt;
        h += aw * dt;
        if (faults.isOn(SimFaults.DRIVE_SHORT_LANE) && wall(faults.value(SimFaults.DRIVE_SHORT_LANE, 30))) {
            va[X] = v[X]; // against the wall: the wheels and pods stop with the robot
            va[Y] = v[Y];
        }
        t += dt;

        // wheels (surface in/s; mecanum strafe reads 1 / lateralMultiplier more than the robot moves)
        double lat = truth.tank ? 0 : va[Y] / truth.lateralMultiplier, turn = va[W] * half;
        if (truth.tank) {
            wheelSpeed[0] = wheelSpeed[1] = va[X] - turn;
            wheelSpeed[2] = wheelSpeed[3] = va[X] + turn;
        } else {
            wheelSpeed[FL] = va[X] - lat - turn;
            wheelSpeed[FR] = va[X] + lat + turn;
            wheelSpeed[BL] = va[X] + lat - turn;
            wheelSpeed[BR] = va[X] - lat + turn;
        }
        // a wheel the chassis cannot follow (one motor alone, or wheels fighting) spins in place, scrubbing
        boolean stuck = !handOn && !faults.isOn(SimFaults.DRIVE_DEGENERATE_FIT) && v[X] == 0 && v[Y] == 0 && v[W] == 0;
        double spinKs = Math.max(truth.kS, truth.kSLateral);
        for (int i = 0; i < MOTORS; i++) {
            double vi = power[i] * vb, target = 0;
            if (stuck && Math.abs(power[i]) >= DEADBAND && Math.abs(vi) > spinKs) {
                target = (vi - Math.copySign(spinKs, vi)) / truth.kV * SCRUB;
            }
            spin[i] = faults.isOn(SimFaults.DRIVE_DEGENERATE_FIT) ? 0
                    : spin[i] + (target - spin[i]) * Math.min(1, dt * truth.kV / truth.kA);
            wheelSpeed[i] += spin[i];
        }
        for (int i = 0; i < MOTORS; i++) {
            wheelDist[i] += wheelSpeed[i] * dt;
            wheels[i].update(t, wheelDist[i] / wheelRadiusIn);
            shafts[i] = wheelSpeed[i] / wheelRadiusIn;
        }
        // pods: physical positions are the true offsets
        if (DEAD_WHEELS_3.equals(truth.localizer)) {
            podSpeed[0] = va[X] - va[W] * truth.leftPodY;
            podSpeed[1] = va[X] - va[W] * truth.rightPodY;
            podSpeed[2] = va[Y] + va[W] * truth.strafePodX;
        } else {
            podSpeed[0] = va[X] - va[W] * truth.forwardPodY;
            podSpeed[1] = va[Y] + va[W] * truth.strafePodX;
            podSpeed[2] = 0;
        }
        if (faults.isOn(SimFaults.DRIVE_POD_REVERSED)) podSpeed[0] = -podSpeed[0];
        for (int i = 0; i < pods.length; i++) {
            podDist[i] += podSpeed[i] * dt;
            pods[i].update(t, podDist[i] / podRadiusIn);
        }
        imuRate = v[W];
        localizer.step(dt);
        volts = battery.solve(motors, power, shafts, otherLoadA);
        motorA = battery.loadA() - otherLoadA;
    }

    /** One powered axis (surface units) for one substep; below the deadband it coasts with (a, b). */
    static double axis(double v, double p, double vb, double kS, double kV, double kA, double coastA, double coastB,
            double dt) {
        if (Math.abs(p) < DEADBAND) return coast(v, coastA, coastB, dt);
        double volts = p * vb;
        if (Math.abs(v) < 1e-9) {
            if (Math.abs(volts) <= kS) return 0;
            v = 0;
        }
        double sign = v != 0 ? Math.signum(v) : Math.signum(volts);
        double next = v + (volts - kS * sign - kV * v) / kA * dt;
        if (v != 0 && Math.signum(next) != Math.signum(v) && Math.abs(volts) <= kS) return 0; // friction holds it
        return next;
    }

    /**
     * Coasting for one substep: dv/dt = -v / (a + 2·b·|v|), solved exactly (a·ln|v| + 2·b·|v| falls by dt; Newton
     * steps), so the rolled distance a·v + b·v² holds at any substep. Never past zero.
     */
    static double coast(double v, double a, double b, double dt) {
        double s = Math.abs(v);
        if (s < 1e-6) return 0;
        if (!(a > 0)) {
            if (!(b > 0)) return 0;
            double next = s - dt / (2 * b);
            return next <= 0 ? 0 : Math.copySign(next, v);
        }
        double target = a * Math.log(s) + 2 * b * s - dt;
        double u = s * Math.exp(-dt / (a + 2 * b * s));
        for (int i = 0; i < 4; i++) {
            double f = a * Math.log(u) + 2 * b * u - target;
            u -= f / (a / u + 2 * b);
            if (!(u > 0)) return 0;
        }
        return u < 1e-6 ? 0 : Math.copySign(u, v);
    }

    private static double clamp(double v, double cap) {
        return Math.max(-cap, Math.min(cap, v));
    }

    /** The short-lane wall: no farther than {@code lane} ahead of or left of the lane origin; true when it stopped the robot. */
    private boolean wall(double lane) {
        double ch = Math.cos(laneH), sh = Math.sin(laneH);
        double dx = x - laneX, dy = y - laneY;
        double along = dx * ch + dy * sh, left = -dx * sh + dy * ch;
        boolean hit = false;
        if (along > lane) {
            along = lane;
            hit = true;
        }
        if (left > lane) {
            left = lane;
            hit = true;
        }
        if (!hit) return false;
        x = laneX + along * ch - left * sh;
        y = laneY + along * sh + left * ch;
        // drop the velocity into the wall (lane frame), keep the rest
        double dh = h - laneH, c = Math.cos(dh), s = Math.sin(dh);
        double vf = v[X] * c - v[Y] * s, vl = v[X] * s + v[Y] * c;
        if (along >= lane && vf > 0) vf = 0;
        if (left >= lane && vl > 0) vl = 0;
        v[X] = vf * c + vl * s;
        v[Y] = -vf * s + vl * c;
        return true;
    }

    // ------------------------------------------------------------------------------------------------ truth

    public double x() {
        return x;
    }

    public double y() {
        return y;
    }

    public double heading() {
        return h;
    }

    /** True robot-frame velocity on an axis ({@link #X}, {@link #Y} in/s; {@link #W} rad/s). */
    public double velocity(int axis) {
        return axis >= 0 && axis < 3 ? v[axis] : Double.NaN;
    }

    /**
     * Contact with something the plant does not model (the field perimeter): moves the robot to ({@code px}, {@code py},
     * {@code ph}) and sets its robot-frame velocity to ({@code vx}, {@code vy}, {@code omega}) (in/s, in/s, rad/s), what
     * the contact leaves of its motion, such as the speed along a wall and the turn rate. Unlike {@link #place}, the
     * localizer's estimate and the wheels' state are kept, so the robot slides along a wall and turns against it.
     */
    public void contact(double px, double py, double ph, double vx, double vy, double omega) {
        x = px;
        y = py;
        h = ph;
        v[X] = vx;
        v[Y] = truth.tank ? 0 : vy;
        v[W] = omega;
    }

    /** Puts the robot at rest at a pose (and re-zeroes the localizer's estimate there). */
    public void place(double px, double py, double ph) {
        x = px;
        y = py;
        h = ph;
        v[X] = v[Y] = v[W] = 0;
        java.util.Arrays.fill(spin, 0);
        localizer.reset();
        localizer.ex = px;
        localizer.ey = py;
        localizer.eh = ph;
    }

    // ------------------------------------------------------------------------------------------------ sensors

    /** Wheel encoder position (ticks, as the hub reports it). */
    public double wheelTicks(int port) {
        return port < 0 || port >= MOTORS ? Double.NaN : wheels[port].position();
    }

    /** Wheel encoder velocity (ticks/s, the hub's windowed, stepped, and wrapped reading). */
    public double wheelTicksPerSec(int port) {
        return port < 0 || port >= MOTORS ? Double.NaN : wheels[port].hubVelocity();
    }

    /** Pods the localizer has: 2 (Pinpoint and two dead wheels: forward, strafe), 3 (left, right, strafe), else 0. */
    public int podCount() {
        if (PINPOINT.equals(truth.localizer) || DEAD_WHEELS_2.equals(truth.localizer)) return 2;
        if (DEAD_WHEELS_3.equals(truth.localizer)) return 3;
        return 0;
    }

    public double podTicks(int i) {
        return i < 0 || i >= podCount() ? Double.NaN : pods[i].position();
    }

    public double podTicksPerSec(int i) {
        return i < 0 || i >= podCount() ? Double.NaN : pods[i].hubVelocity();
    }

    /** The hub IMU's yaw rate (rad/s, about the robot's up axis), with noise. */
    public double imuRate() {
        return imuRate + (truth.imuNoise > 0 ? rnd.nextGaussian() * truth.imuNoise : 0);
    }

    /** Battery terminal volts after the last substep (the hub reads this, with noise). */
    public double batteryVolts() {
        return volts + (truth.batteryNoise > 0 ? rnd.nextGaussian() * truth.batteryNoise : 0);
    }

    /** Battery terminal volts without noise. */
    public double batteryVoltsExact() {
        return volts;
    }

    /** The localizer's pose estimate {x, y, heading} (in, in, rad) in the plant frame. */
    public void pose(double[] out) {
        out[0] = localizer.ex;
        out[1] = localizer.ey;
        out[2] = localizer.eh;
    }

    /** The localizer's robot-frame velocity estimate {vx, vy, omega}, with noise (sensor and driveVelocityNoisy). */
    public void estimatedVelocity(double[] out) {
        double n = truth.velocityNoise + faults.value(SimFaults.DRIVE_VELOCITY_NOISY, 0);
        out[0] = localizer.vx + (n > 0 ? rnd.nextGaussian() * n : 0);
        out[1] = localizer.vy + (n > 0 ? rnd.nextGaussian() * n : 0);
        out[2] = localizer.vw + (n > 0 ? rnd.nextGaussian() * n / 10 : 0);
    }

    /**
     * Integrates the configured localizer from the sensors every substep: Pinpoint and two dead wheels (forward and
     * strafe pods, heading from the IMU), three dead wheels (heading from the two forward pods), drive encoders
     * (mecanum or tank kinematics, heading from the hub IMU), or OTOS (its own scaled readings at its mounting offset).
     * The pods' measured motion is the physical motion at the true offsets; the configured offsets, scalars, and
     * directions turn it back into a robot pose, so wrong values show as they do on a robot.
     */
    final class Localizer {
        double ex, ey, eh, vx, vy, vw;
        private final double[] d = new double[MOTORS];

        void reset() {
            ex = ey = eh = vx = vy = vw = 0;
        }

        void step(double dt) {
            LocalizerConfig c = config;
            String kind = truth.localizer;
            double dth, dxr, dyr;
            double imu = faults.isOn(SimFaults.DRIVE_IMU_WRONG) ? 0 : va[W];
            if (PINPOINT.equals(kind) || DEAD_WHEELS_2.equals(kind)) {
                dth = (PINPOINT.equals(kind) ? va[W] : imu) * dt;
                double ratio = c.podInPerTick / truth.podInPerTick;
                double df = podSpeed[0] * dt * ratio * c.forwardPodDir, ds = podSpeed[1] * dt * ratio * c.strafePodDir;
                dxr = df + c.forwardPodY * dth;
                dyr = ds - c.strafePodX * dth;
            } else if (DEAD_WHEELS_3.equals(kind)) {
                double ratio = c.podInPerTick / truth.podInPerTick;
                double dl = podSpeed[0] * dt * ratio, dr = podSpeed[1] * dt * ratio, ds = podSpeed[2] * dt * ratio;
                double span = c.leftPodY - c.rightPodY;
                dth = span != 0 ? (dr - dl) / span : 0;
                dxr = (dl + c.leftPodY * dth + dr + c.rightPodY * dth) / 2;
                dyr = ds - c.strafePodX * dth;
            } else if (OTOS.equals(kind)) {
                // the sensor's own motion at its true mount, read with its true scale error, then corrected with the
                // configured scalars and offset
                double sx = va[X] - va[W] * truth.otosOffsetY, sy = va[Y] + va[W] * truth.otosOffsetX;
                double ch = Math.cos(truth.otosOffsetH), sh = Math.sin(truth.otosOffsetH);
                double rx = (sx * ch + sy * sh) / truth.otosLinearScalar, ry = (-sx * sh + sy * ch) / truth.otosLinearScalar;
                double rw = va[W] / truth.otosAngularScalar;
                double cw = rw * c.otosAngularScalar;
                double cc = Math.cos(c.otosOffsetH), cs = Math.sin(c.otosOffsetH);
                double mx = (rx * cc - ry * cs) * c.otosLinearScalar, my = (rx * cs + ry * cc) * c.otosLinearScalar;
                dth = cw * dt;
                dxr = (mx + cw * c.otosOffsetY) * dt;
                dyr = (my - cw * c.otosOffsetX) * dt;
            } else {
                double ratio = c.wheelInPerTick / truth.wheelInPerTick;
                for (int i = 0; i < MOTORS; i++) d[i] = wheelSpeed[i] * dt * ratio;
                dth = imu * dt;
                if (truth.tank) {
                    dxr = (d[0] + d[1] + d[2] + d[3]) / 4;
                    dyr = 0;
                } else {
                    dxr = (d[FL] + d[FR] + d[BL] + d[BR]) / 4;
                    dyr = (-d[FL] + d[FR] + d[BL] - d[BR]) / 4 * c.lateralMultiplier;
                }
            }
            double hm = eh + dth / 2, cs = Math.cos(hm), sn = Math.sin(hm);
            ex += dxr * cs - dyr * sn;
            ey += dxr * sn + dyr * cs;
            eh += dth;
            vx = dxr / dt;
            vy = dyr / dt;
            vw = dth / dt;
        }
    }
}
