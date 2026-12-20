// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/** A yes/no question asked once per loop, for example "is the intake full?" (KineticCommands.waitUntil, runUntil). */
public interface KineticCondition {
    boolean get();
}
