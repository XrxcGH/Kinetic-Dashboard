package com.kinetic.desktop.drive;

/**
 * The SparkFun Optical Tracking Odometry Sensor's firmware, register for register, under FIRST's real
 * {@code SparkFunOTOS} (SDK 12.0): product id, versions, scalars, IMU calibration, reset, signal processing, self
 * test, offset, status, and the position, velocity, and acceleration registers (signed 16-bit, as the driver scales
 * them). The standard deviation registers read zero.
 *
 * <p><b>Physical side</b> (from the sim file): the sensor sits at ({@code offsetXIn}, {@code offsetYIn}) from the robot
 * center, turned {@code offsetHeadingDeg}; its optical and gyro readings are off by the scalars the sim file gives (the
 * values that correct this robot's sensor) times {@code 1 + scale error}, and its gyro drifts.
 *
 * <p><b>Firmware side</b> (what the code writes): the offset, the scalars (default 1), and the pose. Each substep the
 * firmware corrects the sensor's own motion with the configured scalars and turns it into the robot center's motion
 * with the configured offset, as the sensor does, so the pose is the robot center's when the code's values match the
 * robot. Position is in meters and radians (heading kept within ±π), velocity and acceleration in the field frame.
 */
public final class OtosModel extends SimI2cRegisters implements ChassisMotion {
    static final int REG_PRODUCT_ID = 0x00, REG_HW_VERSION = 0x01, REG_FW_VERSION = 0x02, REG_SCALAR_LINEAR = 0x04,
            REG_SCALAR_ANGULAR = 0x05, REG_IMU_CALIB = 0x06, REG_RESET = 0x07, REG_SIGNAL_PROCESS = 0x0E,
            REG_SELF_TEST = 0x0F, REG_OFF = 0x10, REG_STATUS = 0x1F, REG_POS = 0x20, REG_VEL = 0x26, REG_ACC = 0x2C,
            REGISTERS = 0x44;
    public static final int PRODUCT_ID = 0x5F;
    static final double METER_TO_INT16 = 32768.0 / 10.0, MPS_TO_INT16 = 32768.0 / 5.0,
            MPSS_TO_INT16 = 32768.0 / (16.0 * 9.80665), RAD_TO_INT16 = 32768.0 / Math.PI,
            RPS_TO_INT16 = 32768.0 / (2000.0 * Math.PI / 180.0), RPSS_TO_INT16 = 32768.0 / (Math.PI * 1000.0);
    static final double M_PER_IN = 0.0254;

    // physical
    private double mountX, mountY, mountH, linearReads = 1, angularReads = 1, driftRadPerSec;
    // firmware configuration
    private short cfgOffX, cfgOffY, cfgOffH;
    private byte cfgLinear, cfgAngular, signalProcess = 0x0F, selfTest;
    // firmware state (meters, radians)
    private double posX, posY, heading, velX, velY, velH, accX, accY, accH;

    /**
     * An OTOS mounted at ({@code offsetXIn}, {@code offsetYIn}, {@code offsetHeadingDeg}) whose readings the scalars
     * {@code linearScalar} and {@code angularScalar} correct (1 = a perfect sensor), with the errors in {@code errors}.
     */
    public OtosModel(double offsetXIn, double offsetYIn, double offsetHeadingDeg, double linearScalar,
                     double angularScalar, DriveErrors errors) {
        setPhysical(offsetXIn, offsetYIn, offsetHeadingDeg, linearScalar, angularScalar, errors);
    }

    /** A perfect OTOS at the robot center, until {@link #setPhysical} says otherwise. */
    public OtosModel() {
        this(0, 0, 0, 1, 1, DriveErrors.NONE);
    }

    /** The robot's real mounting, scalars, and errors (the sim file's values). Called by {@link SimDrivetrain} when it binds the chip. */
    public synchronized void setPhysical(double offsetXIn, double offsetYIn, double offsetHeadingDeg, double linearScalar,
                                         double angularScalar, DriveErrors errors) {
        if (!(linearScalar > 0) || !(angularScalar > 0)) {
            throw new IllegalArgumentException("OTOS scalars must be above zero, got " + linearScalar + " and " + angularScalar);
        }
        DriveErrors e = errors == null ? DriveErrors.NONE : errors;
        this.mountX = offsetXIn * M_PER_IN;
        this.mountY = offsetYIn * M_PER_IN;
        this.mountH = Math.toRadians(offsetHeadingDeg);
        this.linearReads = (1 + e.otosLinearScale) / linearScalar;
        this.angularReads = (1 + e.otosAngularScale) / angularScalar;
        this.driftRadPerSec = e.otosDrift;
    }

    @Override
    public String chipName() {
        return "SparkFun OTOS";
    }

    // ------------------------------------------------------------------------------------------------ physics

