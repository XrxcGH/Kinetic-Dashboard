// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.KineticCore;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;

import java.io.File;
import java.util.List;

/**
 * Built-in Driver Station OpMode that shows and switches Kinetic competition mode, so a team can turn Kinetic off for an
 * event using only the Driver Station (FTC rules R704 and R904 allow only the Driver Station on the robot's network
 * during matches).
 *
 * <p>INIT shows the current state, what turned it on, the flag-file path, and the tuning snapshot (saved values that
 * differ from the code). START switches the flag file {@code /sdcard/FIRST/kinetic.competition}: present means competition
 * mode is on (the Kinetic server stops and stays off across restarts), absent means off (the server starts again unless
 * robot code still calls {@code Kinetic.competitionMode(true)}). The result stays on the Driver Station until STOP.
 */
@TeleOp(name = "Kinetic Competition Mode", group = "Kinetic")
public class KineticCompetitionMode extends LinearOpMode {
    @Override
    public void runOpMode() {
        KineticCore core = KineticCore.get();
        while (!isStarted() && !isStopRequested()) {
            show(core, null);
            sleep(250);
        }
        if (isStopRequested()) return;
        String result;
        try {
            File f = core.competitionFlagFile();
            boolean fileOn = f != null && f.exists();
            if (f == null) {
                result = "No flag file location is set; nothing changed.";
            } else if (core.writeCompetitionFlag(!fileOn)) {
                result = fileOn ? "Competition mode flag removed." : "Competition mode flag written: Kinetic is off.";
                if (fileOn && core.off()) {
                    result += " Still on because of: " + KineticCore.joinList(core.competitionSources()) + ".";
                }
            } else {
                result = "Could not " + (fileOn ? "delete " : "write ") + f + ".";
            }
        } catch (Throwable t) {
            result = "Failed: " + t;
        }
        while (opModeIsActive()) {
            show(core, result);
            sleep(250);
        }
    }

    private void show(KineticCore core, String result) {
        try {
            boolean on = core.off();
            List<String> sources = core.competitionSources();
            File f = core.competitionFlagFile();
            telemetry.addLine("Kinetic competition mode: " + (on ? "ON (Kinetic is off)" : "OFF (Kinetic is running)"));
            if (on) telemetry.addLine("Turned on by: " + KineticCore.joinList(sources));
            telemetry.addLine("Flag file: " + (f == null ? "(not set)" : f.getAbsolutePath()));
            if (result != null) {
                telemetry.addLine(result);
            } else {
                telemetry.addLine("Press START to turn competition mode " + (f != null && f.exists() ? "OFF." : "ON."));
            }
            int n = core.tunables().overrideCount();
            telemetry.addLine(n == 0 ? "Tuned values: all match the code."
                    : "Tuned values that differ from the code: " + n + " (copy them into your constants):");
            if (n > 0) {
                for (String line : core.tunables().snapshotText().split("\n")) {
                    if (!line.startsWith("#") && !line.isEmpty()) telemetry.addLine(line);
                }
            }
            telemetry.update();
        } catch (Throwable ignored) {
            // never throw into the SDK
        }
    }
}
