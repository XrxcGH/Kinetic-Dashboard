// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

/** Platform hook: mirrors Kinetic log lines to the platform log (FTC: RobotLog; simulator: stdout). */
public interface LogSink {
    void log(String level, String src, String msg);
}
