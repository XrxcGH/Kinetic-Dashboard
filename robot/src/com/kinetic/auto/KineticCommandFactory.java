// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

/** Makes a fresh command each time a named command or marker runs (KineticNamedCommands.register). */
public interface KineticCommandFactory {
    KineticCommand create();
}
