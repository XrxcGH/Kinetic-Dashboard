package com.kinetic.desktop.drive;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * The goBILDA Pinpoint odometry computer's firmware, register for register, under FIRST's real
 * {@code GoBildaPinpointDriver} (SDK 12.0; registers, bulk read, CRC8, and control bits as that driver uses them). It
 * reports firmware version 3, so the flexible bulk read ({@code setBulkReadScope}) and CRC error detection work.
 *
 * <p><b>Physical side</b> (from the sim file): the X (forward) pod sits {@code xPodLeftIn} left of the robot center, the
 * Y (strafe) pod {@code yPodForwardIn} ahead of it, and both count {@code ticksPerMm} per millimeter, each times
 * {@code 1 + scale error}. The pods count in the direction the code sets with {@code setEncoderDirections} (the sim
 * file holds no pod directions for a Pinpoint, so the code's directions are taken as the robot's). The IMU turns with the
 * chassis plus its drift.
 *
 * <p><b>Firmware side</b> (what the code writes): pod offsets, resolution, directions, yaw scalar, and the pose. Until
 * the code writes them, the offsets and resolution are the physical ones (a configured device), the yaw scalar is 1,
 * and the pose is (0, 0, 0) where the robot was when the simulation began. Each substep the firmware turns the pod
 * counts and the IMU heading into a pose with the configured values, as the device does, so a wrong offset or
 * resolution in the code shows as it would on a robot. Positions are millimeters and radians; velocities are
 * field-frame mm/s and rad/s, as the driver documents.
 */
public final class PinpointModel extends SimI2cRegisters implements ChassisMotion {
    // registers (GoBildaPinpointDriver.Register)
    static final int DEVICE_ID = 1, DEVICE_VERSION = 2, DEVICE_STATUS = 3, DEVICE_CONTROL = 4, LOOP_TIME = 5,
            X_ENCODER_VALUE = 6, Y_ENCODER_VALUE = 7, X_POSITION = 8, Y_POSITION = 9, H_ORIENTATION = 10,
            X_VELOCITY = 11, Y_VELOCITY = 12, H_VELOCITY = 13, MM_PER_TICK = 14, X_POD_OFFSET = 15, Y_POD_OFFSET = 16,
            YAW_SCALAR = 17, BULK_READ = 18, QUATERNION_W = 19, QUATERNION_X = 20, QUATERNION_Y = 21,
            QUATERNION_Z = 22, PITCH = 23, ROLL = 24, SET_BULK_READ = 25;
    /** The driver's default bulk read (and the fixed layout of firmware 1 and 2). */
    static final int[] DEFAULT_BULK = {DEVICE_STATUS, LOOP_TIME, X_ENCODER_VALUE, Y_ENCODER_VALUE, X_POSITION,
            Y_POSITION, H_ORIENTATION, X_VELOCITY, Y_VELOCITY, H_VELOCITY};
    /** DeviceStatus.READY, DeviceControl bits. */
    static final int READY = 1, RECALIBRATE_IMU = 1, RESET_POS_AND_IMU = 1 << 1, Y_REVERSED = 1 << 2,
            Y_FORWARD = 1 << 3, X_REVERSED = 1 << 4, X_FORWARD = 1 << 5;
    /** What the chip reports as its id and firmware version. */
    public static final int ID = 1, FIRMWARE_VERSION = 3;
    static final double MM_PER_IN = 25.4;

    // physical
    private double xPodLeftMm, yPodForwardMm, ticksPerMm, xScale = 1, yScale = 1, driftRadPerSec;
    // firmware configuration (written by the code)
    private float cfgXOffsetMm, cfgYOffsetMm, cfgTicksPerMm, cfgYawScalar = 1f;
    private boolean xReversed, yReversed;
    private int[] bulkScope = DEFAULT_BULK.clone();
    private int status = READY, control;
    // physical pod travel (mm) and raw counts
    private double xTravelMm, yTravelMm;
    private long xRaw, yRaw, xCounted, yCounted;
    // firmware state
    private double posX, posY, heading, velX, velY, velH; // mm, mm, rad (unnormalized); mm/s, rad/s (field frame)
    private int loopTimeUs = 1000;
    private long updates;

    /**
     * A Pinpoint with its pods at {@code xPodLeftIn} (the X pod's offset, left positive) and {@code yPodForwardIn} (the
     * Y pod's offset, forward positive) and {@code ticksPerMm} counts per millimeter, with the errors in {@code errors}.
     */
    public PinpointModel(double xPodLeftIn, double yPodForwardIn, double ticksPerMm, DriveErrors errors) {
        setPhysical(xPodLeftIn, yPodForwardIn, ticksPerMm, errors);
    }

