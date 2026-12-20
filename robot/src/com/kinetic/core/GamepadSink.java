// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/** Platform hook: copies a virtual gamepad into the active OpMode. state == null means "zero the gamepad once". */
public interface GamepadSink {
    void apply(int slot, GamepadState state);
}
