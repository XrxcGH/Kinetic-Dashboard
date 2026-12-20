// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.physics;

import com.kinetic.core.SimHandler;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The simulator's fault switches (MECHANISM-TOOLS-SPEC §5.1), set by the app's {@code simFault} command through
 * {@link #handler()}. This class only stores them: the plants and the simulated motors read {@link #isOn} and
 * {@link #value} and give each flag its behavior: the mechanism flags in {@link SimpleMotorPlant} (and so in
 * {@link ElevatorPlant}, {@link ArmPlant}, and {@link KvKaPlant}; its class comment lists what each flag does) and
 * {@link SimMotor} ({@link #LEFT_IN_RUN_USING_ENCODER} in {@code prepareForTest}, {@link #VELOCITY_WRAP} in
 * {@code getVelocity}), except {@link #FEED_JAM}, which the flywheel load gives behavior later; the drive flags in the
 * drive plant. Flags carry a plain-language description and, for those that take one, a default value and its units.
 *
 * <p>Thread-safe: the server thread sets flags while the physics thread reads them. Java 8, no lambdas.
 */
public final class SimFaults {
    /** One known flag. */
    public static final class Flag {
        public final String name, kind, description, units;
        /** Default value for flags that take one; NaN for on/off flags. */
        public final double defaultValue;

        Flag(String name, String kind, String description, double defaultValue, String units) {
            this.name = name;
            this.kind = kind;
            this.description = description;
            this.defaultValue = defaultValue;
            this.units = units;
        }

        public boolean takesValue() {
            return !Double.isNaN(defaultValue);
        }
    }

    /** {@link Flag#kind} of the mechanism flags (MECHANISM-TOOLS-SPEC §5.1). */
    public static final String KIND_MECHANISM = "mechanism";
    /** {@link Flag#kind} of the drive flags (DRIVE-TUNING-SPEC §6), given behavior by {@code DrivePlant} and {@code SimDriveIO}. */
    public static final String KIND_DRIVE = "drive";
    /**
     * {@link Flag#kind} of the robot power flags: {@link #BROWNOUT}, the same dip as the {@code Sim/Fault/brownout} toggle
     * of the simulated hubs (DIAGNOSTICS-SPEC T4), reachable through {@code simFault} so a drive test can be stopped by
     * the power guard (DIAGNOSTICS-SPEC T14). The toggle itself stays where it is; the simulator ORs the two.
     */
    public static final String KIND_POWER = "power";

    // ---- mechanism flags (behavior in SimpleMotorPlant and SimMotor; feedJam's arrives with the flywheel load)
    public static final String REVERSED_MOTOR = "reversedMotor";
    public static final String REVERSED_ENCODER = "reversedEncoder";
    public static final String SWAPPED_MOTORS = "swappedMotors";
    public static final String FOLLOWER_REVERSED = "followerReversed";
    public static final String FOLLOWER_REVERSED_NO_ENCODER = "followerReversedNoEncoder";
    public static final String ENCODER_DEAD = "encoderDead";
    public static final String BINDING = "binding";
    public static final String BACKLASH = "backlash";
    public static final String BELT_SLIP = "beltSlip";
    public static final String BATTERY_SAG = "batterySag";
    public static final String LEFT_IN_RUN_USING_ENCODER = "leftInRunUsingEncoder";
    public static final String FRICTIONLESS_FLOAT = "frictionlessFloat";
    public static final String VELOCITY_WRAP = "velocityWrap";
    public static final String FEED_JAM = "feedJam";

    // ---- drive flags (DRIVE-TUNING-SPEC §6; behavior in DrivePlant and SimDriveIO)
    public static final String DRIVE_MOTORS_SWAPPED = "driveMotorsSwapped";
    public static final String DRIVE_SIDE_REVERSED = "driveSideReversed";
    public static final String DRIVE_ENCODER_REVERSED = "driveEncoderReversed";
    public static final String DRIVE_POD_REVERSED = "drivePodReversed";
    public static final String DRIVE_IMU_WRONG = "driveImuWrongOrientation";
    public static final String DRIVE_LOCALIZER_DEAD = "driveLocalizerDead";
    public static final String DRIVE_VELOCITY_NOISY = "driveVelocityNoisy";
    public static final String DRIVE_SHORT_LANE = "driveShortLane";
    public static final String DRIVE_NO_TRIGGER = "driveNoTrigger";
    public static final String DRIVE_DEGENERATE_FIT = "driveDegenerateFit";

    // ---- power flags
    public static final String BROWNOUT = "brownout";

    private static final Map<String, Flag> KNOWN = new LinkedHashMap<String, Flag>();

    private static void declare(String name, String kind, String description, double defaultValue, String units) {
        KNOWN.put(name, new Flag(name, kind, description, defaultValue, units));
    }

    static {
        double none = Double.NaN;
        declare(REVERSED_MOTOR, KIND_MECHANISM, "The motor turns the wrong way for positive power.", none, "");
        declare(REVERSED_ENCODER, KIND_MECHANISM, "The encoder counts down when the mechanism moves up.", none, "");
        declare(SWAPPED_MOTORS, KIND_MECHANISM, "The leader and follower motors are plugged into each other's ports.",
                none, "");
        declare(FOLLOWER_REVERSED, KIND_MECHANISM, "The follower motor fights the leader (its encoder is plugged in).",
                none, "");
        declare(FOLLOWER_REVERSED_NO_ENCODER, KIND_MECHANISM,
                "The follower motor fights the leader and has no encoder cable.", none, "");
        declare(ENCODER_DEAD, KIND_MECHANISM, "The encoder reads a fixed count (unplugged or broken cable).", none, "");
        declare(BINDING, KIND_MECHANISM, "Extra friction, as a fraction of the motor's stall torque.", 0.2, "fraction");
        declare(BACKLASH, KIND_MECHANISM, "Play in the gears or chain before the mechanism moves.", 5, "deg");
        declare(BELT_SLIP, KIND_MECHANISM, "The belt slips under load: this fraction of motion is lost.", 0.1, "fraction");
        declare(BATTERY_SAG, KIND_MECHANISM, "A tired battery: extra internal resistance.", 0.15, "ohm");
        declare(LEFT_IN_RUN_USING_ENCODER, KIND_MECHANISM,
                "Team code left the motor in RUN_USING_ENCODER before the test started.", none, "");
        declare(FRICTIONLESS_FLOAT, KIND_MECHANISM, "A lift with almost no friction falls when set to FLOAT.", none, "");
        declare(VELOCITY_WRAP, KIND_MECHANISM, "The hub's velocity wraps past 32767 counts/s (fast motors).", none, "");
        declare(FEED_JAM, KIND_MECHANISM, "The feeder jams during a burst of shots.", none, "");

        declare(DRIVE_MOTORS_SWAPPED, KIND_DRIVE,
                "The front left and back left drive motors are plugged into each other's ports.", none, "");
        declare(DRIVE_SIDE_REVERSED, KIND_DRIVE, "The right side's drive motors turn backward for positive power.",
                none, "");
        declare(DRIVE_ENCODER_REVERSED, KIND_DRIVE,
                "The front left wheel's encoder counts down when that wheel drives forward.", none, "");
        declare(DRIVE_POD_REVERSED, KIND_DRIVE,
                "The forward odometry pod counts down when the robot drives forward.", none, "");
        declare(DRIVE_IMU_WRONG, KIND_DRIVE,
                "The hub's orientation is set wrong in the code: a turn shows on the IMU's y axis, backward.", none, "");
        declare(DRIVE_LOCALIZER_DEAD, KIND_DRIVE,
                "The localizer reads zero all the time (unplugged, or the wrong name in the configuration).", none, "");
        declare(DRIVE_VELOCITY_NOISY, KIND_DRIVE, "The localizer's velocity has this much random noise.", 3, "in/s");
        declare(DRIVE_SHORT_LANE, KIND_DRIVE,
                "A wall this far from where the test starts (ahead and to the left): the lane is too short for the"
                        + " speed to level off.", 30, "in");
        declare(DRIVE_NO_TRIGGER, KIND_DRIVE,
                "The drive cannot go faster than this (a weak or binding drive), so a test's trigger speed is never"
                        + " reached.", 20, "in/s");
        declare(DRIVE_DEGENERATE_FIT, KIND_DRIVE,
                "The drive is jammed: the robot and its wheels do not move, so a fit over the samples has nothing to"
                        + " fit and gives NaN.", none, "");

        declare(BROWNOUT, KIND_POWER,
                "A brownout: the hub's input drops below 9 V for a moment (the same dip as the Sim/Fault/brownout"
                        + " toggle).", none, "");
    }

    /** Every known flag, in declaration order. */
    public static List<Flag> known() {
        return Collections.unmodifiableList(new ArrayList<Flag>(KNOWN.values()));
    }

    /** The known flags of one {@link Flag#kind}, in declaration order. */
    public static List<Flag> known(String kind) {
        List<Flag> out = new ArrayList<Flag>();
        for (Flag f : KNOWN.values()) {
            if (f.kind.equals(kind)) out.add(f);
        }
        return Collections.unmodifiableList(out);
    }

    public static Flag flag(String name) {
        return name == null ? null : KNOWN.get(name);
    }

    private final Map<String, Double> on = new LinkedHashMap<String, Double>();

    /**
     * Turns {@code flag} on (with {@code value}, or its default when NaN) or off. Throws with a plain-language message
     * for an unknown flag or a bad value.
     */
    public synchronized void set(String flag, boolean enable, double value) {
        Flag f = flag(flag);
        if (f == null) {
            throw new IllegalArgumentException("Unknown simulator fault \"" + flag + "\". Known faults: " + names() + ".");
        }
        if (!enable) {
            on.remove(flag);
            return;
        }
        double v = f.defaultValue;
        if (f.takesValue() && !Double.isNaN(value)) {
            if (Double.isInfinite(value) || value < 0) {
                throw new IllegalArgumentException("The fault \"" + flag + "\" needs a value of zero or more ("
                        + f.units + "), got " + value + ".");
            }
            if ("fraction".equals(f.units) && value > 1) {
                throw new IllegalArgumentException("The fault \"" + flag + "\" needs a fraction from 0 to 1, got "
                        + value + ".");
            }
            v = value;
        }
        on.put(flag, v);
    }

    public synchronized boolean isOn(String flag) {
        return on.containsKey(flag);
    }

    /** The flag's value while on (its default if set without one); {@code otherwise} while off or for on/off flags. */
    public synchronized double value(String flag, double otherwise) {
        Double v = on.get(flag);
        return v == null || Double.isNaN(v) ? otherwise : v;
    }

    public synchronized void clearAll() {
        on.clear();
    }

    /** The flags that are on, in the order they were turned on. */
    public synchronized List<String> active() {
        return new ArrayList<String>(on.keySet());
    }

    /** Reply data: {@code {active: [{flag, value?}, ...]}}. */
    public synchronized Map<String, Object> snapshot() {
        List<Object> list = new ArrayList<Object>();
        for (Map.Entry<String, Double> e : on.entrySet()) {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("flag", e.getKey());
            if (!Double.isNaN(e.getValue())) m.put("value", e.getValue());
            list.add(m);
        }
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("active", list);
        return out;
    }

    private static String names() {
        StringBuilder sb = new StringBuilder();
        for (String n : KNOWN.keySet()) {
            if (sb.length() > 0) sb.append(", ");
            sb.append(n);
        }
        return sb.toString();
    }

    /**
     * A {@link SimHandler} over these flags for the simulator profiles that have faults: {@code simFault} sets a flag and
     * replies with {@link #snapshot()}; {@code simDrag} is refused (the mechanisms profile supplies its own handler with
     * dragging).
     */
    public SimHandler handler() {
        return new SimHandler() {
            @Override
            public boolean faults() {
                return true;
            }

            @Override
            public boolean drag() {
                return false;
            }

            @Override
            public Object simFault(String flag, boolean enable, double value) {
                set(flag, enable, value);
                return snapshot();
            }

            @Override
            public Object simDrag(String group, double value, boolean done) {
                throw new IllegalArgumentException("Dragging a mechanism is not available in this simulator profile.");
            }
        };
    }
}
