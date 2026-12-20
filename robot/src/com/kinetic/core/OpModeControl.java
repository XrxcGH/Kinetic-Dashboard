// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.List;

/** Platform hook: lists and drives OpModes (FTC: OpModeManagerImpl; simulator: fake state machine). */
public interface OpModeControl {
    /** The registered OpModes (system ones excluded). */
    List<OpModeInfo> listOpModes();

    /** Starts INIT of the named OpMode (stopping the active one first). Throws with a readable message on failure. */
    void init(String name) throws Exception;

    /** Presses START on the OpMode that is in INIT. */
    void start() throws Exception;

    /** Stops the active OpMode. */
    void stop() throws Exception;
}
