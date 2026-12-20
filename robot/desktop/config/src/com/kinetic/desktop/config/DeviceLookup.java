package com.kinetic.desktop.config;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;

/**
 * Answers the code's {@code hardwareMap.get(type, name)} calls from a {@link RobotDescription}, as the user chose
 * (spec §8, Q5): a name the configuration has is found; a name it lacks is created (an inert or simulated device of
 * the requested type) and flagged, so the OpMode keeps running and the report says what to add; a name that exists
 * as another kind of device fails with the SDK's own message, as it does on the robot. Kinds are coarser than the SDK's
 * driver classes (an IMU request accepts any I2C device), so the host still checks the built driver with
 * {@code type.isInstance} and throws the SDK's message when it does not match. Thread-safe.
 */
public final class DeviceLookup {
    /** What one request found. */
    public enum Outcome {
        /** A configured device of an accepted kind. */
        FOUND,
        /** A configured hub (LynxModule, or its VoltageSensor). */
        FOUND_HUB,
        /** The name is configured, but as another kind of device: the host throws {@link Result#sdkMessage()}. */
        WRONG_TYPE,
        /** The name is not configured: the simulator created it (now flagged; later requests find it). */
        CREATED
    }

    /** The answer to one request. */
    public static final class Result {
        private final Outcome outcome;
        private final ConfiguredDevice device;
        private final Hub hub;
        private final String message;
        private final String sdkMessage;

        Result(Outcome outcome, ConfiguredDevice device, Hub hub, String message, String sdkMessage) {
            this.outcome = outcome;
            this.device = device;
            this.hub = hub;
            this.message = message;
            this.sdkMessage = sdkMessage;
        }

        public Outcome outcome() {
            return outcome;
        }

        /** The device found or created (null for a hub and for WRONG_TYPE). */
        public ConfiguredDevice device() {
            return device;
        }

        /** The hub found (FOUND_HUB), else null. */
        public Hub hub() {
            return hub;
        }

        /** Kinetic's sentence for the team (CREATED and WRONG_TYPE), else null. */
        public String message() {
            return message;
        }

        /** The SDK's IllegalArgumentException text for WRONG_TYPE, else null. */
        public String sdkMessage() {
            return sdkMessage;
        }
    }

    private final RobotDescription robot;
    private final List<ConfiguredDevice> created = new ArrayList<ConfiguredDevice>();
    private final LinkedHashMap<String, String> flags = new LinkedHashMap<String, String>();

    public DeviceLookup(RobotDescription robot) {
        this.robot = robot;
    }

    public RobotDescription robot() {
        return robot;
    }

    /** The SDK's text when {@code hardwareMap.get(type, name)} finds nothing ({@code HardwareMap.get}, SDK 12.0). */
    public static String sdkNotFoundMessage(String name, String requestedSimpleName) {
        return String.format("Unable to find a hardware device with name \"%s\" and type %s", name, requestedSimpleName);
    }

    /**
     * One request. {@code requestedSimpleName} is the simple name of the class the code passed ({@code DcMotorEx},
     * {@code Servo}, {@code IMU}, ...); {@code HardwareDevice} or an unlisted type accepts any kind.
     */
    public synchronized Result find(String requestedSimpleName, String name) {
        String type = requestedSimpleName == null ? "HardwareDevice" : requestedSimpleName;
        Set<DeviceKind> accepted = DeviceKind.acceptedFor(type);
        if (name == null) {
            return new Result(Outcome.WRONG_TYPE, null, null,
                    "The code asked for a " + type + " with no name (null).", sdkNotFoundMessage("null", type));
        }
        if (accepted.isEmpty() || accepted.contains(DeviceKind.HUB)) {
            Hub hub = robot.hub(name);
            if (hub != null) return new Result(Outcome.FOUND_HUB, null, hub, null, null);
        }
        List<ConfiguredDevice> named = robot.devicesNamed(name);
        for (ConfiguredDevice d : named) {
            if (accepted.isEmpty() || accepted.contains(d.kind())) return new Result(Outcome.FOUND, d, null, null, null);
        }
        for (ConfiguredDevice d : created) {
            if (d.name().equals(name) && (accepted.isEmpty() || accepted.contains(d.kind()))) {
                return new Result(Outcome.FOUND, d, null, null, null);
            }
        }
        if (!named.isEmpty() || (robot.hub(name) != null && !accepted.contains(DeviceKind.HUB))) {
            String is = named.isEmpty()
                    ? "a hub"
                    : article(named.get(0).kind().label()) + " (" + named.get(0).where() + ")";
            return new Result(Outcome.WRONG_TYPE, null, null,
                    "\"" + name + "\" is " + is + " in the robot configuration, not " + article(type) + ". Fix the type in "
                            + "the code, or the device in the configuration.",
                    sdkNotFoundMessage(name, type));
        }
        DeviceKind kind = DeviceKind.createdFor(type);
        ConfiguredDevice d = new ConfiguredDevice(name, SdkDeviceTags.defaultTag(kind), kind, null, -1,
                -1, Collections.<String, String>emptyMap(), true);
        created.add(d);
        String config = robot.name().isEmpty() ? "the robot configuration" : "the robot configuration \"" + robot.name() + "\"";
        String what = kind == DeviceKind.UNKNOWN
                ? "an inert " + type + " that reads zeros"
                : "a simulated " + kind.label();
        String message = "\"" + name + "\" is not in " + config + ". Kinetic created " + what
                + " so the OpMode can run. Add it to the configuration on the robot, or fix the name in the code."
                + nearMiss(name);
        flags.put(name + "\u0000" + kind, message);
        return new Result(Outcome.CREATED, d, null, message, null);
    }

    /** Devices created for names the configuration lacks, in the order the code asked for them. */
    public synchronized List<ConfiguredDevice> created() {
        return Collections.unmodifiableList(new ArrayList<ConfiguredDevice>(created));
    }

    /** One message per created device (the run's "not in the configuration" report). */
    public synchronized List<String> flags() {
        return Collections.unmodifiableList(new ArrayList<String>(flags.values()));
    }

    /** " Did you mean "Left_Drive"?" when a configured name differs only in case or spaces; else "". */
    private String nearMiss(String name) {
        String want = squash(name);
        for (ConfiguredDevice d : robot.devices()) {
            if (squash(d.name()).equals(want)) return " Did you mean \"" + d.name() + "\"?";
        }
        for (Hub h : robot.hubs()) {
            if (squash(h.name()).equals(want)) return " Did you mean \"" + h.name() + "\"?";
        }
        return "";
    }

    private static String squash(String s) {
        return s.replaceAll("[\\s_-]+", "").toLowerCase();
    }

    private static String article(String noun) {
        if (noun.isEmpty()) return noun;
        char c = Character.toLowerCase(noun.charAt(0));
        boolean vowel = "aeio".indexOf(c) >= 0 || noun.startsWith("I2C") || noun.startsWith("IMU");
        return (vowel ? "an " : "a ") + noun;
    }
}
