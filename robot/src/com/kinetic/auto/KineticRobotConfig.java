package com.kinetic.auto;

import com.kinetic.core.Json;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** The robot block of kinetic.project.json (TS KRobotConfig). Inches, degrees, pounds. NaN stands for null. */
public final class KineticRobotConfig {
    /** A mechanism (for example a shooter) on the robot, from the frame center; x forward, y left. */
    public static final class Mechanism {
        public final String name;
        public final double xIn;
        public final double yIn;
        public final double headingDeg;

        public Mechanism(String name, double xIn, double yIn, double headingDeg) {
            this.name = name;
            this.xIn = xIn;
            this.yIn = yIn;
            this.headingDeg = headingDeg;
        }

        public Map<String, Object> toJson() {
            return Json.obj("name", name, "xIn", xIn, "yIn", yIn, "headingDeg", headingDeg);
        }
    }

    public static final String[] DRIVETRAINS = {"mecanum", "xdrive", "swerve", "tank"};

    public final double widthIn;
    public final double lengthIn;
    public final double bumperIn;
    /** mecanum, xdrive, swerve, or tank. */
    public final String drivetrain;
    public final double trackWidthIn;
    public final double wheelbaseIn;
    public final double wheelDiameterIn;
    /** in/s at the wheel surface (the physical cap). */
    public final double maxWheelSpeedIn;
    /** NaN = no motor block. */
    public final double motorRpm;
    /** Motor turns per wheel turn; NaN = no motor block. */
    public final double gearRatio;
    public final double massLb;
    /** NaN = unknown. */
    public final double moiLbIn2;
    public final double trackingOffsetXIn;
    public final double trackingOffsetYIn;
    public final List<Mechanism> mechanisms;

    public KineticRobotConfig(double widthIn, double lengthIn, double bumperIn, String drivetrain, double trackWidthIn,
            double wheelbaseIn, double wheelDiameterIn, double maxWheelSpeedIn, double motorRpm, double gearRatio,
            double massLb, double moiLbIn2, double trackingOffsetXIn, double trackingOffsetYIn,
            List<Mechanism> mechanisms) {
        this.widthIn = widthIn;
        this.lengthIn = lengthIn;
        this.bumperIn = bumperIn;
        this.drivetrain = drivetrain;
        this.trackWidthIn = trackWidthIn;
        this.wheelbaseIn = wheelbaseIn;
        this.wheelDiameterIn = wheelDiameterIn;
        this.maxWheelSpeedIn = maxWheelSpeedIn;
        this.motorRpm = motorRpm;
        this.gearRatio = gearRatio;
        this.massLb = massLb;
        this.moiLbIn2 = moiLbIn2;
        this.trackingOffsetXIn = trackingOffsetXIn;
        this.trackingOffsetYIn = trackingOffsetYIn;
        this.mechanisms = mechanisms == null ? Collections.<Mechanism>emptyList() : AutoJson.frozen(mechanisms);
    }

    /** Wheel surface speed (in/s) from motor RPM, gear ratio (motor turns per wheel turn), and wheel diameter. */
    public static double motorWheelSpeedIn(double rpm, double gearRatio, double wheelDiameterIn) {
        return ((rpm / 60) * Math.PI * wheelDiameterIn) / gearRatio;
    }

    /** 18 x 18 in mecanum, 312 RPM motors, 4.094 in wheels (design 1.2). */
    public static KineticRobotConfig defaults() {
        return new KineticRobotConfig(18, 18, 0, "mecanum", 14, 13, 4.094, motorWheelSpeedIn(312, 1, 4.094), 312, 1,
                30, Double.NaN, 0, 0, null);
    }

    public boolean isTank() {
        return "tank".equals(drivetrain);
    }

    /** Half the bumper length (front to back), bumpers included. */
    public double halfLengthIn() {
        return lengthIn / 2 + bumperIn;
    }

    /** Half the bumper width (side to side), bumpers included. */
    public double halfWidthIn() {
        return widthIn / 2 + bumperIn;
    }

    /** The named mechanism, or null. */
    public Mechanism mechanism(String name) {
        if (name == null) return null;
        for (int i = 0; i < mechanisms.size(); i++) {
            if (name.equals(mechanisms.get(i).name)) return mechanisms.get(i);
        }
        return null;
    }