    /** A Pinpoint with goBILDA 4-bar pods at the center and no errors, until {@link #setPhysical} says otherwise. */
    public PinpointModel() {
        this(0, 0, GOBILDA_4_BAR_TICKS_PER_MM, DriveErrors.NONE);
    }

    /** goBILDA's 4-bar pod resolution (counts per mm), as FIRST's driver names it. */
    public static final double GOBILDA_4_BAR_TICKS_PER_MM = 19.89436789;

    /**
     * The robot's real pods and errors (the sim file's values): also what the firmware is configured with until the
     * code writes its own values. Called by {@link SimDrivetrain} when it binds the chip, before the OpMode runs.
     */
    public synchronized void setPhysical(double xPodLeftIn, double yPodForwardIn, double ticksPerMm, DriveErrors errors) {
        if (!(ticksPerMm > 0)) throw new IllegalArgumentException("Pinpoint pods need counts per millimeter above zero, got " + ticksPerMm);
        DriveErrors e = errors == null ? DriveErrors.NONE : errors;
        this.xPodLeftMm = xPodLeftIn * MM_PER_IN;
        this.yPodForwardMm = yPodForwardIn * MM_PER_IN;
        this.ticksPerMm = ticksPerMm;
        this.xScale = 1 + e.pinpointPodScale(0);
        this.yScale = 1 + e.pinpointPodScale(1);
        this.driftRadPerSec = e.pinpointDrift;
        this.cfgXOffsetMm = (float) xPodLeftMm;
        this.cfgYOffsetMm = (float) yPodForwardMm;
        this.cfgTicksPerMm = (float) ticksPerMm;
        this.xTravelMm = this.yTravelMm = 0;
        this.xCounted = this.yCounted = 0;
    }

    /** The drift this chip's gyro has (rad/s). */
    public synchronized double driftRadPerSec() {
        return driftRadPerSec;
    }

    @Override
    public String chipName() {
        return "goBILDA Pinpoint";
    }

    // ------------------------------------------------------------------------------------------------ physics

    @Override
    public synchronized void sense(double timeS, double dtS, double dxIn, double dyIn, double dThetaRad) {
        if (!(dtS > 0)) return;
        // the pods' true travel at their physical spots, in counts (the pod direction follows the code's setting)
        xTravelMm += (dxIn * MM_PER_IN - dThetaRad * xPodLeftMm) * xScale;
        yTravelMm += (dyIn * MM_PER_IN + dThetaRad * yPodForwardMm) * yScale;
        long xCounts = Math.round(xTravelMm * ticksPerMm), yCounts = Math.round(yTravelMm * ticksPerMm);
        long dxCounts = xCounts - xCounted, dyCounts = yCounts - yCounted;
        xCounted = xCounts;
        yCounted = yCounts;
        xRaw += xReversed ? -dxCounts : dxCounts;
        yRaw += yReversed ? -dyCounts : dyCounts;
        // firmware: counts to millimeters with the configured resolution, heading from its IMU
        double res = cfgTicksPerMm > 0 ? cfgTicksPerMm : ticksPerMm;
        double df = dxCounts / res, ds = dyCounts / res;
        double dth = (dThetaRad + driftRadPerSec * dtS) * cfgYawScalar;
        double dxr = df + cfgXOffsetMm * dth, dyr = ds - cfgYOffsetMm * dth;
        double hm = heading + dth / 2, c = Math.cos(hm), s = Math.sin(hm);
        double wx = dxr * c - dyr * s, wy = dxr * s + dyr * c;
        posX += wx;
        posY += wy;
        heading += dth;
        velX = wx / dtS;
        velY = wy / dtS;
        velH = dth / dtS;
        loopTimeUs = (int) Math.max(1, Math.round(dtS * 1e6));
        updates++;
    }

    // ------------------------------------------------------------------------------------------------ for the sim and tests

    /** The firmware's pose now: x and y in inches, heading in radians (unnormalized). */
    public synchronized double[] pose() {
        return new double[]{posX / MM_PER_IN, posY / MM_PER_IN, heading};
    }

    /** Puts the firmware's pose here (inches, radians), as {@code setPosition} would. */
    public synchronized void setPose(double xIn, double yIn, double headingRad) {
        posX = xIn * MM_PER_IN;
        posY = yIn * MM_PER_IN;
        heading = headingRad;
    }

