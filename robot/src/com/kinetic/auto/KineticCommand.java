// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/**
 * A unit of robot work run by the auto runner (WPILib semantics): {@link #initialize()} once, then {@link #execute()}
 * once per loop until {@link #isFinished()} returns true, then {@link #end(boolean)} with false. A command stopped
 * early (by a race, a deadline, a zoned marker, or the end of the OpMode) gets {@code end(true)} instead.
 * Build commands with {@link KineticCommands}; give them names with {@link KineticNamedCommands}.
 */
public interface KineticCommand {
    void initialize();

    void execute();

    boolean isFinished();

    void end(boolean interrupted);
}
