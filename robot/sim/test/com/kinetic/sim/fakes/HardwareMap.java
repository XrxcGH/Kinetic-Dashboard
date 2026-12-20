// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

import java.util.ArrayList;
import java.util.List;

/**
 * Stand-in for the FTC SDK's HardwareMap (synthetic; not the SDK class): the fake team factories take one, and it
 * remembers the device names they asked for. The simulator's drive profile builds one by reflection.
 */
public class HardwareMap {
    public final List<String> requested = new ArrayList<String>();

    public HardwareMap() {
    }

    /** Records the name and returns a new fake device of the asked-for type (or null when it has no no-arg one). */
    public <T> T get(Class<T> type, String name) {
        requested.add(name);
        try {
            return type.getDeclaredConstructor().newInstance();
        } catch (Exception e) {
            return null;
        }
    }
}
