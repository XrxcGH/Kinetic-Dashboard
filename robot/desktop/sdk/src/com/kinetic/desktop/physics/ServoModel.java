package com.kinetic.desktop.physics;

import com.kinetic.desktop.hardware.SimServoController;

/**
 * One servo port's output shaft, from what the code commands (wave 1's {@link SimServoController.ServoPort}) and the
 * servo's model in the sim file.
 *
 * <p>A position servo follows the commanded pulse width at its rated speed ({@code secPer60Deg}). Its range
 * ({@code rangeDeg}) is the travel over the SDK's default PWM range, 600 to 2400 µs (positions 0 to 1); a wider range
 * set with {@code setPwmRange} moves it further at the same degrees per microsecond, up to the 500 to 2500 µs a servo
 * accepts. The angle is measured from position 0 of the default range. With its output off the servo stops driving and
 * stays where it is (no load moves it). It starts at the middle of its default range (position 0.5), as nothing says
 * where a real servo was left.
 *
 * <p>A continuous rotation servo turns at its power (-1 to 1, from the pulse width as FIRST's CR servo class maps it)
 * times its free speed, with no ramp. Java 8; one physics thread.
 */
public final class ServoModel {
    /** The SDK's default PWM range (µs), over which {@code rangeDeg} is measured. */
    public static final double DEFAULT_LOWER_US = 600, DEFAULT_UPPER_US = 2400;
    /** The pulse widths a servo accepts (µs). */
    public static final double MIN_US = 500, MAX_US = 2500;

    public final String name;
    final SimServoController.ServoPort port;
    private final SimFile.Servo spec;
    private double angleDeg;
    private double speedDegPerSec;

    ServoModel(String name, SimServoController.ServoPort port, SimFile.Servo spec) {
        this.name = name;
        this.port = port;
        this.spec = spec;
        this.angleDeg = spec.continuous ? 0 : spec.rangeDeg / 2;
    }

    public boolean isContinuous() {
        return spec.continuous;
    }

    public SimFile.Servo spec() {
        return spec;
    }

    /**
     * Position servo: the shaft angle (degrees from position 0 of the default range). Continuous rotation servo: the
     * angle turned since the start (degrees, unbounded).
     */
    public double angleDeg() {
        return angleDeg;
    }

    /** Degrees per second in the last step (signed). */
    public double speedDegPerSec() {
        return speedDegPerSec;
    }

    /** The shaft position as a fraction of the default range (position servos; 0 to 1 inside it). */
    public double position() {
        return spec.continuous ? Double.NaN : angleDeg / spec.rangeDeg;
    }

    /** Where a position servo is driving to now (degrees), or NaN with its output off or never commanded. */
    public double targetDeg() {
        if (spec.continuous || !port.isPwmEnabled()) return Double.NaN;
        double us = port.pulseWidthUs();
        if (!(us > 0)) return Double.NaN;
        us = Math.max(MIN_US, Math.min(MAX_US, us));
        return (us - DEFAULT_LOWER_US) / (DEFAULT_UPPER_US - DEFAULT_LOWER_US) * spec.rangeDeg;
    }

    void advance(double seconds) {
        double before = angleDeg;
        if (spec.continuous) {
            angleDeg += port.crPower() * spec.freeRpm * 6.0 * seconds; // 1 rpm = 6 degrees per second
        } else {
            double target = targetDeg();
            if (!Double.isNaN(target)) {
                double max = 60.0 / spec.secPer60Deg * seconds;
                double d = target - angleDeg;
                angleDeg += Math.max(-max, Math.min(max, d));
            }
        }
        speedDegPerSec = seconds > 0 ? (angleDeg - before) / seconds : 0;
    }

    @Override
    public String toString() {
        return name + (spec.continuous ? " (continuous rotation, " + spec.freeRpm + " rpm)"
                : " (" + spec.rangeDeg + " degrees, " + spec.secPer60Deg + " s per 60 degrees)");
    }
}
