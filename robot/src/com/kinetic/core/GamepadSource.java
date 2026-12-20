// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Platform hook for the gamepad monitor: reads the Driver Station gamepads the robot sees (the FTC glue reads the active
 * OpMode's {@code gamepad1} and {@code gamepad2}; the simulator reads its own pads). Called from the Kinetic gamepad
 * thread only while the app's Controllers page asks for it, so it must be cheap and must not change any gamepad state.
 */
public interface GamepadSource {
    /**
     * Fills out[0..12] for slot 1 or 2 in the {@link GamepadSnapshot} layout (the core sets the injected flag itself).
     *
     * @return the SDK {@code Gamepad.Type} name, "" when unknown, or null when there is no data for this slot
     */
    String sample(int slot, double[] out);
}
