// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/** Called after a tunable field changed (from the dashboard, a revert, or a saved override). id = "Group.FIELD". */
public interface TunableListener {
    void onTunableChanged(String id, Object value);
}
