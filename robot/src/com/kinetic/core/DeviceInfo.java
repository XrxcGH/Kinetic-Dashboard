package com.kinetic.core;

import java.util.Map;

/** One configured hardware device (protocol DeviceInfo). */
public final class DeviceInfo implements Json.JsonWritable {
    public final String name;
    public final String type;
    public final String className;
    public final String connection;
    public final Integer port;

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
        Json.write(sb, m);
    }
}
