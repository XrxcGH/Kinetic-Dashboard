// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** The robot's device list and configuration name, as last read from the platform. */
final class DeviceList {
    private final KineticCore core;
    volatile List<DeviceInfo> devices;
    private volatile String configName;
    /** The hardware map (or other configuration token) and device count the device list was last read for. */
    private Object deviceMapToken;
    private int deviceMapCount = -1;

    DeviceList(KineticCore core) {
        this.core = core;
    }

    /** See {@link KineticCore#refreshDevicesIfChanged}. */
    boolean refreshDevicesIfChanged(Object mapToken, int deviceCount) {
        if (core.deviceProvider == null) return false;
        synchronized (core) {
            if (mapToken == deviceMapToken && deviceCount == deviceMapCount) return false;
            deviceMapToken = mapToken;
            deviceMapCount = deviceCount;
        }
        refreshDevices();
        return true;
    }

    /** See {@link KineticCore#refreshDevices}. */
    void refreshDevices() {
        DeviceProvider p = core.deviceProvider;
        if (p == null) return;
        try {
            loadDevices(p);
            core.broadcaster.broadcast(devicesJson(), false);
        } catch (Throwable t) {
            core.logInternal("warn", "Cannot list devices: " + t);
        }
    }

    String devicesJson() {
        List<DeviceInfo> d = devices;
        Map<String, Object> m = Json.obj("t", "devices", "devices", d == null ? new ArrayList<DeviceInfo>() : d);
        if (configName != null) m.put("configName", configName);
        return Json.write(m);
    }

    void refreshDevicesQuiet() {
        try {
            loadDevices(core.deviceProvider);
        } catch (Throwable ignored) {
        }
    }

    /** Reads the device list and the configuration name from the provider. */
    private void loadDevices(DeviceProvider p) {
        List<DeviceInfo> l = p.listDevices();
        devices = l == null ? null : new ArrayList<DeviceInfo>(l);
        configName = p.configName();
    }
}