    /** False makes the chip report a fault: both pods not detected. */
    public synchronized void setPodsDetected(boolean detected) {
        status = detected ? READY : READY | (1 << 2) | (1 << 3);
    }

    public synchronized long updates() {
        return updates;
    }

    // ------------------------------------------------------------------------------------------------ registers

    @Override
    public synchronized byte[] read(int register, int count) {
        byte[] out = new byte[Math.max(0, count)];
        if (register == BULK_READ) {
            int n = bulkScope.length * 4;
            for (int i = 0; i < bulkScope.length && i * 4 + 4 <= out.length; i++) {
                System.arraycopy(value(bulkScope[i]), 0, out, i * 4, 4);
            }
            if (out.length > n) out[n] = crc8(out, n);
            return out;
        }
        byte[] v = value(register);
        System.arraycopy(v, 0, out, 0, Math.min(4, out.length));
        if (out.length > 4) out[4] = crc8(v, 4);
        return out;
    }

    private byte[] value(int register) {
        switch (register) {
            case DEVICE_ID: return int32(ID);
            case DEVICE_VERSION: return int32(FIRMWARE_VERSION);
            case DEVICE_STATUS: return int32(status);
            case DEVICE_CONTROL: return int32(control);
            case LOOP_TIME: return int32(loopTimeUs);
            case X_ENCODER_VALUE: return int32((int) xRaw);
            case Y_ENCODER_VALUE: return int32((int) yRaw);
            case X_POSITION: return float32((float) posX);
            case Y_POSITION: return float32((float) posY);
            case H_ORIENTATION: return float32((float) heading);
            case X_VELOCITY: return float32((float) velX);
            case Y_VELOCITY: return float32((float) velY);
            case H_VELOCITY: return float32((float) velH);
            case MM_PER_TICK: return float32(cfgTicksPerMm);
            case X_POD_OFFSET: return float32(cfgXOffsetMm);
            case Y_POD_OFFSET: return float32(cfgYOffsetMm);
            case YAW_SCALAR: return float32(cfgYawScalar);
            case QUATERNION_W: return float32((float) Math.cos(heading / 2));
            case QUATERNION_Z: return float32((float) Math.sin(heading / 2));
            case QUATERNION_X: case QUATERNION_Y: case PITCH: case ROLL:
                return float32(0f);
            default:
                return new byte[4];
        }
    }

    @Override
    public synchronized void write(int register, byte[] data) {
        switch (register) {
            case DEVICE_CONTROL: {
                int bits = int32(data, 0);
                control = bits;
                if ((bits & RESET_POS_AND_IMU) != 0) {
                    posX = posY = heading = 0;
                    velX = velY = velH = 0;
                }
                if ((bits & X_REVERSED) != 0) xReversed = true;
                if ((bits & X_FORWARD) != 0) xReversed = false;
                if ((bits & Y_REVERSED) != 0) yReversed = true;
                if ((bits & Y_FORWARD) != 0) yReversed = false;
                break; // RECALIBRATE_IMU: the simulated gyro needs no calibration
            }
            case X_POSITION: posX = float32(data, 0); break;
            case Y_POSITION: posY = float32(data, 0); break;
            case H_ORIENTATION: heading = float32(data, 0); break;
            case MM_PER_TICK: cfgTicksPerMm = float32(data, 0); break;
            case X_POD_OFFSET: cfgXOffsetMm = float32(data, 0); break;
            case Y_POD_OFFSET: cfgYOffsetMm = float32(data, 0); break;
            case YAW_SCALAR: cfgYawScalar = float32(data, 0); break;
            case SET_BULK_READ: {
                List<Integer> regs = new ArrayList<Integer>();
                for (byte b : data) regs.add(b & 0xFF);
                int[] scope = new int[regs.size()];
                for (int i = 0; i < scope.length; i++) scope[i] = regs.get(i);
                bulkScope = scope;
                break;
            }
            default:
                break; // read-only registers ignore writes, as the chip does
        }
    }

    /** The bulk read registers the firmware sends now. */
    synchronized int[] bulkScope() {
        return Arrays.copyOf(bulkScope, bulkScope.length);
    }

    /** CRC-8 as the driver checks it: polynomial 0x31, initial value 0x90, no final XOR. */
    static byte crc8(byte[] data, int length) {
        byte crc = (byte) 0x90;
        for (int i = 0; i < length && i < data.length; i++) {
            crc ^= data[i];
            for (int b = 0; b < 8; b++) {
                if ((crc & 0x80) != 0) crc = (byte) ((crc << 1) ^ 0x31);
                else crc <<= 1;
            }
        }
        return crc;
    }
}