    static KineticRobotConfig fromJson(Object v) {
        KineticRobotConfig d = defaults();
        if (v == null) return d;
        Map<String, Object> o = AutoJson.obj(v, "robot");
        double rpm = Double.NaN;
        double gear = Double.NaN;
        if (AutoJson.isObj(o.get("motor"))) {
            Map<String, Object> m = AutoJson.obj(o.get("motor"), "robot.motor");
            rpm = AutoJson.pos(m.get("rpm"), "robot.motor.rpm");
            gear = AutoJson.pos(m.get("gearRatio"), "robot.motor.gearRatio");
        }
        Map<String, Object> to = AutoJson.isObj(o.get("trackingOffset"))
                ? AutoJson.obj(o.get("trackingOffset"), "robot.trackingOffset") : Json.obj();
        double bumperIn = AutoJson.numOr(o.get("bumperIn"), d.bumperIn, "robot.bumperIn");
        if (bumperIn < 0) throw new IllegalArgumentException("robot.bumperIn must not be negative");
        List<Object> ms = AutoJson.arr(o.get("mechanisms"), "robot.mechanisms");
        List<Mechanism> mechs = new ArrayList<Mechanism>();
        for (int i = 0; i < ms.size(); i++) {
            String w = "robot.mechanisms[" + i + "]";
            Map<String, Object> mo = AutoJson.obj(ms.get(i), w);
            mechs.add(new Mechanism(AutoJson.strOr(mo.get("name"), "Mechanism " + (i + 1)),
                    AutoJson.numOr(mo.get("xIn"), 0, w + ".xIn"),
                    AutoJson.numOr(mo.get("yIn"), 0, w + ".yIn"),
                    AutoJson.numOr(mo.get("headingDeg"), 0, w + ".headingDeg")));
        }
        Object moi = o.get("moiLbIn2");
        return new KineticRobotConfig(
                posOrDefault(o, "widthIn", d.widthIn),
                posOrDefault(o, "lengthIn", d.lengthIn),
                bumperIn,
                AutoJson.oneOf(o.get("drivetrain"), DRIVETRAINS, d.drivetrain),
                posOrDefault(o, "trackWidthIn", d.trackWidthIn),
                posOrDefault(o, "wheelbaseIn", d.wheelbaseIn),
                posOrDefault(o, "wheelDiameterIn", d.wheelDiameterIn),
                posOrDefault(o, "maxWheelSpeedIn", d.maxWheelSpeedIn),
                rpm, gear,
                posOrDefault(o, "massLb", d.massLb),
                moi == null ? Double.NaN : AutoJson.pos(moi, "robot.moiLbIn2"),
                AutoJson.numOr(to.get("xIn"), 0, "robot.trackingOffset.xIn"),
                AutoJson.numOr(to.get("yIn"), 0, "robot.trackingOffset.yIn"),
                mechs);
    }

    /** Absent key = default; present (even null) = must be a positive number (same as model.ts). */
    private static double posOrDefault(Map<String, Object> o, String key, double def) {
        return o.containsKey(key) ? AutoJson.pos(o.get(key), "robot." + key) : def;
    }

    public Map<String, Object> toJson() {
        List<Object> ms = new ArrayList<Object>();
        for (Mechanism m : mechanisms) ms.add(m.toJson());
        return Json.obj("widthIn", widthIn, "lengthIn", lengthIn, "bumperIn", bumperIn, "drivetrain", drivetrain,
                "trackWidthIn", trackWidthIn, "wheelbaseIn", wheelbaseIn, "wheelDiameterIn", wheelDiameterIn,
                "maxWheelSpeedIn", maxWheelSpeedIn,
                "motor", Double.isNaN(motorRpm) || Double.isNaN(gearRatio) ? null
                        : Json.obj("rpm", motorRpm, "gearRatio", gearRatio),
                "massLb", massLb, "moiLbIn2", AutoJson.nanToNull(moiLbIn2),
                "trackingOffset", Json.obj("xIn", trackingOffsetXIn, "yIn", trackingOffsetYIn),
                "mechanisms", ms);
    }
}
