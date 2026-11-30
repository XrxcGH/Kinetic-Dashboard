package com.kinetic.core;

/**
 * Registered by the "Kinetic Device Tester" OpMode while it runs. Validates and queues one device command.
 * prop: power, position, velocity, or stop. Throws with a readable message if the command is rejected.
 */
public interface HwSetHandler {
    String handle(String name, String prop, double value) throws Exception;
}
