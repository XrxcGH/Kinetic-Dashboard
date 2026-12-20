// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.Map;

/** Motion constraints of a path, a zone, or the project (TS KConstraints). NaN stands for null. */
public final class KineticConstraints {
    /** in/s (> 0). */
    public final double maxVelIn;
    /** in/s² (> 0). */
    public final double maxAccIn;
    /** in/s²; NaN = maxAccIn. */
    public final double maxDecIn;
    /** deg/s (> 0). */
    public final double maxAngVelDeg;
    /** deg/s² (> 0). */
    public final double maxAngAccDeg;
    /** in/s²; NaN = maxAccIn. */
    public final double maxCentripetalIn;
    /** True: only the robot's physical limits apply. */
    public final boolean unlimited;

    public KineticConstraints(double maxVelIn, double maxAccIn, double maxDecIn, double maxAngVelDeg,
            double maxAngAccDeg, double maxCentripetalIn, boolean unlimited) {
        this.maxVelIn = maxVelIn;
        this.maxAccIn = maxAccIn;
        this.maxDecIn = maxDecIn;
        this.maxAngVelDeg = maxAngVelDeg;
        this.maxAngAccDeg = maxAngAccDeg;
        this.maxCentripetalIn = maxCentripetalIn;
        this.unlimited = unlimited;
    }

    /** 40 in/s, 40 in/s², 270 deg/s, 540 deg/s². */
    public static KineticConstraints defaults() {
        return new KineticConstraints(40, 40, Double.NaN, 270, 540, Double.NaN, false);
    }

    /** Throws IllegalArgumentException naming the field ("globalConstraints.maxVelIn must be greater than 0"). */
    public static KineticConstraints fromJson(Object json, String where) {
        Map<String, Object> o = AutoJson.obj(json, where);
        return new KineticConstraints(
                AutoJson.pos(o.get("maxVelIn"), where + ".maxVelIn"),
                AutoJson.pos(o.get("maxAccIn"), where + ".maxAccIn"),
                AutoJson.posOrNaN(o.get("maxDecIn"), where + ".maxDecIn"),
                AutoJson.pos(o.get("maxAngVelDeg"), where + ".maxAngVelDeg"),
                AutoJson.pos(o.get("maxAngAccDeg"), where + ".maxAngAccDeg"),
                AutoJson.posOrNaN(o.get("maxCentripetalIn"), where + ".maxCentripetalIn"),
                AutoJson.boolOr(o.get("unlimited"), false));
    }

    /** fromJson, or the fallback when the value is missing or null. */
    static KineticConstraints fromJsonOr(Object json, String where, KineticConstraints fallback) {
        return json == null ? fallback : fromJson(json, where);
    }

    public Map<String, Object> toJson() {
        return Json.obj("maxVelIn", maxVelIn, "maxAccIn", maxAccIn, "maxDecIn", AutoJson.nanToNull(maxDecIn),
                "maxAngVelDeg", maxAngVelDeg, "maxAngAccDeg", maxAngAccDeg,
                "maxCentripetalIn", AutoJson.nanToNull(maxCentripetalIn), "unlimited", unlimited);
    }

    /** maxDecIn, or maxAccIn when it is not set. */
    public double decelIn() {
        return Double.isNaN(maxDecIn) ? maxAccIn : maxDecIn;
    }

    /** maxCentripetalIn, or maxAccIn when it is not set. */
    public double centripetalIn() {
        return Double.isNaN(maxCentripetalIn) ? maxAccIn : maxCentripetalIn;
    }
}
