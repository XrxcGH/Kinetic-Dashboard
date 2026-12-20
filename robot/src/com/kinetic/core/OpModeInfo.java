// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Map;

/**
 * One entry of the OpMode list (protocol OpModeInfo). flavor: TELEOP, AUTONOMOUS, or SYSTEM. autoTransition: the TeleOp
 * an Autonomous preselects when it ends (from the SDK's OpMode metadata), or null when it has none; its JSON key is
 * written only when it is set, so a list without one is unchanged.
 */
public final class OpModeInfo implements Json.JsonWritable {
    public final String name;
    public final String group;
    public final String flavor;
    public final String source;
    public final String autoTransition;

    public OpModeInfo(String name, String group, String flavor, String source) {
        this(name, group, flavor, source, null);
    }

    public OpModeInfo(String name, String group, String flavor, String source, String autoTransition) {
        this.name = name;
        this.group = group == null ? "" : group;
        this.flavor = flavor;
        this.source = source;
        this.autoTransition = autoTransition == null || autoTransition.isEmpty() ? null : autoTransition;
    }

    @Override
    public void writeJson(StringBuilder sb) {
        Map<String, Object> m = Json.obj("name", name, "group", group, "flavor", flavor);
        if (source != null) m.put("source", source);
        if (autoTransition != null) m.put("autoTransition", autoTransition);
        Json.write(sb, m);
    }
}
