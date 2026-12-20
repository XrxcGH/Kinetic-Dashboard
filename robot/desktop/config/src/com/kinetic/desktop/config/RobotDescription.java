package com.kinetic.desktop.config;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * A parsed robot configuration: its hubs, its devices in file order, and the problems found while reading it. The
 * host binds each device to a simulated controller or plant; {@link DeviceLookup} answers the code's requests.
 */
public final class RobotDescription {
    private final String name;
    private final String type;
    private final List<Hub> hubs;
    private final List<ConfiguredDevice> devices;
    private final List<String> warnings;

    RobotDescription(String name, String type, List<Hub> hubs, List<ConfiguredDevice> devices, List<String> warnings) {
        this.name = name;
        this.type = type;
        this.hubs = Collections.unmodifiableList(new ArrayList<Hub>(hubs));
        this.devices = Collections.unmodifiableList(new ArrayList<ConfiguredDevice>(devices));
        this.warnings = Collections.unmodifiableList(new ArrayList<String>(warnings));
    }

    /** The configuration's name (the Robot element's name, else the file name without .xml), or "" when unknown. */
    public String name() {
        return name;
    }

    /** The Robot element's type: "FirstInspires-FTC" for a saved file, "FirstInspires-FTC-template" for a sample. */
    public String type() {
        return type;
    }

    public List<Hub> hubs() {
        return hubs;
    }

    /** Every device, in file order (hubs are not devices; see {@link #hubs()}). */
    public List<ConfiguredDevice> devices() {
        return devices;
    }

    /** Problems the Robot Controller would also show or ignore: duplicate names, ports in use twice, unknown tags. */
    public List<String> warnings() {
        return warnings;
    }

    /** The first device of that name, or null. */
    public ConfiguredDevice device(String deviceName) {
        for (ConfiguredDevice d : devices) if (d.name().equals(deviceName)) return d;
        return null;
    }

    /** Every device of that name (more than one only in a configuration with a duplicate name). */
    public List<ConfiguredDevice> devicesNamed(String deviceName) {
        List<ConfiguredDevice> out = new ArrayList<ConfiguredDevice>();
        for (ConfiguredDevice d : devices) if (d.name().equals(deviceName)) out.add(d);
        return out;
    }

    /** The hub of that name, or null. */
    public Hub hub(String hubName) {
        for (Hub h : hubs) if (h.name().equals(hubName)) return h;
        return null;
    }

    public List<ConfiguredDevice> devicesOf(DeviceKind kind) {
        List<ConfiguredDevice> out = new ArrayList<ConfiguredDevice>();
        for (ConfiguredDevice d : devices) if (d.kind() == kind) out.add(d);
        return out;
    }

    public List<ConfiguredDevice> devicesOn(Hub hub) {
        List<ConfiguredDevice> out = new ArrayList<ConfiguredDevice>();
        for (ConfiguredDevice d : devices) if (d.hub() == hub) out.add(d);
        return out;
    }
}
