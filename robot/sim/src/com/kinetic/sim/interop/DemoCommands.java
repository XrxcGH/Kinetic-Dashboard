// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.Kinetic;
import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.core.AutoFiles;
import com.kinetic.core.KineticCore;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The simulator's foreign named commands part of {@code --interop-demo} (item 10 S12): two FTCLib-shaped commands
 * registered the way a team using FTCLib or SolversLib would, one in direct mode
 * ({@link KineticNamedCommands#registerForeign}, through a supplier, so each run gets a fresh command) and one in
 * proxy mode ({@link KineticNamedCommands#registerForeignScheduled}, run by a small scheduler this part runs every
 * step). The Auto Builder lists both with an FTCLib badge ({@code Kinetic/Auto/CommandSources}), and the part writes
 * {@value #AUTO_NAME} (an auto that runs both) into the Auto Builder files once, on the first step after
 * {@link KineticCore#storageDir()} is set, and never replaces a file of that name. Run it from the "Kinetic Auto"
 * OpMode.
 *
 * <p>The "Kinetic Auto" OpMode clears the named commands at every INIT, so {@link #loop} registers them again when
 * they are missing, and reloads the chosen auto when it was checked in between (its "Unknown command" warnings for
 * these two names are then gone). The classes below are written from scratch for the simulator: they have the member
 * shapes Kinetic reads on the real libraries and nothing else is taken from them. Loaded by name by
 * {@code InteropDemo}, which calls {@link #start()} once and {@link #loop(double)} every sim step, on the simulator
 * thread. Nothing here runs without {@code --interop-demo}. Generic for any team: no team, robot, or season names.
 */
public final class DemoCommands {
    private DemoCommands() {
    }

    /** The named commands: direct mode (a supplier) and proxy mode (one shared command). */
    public static final String DIRECT = "ftclibDirect";
    public static final String SCHEDULED = "ftclibScheduled";
    /** The auto that runs both, and its file. */
    public static final String AUTO_NAME = "Interop demo";
    /** Seconds each demo command runs. */
    static final double RUN_S = 1.5;

    // ------------------------------------------------------------------------------------------------ library shapes

    /**
     * An FTCLib-shaped command: {@code initialize}, {@code execute}, {@code isFinished}, {@code end(boolean)}, and
     * {@code getName}, plus {@code schedule}, {@code isScheduled}, and {@code cancel} through {@link Scheduler}. It
     * runs for {@link #RUN_S} seconds of sim time and logs when it starts and ends.
     */
    public static final class TimedCommand {
        private final String name;
        private double startS;

        /**
         * A command named {@code name}.
         *
         * @param name the name in the log
         */
        public TimedCommand(String name) {
            this.name = name;
        }

        /** Starts the timer. */
        public void initialize() {
            startS = nowS;
            Kinetic.log("info", "interop", name + " started");
        }

        /** Does nothing (the demo's commands drive nothing). */
        public void execute() {
        }

        /**
         * True after {@link #RUN_S} seconds.
         *
         * @return true when done
         */
        public boolean isFinished() {
            return nowS - startS >= RUN_S;
        }

        /**
         * Logs the end.
         *
         * @param interrupted true when it was stopped early
         */
        public void end(boolean interrupted) {
            Kinetic.log("info", "interop", String.format(Locale.US, "%s %s after %.1f s", name,
                    interrupted ? "was interrupted" : "finished", nowS - startS));
        }

        /**
         * The command's name.
         *
         * @return the name
         */
        public String getName() {
            return name;
        }

        /** Hands the command to the scheduler. */
        public void schedule() {
            Scheduler.INSTANCE.schedule(this);
        }

        /**
         * True while the scheduler runs the command.
         *
         * @return true while scheduled
         */
        public boolean isScheduled() {
            return Scheduler.INSTANCE.isScheduled(this);
        }

        /** Ends the command as interrupted. */
        public void cancel() {
            Scheduler.INSTANCE.cancel(this);
        }
    }

    /** A supplier of fresh direct-mode commands ({@code get()}, like {@code java.util.function.Supplier}). */
    public static final class FreshCommands {
        /**
         * A new command.
         *
         * @return a fresh command
         */
        public TimedCommand get() {
            return new TimedCommand(DIRECT);
        }
    }

    /** An FTCLib-shaped scheduler: {@code schedule}, {@code isScheduled}, {@code cancel}, and {@code run}. */
    static final class Scheduler {
        static final Scheduler INSTANCE = new Scheduler();
        private final List<TimedCommand> running = new ArrayList<TimedCommand>();

        synchronized void schedule(TimedCommand c) {
            if (running.contains(c)) return;
            running.add(c);
            c.initialize();
        }

        synchronized boolean isScheduled(TimedCommand c) {
            return running.contains(c);
        }

        synchronized void cancel(TimedCommand c) {
            if (running.remove(c)) c.end(true);
        }

        /** One loop: executes each running command and finishes the ones that are done. */
        synchronized void run() {
            for (int i = running.size() - 1; i >= 0; i--) {
                TimedCommand c = running.get(i);
                c.execute();
                if (c.isFinished()) {
                    running.remove(i);
                    c.end(false);
                }
            }
        }

        synchronized void clear() {
            running.clear();
        }
    }

    // ------------------------------------------------------------------------------------------------ the demo

    /** Sim time of the current step (seconds), read by the commands. */
    private static double nowS;
    private static TimedCommand scheduled;
    private static boolean autoChecked;

    /** Registers the two commands. */
    public static void start() {
        Scheduler.INSTANCE.clear();
        scheduled = new TimedCommand(SCHEDULED);
        autoChecked = false;
        nowS = 0;
        register();
    }

    /**
     * One sim step at {@code tS} seconds: registers the commands again when an OpMode cleared them, runs the scheduler
     * (like {@code CommandScheduler.run()} in a team's loop), and writes {@value #AUTO_NAME} once storage is known.
     *
     * @param tS seconds since the sim started
     */
    public static void loop(double tS) {
        if (scheduled == null) start();
        nowS = tS;
        if (!KineticNamedCommands.has(DIRECT) || !KineticNamedCommands.has(SCHEDULED)) {
            register();
            recheckAuto();
        }
        Scheduler.INSTANCE.run();
        if (!autoChecked && KineticCore.get().storageDir() != null) {
            autoChecked = true;
            writeAuto(KineticCore.get().autoFiles());
        }
    }

    private static void register() {
        KineticNamedCommands.registerForeign(DIRECT, new FreshCommands());
        KineticNamedCommands.registerForeignScheduled(SCHEDULED, scheduled);
    }

    /** Reloads the loaded auto (not while it runs) when it warned about one of the two names. */
    private static void recheckAuto() {
        try {
            String loaded = KineticAuto.loadedAuto();
            if (loaded == null || loaded.isEmpty() || KineticAuto.isRunning()) return;
            for (String w : KineticAuto.warnings()) {
                if (w.contains("“" + DIRECT + "”") || w.contains("“" + SCHEDULED + "”")) {
                    KineticAuto.load(loaded);
                    return;
                }
            }
        } catch (Throwable ignored) {
            // the warnings stay; the commands still run
        }
    }

    /** The auto file's text: the direct-mode command, then the proxy-mode one. */
    static String autoJson() {
        return "{\n"
                + "  \"version\": 1,\n"
                + "  \"name\": \"" + AUTO_NAME + "\",\n"
                + "  \"folder\": \"Examples\",\n"
                + "  \"startingPose\": null,\n"
                + "  \"resetPose\": false,\n"
                + "  \"command\": {\n"
                + "    \"type\": \"sequential\",\n"
                + "    \"children\": [\n"
                + "      { \"type\": \"named\", \"name\": \"" + DIRECT + "\" },\n"
                + "      { \"type\": \"named\", \"name\": \"" + SCHEDULED + "\" }\n"
                + "    ]\n"
                + "  }\n"
                + "}\n";
    }

    /**
     * Writes {@value #AUTO_NAME} into {@code files} unless a file of that name is there. Returns true when it wrote
     * one; never throws.
     */
    static boolean writeAuto(AutoFiles files) {
        if (files == null) return false;
        String rel = AutoFiles.autoFile(AUTO_NAME);
        try {
            if (files.read(rel) != null) return false;
            files.write(rel, autoJson().getBytes(StandardCharsets.UTF_8));
            Kinetic.log("info", "interop", "Added the auto “" + AUTO_NAME + "” (runs " + DIRECT + " and " + SCHEDULED
                    + ")");
            return true;
        } catch (Throwable t) {
            Kinetic.log("warn", "interop", "Could not add the auto “" + AUTO_NAME + "”: " + t);
            return false;
        }
    }
}
