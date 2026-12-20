// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.KineticCore;
import com.kinetic.tuning.DriveIO;
import com.kinetic.tuning.FollowerBridge;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.UnnormalizedAngleUnit;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The drive motors and localizer a drive test sees on a real robot (DRIVE-TUNING-SPEC §4.2, §4.3): {@link DriveIO} over
 * the SDK's {@code DcMotorEx}, the hub {@code IMU}, and the goBILDA Pinpoint, SparkFun OTOS, and OctoQuad drivers, which
 * are reached by reflection (never imported, so this compiles on every SDK Kinetic supports, and the older team-copied
 * goBILDA driver works too). Internal: not a team API. Java 8, no lambdas.
 *
 * <p><b>Configuration.</b> {@link KineticDriveTuning} calls {@link #configure} on the OpMode thread with each
 * {@code testStart}'s {@code params} before the test is built: {@code motors} ({@code {fl, fr, bl, br}} or
 * {@code {left: [...], right: [...]}}, each {@code {name, direction}}), {@code localizer} ({@code {kind, names,
 * factory?}}), and {@code imu} ({@code {name, logo, usb}}). A test without {@code motors} reuses the last configuration.
 * The motor directions are the team's: a positive power drives that wheel forward when they are right (DIRECTIONS checks
 * that).
 *
 * <p><b>Pose.</b> Pinpoint, OTOS, and OctoQuad report their own pose (inches and radians, in the device's frame). A
 * {@code teamFactory} localizer is built with {@link FollowerBridge#create} and its pose tracker is read by reflection
 * (Pedro's {@code getPoseTracker()}, a Road Runner {@code localizer}, or the object itself unless it is a follower).
 * Drive encoders and dead wheels give a pose only when {@code localizer} carries {@code inPerTick} (and optionally
 * {@code lateralInPerTick}): an estimate from the wheel or pod ticks with the hub IMU's heading. Without a readable IMU
 * the heading comes from the ticks: drive encoders divide the right side's travel minus the left side's by
 * {@code turnDiameterIn} (twice the turn radius: the track on tank, track + wheelbase on Kinetic's mecanum), and three
 * dead wheels divide the right parallel pod's travel minus the left one's by {@code parSeparationIn} (the lateral
 * distance between the two parallel pods). Apps before these two keys sent only {@code trackWidthIn}, used for both.
 * Without them a test that needs a pose refuses with its message.
 * {@code localizer.directions} gives the team's directions: {@code {x, y}} for the Pinpoint (put back after DIRECTIONS),
 * and per pod name ({@code par}, {@code par0}, {@code par1}, {@code perp}) for dead wheels ("REVERSED" flips that pod
 * in the estimate; {@link #pods} stays raw).
 *
 * <p><b>Cost per loop</b> (DRIVE-TUNING-SPEC §4.6): one bulk read per hub (bulk caching AUTO while a test runs, restored
 * after; each encoder port is read once per loop and reused by the odometry and the pods), at most one I2C read for
 * Pinpoint, OTOS, or OctoQuad (in {@link #pose}; {@link #robotVelocity} and {@link #pods} reuse it), and one hub IMU
 * read when the IMU is configured (two with wheel or dead-wheel odometry, which also reads the yaw). Unchanged nonzero
 * motor powers are not re-sent; zero is always sent.
 *
 * <p><b>Threads.</b> Every method is synchronized: the runner steps on the OpMode thread, and a STOP, a lost client, or
 * the OpMode's end may zero the motors from another thread. Methods never throw (a missing reading is {@code NaN}).
 */
final class FtcDriveIO implements DriveIO {
    static final int LOC_NONE = 0, LOC_DRIVE_ENCODERS = 1, LOC_DEAD2 = 2, LOC_DEAD3 = 3, LOC_PINPOINT = 4, LOC_OTOS = 5,
            LOC_OCTOQUAD = 6, LOC_TEAM = 7;
    static final String[] LOC_KINDS = {"none", "driveEncoders", "deadWheels2", "deadWheels3", "pinpoint", "otos",
            "octoquad", "teamFactory"};
    private static final double MM_PER_IN = 25.4;

    private final HardwareMap hm;
    private final KineticCore core;

    // drive motors (fl, fr, bl, br, or the left side's then the right side's)
    private DcMotorEx[] motors = new DcMotorEx[0];
    private DcMotorSimple.Direction[] directions = new DcMotorSimple.Direction[0];
    private String[] motorNames = new String[0];
    private boolean tank;
    private final double[] lastPower = new double[8];
    private int brakeNow = -1;

    // recorded by prepareForTest, put back by restore
    private boolean prepared;
    private DcMotor.RunMode[] savedModes = new DcMotor.RunMode[0];
    private DcMotorSimple.Direction[] savedDirections = new DcMotorSimple.Direction[0];
    private DcMotor.ZeroPowerBehavior[] savedBrakes = new DcMotor.ZeroPowerBehavior[0];
    private List<LynxModule> hubs = Collections.emptyList();
    private LynxModule.BulkCachingMode[] savedBulk = new LynxModule.BulkCachingMode[0];

    // localizer
    private int loc = LOC_NONE;
    private String locKey = "";
    private DcMotorEx[] podMotors = new DcMotorEx[0];
    private double[] podSigns = new double[0]; // -1 for a pod the team reverses (localizer.directions), for odometry
    private int[] podChannels = new int[0];
    private double inPerTick = Double.NaN, lateralInPerTick = Double.NaN;
    /** Heading from ticks without the IMU: drive encoders' turn diameter and the parallel pods' separation, inches. */
    private double turnDiameterIn = Double.NaN, parSeparationIn = Double.NaN;
    private final Pinpoint pinpoint = new Pinpoint();
    private final Otos otos = new Otos();
    private final OctoQuad octo = new OctoQuad();
    private final TeamPose team = new TeamPose();

    // wheel and pod pose estimate (driveEncoders, deadWheels)
    private final double[] odo = new double[3];
    private double[] odoLast = new double[0];
    private double odoHeadingRef = Double.NaN;
    private boolean odoInit;
    private double[] tickScratch = new double[0];

    // One bulk read per hub per loop (DRIVE-TUNING-SPEC §4.6): with bulk caching AUTO, a second read of the same port
    // starts a new bulk read, and DriveTests.sense reads the wheels first, then the pose (wheel odometry) and the pods,
    // which may share the wheels' ports. Each port's position and velocity are read once per loop and reused within it.
    private static final long LOOP_REUSE_NS = 15000000L; // a read older than this is never reused
    private DcMotorEx[] ports = new DcMotorEx[0];
    private double[] portPos = new double[0], portVel = new double[0];
    private long[] portPosLoop = new long[0], portVelLoop = new long[0];
    private long loop; // 0 until the first wheelPositions
    private long loopStartNs;

    // hub IMU
    private IMU imu;
    private String imuKey = "";

    // battery
    private List<VoltageSensor> batteries;

    FtcDriveIO(HardwareMap hardwareMap) {
        this.hm = hardwareMap;
        this.core = KineticCore.get();
    }

    // ------------------------------------------------------------------------------------------------ configuration

    /**
     * Binds the motors, localizer, and IMU that {@code params} names (a {@code testStart}'s params). Throws with a
     * readable message when a named device is missing or the params are malformed (the test is then refused; a part
     * bound before the error stays bound). Refused while a test has the motors prepared. Call on the OpMode thread.
     */
    synchronized void configure(Map<String, Object> params) {
        if (prepared) throw new IllegalStateException("A drive test is still using the motors: stop it first.");
        Map<String, Object> p = params == null ? Collections.<String, Object>emptyMap() : params;
        Map<String, Object> m = obj(p, "motors");
        try {
            if (m.isEmpty()) {
                if (motors.length == 0) {
                    throw new IllegalArgumentException("testStart needs params.motors (the drive motor names from the"
                            + " robot configuration).");
                }
            } else {
                bindMotors(m);
            }
            bindLocalizer(obj(p, "localizer"));
            bindImu(obj(p, "imu"));
        } finally {
            bindPorts();
        }
    }

    /** The distinct encoder ports the loop reads (the wheels, then the dead-wheel pods), for the per-loop reuse. */
    private void bindPorts() {
        List<DcMotorEx> all = new ArrayList<DcMotorEx>();
        for (DcMotorEx d : motors) if (!containsSame(all, d)) all.add(d);
        for (DcMotorEx d : podMotors) if (!containsSame(all, d)) all.add(d);
        ports = all.toArray(new DcMotorEx[0]);
        portPos = new double[ports.length];
        portVel = new double[ports.length];
        portPosLoop = new long[ports.length];
        portVelLoop = new long[ports.length];
    }

    private static boolean containsSame(List<DcMotorEx> list, DcMotorEx d) {
        for (DcMotorEx x : list) if (x == d) return true;
        return false;
    }

    private int port(DcMotorEx d) {
        for (int i = 0; i < ports.length; i++) if (ports[i] == d) return i;
        return -1;
    }

    private boolean reuse(long[] readLoop, int i) {
        return i >= 0 && loop != 0 && readLoop[i] == loop && System.nanoTime() - loopStartNs < LOOP_REUSE_NS;
    }

    /** The port's position (ticks, with the motor's direction), read at most once per loop. */
    private double position(DcMotorEx d) {
        int i = port(d);
        if (reuse(portPosLoop, i)) return portPos[i];
        double v = d.getCurrentPosition();
        if (i >= 0) {
            portPos[i] = v;
            portPosLoop[i] = loop;
        }
        return v;
    }

    /** The port's velocity (ticks/s, with the motor's direction), read at most once per loop. */
    private double velocity(DcMotorEx d) {
        int i = port(d);
        if (reuse(portVelLoop, i)) return portVel[i];
        double v = d.getVelocity();
        if (i >= 0) {
            portVel[i] = v;
            portVelLoop[i] = loop;
        }
        return v;
    }

    private void bindMotors(Map<String, Object> m) {
        List<Object> specs = new ArrayList<Object>();
        boolean isTank;
        if (m.containsKey("left") || m.containsKey("right")) {
            List<Object> left = list(m.get("left")), right = list(m.get("right"));
            if (left.isEmpty() || left.size() != right.size()) {
                throw new IllegalArgumentException("A tank drive needs the same number of motors (1 or more) on each"
                        + " side; got " + left.size() + " left and " + right.size() + " right.");
            }
            specs.addAll(left);
            specs.addAll(right);
            isTank = true;
        } else {
            for (String k : new String[] {"fl", "fr", "bl", "br"}) {
                if (!m.containsKey(k)) {
                    throw new IllegalArgumentException("params.motors needs fl, fr, bl, and br (mecanum) or left and"
                            + " right (tank); " + k + " is missing.");
                }
                specs.add(m.get(k));
            }
            isTank = false;
        }
        int n = specs.size();
        if (n > lastPower.length) throw new IllegalArgumentException("A drive test drives at most 8 motors.");
        DcMotorEx[] ms = new DcMotorEx[n];
        DcMotorSimple.Direction[] ds = new DcMotorSimple.Direction[n];
        String[] names = new String[n];
        for (int i = 0; i < n; i++) {
            Object s = specs.get(i);
            String name = s instanceof Map ? str(map(s), "name") : s instanceof String ? (String) s : null;
            if (name == null || name.trim().isEmpty()) throw new IllegalArgumentException("A drive motor has no name.");
            for (int j = 0; j < i; j++) {
                if (names[j].equals(name)) throw new IllegalArgumentException("The motor '" + name + "' is listed twice.");
            }
            String dir = s instanceof Map ? str(map(s), "direction") : null;
            DcMotorEx d = motor(name);
            if (d == null) {
                throw new IllegalArgumentException("No motor named '" + name + "' in the active configuration: check the"
                        + " name on the Driver Station's Configure Robot screen.");
            }
            ms[i] = d;
            ds[i] = "REVERSE".equalsIgnoreCase(dir) || "REVERSED".equalsIgnoreCase(dir)
                    ? DcMotorSimple.Direction.REVERSE : DcMotorSimple.Direction.FORWARD;
            names[i] = name;
        }
        motors = ms;
        directions = ds;
        motorNames = names;
        tank = isTank;
        Arrays.fill(lastPower, Double.NaN);
        brakeNow = -1;
        odoInit = false;
    }

    private void bindLocalizer(Map<String, Object> l) {
        if (l.isEmpty()) return; // keep the last localizer
        String kind = str(l, "kind");
        int k = indexOf(LOC_KINDS, kind);
        if (k <= 0) {
            throw new IllegalArgumentException("Unknown localizer kind \"" + kind + "\" (use driveEncoders, deadWheels2,"
                    + " deadWheels3, pinpoint, otos, octoquad, or teamFactory).");
        }
        Map<String, Object> names = obj(l, "names");
        String key = kind + "|" + names + "|" + str(l, "factory");
        if (!key.equals(locKey) || loc != k) bindLocalizerDevices(k, kind, key, names, l);
        // per-test values: they may change without a new binding
        inPerTick = positive(l.get("inPerTick"));
        lateralInPerTick = positive(l.get("lateralInPerTick"));
        // trackWidthIn: the one length apps before turnDiameterIn and parSeparationIn sent for both
        double legacy = positive(l.get("trackWidthIn"));
        turnDiameterIn = positive(l.get("turnDiameterIn"));
        if (!finite(turnDiameterIn)) turnDiameterIn = legacy;
        parSeparationIn = positive(l.get("parSeparationIn"));
        if (!finite(parSeparationIn)) parSeparationIn = legacy;
        Map<String, Object> dirs = obj(l, "directions");
        String[][] jobs = podJobs(k);
        podSigns = new double[podMotors.length];
        for (int i = 0; i < podSigns.length; i++) podSigns[i] = reversed(dirs, jobs[i]) ? -1 : 1;
        if (k == LOC_PINPOINT) pinpoint.teamDirections(dirs);
        odoInit = false;
    }

    /** The {@code localizer.names} keys of each dead-wheel pod (the first is the documented one). */
    private static String[][] podJobs(int k) {
        if (k == LOC_DEAD2) {
            return new String[][] {{"par", "par0", "parallel", "forward"}, {"perp", "perp0", "strafe", "lateral"}};
        }
        if (k == LOC_DEAD3) return new String[][] {{"par0", "left"}, {"par1", "right"}, {"perp", "perp0", "strafe", "lateral"}};
        return new String[0][];
    }

    private void bindLocalizerDevices(int k, String kind, String key, Map<String, Object> names, Map<String, Object> l) {
        DcMotorEx[] pods = new DcMotorEx[0];
        int[] channels = new int[0];
        if (k == LOC_DEAD2 || k == LOC_DEAD3) {
            String[][] jobs = podJobs(k);
            pods = new DcMotorEx[jobs.length];
            for (int i = 0; i < jobs.length; i++) {
                String name = firstName(names, jobs[i]);
                if (name == null) {
                    throw new IllegalArgumentException("localizer.names needs " + jobs[i][0] + " (the encoder port's motor"
                            + " name) for " + kind + ".");
                }
                pods[i] = motor(name);
                if (pods[i] == null) {
                    throw new IllegalArgumentException("No motor port named '" + name + "' for the " + jobs[i][0]
                            + " dead wheel in the active configuration.");
                }
            }
        } else if (k == LOC_PINPOINT || k == LOC_OTOS || k == LOC_OCTOQUAD) {
            String want = k == LOC_PINPOINT ? "Pinpoint" : k == LOC_OTOS ? "OTOS" : "OctoQuad";
            String name = firstName(names, new String[] {"device", "pinpoint", "otos", "sensor_otos", "octoquad"});
            if (name == null && !names.isEmpty()) name = String.valueOf(names.values().iterator().next());
            if (name == null) throw new IllegalArgumentException("localizer.names needs the " + want + "'s device name.");
            HardwareDevice d = device(name);
            if (d == null || !d.getClass().getName().contains(want)) {
                throw new IllegalArgumentException("No " + want + " named '" + name + "' in the active configuration.");
            }
            String err = k == LOC_PINPOINT ? pinpoint.bind(d) : k == LOC_OTOS ? otos.bind(d) : octo.bind(d);
            if (err != null) throw new IllegalArgumentException(err);
            if (k == LOC_OCTOQUAD) {
                List<Integer> ch = new ArrayList<Integer>();
                for (String job : new String[] {"par0", "par", "par1", "perp"}) {
                    Object v = names.get(job);
                    if (v == null) continue;
                    try {
                        ch.add(Integer.parseInt(String.valueOf(v).trim()));
                    } catch (NumberFormatException e) {
                        throw new IllegalArgumentException("localizer.names." + job + " must be an OctoQuad channel"
                                + " number (0 to 7).");
                    }
                }
                channels = new int[ch.size()];
                for (int i = 0; i < channels.length; i++) channels[i] = ch.get(i);
            }
        } else if (k == LOC_TEAM) {
            String err = team.bind(str(l, "factory"), hm);
            if (err != null) throw new IllegalArgumentException(err);
        }
        loc = k;
        locKey = key;
        podMotors = pods;
        podChannels = channels;
    }

    private void bindImu(Map<String, Object> m) {
        String name = str(m, "name");
        if (name == null || name.trim().isEmpty()) {
            if (!m.isEmpty()) {
                imu = null;
                imuKey = "";
            }
            return;
        }
        String logo = str(m, "logo"), usb = str(m, "usb");
        String key = name + "|" + logo + "|" + usb;
        if (key.equals(imuKey) && imu != null) return;
        IMU found = null;
        try {
            found = hm.tryGet(IMU.class, name);
        } catch (Throwable ignored) {
            // older SDK quirks: treated as missing
        }
        if (found == null) {
            throw new IllegalArgumentException("No IMU named '" + name + "' in the active configuration (the Control"
                    + " Hub's is usually \"imu\").");
        }
        RevHubOrientationOnRobot orientation;
        try {
            orientation = new RevHubOrientationOnRobot(
                    RevHubOrientationOnRobot.LogoFacingDirection.valueOf(upper(logo, "UP")),
                    RevHubOrientationOnRobot.UsbFacingDirection.valueOf(upper(usb, "FORWARD")));
        } catch (Throwable e) {
            throw new IllegalArgumentException("The IMU orientation (logo " + logo + ", USB " + usb + ") is not valid:"
                    + " the logo and the USB port cannot face the same or opposite ways.");
        }
        try {
            found.initialize(new IMU.Parameters(orientation));
        } catch (Throwable e) {
            throw new IllegalArgumentException("The IMU '" + name + "' did not initialize: " + e.getMessage());
        }
        imu = found;
        imuKey = key;
    }

    /** One line for the Driver Station: the bound motors and localizer. */
    synchronized String summary() {
        if (motors.length == 0) return "no drive configured yet";
        return motors.length + (tank ? " tank" : " mecanum") + " motors, localizer " + LOC_KINDS[loc]
                + (imu != null ? ", IMU" : "");
    }

    // ------------------------------------------------------------------------------------------------ DriveIO

    @Override
    public synchronized int motorCount() {
        return motors.length;
    }

    @Override
    public synchronized void setPowers(double[] powers) {
        if (powers == null) return;
        for (int i = 0; i < motors.length; i++) {
            double p = i < powers.length ? powers[i] : 0;
            if (Double.isNaN(p) || Double.isInfinite(p)) p = 0;
            p = Math.max(-1, Math.min(1, p));
            if (p != 0 && p == lastPower[i]) continue; // zero is always sent
            try {
                motors[i].setPower(p);
                lastPower[i] = p;
            } catch (Throwable e) {
                lastPower[i] = Double.NaN;
            }
        }
    }

    @Override
    public synchronized void zeroPowerBrake(boolean brake) {
        int want = brake ? 1 : 0;
        if (want == brakeNow) return;
        DcMotor.ZeroPowerBehavior z = brake ? DcMotor.ZeroPowerBehavior.BRAKE : DcMotor.ZeroPowerBehavior.FLOAT;
        for (DcMotorEx m : motors) {
            try {
                m.setZeroPowerBehavior(z);
            } catch (Throwable ignored) {
                // a motor that refuses keeps its behavior
            }
        }
        brakeNow = want;
    }

    @Override
    public synchronized void wheelPositions(double[] out) {
        loop++; // DriveTests.sense reads the wheels first in each loop
        loopStartNs = System.nanoTime();
        if (out == null) return;
        for (int i = 0; i < out.length; i++) {
            out[i] = Double.NaN;
            if (i >= motors.length) continue;
            try {
                out[i] = position(motors[i]);
            } catch (Throwable ignored) {
                // NaN
            }
        }
    }

    @Override
    public synchronized void wheelVelocities(double[] out) {
        if (out == null) return;
        for (int i = 0; i < out.length; i++) {
            out[i] = Double.NaN;
            if (i >= motors.length) continue;
            try {
                out[i] = velocity(motors[i]);
            } catch (Throwable ignored) {
                // NaN
            }
        }
    }

    @Override
    public synchronized boolean pose(double[] out) {
        if (out == null || out.length < 3) return false;
        try {
            switch (loc) {
                case LOC_PINPOINT:
                    return pinpoint.read() && copy(pinpoint.pose, out);
                case LOC_OTOS:
                    return otos.read() && copy(otos.pose, out);
                case LOC_OCTOQUAD:
                    return octo.read(podChannels) && octo.poseOk && copy(octo.pose, out);
                case LOC_TEAM:
                    return team.read() && copy(team.pose, out);
                case LOC_DRIVE_ENCODERS:
                case LOC_DEAD2:
                case LOC_DEAD3:
                    return odometry() && copy(odo, out);
                default:
                    return false;
            }
        } catch (Throwable e) {
            return false;
        }
    }

    @Override
    public synchronized boolean robotVelocity(double[] out) {
        if (out == null || out.length < 3) return false;
        double[] v;
        double h;
        if (loc == LOC_PINPOINT && pinpoint.fresh) {
            v = pinpoint.vel;
            h = pinpoint.pose[2];
        } else if (loc == LOC_OTOS && otos.fresh) {
            v = otos.vel;
            h = otos.pose[2];
        } else if (loc == LOC_OCTOQUAD && octo.fresh && octo.poseOk) {
            v = octo.vel;
            h = octo.pose[2];
        } else {
            return false; // the tests difference the pose
        }
        if (!finite(v[0]) || !finite(v[1]) || !finite(v[2]) || !finite(h)) return false;
        // the devices report field-frame velocity; the tests want the robot frame
        double c = Math.cos(h), s = Math.sin(h);
        out[0] = v[0] * c + v[1] * s;
        out[1] = -v[0] * s + v[1] * c;
        out[2] = v[2];
        return true;
    }

    @Override
    public synchronized int pods(double[] posOut, double[] velOut) {
        int n = 0;
        try {
            if (loc == LOC_DEAD2 || loc == LOC_DEAD3) {
                for (int i = 0; i < podMotors.length; i++, n++) {
                    double sign = podMotors[i].getDirection() == DcMotorSimple.Direction.REVERSE ? -1 : 1; // raw ticks
                    put(posOut, i, sign * position(podMotors[i]));
                    put(velOut, i, sign * velocity(podMotors[i]));
                }
            } else if (loc == LOC_PINPOINT && pinpoint.fresh) {
                put(posOut, 0, pinpoint.encX);
                put(posOut, 1, pinpoint.encY);
                put(velOut, 0, Double.NaN); // the Pinpoint reports no raw pod velocity
                put(velOut, 1, Double.NaN);
                n = 2;
            } else if (loc == LOC_OCTOQUAD && octo.fresh) {
                for (int i = 0; i < podChannels.length; i++, n++) {
                    put(posOut, i, octo.podPos[i]);
                    put(velOut, i, octo.podVel[i]);
                }
            }
        } catch (Throwable e) {
            return 0;
        }
        return n;
    }

    @Override
    public synchronized boolean imuRates(double[] out) {
        IMU u = imu;
        if (u == null || out == null || out.length < 3) return false;
        try {
            AngularVelocity w = u.getRobotAngularVelocity(AngleUnit.RADIANS);
            if (w == null) return false;
            out[0] = w.xRotationRate;
            out[1] = w.yRotationRate;
            out[2] = w.zRotationRate;
            return finite(out[0]) && finite(out[1]) && finite(out[2]);
        } catch (Throwable e) {
            return false;
        }
    }

    @Override
    public synchronized double batteryVolts() {
        try {
            if (batteries == null) batteries = hm.getAll(VoltageSensor.class);
            double best = Double.NaN;
            for (VoltageSensor s : batteries) {
                double v = s.getVoltage();
                if (v > 0 && (Double.isNaN(best) || v < best)) best = v; // the lowest hub input
            }
            return best;
        } catch (Throwable e) {
            return Double.NaN;
        }
    }

    @Override
    public long nanoTime() {
        return System.nanoTime();
    }

    @Override
    public synchronized void prepareForTest() {
        int n = motors.length;
        if (!prepared) {
            savedModes = new DcMotor.RunMode[n];
            savedDirections = new DcMotorSimple.Direction[n];
            savedBrakes = new DcMotor.ZeroPowerBehavior[n];
            for (int i = 0; i < n; i++) {
                try {
                    savedModes[i] = motors[i].getMode();
                    savedDirections[i] = motors[i].getDirection();
                    savedBrakes[i] = motors[i].getZeroPowerBehavior();
                } catch (Throwable ignored) {
                    // a null entry is skipped on restore
                }
            }
            try {
                hubs = hm.getAll(LynxModule.class);
            } catch (Throwable e) {
                hubs = Collections.emptyList();
            }
            savedBulk = new LynxModule.BulkCachingMode[hubs.size()];
            for (int i = 0; i < hubs.size(); i++) {
                try {
                    savedBulk[i] = hubs.get(i).getBulkCachingMode();
                    hubs.get(i).setBulkCachingMode(LynxModule.BulkCachingMode.AUTO);
                } catch (Throwable ignored) {
                    // left as it was
                }
            }
            prepared = true;
        }
        for (int i = 0; i < n; i++) {
            try {
                motors[i].setPower(0);
                motors[i].setDirection(directions[i]);
                motors[i].setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
            } catch (Throwable ignored) {
                // the test reads what it gets
            }
        }
        Arrays.fill(lastPower, 0);
        brakeNow = -1;
        odoInit = false;
    }

    @Override
    public synchronized void configureLocalizerForTest(boolean zeroOffsets, boolean forwardDirections) {
        try {
            if (loc == LOC_PINPOINT) pinpoint.configureForTest(zeroOffsets, forwardDirections);
            else if (loc == LOC_OTOS && zeroOffsets) otos.configureForTest();
        } catch (Throwable e) {
            core.logInternal("warn", "Drive tuning could not set up the localizer for the test: " + e);
        }
    }

    @Override
    public synchronized void restore() {
        List<String> problems = new ArrayList<String>();
        for (int i = 0; i < motors.length; i++) {
            try {
                motors[i].setPower(0);
            } catch (Throwable ignored) {
                // keep going
            }
        }
        Arrays.fill(lastPower, Double.NaN);
        if (prepared) {
            for (int i = 0; i < motors.length && i < savedModes.length; i++) {
                DcMotorEx m = motors[i];
                try {
                    if (savedDirections[i] != null) m.setDirection(savedDirections[i]);
                    if (savedBrakes[i] != null) m.setZeroPowerBehavior(savedBrakes[i]);
                    if (savedModes[i] != null && savedModes[i] != DcMotor.RunMode.STOP_AND_RESET_ENCODER) {
                        // the hub refuses to run a RUN_TO_POSITION motor that has no target: keep the one it had
                        if (savedModes[i] == DcMotor.RunMode.RUN_TO_POSITION) m.setTargetPosition(m.getTargetPosition());
                        m.setMode(savedModes[i]);
                    }
                    // read back
                    if ((savedDirections[i] != null && m.getDirection() != savedDirections[i])
                            || (savedBrakes[i] != null && m.getZeroPowerBehavior() != savedBrakes[i])
                            || (savedModes[i] != null && savedModes[i] != DcMotor.RunMode.STOP_AND_RESET_ENCODER
                            && m.getMode() != savedModes[i])) {
                        problems.add(motorNames[i]);
                    }
                } catch (Throwable e) {
                    problems.add(motorNames[i]);
                }
            }
            for (int i = 0; i < hubs.size() && i < savedBulk.length; i++) {
                try {
                    if (savedBulk[i] != null) hubs.get(i).setBulkCachingMode(savedBulk[i]);
                } catch (Throwable ignored) {
                    // the next OpMode sets its own
                }
            }
            prepared = false;
        }
        brakeNow = -1;
        String l = null;
        try {
            if (loc == LOC_PINPOINT) l = pinpoint.restore();
            else if (loc == LOC_OTOS) l = otos.restore();
        } catch (Throwable e) {
            l = "the localizer could not be restored (" + e + ")";
        }
        if (!problems.isEmpty()) {
            core.logInternal("warn", "Drive tuning restored the motors, but these did not read back as before: "
                    + KineticCore.joinList(problems) + ". INIT your OpMode again before driving.");
        }
        if (l != null) core.logInternal("warn", "Drive tuning: " + l);
    }

    // ------------------------------------------------------------------------------------------------ wheel odometry

    /** Pose estimate from the drive encoders or dead wheels; false without {@code inPerTick}. */
    private boolean odometry() {
        if (!finite(inPerTick)) return false;
        boolean pods = loc == LOC_DEAD2 || loc == LOC_DEAD3;
        int n = pods ? podMotors.length : motors.length;
        if (n == 0) return false;
        if (tickScratch.length != n) tickScratch = new double[n];
        double[] t = tickScratch;
        for (int i = 0; i < n; i++) {
            if (pods) {
                // raw ticks, then the team's pod direction (localizer.directions)
                double sign = podMotors[i].getDirection() == DcMotorSimple.Direction.REVERSE ? -1 : 1;
                t[i] = sign * (i < podSigns.length ? podSigns[i] : 1) * position(podMotors[i]);
            } else {
                t[i] = position(motors[i]);
            }
        }
        double yaw = Double.NaN;
        IMU u = imu;
        if (u != null) {
            try {
                yaw = u.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS);
            } catch (Throwable ignored) {
                // wheels then
            }
        }
        if (!odoInit || odoLast.length != n) {
            odoLast = t.clone();
            odo[0] = odo[1] = odo[2] = 0;
            odoHeadingRef = yaw;
            odoInit = true;
            return true;
        }
        double lat = finite(lateralInPerTick) ? lateralInPerTick : inPerTick;
        double f, l, dh = Double.NaN;
        if (pods) {
            if (loc == LOC_DEAD2) {
                f = (t[0] - odoLast[0]) * inPerTick;
                l = (t[1] - odoLast[1]) * lat;
            } else {
                double d0 = (t[0] - odoLast[0]) * inPerTick, d1 = (t[1] - odoLast[1]) * inPerTick;
                f = (d0 + d1) / 2;
                l = (t[2] - odoLast[2]) * lat;
                // par0 left, par1 right: in a counter-clockwise turn the right pod moves forward and the left back
                if (finite(parSeparationIn)) dh = (d1 - d0) / parSeparationIn;
            }
        } else if (tank) {
            int half = n / 2;
            double left = 0, right = 0;
            for (int i = 0; i < half; i++) left += t[i] - odoLast[i];
            for (int i = half; i < n; i++) right += t[i] - odoLast[i];
            left = left / half * inPerTick;
            right = right / (n - half) * inPerTick;
            f = (left + right) / 2;
            l = 0;
            // each side travels ω × turnDiameter / 2, so right − left = ω × turnDiameter
            if (finite(turnDiameterIn)) dh = (right - left) / turnDiameterIn;
        } else {
            double fl = t[0] - odoLast[0], fr = t[1] - odoLast[1], bl = t[2] - odoLast[2], br = t[3] - odoLast[3];
            f = (fl + fr + bl + br) / 4 * inPerTick;
            l = (-fl + fr + bl - br) / 4 * lat;
            // mean right − mean left wheel travel = ω × turnDiameter (track + wheelbase on Kinetic's mecanum)
            if (finite(turnDiameterIn)) dh = ((fr + br) - (fl + bl)) / 2 * inPerTick / turnDiameterIn;
        }
        System.arraycopy(t, 0, odoLast, 0, n);
        double h0 = odo[2];
        double h1;
        if (finite(yaw) && finite(odoHeadingRef)) {
            h1 = wrap(yaw - odoHeadingRef);
        } else if (finite(dh)) {
            h1 = wrap(h0 + dh);
        } else {
            h1 = h0;
        }
        double hMid = h0 + wrap(h1 - h0) / 2;
        double c = Math.cos(hMid), s = Math.sin(hMid);
        if (!finite(f) || !finite(l)) return false;
        odo[0] += f * c - l * s;
        odo[1] += f * s + l * c;
        odo[2] = h1;
        return true;
    }

    // ------------------------------------------------------------------------------------------------ Pinpoint

    /** The goBILDA Pinpoint, SDK driver (units) or the older team-copied driver (mm), by reflection. */
    private final class Pinpoint {
        Object dev;
        Method update, posX, posY, heading, velX, velY, headingVel, encX0, encY0, setOffsets, xOffset, yOffset, setDirs;
        boolean units; // true: the SDK 10+ methods taking DistanceUnit / AngleUnit
        boolean headingUnnormalized;
        final double[] pose = new double[3], vel = new double[3];
        double encX = Double.NaN, encY = Double.NaN;
        boolean fresh;
        // test configuration and what to put back
        boolean offsetsChanged, dirsChanged;
        double savedX = Double.NaN, savedY = Double.NaN;
        String teamX, teamY; // the team's directions from params.localizer.directions, when the app knows them

        String bind(HardwareDevice d) {
            Class<?> c = d.getClass();
            update = method(c, "update");
            encX0 = method(c, "getEncoderX");
            encY0 = method(c, "getEncoderY");
            posX = method(c, "getPosX", DistanceUnit.class);
            units = posX != null;
            if (units) {
                posY = method(c, "getPosY", DistanceUnit.class);
                heading = method(c, "getHeading", UnnormalizedAngleUnit.class);
                headingUnnormalized = heading != null;
                if (heading == null) heading = method(c, "getHeading", AngleUnit.class);
                velX = method(c, "getVelX", DistanceUnit.class);
                velY = method(c, "getVelY", DistanceUnit.class);
                headingVel = method(c, "getHeadingVelocity", UnnormalizedAngleUnit.class);
                setOffsets = method(c, "setOffsets", double.class, double.class, DistanceUnit.class);
                xOffset = method(c, "getXOffset", DistanceUnit.class);
                yOffset = method(c, "getYOffset", DistanceUnit.class);
            } else {
                posX = method(c, "getPosX");
                posY = method(c, "getPosY");
                heading = method(c, "getHeading");
                velX = method(c, "getVelX");
                velY = method(c, "getVelY");
                headingVel = method(c, "getHeadingVelocity");
                setOffsets = method(c, "setOffsets", double.class, double.class);
                xOffset = method(c, "getXOffset");
                yOffset = method(c, "getYOffset");
            }
            setDirs = null;
            for (Method m : c.getMethods()) {
                if (m.getName().equals("setEncoderDirections") && m.getParameterTypes().length == 2
                        && m.getParameterTypes()[0].isEnum()) {
                    setDirs = m;
                }
            }
            if (update == null || posX == null || posY == null || heading == null) {
                return "This Pinpoint driver has no update(), getPosX, getPosY, or getHeading that Kinetic knows.";
            }
            dev = d;
            fresh = false;
            return null;
        }

        /** The team's pod directions from {@code params.localizer.directions {x, y}}, put back after DIRECTIONS. */
        void teamDirections(Map<String, Object> dirs) {
            teamX = direction(str(dirs, "x"));
            teamY = direction(str(dirs, "y"));
        }

        /** One I2C read (update), then the cached values. */
        boolean read() throws Exception {
            fresh = false;
            update.invoke(dev);
            if (units) {
                pose[0] = num(posX.invoke(dev, DistanceUnit.INCH));
                pose[1] = num(posY.invoke(dev, DistanceUnit.INCH));
                pose[2] = num(heading.invoke(dev, headingUnnormalized ? UnnormalizedAngleUnit.RADIANS : AngleUnit.RADIANS));
                vel[0] = velX == null ? Double.NaN : num(velX.invoke(dev, DistanceUnit.INCH));
                vel[1] = velY == null ? Double.NaN : num(velY.invoke(dev, DistanceUnit.INCH));
                vel[2] = headingVel == null ? Double.NaN : num(headingVel.invoke(dev, UnnormalizedAngleUnit.RADIANS));
            } else {
                pose[0] = num(posX.invoke(dev)) / MM_PER_IN;
                pose[1] = num(posY.invoke(dev)) / MM_PER_IN;
                pose[2] = num(heading.invoke(dev));
                vel[0] = velX == null ? Double.NaN : num(velX.invoke(dev)) / MM_PER_IN;
                vel[1] = velY == null ? Double.NaN : num(velY.invoke(dev)) / MM_PER_IN;
                vel[2] = headingVel == null ? Double.NaN : num(headingVel.invoke(dev));
            }
            encX = encX0 == null ? Double.NaN : num(encX0.invoke(dev));
            encY = encY0 == null ? Double.NaN : num(encY0.invoke(dev));
            fresh = finite(pose[0]) && finite(pose[1]) && finite(pose[2]);
            return fresh;
        }

        double offset(Method m) throws Exception {
            if (m == null) return Double.NaN;
            return units ? num(m.invoke(dev, DistanceUnit.MM)) : num(m.invoke(dev));
        }

        void offsets(double x, double y) throws Exception {
            if (units) setOffsets.invoke(dev, x, y, DistanceUnit.MM);
            else setOffsets.invoke(dev, x, y);
        }

        void configureForTest(boolean zeroOffsets, boolean forwardDirections) throws Exception {
            if (dev == null) return;
            if (zeroOffsets && setOffsets != null) {
                if (!offsetsChanged) {
                    savedX = offset(xOffset);
                    savedY = offset(yOffset);
                }
                offsets(0, 0);
                offsetsChanged = true;
            }
            if (forwardDirections && setDirs != null) {
                Object fwd = enumValue(setDirs.getParameterTypes()[0], "FORWARD");
                setDirs.invoke(dev, fwd, fwd);
                dirsChanged = true;
            }
        }

        /** Puts the offsets and directions back; a note when something could not be put back or read back. */
        String restore() throws Exception {
            String note = null;
            if (dev == null) return null;
            if (offsetsChanged) {
                offsetsChanged = false;
                if (finite(savedX) && finite(savedY)) {
                    offsets(savedX, savedY);
                    double rx = offset(xOffset), ry = offset(yOffset);
                    if (finite(rx) && finite(ry) && (Math.abs(rx - savedX) > 0.05 || Math.abs(ry - savedY) > 0.05)) {
                        note = "the Pinpoint offsets read back as " + fmt(rx) + ", " + fmt(ry) + " mm instead of "
                                + fmt(savedX) + ", " + fmt(savedY) + " mm";
                    }
                } else {
                    note = "this Pinpoint driver cannot read its offsets, so they stay at zero";
                }
            }
            if (dirsChanged) {
                dirsChanged = false;
                if (teamX != null && teamY != null && setDirs != null) {
                    Class<?> e = setDirs.getParameterTypes()[0];
                    setDirs.invoke(dev, enumValue(e, teamX), enumValue(e, teamY));
                } else {
                    // the driver cannot report its directions: say so instead of guessing
                    String d = "the Pinpoint encoder directions were left FORWARD (the driver cannot report the team's)";
                    note = note == null ? d : note + "; " + d;
                }
            }
            if (note != null) note += ". INIT your OpMode again (or rebuild the drive) before relying on the Pinpoint.";
            return note;
        }
    }

    // ------------------------------------------------------------------------------------------------ OTOS

    /** The SparkFun OTOS, by reflection: pose and velocity in its configured units, converted. */
    private final class Otos {
        Object dev;
        Method posVelAcc, getLinearUnit, getAngularUnit, getOffset, setOffset, getLin, setLin, getAng, setAng;
        Object p, v, a, zero;
        Field fx, fy, fh;
        final double[] pose = new double[3], vel = new double[3];
        boolean fresh;
        boolean changed;
        Object savedOffset;
        double savedLin = Double.NaN, savedAng = Double.NaN;

        String bind(HardwareDevice d) {
            try {
                Class<?> c = d.getClass();
                Method pva = null;
                for (Method m : c.getMethods()) {
                    if (m.getName().equals("getPosVelAcc") && m.getParameterTypes().length == 3) pva = m;
                }
                if (pva == null) return "This OTOS driver has no getPosVelAcc that Kinetic knows.";
                Class<?> pc = pva.getParameterTypes()[0];
                Constructor<?> k0 = pc.getConstructor();
                Constructor<?> k3 = pc.getConstructor(double.class, double.class, double.class);
                p = k0.newInstance();
                v = k0.newInstance();
                a = k0.newInstance();
                zero = k3.newInstance(0.0, 0.0, 0.0);
                fx = pc.getField("x");
                fy = pc.getField("y");
                fh = pc.getField("h");
                posVelAcc = pva;
                getLinearUnit = method(c, "getLinearUnit");
                getAngularUnit = method(c, "getAngularUnit");
                getOffset = method(c, "getOffset");
                setOffset = method(c, "setOffset", pc);
                getLin = method(c, "getLinearScalar");
                setLin = method(c, "setLinearScalar", double.class);
                getAng = method(c, "getAngularScalar");
                setAng = method(c, "setAngularScalar", double.class);
                dev = d;
                fresh = false;
                return null;
            } catch (Throwable e) {
                return "Kinetic cannot read this OTOS driver: " + e;
            }
        }

        boolean read() throws Exception {
            fresh = false;
            posVelAcc.invoke(dev, p, v, a); // one I2C burst
            Object lu = getLinearUnit == null ? null : getLinearUnit.invoke(dev);
            Object au = getAngularUnit == null ? null : getAngularUnit.invoke(dev);
            DistanceUnit d = lu instanceof DistanceUnit ? (DistanceUnit) lu : DistanceUnit.INCH;
            AngleUnit r = au instanceof AngleUnit ? (AngleUnit) au : AngleUnit.DEGREES;
            pose[0] = d.toInches(fx.getDouble(p));
            pose[1] = d.toInches(fy.getDouble(p));
            pose[2] = r.toRadians(fh.getDouble(p));
            vel[0] = d.toInches(fx.getDouble(v));
            vel[1] = d.toInches(fy.getDouble(v));
            vel[2] = r.toRadians(fh.getDouble(v));
            fresh = finite(pose[0]) && finite(pose[1]) && finite(pose[2]);
            return fresh;
        }

        /** Offsets to zero and both scalars to 1.0 for a measurement. */
        void configureForTest() throws Exception {
            if (dev == null) return;
            if (!changed) {
                savedOffset = getOffset == null ? null : getOffset.invoke(dev);
                savedLin = getLin == null ? Double.NaN : num(getLin.invoke(dev));
                savedAng = getAng == null ? Double.NaN : num(getAng.invoke(dev));
            }
            if (setOffset != null) setOffset.invoke(dev, zero);
            if (setLin != null) setLin.invoke(dev, 1.0);
            if (setAng != null) setAng.invoke(dev, 1.0);
            changed = true;
        }

        String restore() throws Exception {
            if (dev == null || !changed) return null;
            changed = false;
            if (savedOffset != null && setOffset != null) setOffset.invoke(dev, savedOffset);
            if (finite(savedLin) && setLin != null) setLin.invoke(dev, savedLin);
            if (finite(savedAng) && setAng != null) setAng.invoke(dev, savedAng);
            double lin = getLin == null ? Double.NaN : num(getLin.invoke(dev));
            double ang = getAng == null ? Double.NaN : num(getAng.invoke(dev));
            if ((finite(savedLin) && finite(lin) && Math.abs(lin - savedLin) > 0.002)
                    || (finite(savedAng) && finite(ang) && Math.abs(ang - savedAng) > 0.002)) {
                return "the OTOS scalars read back as " + fmt(lin) + " and " + fmt(ang) + " instead of " + fmt(savedLin)
                        + " and " + fmt(savedAng) + ". INIT your OpMode again before relying on the OTOS.";
            }
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ OctoQuad

    /** The OctoQuad (Phase 3), by reflection: its localizer block when running, and encoder channels as pods. */
    private final class OctoQuad {
        Object dev;
        Method encoders, localizer;
        Field positions, velocities, status, crc, hdg, px, py, vx, vy, vh;
        final double[] pose = new double[3], vel = new double[3];
        final double[] podPos = new double[8], podVel = new double[8];
        boolean fresh, poseOk;

        String bind(HardwareDevice d) {
            try {
                Class<?> c = d.getClass();
                encoders = method(c, "readAllEncoderData");
                localizer = method(c, "readLocalizerData");
                if (encoders != null) {
                    Class<?> e = encoders.getReturnType();
                    positions = e.getField("positions");
                    velocities = e.getField("velocities");
                }
                if (localizer != null) {
                    Class<?> l = localizer.getReturnType();
                    status = l.getField("localizerStatus");
                    crc = l.getField("crcOk");
                    hdg = l.getField("heading_rad");
                    px = l.getField("posX_mm");
                    py = l.getField("posY_mm");
                    vx = l.getField("velX_mmS");
                    vy = l.getField("velY_mmS");
                    vh = l.getField("velHeading_radS");
                }
                if (encoders == null && localizer == null) {
                    return "This OctoQuad driver has no read method that Kinetic knows.";
                }
                dev = d;
                return null;
            } catch (Throwable e) {
                return "Kinetic cannot read this OctoQuad driver: " + e;
            }
        }

        /** The localizer block when the device runs one (one read), else the encoder block for the pods. */
        boolean read(int[] channels) throws Exception {
            fresh = false;
            poseOk = false;
            if (localizer != null) {
                Object b = localizer.invoke(dev);
                Object st = status.get(b);
                if (Boolean.TRUE.equals(crc.get(b)) && st != null && "RUNNING".equals(String.valueOf(st))) {
                    pose[0] = num(px.get(b)) / MM_PER_IN;
                    pose[1] = num(py.get(b)) / MM_PER_IN;
                    pose[2] = num(hdg.get(b));
                    vel[0] = num(vx.get(b)) / MM_PER_IN;
                    vel[1] = num(vy.get(b)) / MM_PER_IN;
                    vel[2] = num(vh.get(b));
                    poseOk = true;
                }
            }
            if (encoders != null && channels.length > 0) {
                Object b = encoders.invoke(dev);
                int[] pos = (int[]) positions.get(b);
                short[] v = (short[]) velocities.get(b);
                for (int i = 0; i < channels.length && i < podPos.length; i++) {
                    int ch = channels[i];
                    podPos[i] = pos != null && ch >= 0 && ch < pos.length ? pos[ch] : Double.NaN;
                    podVel[i] = v != null && ch >= 0 && ch < v.length ? v[ch] : Double.NaN;
                }
            }
            fresh = true;
            return true;
        }
    }

    // ------------------------------------------------------------------------------------------------ team factory

    /**
     * A pose from the team's own localizer, built with {@link FollowerBridge#create}. The pose tracker is Pedro's
     * {@code getPoseTracker()} or {@code getPoseUpdater()}, a Road Runner drive's {@code localizer}, or the built object
     * itself unless it is a follower (a follower's {@code update()} would drive the motors). Inches and radians.
     */
    private final class TeamPose {
        String factory;
        Object root, tracker;
        Method update, getPose;
        Field poseField;
        final double[] pose = new double[3];

        String bind(String f, HardwareMap map) {
            if (f == null || f.trim().isEmpty()) return "A teamFactory localizer needs localizer.factory (pkg.Class#method).";
            if (f.equals(factory) && root != null) return null;
            String[] err = new String[1];
            Object made = FollowerBridge.create(f, map, err);
            if (made == null) return err[0];
            Object t = call0(made, "getPoseTracker");
            if (t == null) t = call0(made, "getPoseUpdater");
            if (t == null) t = call0(made, "getLocalizer");
            if (t == null) t = field(made, "localizer");
            if (t == null) {
                if (method(made.getClass(), "followPath", (Class<?>[]) null) != null) {
                    return made.getClass().getSimpleName() + " is a follower with no pose tracker Kinetic can read: name"
                            + " the localizer's own factory instead.";
                }
                t = made;
            }
            Method u = method(t.getClass(), "update");
            Method g = method(t.getClass(), "getPose");
            if (g == null) g = method(t.getClass(), "getPoseEstimate");
            if (g == null) g = method(t.getClass(), "getPosition");
            Field pf = null;
            if (g == null) {
                // an older Road Runner drive: updatePoseEstimate() integrates the localizer into its pose field
                try {
                    pf = made.getClass().getField("pose");
                    t = made;
                    u = method(made.getClass(), "updatePoseEstimate");
                } catch (Throwable ignored) {
                    // none
                }
            }
            if (g == null && pf == null) {
                return t.getClass().getSimpleName() + " has no getPose(), getPoseEstimate(), or pose that Kinetic can read.";
            }
            factory = f;
            root = made;
            tracker = t;
            update = u;
            getPose = g;
            poseField = pf;
            return null;
        }

        boolean read() throws Exception {
            if (tracker == null) return false;
            if (update != null) update.invoke(tracker);
            Object p = getPose != null ? getPose.invoke(tracker) : poseField.get(root);
            if (p == null) return false;
            Object pos = field(p, "position");
            double x = number(pos != null ? pos : p, "getX", "x");
            double y = number(pos != null ? pos : p, "getY", "y");
            double h = heading(p);
            pose[0] = x;
            pose[1] = y;
            pose[2] = h;
            return finite(x) && finite(y) && finite(h);
        }

        private double heading(Object p) throws Exception {
            double h = number(p, "getHeading", "heading");
            if (finite(h)) return h;
            Object rot = field(p, "heading");
            if (rot == null) rot = call0(p, "getHeading");
            if (rot != null) {
                Object d = call0(rot, "toDouble");
                if (d == null) d = call0(rot, "log");
                if (d instanceof Number) return ((Number) d).doubleValue();
            }
            return number(p, "getH", "h");
        }
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private DcMotorEx motor(String name) {
        try {
            return hm.tryGet(DcMotorEx.class, name);
        } catch (Throwable e) {
            return null;
        }
    }

    private HardwareDevice device(String name) {
        try {
            return hm.tryGet(HardwareDevice.class, name);
        } catch (Throwable e) {
            return null;
        }
    }

    static Method method(Class<?> c, String name, Class<?>... types) {
        try {
            if (types == null) {
                for (Method m : c.getMethods()) if (m.getName().equals(name)) return m;
                return null;
            }
            return c.getMethod(name, types);
        } catch (Throwable e) {
            return null;
        }
    }

    private static Object call0(Object o, String name) {
        Method m = method(o.getClass(), name);
        if (m == null) return null;
        try {
            return m.invoke(o);
        } catch (Throwable e) {
            return null;
        }
    }

    private static Object field(Object o, String name) {
        try {
            return o.getClass().getField(name).get(o);
        } catch (Throwable e) {
            return null;
        }
    }

    /** A number from a no-argument getter, else a public field; NaN when neither is a number. */
    private static double number(Object o, String getter, String fieldName) {
        Object v = call0(o, getter);
        if (!(v instanceof Number)) v = field(o, fieldName);
        return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
    }

    private static Object enumValue(Class<?> e, String name) {
        for (Object c : e.getEnumConstants()) {
            if (((Enum<?>) c).name().equals(name)) return c;
        }
        throw new IllegalArgumentException(e.getSimpleName() + " has no " + name);
    }

    private static double num(Object o) {
        return o instanceof Number ? ((Number) o).doubleValue() : Double.NaN;
    }

    private static double positive(Object o) {
        double d = num(o);
        return finite(d) && d > 0 ? d : Double.NaN;
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }

    private static boolean copy(double[] src, double[] out) {
        System.arraycopy(src, 0, out, 0, 3);
        return true;
    }

    private static void put(double[] out, int i, double v) {
        if (out != null && i < out.length) out[i] = v;
    }

    private static double wrap(double a) {
        double r = a % (2 * Math.PI);
        if (r > Math.PI) r -= 2 * Math.PI;
        if (r <= -Math.PI) r += 2 * Math.PI;
        return r;
    }

    private static String fmt(double v) {
        return String.format(Locale.US, "%.3f", v);
    }

    private static int indexOf(String[] a, String s) {
        for (int i = 0; i < a.length; i++) if (a[i].equals(s)) return i;
        return -1;
    }

    private static String upper(String s, String def) {
        return s == null || s.trim().isEmpty() ? def : s.trim().toUpperCase(Locale.US);
    }

    /** "FORWARD" or "REVERSED" (the Pinpoint's names) from a direction string ("REVERSE" accepted); null otherwise. */
    private static String direction(String s) {
        String d = upper(s, "");
        if (d.equals("FORWARD")) return d;
        return d.equals("REVERSE") || d.equals("REVERSED") ? "REVERSED" : null;
    }

    /** True when {@code dirs} marks the pod named by any of {@code jobs} as reversed. */
    private static boolean reversed(Map<String, Object> dirs, String[] jobs) {
        for (String j : jobs) {
            Object v = dirs.get(j);
            if (v instanceof String) return "REVERSED".equals(direction((String) v));
        }
        return false;
    }

    private static String firstName(Map<String, Object> names, String[] jobs) {
        for (String j : jobs) {
            Object v = names.get(j);
            if (v instanceof String && !((String) v).trim().isEmpty()) return ((String) v).trim();
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object o) {
        return o instanceof Map ? (Map<String, Object>) o : Collections.<String, Object>emptyMap();
    }

    private static Map<String, Object> obj(Map<String, Object> m, String k) {
        return map(m == null ? null : m.get(k));
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object o) {
        return o instanceof List ? (List<Object>) o : Collections.emptyList();
    }

    private static String str(Map<String, Object> m, String k) {
        Object o = m == null ? null : m.get(k);
        return o instanceof String ? (String) o : null;
    }
}
