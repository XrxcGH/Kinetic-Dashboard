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
     * Hub entries only (LynxModule): {address: int, parent: boolean, firmware: String or null, serial: String or null}.
     * Null (left out of the JSON) for every other device and when the platform cannot tell. Set it before the list is
     * handed to the core.
     */
    public Map<String, Object> hub;
    /**
     * Motors and servos: the configured name of the hub the device is plugged into; null (left out of the JSON) when
     * unknown. Set it before the list is handed to the core.
     */
    public String hubName;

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
        Json.write(sb, m);
    }
}
