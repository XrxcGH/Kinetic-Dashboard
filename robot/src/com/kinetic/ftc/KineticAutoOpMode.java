// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticNamedCommands;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;

import java.util.Locale;

/**
 * An autonomous OpMode that runs the autos made in the Kinetic Auto Builder. Subclass it, add
 * {@code @Autonomous}, and give it a drivetrain:
 * <pre>
 *   &#64;Autonomous(name = "Kinetic Auto")
 *   public class MyAuto extends KineticAutoOpMode {
 *       &#64;Override protected KineticDrivetrain createDrivetrain() {
 *           return KineticDrivetrains.mecanum(myPoseSource, KineticMecanum.fromProject(KineticAuto.project()),
 *                   hardwareMap.get(DcMotorEx.class, "fl"), ...);
 *       }
 *       &#64;Override protected void registerCommands() {
 *           KineticNamedCommands.register("score", new Runnable() { public void run() { claw.open(); } });
 *       }
 *   }
 * </pre>
 * During INIT the dashboard shows the "Auto/Routine" chooser (and "Auto/Alliance" when the project flips paths), the
 * chosen auto's route, and any warnings; files sent from the desktop app reload automatically until START.
 */
public abstract class KineticAutoOpMode extends OpMode {
    /** Builds the drivetrain (hardwareMap is ready). */
    protected abstract KineticDrivetrain createDrivetrain();

    /** Registers the named commands the autos use (KineticNamedCommands.register). */
    protected void registerCommands() {
    }

    /** Changes the runner options (alliance, collision mode, chooser topic, ...). */
    protected void configure(KineticAuto.Options options) {
    }

    /** Extra work every loop while the auto runs (subsystem updates, telemetry). */
    protected void onUpdate() {
    }

    private void report(String where, Throwable t) {
        String msg = getClass().getSimpleName() + "." + where + " failed: " + t;
        try {
            Kinetic.log("error", "auto", msg);
        } catch (Throwable ignored) {
        }
        try {
            telemetry.addData("Kinetic auto error", msg);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public final void init() {
        try {
            KineticAuto.reset();
            KineticNamedCommands.clear();
            registerCommands();
            KineticDrivetrain drivetrain = createDrivetrain();
            KineticAuto.Options options = new KineticAuto.Options();
            configure(options);
            KineticAuto.configure(drivetrain, options);
        } catch (Throwable t) {
            report("init", t);
        }
    }

    @Override
    public final void init_loop() {
        try {
            KineticAuto.initLoop();
            String chosen = KineticAuto.loadedAuto();
            telemetry.addData("Auto", chosen.isEmpty() ? "(none: send one from the Auto Builder)" : chosen);
            telemetry.addData("Alliance", KineticAuto.alliance());
            telemetry.addData("Status", KineticAuto.status());
            addWarnings();
        } catch (Throwable t) {
            report("init_loop", t);
        }
    }

    @Override
    public final void start() {
        try {
            KineticAuto.start();
        } catch (Throwable t) {
            report("start", t);
        }
    }

    @Override
    public final void loop() {
        try {
            KineticAuto.update();
        } catch (Throwable t) {
            report("loop", t);
        }
        try {
            onUpdate();
        } catch (Throwable t) {
            report("onUpdate", t);
        }
        try {
            telemetry.addData("Status", KineticAuto.status());
            telemetry.addData("Time", String.format(Locale.US, "%.1f s", KineticAuto.elapsedS()));
            String path = KineticAuto.currentPath();
            if (!path.isEmpty()) telemetry.addData("Path", path);
            addWarnings();
        } catch (Throwable t) {
            report("loop telemetry", t);
        }
    }

    @Override
    public final void stop() {
        try {
            KineticAuto.stop();
        } catch (Throwable t) {
            report("stop", t);
        }
    }

    private void addWarnings() {
        String[] w = KineticAuto.warnings();
        int n = Math.min(3, w.length);
        for (int i = 0; i < n; i++) telemetry.addData("Warning", w[i]);
        if (w.length > n) telemetry.addData("Warning", (w.length - n) + " more on the dashboard");
    }
}
