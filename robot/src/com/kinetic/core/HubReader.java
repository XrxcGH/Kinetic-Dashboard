// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.List;

/**
 * Read-only view of the robot's hubs that {@link PowerGuard} is fed from. Implemented by the FTC glue
 * ({@code com.kinetic.ftc.FtcHubs} over {@code LynxModule}, by reflection; FTC-side code gets it from
 * {@code KineticHooks.hubs()}, which is null before an event loop attaches) and by the simulator. Implementations never
 * send a command to a hub here other than the reads below, and catch their own exceptions: an unknown reading is
 * {@code NaN}, an empty name list, {@code false}, or (warnings) {@code null}. In competition mode the FTC
 * implementation sends no hub command at all and reports every reading as unknown.
 */
public interface HubReader {
    /** Configured hub names, in configuration order; empty when none or unknown. */
    List<String> hubNames();

    /** The hub's 12 V input in volts, or {@code NaN} when unknown. */
    double inputVolts(String hub);

    /** True when the SDK reports that the hub stopped responding. */
    boolean notResponding(String hub);

    /** The motor's current in amps (one hub read), or {@code NaN} when unknown. */
    double motorAmps(String motor);

    /**
     * The SDK's current hub warnings, de-duplicated, in order; empty when there are none, {@code null} when unknown (the
     * read failed, this SDK cannot report them, or competition mode). {@code null} never means "no warnings", and
     * {@link PowerGuard#warnings} ignores it.
     */
    List<String> warnings();
}
