package org.firstinspires.ftc.robotcore.internal.network;

import com.kinetic.desktop.DesktopDeviceNameManager;

/**
 * Desktop replacement for FIRST's device-name factory. On a robot it picks the Control Hub or Wi-Fi Direct name
 * manager, both of which need Android networking; on the desktop it always returns the simulator's name manager.
 */
public class DeviceNameManagerFactory {
    public static class InstanceHolder {
        public static final DeviceNameManager theInstance = new DesktopDeviceNameManager();

        protected InstanceHolder() { }
    }

    public DeviceNameManagerFactory() { }

    public static DeviceNameManager getInstance() {
        return InstanceHolder.theInstance;
    }
}
