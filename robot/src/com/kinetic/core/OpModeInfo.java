package com.kinetic.core;

import java.util.Map;

/** One entry of the OpMode list (protocol OpModeInfo). flavor: TELEOP, AUTONOMOUS, or SYSTEM. */
public final class OpModeInfo implements Json.JsonWritable {
    public final String name;
    public final String group;
    public final String flavor;
    public final String source;

    public OpModeInfo(String name, String group, String flavor, String source) {
        this.name = name;
        this.group = group == null ? "" : group;
        this.flavor = flavor;
        this.source = source;
    }

    @Override
    public void writeJson(StringBuilder sb) {
        Map<String, Object> m = Json.obj("name", name, "group", group, "flavor", flavor);
        if (source != null) m.put("source", source);
        Json.write(sb, m);
    }
}
