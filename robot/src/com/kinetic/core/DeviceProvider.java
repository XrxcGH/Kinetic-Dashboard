// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.List;

/** Platform hook: the devices of the active robot configuration. */
public interface DeviceProvider {
    List<DeviceInfo> listDevices();

    /** Active configuration name, or null if unknown. */
    String configName();
}
