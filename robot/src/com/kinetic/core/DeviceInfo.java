// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Map;

/** One configured hardware device (protocol DeviceInfo). */
public final class DeviceInfo implements Json.JsonWritable {
    public final String name;
    public final String type;
    public final String className;
    public final String connection;
    public final Integer port;
    /**
     * Hub entries only (LynxModule): {address: int, parent: boolean, firmware: String or null, serial: String or null},
     * plus {@code embedded: true} for the Control Hub's built-in module and {@code via: <parent hub name>} for a child on
     * RS485 (both with a null serial; see {@link DeviceLinks#hubIdentity}). Null (left out of the JSON) for every other
     * device and when the platform cannot tell. Set it before the list is handed to the core.
     */
    public Map<String, Object> hub;
    /**
     * Devices on a hub (motors, servos, I2C, analog, and digital devices): the configured name of the hub the device is
     * plugged into; null (left out of the JSON) when unknown. Set it before the list is handed to the core.
     */
    public String hubName;
    /** I2C devices: the hub's I2C bus; null (left out of the JSON) when unknown or not an I2C device. */
    public Integer bus;
    /**
     * Devices that are not on a hub: {@link DeviceLinks#USB_NETWORK} (a network device on USB, such as a Limelight 3A),
     * {@link DeviceLinks#ETHERNET}, or {@link DeviceLinks#USB}; null (left out of the JSON) otherwise.
     */
    public String link;

    public DeviceInfo(String name, String type, String className, String connection, Integer port) {
        this.name = name;
        this.type = type;
        this.className = className;
        this.connection = connection;
        this.port = port;
    }

    @Override
    public void writeJson(StringBuilder sb) {
        Map<String, Object> m = Json.obj("name", name, "type", type, "className", className);
        if (connection != null) m.put("connection", connection);
        if (port != null) m.put("port", port);
        if (hub != null) m.put("hub", hub);
        if (hubName != null) m.put("hubName", hubName);
        if (bus != null) m.put("bus", bus);
        if (link != null) m.put("link", link);
        Json.write(sb, m);
    }
}
