// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticNamedCommands;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.hardware.Gamepad;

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
 * <p>
 * In competition mode the dashboard choosers are off, so gamepad 1 picks during INIT instead: D-pad down and up step
 * through the autos, X picks blue, and B picks red. The Driver Station shows the choice. With nothing picked, the auto
 * is {@link KineticAuto.Options#defaultAuto} and the alliance {@link KineticAuto.Options#defaultAlliance} (set them in
 * {@link #configure}). A default auto, or an auto picked on the dashboard, that is not on the robot is a warning on the
 * Driver Station, and START runs nothing until somebody picks one.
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

    /**
     * Extra work every loop while the auto runs (subsystem updates, telemetry). An exception here is reported and the
     * auto goes on; when every loop throws for a quarter of a second, the auto and the drivetrain stop. Your mechanisms
     * keep the power your code last gave them until the OpMode stops.
     */
    protected void onUpdate() {
    }

    /** Extra work every INIT loop, after the auto and alliance are picked (telemetry, a camera preview). */
    protected void onInitLoop() {
    }

    /** Extra work when the OpMode stops, after the auto stops. */
    protected void onStop() {
    }

    // gamepad 1 buttons at the last INIT loop (the picker acts on a press, not while held)
    private boolean wasUp;
    private boolean wasDown;
    private boolean wasX;
    private boolean wasB;

    // onUpdate() that throws in every loop: this many loops in a row, over at least this long, stop the auto
    private static final int UPDATE_ERRORS = 5;
    private static final long UPDATE_ERRORS_NS = 250000000L;
    private int updateErrors;
    private long updateErrorsSince;
    private String stoppedWhy;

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
        // a button already held at INIT is not a press
        Gamepad g = gamepad1;
        if (g != null) {
            wasUp = g.dpad_up;
            wasDown = g.dpad_down;
            wasX = g.x;
            wasB = g.b;
        }
    }

    @Override
    public final void init_loop() {
        try {
            // initLoop() first, so a press on the first INIT loop steps from the default auto, not from none
            KineticAuto.initLoop();
            boolean picker = Kinetic.isCompetitionMode();
            if (picker) pick();
            String chosen = KineticAuto.loadedAuto();
            telemetry.addData("Auto", !chosen.isEmpty() ? chosen
                    : KineticAuto.autos().length > 0 ? "(none: pick one)" : "(none: send one from the Auto Builder)");
            telemetry.addData("Alliance", KineticAuto.alliance());
            telemetry.addData("Status", KineticAuto.status());
            if (picker) telemetry.addData("Pick", "D-pad: auto. X: blue. B: red.");
            addWarnings();
        } catch (Throwable t) {
            report("init_loop", t);
        }
        try {
            onInitLoop();
        } catch (Throwable t) {
            report("onInitLoop", t);
        }
    }

    /** The competition-mode picker: acts once per press of gamepad 1's D-pad up or down, X, or B. */
    private void pick() {
        Gamepad g = gamepad1;
        if (g == null) return;
        boolean up = g.dpad_up;
        boolean down = g.dpad_down;
        boolean x = g.x;
        boolean b = g.b;
        if (down && !wasDown) step(1);
        if (up && !wasUp) step(-1);
        if (x && !wasX) KineticAuto.setAlliance("blue");
        if (b && !wasB) KineticAuto.setAlliance("red");
        wasUp = up;
        wasDown = down;
        wasX = x;
        wasB = b;
    }

    /** Loads the auto after (+1) or before (-1) the loaded one, wrapping around the list. */
    private static void step(int by) {
        String[] names = KineticAuto.autos();
        if (names.length == 0) return;
        String current = KineticAuto.loadedAuto();
        int i = -1;
        for (int k = 0; k < names.length; k++) {
            if (names[k].equals(current)) {
                i = k;
                break;
            }
        }
        int next = i < 0 ? (by > 0 ? 0 : names.length - 1) : ((i + by) % names.length + names.length) % names.length;
        KineticAuto.load(names[next]);
    }

    @Override
    public final void start() {
        updateErrors = 0;
        stoppedWhy = null;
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
            updateErrors = 0;
        } catch (Throwable t) {
            report("onUpdate", t);
            stopWhenItKeepsFailing(t);
        }
        try {
            if (stoppedWhy != null) telemetry.addData("Auto stopped", stoppedWhy);
            telemetry.addData("Status", KineticAuto.status());
            telemetry.addData("Time", String.format(Locale.US, "%.1f s", KineticAuto.elapsedS()));
            String path = KineticAuto.currentPath();
            if (!path.isEmpty()) telemetry.addData("Path", path);
            addWarnings();
        } catch (Throwable t) {
            report("loop telemetry", t);
        }
    }

    /** Mechanisms that are no longer updated must not be driven around the field: one bad loop is fine, all are not. */
    private void stopWhenItKeepsFailing(Throwable t) {
        long now = System.nanoTime();
        if (updateErrors++ == 0) updateErrorsSince = now;
        if (updateErrors < UPDATE_ERRORS || now - updateErrorsSince < UPDATE_ERRORS_NS) return;
        if (stoppedWhy != null || !KineticAuto.isRunning()) return;
        stoppedWhy = getClass().getSimpleName() + ".onUpdate failed in every loop, so the auto was stopped: " + t;
        KineticAuto.stopWithError(stoppedWhy);
    }

    @Override
    public final void stop() {
        try {
            KineticAuto.stop();
        } catch (Throwable t) {
            report("stop", t);
        }
        try {
            onStop();
        } catch (Throwable t) {
            report("onStop", t);
        }
    }

    private void addWarnings() {
        String[] w = KineticAuto.warnings();
        int n = Math.min(3, w.length);
        for (int i = 0; i < n; i++) telemetry.addData("Warning", w[i]);
        if (w.length > n) telemetry.addData("Warning", (w.length - n) + " more on the dashboard");
    }
}
