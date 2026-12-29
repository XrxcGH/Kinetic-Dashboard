// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.List;

/** Platform hook: lists and drives OpModes (FTC: OpModeManagerImpl; simulator: fake state machine). */
public interface OpModeControl {
    /** The registered OpModes (system ones excluded). */
    List<OpModeInfo> listOpModes();

    /** Starts INIT of the named OpMode (stopping the active one first). Throws with a readable message on failure. */
    void init(String name) throws Exception;

    /**
     * Presses START on the named OpMode, which is in INIT. The platform starts whatever is next, so when that is another
     * OpMode by now, this starts nothing and returns its name (STOP_OPMODE for a STOP); else null.
     */
    String start(String name) throws Exception;

    /** Stops the active OpMode. */
    void stop() throws Exception;
}
