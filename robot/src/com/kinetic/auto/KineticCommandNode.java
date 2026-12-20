// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * One node of an auto's command tree (TS KCommandNode): a group (sequential, parallel, race, deadline) with children,
 * a path, a named command, a wait, or a pathfind (plan a path at run time to a linked waypoint). Fields that do not
 * apply are null (or 0 for seconds and rotationDeg).
 */
public final class KineticCommandNode {
    public static final String SEQUENTIAL = "sequential";
    public static final String PARALLEL = "parallel";
    public static final String RACE = "race";
    public static final String DEADLINE = "deadline";
    public static final String PATH = "path";
    public static final String NAMED = "named";
    public static final String WAIT = "wait";
    public static final String PATHFIND = "pathfind";

    public final String type;
    /** Group children (empty list for leaves). */
    public final List<KineticCommandNode> children;
    /** Path name for type path. */
    public final String path;
    /** Command name for type named. */
    public final String name;
    /** Seconds for type wait. */
    public final double seconds;
    /** Goal for type pathfind: a name in the project's linkedWaypoints. */
    public final String waypoint;
    /** Goal rotation for type pathfind, degrees in the project frame (the drawn alliance, flipped like the paths). */
    public final double rotationDeg;

    private KineticCommandNode(String type, List<KineticCommandNode> children, String path, String name,
            double seconds) {
        this(type, children, path, name, seconds, null, 0);
    }

    private KineticCommandNode(String type, List<KineticCommandNode> children, String path, String name,
            double seconds, String waypoint, double rotationDeg) {
        this.type = type;
        this.children = children == null ? Collections.<KineticCommandNode>emptyList() : AutoJson.frozen(children);
        this.path = path;
        this.name = name;
        this.seconds = seconds;
        this.waypoint = waypoint;
        this.rotationDeg = rotationDeg;
    }

    public static KineticCommandNode group(String type, List<KineticCommandNode> children) {
        return new KineticCommandNode(type, children, null, null, 0);
    }

    public static KineticCommandNode pathNode(String path) {
        return new KineticCommandNode(PATH, null, path, null, 0);
    }

    public static KineticCommandNode named(String name) {
        return new KineticCommandNode(NAMED, null, null, name, 0);
    }

    public static KineticCommandNode waitNode(double seconds) {
        return new KineticCommandNode(WAIT, null, null, null, seconds);
    }

    public static KineticCommandNode pathfindNode(String waypoint, double rotationDeg) {
        return new KineticCommandNode(PATHFIND, null, null, null, 0, waypoint, rotationDeg);
    }

    public boolean isGroup() {
        return isGroupType(type);
    }

    public static boolean isGroupType(String t) {
        return SEQUENTIAL.equals(t) || PARALLEL.equals(t) || RACE.equals(t) || DEADLINE.equals(t);
    }

    /** Throws IllegalArgumentException ("command.children[1].type is not a command type"). */
    public static KineticCommandNode fromJson(Object v, String where) {
        Map<String, Object> o = AutoJson.obj(v, where);
        Object t = o.get("type");
        if (t instanceof String && isGroupType((String) t)) {
            List<Object> cs = AutoJson.arr(o.get("children"), where + ".children");
            List<KineticCommandNode> kids = new ArrayList<KineticCommandNode>();
            for (int i = 0; i < cs.size(); i++) kids.add(fromJson(cs.get(i), where + ".children[" + i + "]"));
            return group((String) t, kids);
        }
        if (PATH.equals(t)) return pathNode(AutoJson.strOr(o.get("path"), ""));
        if (NAMED.equals(t)) return named(AutoJson.strOr(o.get("name"), ""));
        if (WAIT.equals(t)) {
            double s = AutoJson.numOr(o.get("seconds"), 0, where + ".seconds");
            if (s < 0) throw new IllegalArgumentException(where + ".seconds must not be negative");
            return waitNode(s);
        }
        if (PATHFIND.equals(t)) {
            return pathfindNode(AutoJson.strOr(o.get("waypoint"), ""), AutoJson.numOr(o.get("rotationDeg"), 0,
                    where + ".rotationDeg"));
        }
        throw new IllegalArgumentException(where + ".type is not a command type");
    }

    public Map<String, Object> toJson() {
        if (PATH.equals(type)) return Json.obj("type", PATH, "path", path);
        if (NAMED.equals(type)) return Json.obj("type", NAMED, "name", name);
        if (WAIT.equals(type)) return Json.obj("type", WAIT, "seconds", seconds);
        if (PATHFIND.equals(type)) return Json.obj("type", PATHFIND, "waypoint", waypoint, "rotationDeg", rotationDeg);
        List<Object> kids = new ArrayList<Object>();
        for (KineticCommandNode c : children) kids.add(c.toJson());
        return Json.obj("type", type, "children", kids);
    }
}
