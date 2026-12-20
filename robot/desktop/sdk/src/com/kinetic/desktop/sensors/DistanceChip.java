package com.kinetic.desktop.sensors;

import com.qualcomm.hardware.stmicroelectronics.VL53L0X;

/**
 * The REV 2m Distance Sensor's chip (ST's VL53L0X time-of-flight sensor) under FIRST's real {@code Rev2mDistanceSensor}
 * driver: the identity registers the driver checks, a range that is always ready, and the range in millimeters from what
 * the sensor sees. Every other register keeps what the driver writes, so its setup runs as on the chip.
 *
 * <p>Range: the nearest surface in the sensor's 25° cone ({@link #CONE_DEG}), up to {@link #MAX_RANGE_MM}. With nothing
 * in range the chip reports {@link #OUT_OF_RANGE_MM}, as the real sensor's 8190 mm "no target" reading (UNVERIFIED on
 * every firmware). Timing is not modeled: each read is a fresh measurement (the chip measures about every 33 ms).
 */
public final class DistanceChip extends RegisterChip {
    /** The sensor's field of view (degrees, full width), from ST's datasheet. */
    public static final double CONE_DEG = 25;
    /** The farthest the REV 2m sensor reports a target (mm). */
    public static final int MAX_RANGE_MM = 2000;
    /** What the chip reports with no target in range (mm). */
    public static final int OUT_OF_RANGE_MM = 8190;

    private static final int MODEL_ID = VL53L0X.Register.IDENTIFICATION_MODEL_ID.bVal & 0xFF; // 0xC0
    private static final int INTERRUPT_STATUS = VL53L0X.Register.RESULT_INTERRUPT_STATUS.bVal & 0xFF;
    private static final int RANGE = (VL53L0X.Register.RESULT_RANGE_STATUS.bVal & 0xFF) + 10;

    private final SensorView.Source view;
    private int rangeMm = OUT_OF_RANGE_MM;

    public DistanceChip(SensorView.Source view) {
        if (view == null) throw new IllegalArgumentException("a distance sensor needs a view");
        this.view = view;
    }

    @Override
    public String chipName() {
        return "VL53L0X";
    }

    /** What the sensor would report now (mm). */
    public synchronized int rangeMm() {
        refresh();
        return rangeMm;
    }

    @Override
    protected void refresh() {
        SensorView v = view.look();
        double mm = v.distanceIn * 25.4;
        rangeMm = v.sees() && mm <= MAX_RANGE_MM ? (int) Math.round(mm) : OUT_OF_RANGE_MM;
    }

    @Override
    protected byte readByte(int register) {
        int r = register & 0xFF;
        if (r == MODEL_ID) return (byte) 0xEE;
        if (r == MODEL_ID + 1) return (byte) 0xAA;
        if (r == MODEL_ID + 2) return (byte) 0x10;
        if (r == INTERRUPT_STATUS) return 0x07; // a range is always ready
        if (r == RANGE) return (byte) ((rangeMm >> 8) & 0xFF); // big-endian, as FIRST's readShort reads it
        if (r == RANGE + 1) return (byte) (rangeMm & 0xFF);
        return super.readByte(r);
    }
}
