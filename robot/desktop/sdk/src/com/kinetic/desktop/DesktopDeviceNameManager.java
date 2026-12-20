package com.kinetic.desktop;

import org.firstinspires.ftc.robotcore.internal.network.DeviceNameListener;
import org.firstinspires.ftc.robotcore.internal.network.DeviceNameManager;
import org.firstinspires.ftc.robotcore.internal.network.InvalidNetworkSettingException;
import org.firstinspires.ftc.robotcore.internal.network.StartResult;

import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The simulated Robot Controller's device name (what a Driver Station shows as the robot's network name). It starts
 * from {@link #PROPERTY} or {@link #DEFAULT_NAME}, may be changed while running, and tells listeners when it does.
 */
public class DesktopDeviceNameManager implements DeviceNameManager {
    public static final String PROPERTY = "kinetic.desktop.deviceName";
    public static final String DEFAULT_NAME = "Kinetic-Sim-RC";

    private final CopyOnWriteArrayList<DeviceNameListener> listeners = new CopyOnWriteArrayList<>();
    private volatile String name = initialName();

    private static String initialName() {
        String n = System.getProperty(PROPERTY);
        return n == null || n.trim().isEmpty() ? DEFAULT_NAME : n.trim();
    }

    @Override public String getDeviceName() { return name; }

    @Override public void setDeviceName(String deviceName, boolean userTriggered) throws InvalidNetworkSettingException {
        if (deviceName == null || deviceName.trim().isEmpty()) {
            throw new InvalidNetworkSettingException("device name is empty");
        }
        change(deviceName.trim());
    }

    @Override public String resetDeviceName(boolean userTriggered) {
        change(initialName());
        return name;
    }

    @Override public void initializeDeviceNameIfNecessary() { }

    @Override public void registerCallback(DeviceNameListener callback) {
        if (callback != null && listeners.addIfAbsent(callback)) callback.onDeviceNameChanged(name);
    }

    @Override public void unregisterCallback(DeviceNameListener callback) { listeners.remove(callback); }

    @Override public boolean start(StartResult startResult) { return true; }

    @Override public void stop(StartResult startResult) { }

    private void change(String n) {
        if (n.equals(name)) return;
        name = n;
        for (DeviceNameListener l : listeners) l.onDeviceNameChanged(n);
    }
}
