// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/** Time source of the auto runner and the wait commands, in seconds (KineticCommands.setClock: tests, simulator). */
public interface KineticClock {
    double nowS();
}
