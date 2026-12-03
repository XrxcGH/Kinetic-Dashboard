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

    /**
     * {@link Flag#kind} of the mechanism flags (MECHANISM-TOOLS-SPEC §5.1). The drive flags (DRIVE-TUNING-SPEC §6) join
     * with their own kind when the drive plant adds them.
     */
    public static final String KIND_MECHANISM = "mechanism";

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
    }

    /** Every known flag, in declaration order. */
    public static List<Flag> known() {
        return Collections.unmodifiableList(new ArrayList<Flag>(KNOWN.values()));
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
