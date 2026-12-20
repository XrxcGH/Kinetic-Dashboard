// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** A .kauto file (TS KAuto): starting pose and the command tree. */
public final class KineticAutoFile {
    public final String name;
    /** Display grouping only (null = none). */
    public final String folder;
    /** {x, y, rotationDeg} in the project frame, or null (= the first path's start). */
    public final double[] startingPose;
    public final boolean resetPose;
    /** Root, always type sequential. */
    public final KineticCommandNode command;

    public KineticAutoFile(String name, String folder, double[] startingPose, boolean resetPose,
            KineticCommandNode command) {
        this.name = name;
        this.folder = folder;
        this.startingPose = startingPose == null ? null : startingPose.clone();
        this.resetPose = resetPose;
        this.command = command;
    }

    /** Parses .kauto text (name from the file). Throws IllegalArgumentException. */
    public static KineticAutoFile parse(String json) {
        return parse(json, null, null);
    }

    /**
     * Parses .kauto text. {@code fileName} (no extension, may be null) wins over the name inside; warnings (may be
     * null) receives non-fatal notes. Throws IllegalArgumentException with the same messages as model.ts.
     */
    public static KineticAutoFile parse(String json, String fileName, List<String> warnings) {
        return fromJson(AutoJson.parseText(json), fileName, warnings);
    }

    public static KineticAutoFile fromJson(Map<String, Object> o, String fileName, List<String> warnings) {
        if (warnings == null) warnings = new ArrayList<String>();
        if (!isVersion1(o.get("version"))) throw new IllegalArgumentException("version must be 1");
        String name = AutoJson.strOr(o.get("name"), fileName == null ? "" : fileName);
        if (fileName != null && !name.equals(fileName)) {
            warnings.add("The file name \"" + fileName + "\" and the auto name \"" + name
                    + "\" differ; the file name is used.");
        }
        double[] start = null;
        if (o.get("startingPose") != null) {
            Map<String, Object> p = AutoJson.obj(o.get("startingPose"), "startingPose");
            start = new double[]{AutoJson.num(p.get("x"), "startingPose.x"), AutoJson.num(p.get("y"), "startingPose.y"),
                    AutoJson.numOr(p.get("rotationDeg"), 0, "startingPose.rotationDeg")};
        }
        KineticCommandNode command = o.get("command") == null
                ? KineticCommandNode.group(KineticCommandNode.SEQUENTIAL, null)
                : KineticCommandNode.fromJson(o.get("command"), "command");
        if (!KineticCommandNode.SEQUENTIAL.equals(command.type)) {
            warnings.add("The root command was not a sequential group; it was wrapped in one.");
            List<KineticCommandNode> one = new ArrayList<KineticCommandNode>();
            one.add(command);
            command = KineticCommandNode.group(KineticCommandNode.SEQUENTIAL, one);
        }
        return new KineticAutoFile(fileName != null ? fileName : name, AutoJson.strOrNull(o.get("folder")), start,
                AutoJson.boolOr(o.get("resetPose"), true), command);
    }

    static boolean isVersion1(Object v) {
        return v instanceof Number && ((Number) v).doubleValue() == 1;
    }

    /** Path names in time order (depth-first order of path nodes). */
    public List<String> pathNames() {
        List<String> out = new ArrayList<String>();
        collect(command, out);
        return out;
    }

    private static void collect(KineticCommandNode n, List<String> out) {
        if (KineticCommandNode.PATH.equals(n.type)) out.add(n.path);
        for (KineticCommandNode c : n.children) collect(c, out);
    }

    public Map<String, Object> toJson() {
        Map<String, Object> m = Json.obj("version", 1, "name", name);
        if (folder != null) m.put("folder", folder);
        m.put("startingPose", startingPose == null ? null
                : Json.obj("x", startingPose[0], "y", startingPose[1], "rotationDeg", startingPose[2]));
        m.put("resetPose", resetPose);
        m.put("command", command.toJson());
        return m;
    }
}