    @Override
    public synchronized void sense(double timeS, double dtS, double dxIn, double dyIn, double dThetaRad) {
        if (!(dtS > 0)) return;
        double dx = dxIn * M_PER_IN, dy = dyIn * M_PER_IN;
        // what the sensor reads: its own motion at its true mount, in its own axes, with its true scale errors
        double sx = dx - dThetaRad * mountY, sy = dy + dThetaRad * mountX;
        double ch = Math.cos(mountH), sh = Math.sin(mountH);
        double rx = (sx * ch + sy * sh) * linearReads, ry = (-sx * sh + sy * ch) * linearReads;
        double rw = dThetaRad * angularReads + driftRadPerSec * dtS;
        // firmware: correct with the configured scalars, then move from the configured mount to the robot center
        double lin = 1 + cfgLinear * 0.001, ang = 1 + cfgAngular * 0.001;
        double oh = cfgOffH / RAD_TO_INT16, ox = cfgOffX / METER_TO_INT16, oy = cfgOffY / METER_TO_INT16;
        double dth = rw * ang;
        double cc = Math.cos(oh), cs = Math.sin(oh);
        double mx = (rx * cc - ry * cs) * lin, my = (rx * cs + ry * cc) * lin;
        double dxr = mx + dth * oy, dyr = my - dth * ox;
        double hm = heading + dth / 2, c = Math.cos(hm), s = Math.sin(hm);
        double wx = dxr * c - dyr * s, wy = dxr * s + dyr * c;
        posX += wx;
        posY += wy;
        heading = wrap(heading + dth);
        double vx = wx / dtS, vy = wy / dtS, vh = dth / dtS;
        accX = (vx - velX) / dtS;
        accY = (vy - velY) / dtS;
        accH = (vh - velH) / dtS;
        velX = vx;
        velY = vy;
        velH = vh;
    }

    static double wrap(double a) {
        while (a > Math.PI) a -= 2 * Math.PI;
        while (a < -Math.PI) a += 2 * Math.PI;
        return a;
    }

    /** The firmware's pose now: x and y in inches, heading in radians (within ±π). */
    public synchronized double[] pose() {
        return new double[]{posX / M_PER_IN, posY / M_PER_IN, heading};
    }

    // ------------------------------------------------------------------------------------------------ registers

    @Override
    public synchronized byte[] read(int register, int count) {
        byte[] image = new byte[REGISTERS];
        image[REG_PRODUCT_ID] = (byte) PRODUCT_ID;
        image[REG_HW_VERSION] = 0x10;
        image[REG_FW_VERSION] = 0x11;
        image[REG_SCALAR_LINEAR] = cfgLinear;
        image[REG_SCALAR_ANGULAR] = cfgAngular;
        image[REG_IMU_CALIB] = 0; // calibration finishes at once
        image[REG_SIGNAL_PROCESS] = signalProcess;
        image[REG_SELF_TEST] = selfTest;
        putInt16(image, REG_OFF, cfgOffX);
        putInt16(image, REG_OFF + 2, cfgOffY);
        putInt16(image, REG_OFF + 4, cfgOffH);
        image[REG_STATUS] = 0;
        pose(image, REG_POS, posX, posY, heading, METER_TO_INT16, RAD_TO_INT16);
        pose(image, REG_VEL, velX, velY, velH, MPS_TO_INT16, RPS_TO_INT16);
        pose(image, REG_ACC, accX, accY, accH, MPSS_TO_INT16, RPSS_TO_INT16);
        byte[] out = new byte[Math.max(0, count)];
        for (int i = 0; i < out.length; i++) {
            int r = register + i;
            out[i] = r >= 0 && r < image.length ? image[r] : 0;
        }
        return out;
    }

    private static void pose(byte[] into, int at, double x, double y, double h, double xyScale, double hScale) {
        putInt16(into, at, toInt16(x * xyScale));
        putInt16(into, at + 2, toInt16(y * xyScale));
        putInt16(into, at + 4, toInt16(h * hScale));
    }

    /** The chip's own conversion: a cast to short (values past the range wrap, as on the chip). */
    private static short toInt16(double v) {
        return (short) (int) v;
    }

    @Override
    public synchronized void write(int register, byte[] data) {
        for (int i = 0; i < data.length; i++) writeByte(register + i, data, i);
        // multi-byte registers take effect as a whole
        if (register == REG_OFF && data.length >= 6) {
            cfgOffX = int16(data, 0);
            cfgOffY = int16(data, 2);
            cfgOffH = int16(data, 4);
        } else if (register == REG_POS && data.length >= 6) {
            posX = int16(data, 0) / METER_TO_INT16;
            posY = int16(data, 2) / METER_TO_INT16;
            heading = int16(data, 4) / RAD_TO_INT16;
        }
    }

    private void writeByte(int register, byte[] data, int i) {
        byte b = data[i];
        switch (register) {
            case REG_SCALAR_LINEAR: cfgLinear = b; break;
            case REG_SCALAR_ANGULAR: cfgAngular = b; break;
            case REG_RESET:
                if ((b & 0x01) != 0) {
                    posX = posY = heading = 0;
                    velX = velY = velH = accX = accY = accH = 0;
                }
                break;
            case REG_SIGNAL_PROCESS: signalProcess = b; break;
            case REG_SELF_TEST:
                selfTest = (b & 0x01) != 0 ? (byte) 0x04 : b; // a started self test passes at once
                break;
            default:
                break; // IMU calibration and read-only registers
        }
    }
}
