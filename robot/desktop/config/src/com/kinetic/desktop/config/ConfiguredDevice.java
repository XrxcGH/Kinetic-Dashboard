package com.kinetic.desktop.config;

import java.util.Collections;
import java.util.Map;

/** One device of the robot configuration (or one the simulator created for a missing name). */
public final class ConfiguredDevice {
    private final String name;
    private final String tag;
    private final DeviceKind kind;
    private final Hub hub;
    private final int port;
    private final int bus;
    private final Map<String, String> attributes;
    private final boolean created;

    ConfiguredDevice(String name, String tag, DeviceKind kind, Hub hub, int port, int bus, Map<String, String> attributes,
                     boolean created) {
        this.name = name;
        this.tag = tag;
        this.kind = kind;
        this.hub = hub;
        this.port = port;
        this.bus = bus;
        this.attributes = Collections.unmodifiableMap(attributes);
        this.created = created;
    }

    /** The configured name the code passes to {@code hardwareMap.get}. */
    public String name() {
        return name;
    }

    /** The XML tag, the SDK's device type ({@code goBILDA5202SeriesMotor}, {@code Servo}, ...). */
    public String tag() {
        return tag;
    }

    public DeviceKind kind() {
        return kind;
    }

    /** The hub the device is on, or null for a webcam, a network device, or a created device. */
    public Hub hub() {
        return hub;
    }

    /** The port on its hub (motor, servo, digital, or analog port; for I2C the position on the bus); -1 for none. */
    public int port() {
        return port;
    }

    /** The I2C bus, or -1 for a device that is not I2C. */
    public int bus() {
        return bus;
    }

    /** Every XML attribute of the element (name, port, bus, serialNumber, ipAddress, ...). */
    public Map<String, String> attributes() {
        return attributes;
    }

    /** True when the simulator created it because the code asked for a name the configuration lacks. */
    public boolean created() {
        return created;
    }

    /** Where it is plugged in: "Control Hub, motor port 0", "Expansion Hub 2, I2C bus 1", "USB", or "not configured". */
    public String where() {
        if (created) return "not configured";
        if (hub == null) return "USB";
        switch (kind) {
            case MOTOR: return hub.name() + ", motor port " + port;
            case SERVO:
            case CR_SERVO: return hub.name() + ", servo port " + port;
            case DIGITAL: return hub.name() + ", digital port " + port;
            case ANALOG: return hub.name() + ", analog port " + port;
            case I2C: return hub.name() + ", I2C bus " + bus;
            default: return port >= 0 ? hub.name() + ", port " + port : hub.name();
        }
    }

    @Override
    public String toString() {
        return name + " (" + tag + ", " + where() + ")";
    }
}
