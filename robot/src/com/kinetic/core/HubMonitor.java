// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Optional second platform hook for the hardware monitor: a {@link HardwareMonitor} that also implements this reads the
 * robot's hubs (input voltage, current, and on slow passes the 5 V rail, bus currents, temperature, and status flags) and
 * publishes {@code HW/<hub>/<prop>} topics. {@link KineticCore} decides the rate: hub passes run at most twice a second
 * (every {@code ceil(hz / 2)}-th monitor tick), and {@code slow} is true on every 4th hub pass, so the slowly changing
 * readings cost fewer hub commands. Called from the Kinetic hardware monitor thread, also when the app asked for the
 * hubs only (hwMonitor scope "hubs"). Implementations catch their own exceptions per hub, never send a hub a command
 * other than these reads, and never touch an I2C device.
 */
public interface HubMonitor {
    void sampleHubs(KineticCore core, boolean slow);
}
