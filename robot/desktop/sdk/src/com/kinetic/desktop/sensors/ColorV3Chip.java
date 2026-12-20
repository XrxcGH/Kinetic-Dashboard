package com.kinetic.desktop.sensors;

import com.qualcomm.hardware.broadcom.BroadcomColorSensor;

/**
 * The REV Color Sensor V3's chip (Broadcom's APDS-9151) under FIRST's real {@code RevColorSensorV3} driver, so every
 * driver method, {@code getNormalizedColors()} included, runs FIRST's own code: the part ID the driver checks, data that
 * is always ready, the light channels from {@link ColorLight}, and the proximity channel from the distance to what the
 * sensor sees.
 *
 * <p>FIRST's driver scales the chip's raw blue by 1.55 and raw red by 1.07, so the chip holds those channels divided by
 * the same factors. The proximity count follows FIRST's own distance curve inverted ({@code RevColorSensorV3.inFromOptical},
 * which reads 6 in or more as its 6 in maximum), so {@code getDistance} reads back the true distance; it depends only on
 * the distance, not on the surface's color.
 */
public final class ColorV3Chip extends RegisterChip {
    /** FIRST's distance curve: inches = ((raw - C) / A) ^ BINV, at most MAX_IN. */
    static final double A = 325.961, BINV = -0.75934, C = 26.98, MAX_IN = 6.0;
    /** FIRST's channel factors in {@code BroadcomColorSensorImpl}. */
    static final double BLUE_FACTOR = 1.55, RED_FACTOR = 1.07;
    /** Full scale of a light channel as FIRST normalizes it ({@code colorSaturation}). */
    static final int FULL_SCALE = BroadcomColorSensor.Parameters.createForAPDS9151().colorSaturation;
    /** Full scale of the proximity channel (11 bits). */
    static final int PROXIMITY_FULL = BroadcomColorSensor.Parameters.createForAPDS9151().proximitySaturation;

    private static final int PART_ID = BroadcomColorSensor.Register.PART_ID.bVal & 0xFF;
    private static final int MAIN_STATUS = BroadcomColorSensor.Register.MAIN_STATUS.bVal & 0xFF;
    private static final int PS_DATA = BroadcomColorSensor.Register.PS_DATA.bVal & 0xFF;
    private static final int IR = BroadcomColorSensor.Register.LS_DATA_IR.bVal & 0xFF;
    private static final int GREEN = BroadcomColorSensor.Register.LS_DATA_GREEN.bVal & 0xFF;
    private static final int BLUE = BroadcomColorSensor.Register.LS_DATA_BLUE.bVal & 0xFF;
    private static final int RED = BroadcomColorSensor.Register.LS_DATA_RED.bVal & 0xFF;
    private static final byte DEVICE_ID = (byte) BroadcomColorSensor.Parameters.createForAPDS9151().deviceId;
    private static final byte READY = (byte) (BroadcomColorSensor.MainStatus.LS_DATA_STATUS.bVal
            | BroadcomColorSensor.MainStatus.PS_DATA_STAT.bVal);

    private final SensorView.Source view;
    private final byte[] data = new byte[256];

    public ColorV3Chip(SensorView.Source view) {
        if (view == null) throw new IllegalArgumentException("a color sensor needs a view");
        this.view = view;
    }

    @Override
    public String chipName() {
        return "APDS-9151";
    }

    /** The proximity count FIRST's curve turns back into {@code distanceIn} (0 for nothing in view). */
    static int proximityFor(SensorView v) {
        if (!v.sees()) return 0;
        double d = Math.max(v.distanceIn, 1e-3);
        return clip(C + A * Math.pow(d, 1 / BINV), PROXIMITY_FULL);
    }

    @Override
    protected void refresh() {
        SensorView v = view.look();
        double[] f = ColorLight.fractions(v);
        int green = clip(f[1] * FULL_SCALE, 0xFFFF);
        int blue = clip(f[2] * FULL_SCALE / BLUE_FACTOR, 0xFFFF);
        int red = clip(f[0] * FULL_SCALE / RED_FACTOR, 0xFFFF);
        int ir = clip(f[3] * FULL_SCALE, 0xFFFF);
        putChannel(IR, ir);
        putChannel(GREEN, green);
        putChannel(BLUE, blue);
        putChannel(RED, red);
        putLe16(data, PS_DATA, proximityFor(v));
    }

    /** A 3-byte light channel (FIRST reads its low two bytes). */
    private void putChannel(int register, int v) {
        putLe16(data, register, v);
        data[(register + 2) & 0xFF] = 0;
    }

    @Override
    protected byte readByte(int register) {
        int r = register & 0xFF;
        if (r == PART_ID) return DEVICE_ID;
        if (r == MAIN_STATUS) return READY;
        if (r == PS_DATA || r == PS_DATA + 1) return data[r];
        if (r >= IR && r < RED + 3) return data[r];
        return super.readByte(r);
    }
}
