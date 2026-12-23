// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

/** Publishes poses, target poses, paths, overlays, and routes as "Field/&lt;name&gt;" topics. */
final class FieldTopics {
    /** targetPose topics by name: "Field/&lt;name&gt;" with role targetPose (one cached topic each, no per-loop names). */
    private static final ConcurrentHashMap<String, FieldPose> TARGETS = new ConcurrentHashMap<String, FieldPose>();

    private FieldTopics() {
    }

    /** See {@link Kinetic#pose(String, double, double, double, int, String)}. */
    static void pose(String name, double xIn, double yIn, double headingRad, int tagsInView, String frame) {
        if (Kinetic.off()) return;
        try {
            FieldMeta.ownFrame(name, frame);
            Topic t = FieldMeta.fieldTopic(name, Topic.DOUBLE_ARR, "pose");
            double[] v = tagsInView < 0 ? new double[]{xIn, yIn, headingRad}
                    : new double[]{xIn, yIn, headingRad, tagsInView};
            Kinetic.store().setValue(t, v, KineticCore.now());
        } catch (Throwable e) {
            Kinetic.failOnce("pose", name, e);
        }
    }

    /** See {@link Kinetic#targetPose(String, double, double, double, String)}. */
    static void targetPose(String name, double xIn, double yIn, double headingRad, String frame) {
        if (Kinetic.off()) return;
        String n = name == null ? Kinetic.TARGET_POSE_NAME : name;
        try {
            FieldPose p = TARGETS.get(n);
            if (p == null) {
                FieldPose np = new FieldPose(n, KineticRoles.TARGET_POSE, null);
                p = TARGETS.putIfAbsent(n, np);
                if (p == null) p = np;
            }
            synchronized (p) {
                p.frame(frame);
                // also when this pose's frame is the same: pose() may have named another one for the topic meanwhile
                if (FieldMeta.topicFrame(p.name(), frame)) p.redefine();
                p.send(xIn, yIn, headingRad, -1);
            }
        } catch (Throwable e) {
            Kinetic.failOnce("targetPose", n, e);
        }
    }

    /** See {@link Kinetic#path(String, double[], String)}. */
    static void path(String name, double[] xyIn, String frame) {
        if (Kinetic.off()) return;
        try {
            FieldMeta.ownFrame(name, frame);
            Topic t = FieldMeta.fieldTopic(name, Topic.DOUBLE_ARR, "path");
            Kinetic.store().setValue(t, xyIn == null ? new double[0] : xyIn.clone(), KineticCore.now());
        } catch (Throwable e) {
            Kinetic.failOnce("path", name, e);
        }
    }

    /** See {@link Kinetic#pathPoints(String, List, String)}. */
    static void pathPoints(String name, List<double[]> xyPoints, String frame) {
        if (Kinetic.off()) return;
        try {
            int n = xyPoints == null ? 0 : xyPoints.size();
            double[] flat = new double[n * 2];
            for (int i = 0; i < n; i++) {
                double[] p = xyPoints.get(i);
                flat[2 * i] = p != null && p.length > 0 ? p[0] : 0;
                flat[2 * i + 1] = p != null && p.length > 1 ? p[1] : 0;
            }
            path(name, flat, frame);
        } catch (Throwable e) {
            Kinetic.failOnce("pathPoints", name, e);
        }
    }

    static void sendField(String name, String json) {
        if (Kinetic.off()) return;
        try {
            Topic t = FieldMeta.fieldTopic(name, Topic.JSON, "field");
            Kinetic.store().setValue(t, new Json.Raw(FieldMeta.jsonWithOwnFrame(name, json)), KineticCore.now());
        } catch (Throwable e) {
            Kinetic.failOnce("field.send", name, e);
        }
    }

    static void sendRoute(String name, String json) {
        if (Kinetic.off()) return;
        try {
            Topic t = FieldMeta.fieldTopic(name, Topic.JSON, "route");
            Kinetic.store().setValue(t, new Json.Raw(FieldMeta.jsonWithOwnFrame(name, json)), KineticCore.now());
        } catch (Throwable e) {
            Kinetic.failOnce("route.send", name, e);
        }
    }

    /** See {@link Kinetic#routeStep}. */
    static void routeStep(String name, int index) {
        if (Kinetic.off()) return;
        try {
            Kinetic.store().put("Field/" + name + "Step", Topic.DOUBLE, (double) index);
        } catch (Throwable e) {
            Kinetic.failOnce("routeStep", name, e);
        }
    }
}
