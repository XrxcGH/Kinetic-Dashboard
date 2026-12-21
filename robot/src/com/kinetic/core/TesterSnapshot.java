package com.kinetic.core;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The Device Tester's settings snapshot (MECHANISM-TOOLS-SPEC T25; item 11 S47): one device's settings as the SDK
 * reports them, published once on request as the JSON string topic {@code Tester/Snapshot/<device>} (protocol.ts
 * {@code TesterSnapshot}). Pure (no SDK types), so the robot's Device Tester and the simulator build the same JSON and
 * the library tests cover it.
 *
 * <p>The app sends {@code hwSet {name: <device>, prop: "snapshot", value: 1}} (the value is ignored). The tester reads the
 * device on its OpMode thread, fills one of these, and publishes {@link #json()} once. A setting the device or the SDK
 * does not report is left out: every setter ignores null, an unknown name, and a value that is not finite. A snapshot
 * reads only: it never commands a motor or a servo, and it is never stored.
 */
public final class TesterSnapshot {
    /** Prefix of the snapshot topics (protocol.ts TESTER_SNAPSHOT_PREFIX). */
    public static final String PREFIX = "Tester/Snapshot/";
    /** The hwSet prop that asks for a snapshot. */
    public static final String PROP = "snapshot";
    /** The run modes whose PIDF coefficients a snapshot reports, when the motor's SDK reads them. */
    public static final String[] PIDF_MODES = {"RUN_USING_ENCODER", "RUN_TO_POSITION"};

    private final String device, type;
    private final long t;
    private String mode, direction, zeroPower;
    private final Map<String, Object> pidf = new LinkedHashMap<String, Object>();
    private Integer positionTolerance;
    private double[] pwm;

    /**
     * A snapshot of {@code device} (its configuration name), of DeviceInfo {@code type} (DcMotor, Servo, CRServo), read
     * at robot time {@code t} (ms).
     */
    public TesterSnapshot(String device, String type, long t) {
        this.device = device == null ? "" : device;
        this.type = type == null ? "" : type;
        this.t = t;
    }

    /** The snapshot topic of one device: {@code topic("lift")} is "Tester/Snapshot/lift". */
    public static String topic(String device) {
        return PREFIX + device;
    }

    /** The tester's reply when it accepts a request (the snapshot follows on its OpMode thread). */
    public static String accepted(String device) {
        return "Reading the settings of " + device;
    }

    /** The tester's last line once the snapshot is published. */
    public static String published(String device) {
        return device + ": settings read";
    }

    /** The DcMotor RunMode name (RUN_USING_ENCODER, ...). */
    public TesterSnapshot mode(String runMode) {
        if (runMode != null && !runMode.isEmpty()) mode = runMode;
        return this;
    }

    /** FORWARD or REVERSE; anything else is left out. */
    public TesterSnapshot direction(String d) {
        if ("FORWARD".equals(d) || "REVERSE".equals(d)) direction = d;
        return this;
    }

    /** BRAKE, FLOAT, or UNKNOWN (the SDK's ZeroPowerBehavior); anything else is left out. */
    public TesterSnapshot zeroPower(String z) {
        if ("BRAKE".equals(z) || "FLOAT".equals(z) || "UNKNOWN".equals(z)) zeroPower = z;
        return this;
    }

    /** The PIDF coefficients of one run mode; left out unless the mode is named and all four are finite. */
    public TesterSnapshot pidf(String runMode, double p, double i, double d, double f) {
        if (runMode == null || runMode.isEmpty() || !finite(p) || !finite(i) || !finite(d) || !finite(f)) return this;
        pidf.put(runMode, Json.obj("p", p, "i", i, "d", d, "f", f));
        return this;
    }

    /** The RUN_TO_POSITION tolerance in ticks; a negative value is left out. */
    public TesterSnapshot positionTolerance(int ticks) {
        if (ticks >= 0) positionTolerance = ticks;
        return this;
    }

    /** A servo's PWM range in µs; left out unless both are finite and low is below high. */
    public TesterSnapshot pwm(double low, double high) {
        if (finite(low) && finite(high) && low < high) pwm = new double[] {low, high};
        return this;
    }

    /** The value of {@code Tester/Snapshot/<device>}: device, type, then each reported setting, then t. */
    public String json() {
        Map<String, Object> m = Json.obj("device", device, "type", type);
        if (mode != null) m.put("mode", mode);
        if (direction != null) m.put("direction", direction);
        if (zeroPower != null) m.put("zeroPower", zeroPower);
        if (!pidf.isEmpty()) m.put("pidf", pidf);
        if (positionTolerance != null) m.put("positionTolerance", positionTolerance);
        if (pwm != null) m.put("pwm", Json.obj("low", pwm[0], "high", pwm[1]));
        m.put("t", t);
        return Json.write(m);
    }

    private static boolean finite(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v);
    }
}
