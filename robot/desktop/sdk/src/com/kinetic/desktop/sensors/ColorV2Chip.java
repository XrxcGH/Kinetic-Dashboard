package com.kinetic.desktop.sensors;

import com.qualcomm.hardware.ams.AMSColorSensor;

/**
 * The REV Color Sensor V2's chip (AMS's TMD37821, configured as "REV Color/Range Sensor") under FIRST's real
 * {@code LynxI2cColorRangeSensor} driver: the device ID the driver checks, data that is always valid, the light channels
 * from {@link ColorLight} at the full scale the driver normalizes by (1024 counts per integration cycle, at most 65535),
 * and the proximity channel from FIRST's own distance curve inverted ({@code cmFromOptical}). As on the real sensor, with
 * nothing in view the proximity count is below the curve's range and FIRST's {@code getDistance} reads NaN.
 *
 * <p>The driver sets the chip's command bit on every register address; the chip answers the low five bits.
 */
public final class ColorV2Chip extends RegisterChip {
    /** FIRST's distance curve: cm = sqrt(B / (raw - A)) - C. */
    static final double A = 186.347, B = 30403.5, C = 0.576649;

    private static final int ADDRESS_MASK = 0x1F;
    private static final int ATIME = reg(AMSColorSensor.Register.ATIME);
    private static final int DEVICE_ID = reg(AMSColorSensor.Register.DEVICE_ID);
    private static final int STATUS = reg(AMSColorSensor.Register.STATUS);
    private static final int CLEAR = reg(AMSColorSensor.Register.ALPHA);
    private static final int RED = reg(AMSColorSensor.Register.RED);
    private static final int GREEN = reg(AMSColorSensor.Register.GREEN);
    private static final int BLUE = reg(AMSColorSensor.Register.BLUE);
    private static final int PDATA = reg(AMSColorSensor.Register.PDATA);
    private static final byte ID = (byte) AMSColorSensor.Parameters.createForTMD37821().deviceId;
    private static final byte VALID = (byte) (AMSColorSensor.Status.AVALID.bVal | AMSColorSensor.Status.PVALID.bVal);

    private final SensorView.Source view;
    private final byte[] data = new byte[32];

    public ColorV2Chip(SensorView.Source view) {
        if (view == null) throw new IllegalArgumentException("a color sensor needs a view");
        this.view = view;
    }

    private static int reg(AMSColorSensor.Register r) {
        return r.bVal & ADDRESS_MASK;
    }

    @Override
    public String chipName() {
        return "TMD37821";
    }

    /** The proximity count FIRST's curve turns back into {@code distanceIn} (0, below the curve, for nothing in view). */
    static int proximityFor(SensorView v) {
        if (!v.sees()) return 0;
        double cm = v.distanceIn * 2.54;
        return clip(A + B / ((cm + C) * (cm + C)), 0xFFFF);
    }

    /** The full scale FIRST normalizes by, from the integration time the driver wrote. */
    private int fullScale() {
        int cycles = 256 - stored(ATIME);
        return Math.min(0xFFFF, 1024 * cycles);
    }

    @Override
    protected void refresh() {
        SensorView v = view.look();
        double[] f = ColorLight.fractions(v);
        int full = fullScale();
        putLe16(data, CLEAR, clip(f[3] * full, 0xFFFF));
        putLe16(data, RED, clip(f[0] * full, 0xFFFF));
        putLe16(data, GREEN, clip(f[1] * full, 0xFFFF));
        putLe16(data, BLUE, clip(f[2] * full, 0xFFFF));
        putLe16(data, PDATA, proximityFor(v));
    }

    @Override
    public synchronized byte[] read(int register, int count) {
        return super.read(register & ADDRESS_MASK, count);
    }

    @Override
    public synchronized void write(int register, byte[] data) {
        super.write(register & ADDRESS_MASK, data);
    }

    @Override
    protected byte readByte(int register) {
        int r = register & ADDRESS_MASK;
        if (r == DEVICE_ID) return ID;
        if (r == STATUS) return VALID;
        if (r >= CLEAR && r <= PDATA + 1) return data[r];
        return super.readByte(r);
    }
}
