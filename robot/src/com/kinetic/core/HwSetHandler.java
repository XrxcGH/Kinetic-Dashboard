// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/**
 * Registered by the "Kinetic Device Tester" OpMode while it runs. Validates and queues one device command for the
 * OpMode thread; called on the server thread, so it never sends a hardware command itself (a hardware map lookup is
 * fine). Throws with a readable message if the command is rejected. The core has already checked competition mode, the
 * OpMode state, and that the name and value are present where needed.
 *
 * <p>Props: {@code power} (motor or continuous servo, -1 to 1), {@code position} (servo, 0 to 1), {@code velocity}
 * (motor, ticks per second), {@code stop} (everything; no name or value), {@code currentLimit} (amps for the motor
 * current check and the hub current alert: 0.1 to 15, or 0 to turn the current checks off; no name), and
 * {@code clearFault} (clears a latched trip and re-enables disabled motors; no name or value). Any other prop is
 * rejected as unknown.
 */
public interface HwSetHandler {
    String handle(String name, String prop, double value) throws Exception;
}
