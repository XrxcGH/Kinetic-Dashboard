// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Platform hook: reads motor/servo state and publishes HW/&lt;device&gt;/&lt;prop&gt; topics with
 * {@link KineticCore#putHardware(String, double)}. Called from the Kinetic hardware monitor thread.
 * Implementations must catch exceptions per device.
 */
public interface HardwareMonitor {
    void sample(KineticCore core, boolean includeCurrent);
}
