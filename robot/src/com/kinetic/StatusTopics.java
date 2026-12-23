// SPDX-License-Identifier: Apache-2.0
package com.kinetic;

/** The robot's status line and battery voltage. */
final class StatusTopics {
    private StatusTopics() {
    }

    /** See {@link Kinetic#status(String)}. */
    static void status(String text) {
        if (Kinetic.off()) return;
        try {
            Kinetic.topic("Robot/Status").role(KineticRoles.STATUS).put(text);
            if (Kinetic.store().get("Robot/StatusLevel") == null) {
                Kinetic.topic("Robot/StatusLevel").role(KineticRoles.STATUS_LEVEL).put("info");
            }
        } catch (Throwable t) {
            Kinetic.failOnce("status", "Robot/Status", t);
        }
    }

    /** See {@link Kinetic#status(String, String)}. */
    static void status(String level, String text) {
        if (Kinetic.off()) return;
        try {
            Kinetic.topic("Robot/StatusLevel").role(KineticRoles.STATUS_LEVEL).put(statusLevel(level));
            Kinetic.topic("Robot/Status").role(KineticRoles.STATUS).put(text);
        } catch (Throwable t) {
            Kinetic.failOnce("status", "Robot/Status", t);
        }
    }

    static String statusLevel(String level) {
        if (level == null) return "info";
        if (level.regionMatches(true, 0, "ok", 0, 2) || level.regionMatches(true, 0, "good", 0, 4)
                || level.regionMatches(true, 0, "success", 0, 7)) {
            return "ok";
        }
        if (level.regionMatches(true, 0, "warn", 0, 4)) return "warn";
        if (level.regionMatches(true, 0, "err", 0, 3) || level.regionMatches(true, 0, "fail", 0, 4)) return "error";
        return "info";
    }

    /** See {@link Kinetic#battery}. */
    static void battery(double volts) {
        if (Kinetic.off()) return;
        try {
            Kinetic.core().noteBatteryFromCode();
            Kinetic.topic("Robot/Battery").role(KineticRoles.BATTERY_VOLTS).units("V").put(volts);
        } catch (Throwable t) {
            Kinetic.failOnce("battery", "Robot/Battery", t);
        }
    }
}
