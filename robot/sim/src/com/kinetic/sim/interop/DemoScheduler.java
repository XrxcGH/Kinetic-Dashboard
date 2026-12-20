// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.interop;

import com.kinetic.adapt.KineticFtcLib;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The simulator's command scheduler part of {@code --interop-demo} (item 10 S11): an FTCLib-shaped
 * {@link CommandScheduler} runs a short cycle of commands, and the demo calls
 * {@link KineticFtcLib#commandScheduler(Object)} every step with the instance of that moment, the way a team using
 * FTCLib or SolversLib would. The app shows {@code Commands/Running} (the names of the commands running now) and
 * {@code Commands/Event} (each start, finish, and interrupt).
 *
 * <p>The cycle ({@link #CYCLE_S} seconds): {@code Drive} runs the whole time (like a default command), {@code Intake}
 * runs for 2 seconds, then {@code SpinUp} and {@code Score}; {@code Score} is canceled before it ends (an interrupt);
 * {@code Park} ends the cycle. Every {@link #RUNS_PER_RESET} cycles the scheduler is reset and a new instance is made,
 * as {@code CommandOpMode} does when a run ends, so the demo also shows Kinetic noticing a new scheduler.
 *
 * <p>The classes below are written from scratch for the simulator: they have the member shapes Kinetic reads on the
 * real libraries and nothing else is taken from them. Loaded by name by {@code InteropDemo}, which calls
 * {@link #start()} once and {@link #loop(double)} every sim tick, on the simulator thread. Generic for any team: no
 * team, robot, or season names.
 */
public final class DemoScheduler {
    private DemoScheduler() {
    }

    /** Seconds per cycle of commands, and cycles per scheduler instance. */
    static final double CYCLE_S = 12;
    static final int RUNS_PER_RESET = 2;

    // ------------------------------------------------------------------------------------------------ library shapes

    /** The command shape: lifecycle methods and a name. */
    public interface Command {
        /** Called once when the command is scheduled. */
        void initialize();

        /** Called every scheduler run while the command runs. */
        void execute();

        /** True when the command is done. */
        boolean isFinished();

        /** Called once when the command ends; {@code interrupted} is true when it was canceled. */
        void end(boolean interrupted);

        /** The command's name. */
        String getName();
    }

    /** A command that runs for a number of seconds of sim time (0 = until canceled). */
    public static final class TimedCommand implements Command {
        private final String name;
        private final double seconds;
        private double startS;

        /** A command named {@code name} that runs for {@code seconds} (0 = until canceled). */
        public TimedCommand(String name, double seconds) {
            this.name = name;
            this.seconds = seconds;
        }

        @Override
        public void initialize() {
            startS = nowS;
        }

        @Override
        public void execute() {
            // the demo's commands drive nothing
        }

        @Override
        public boolean isFinished() {
            return seconds > 0 && nowS - startS >= seconds;
        }

        @Override
        public void end(boolean interrupted) {
            // nothing to stop
        }

        @Override
        public String getName() {
            return name;
        }
    }

    /**
     * An FTCLib-shaped scheduler: {@code getInstance()}, {@code reset()} (the next {@code getInstance()} is a new
     * scheduler), {@code schedule}, {@code cancel}, {@code run}, {@code isScheduled}, and the four
     * {@code onCommandInitialize}, {@code onCommandExecute}, {@code onCommandInterrupt}, and {@code onCommandFinish}
     * hook registrars. It has no {@code getScheduledCommands()}, so Kinetic keeps the running list from the events.
     */
    public static final class CommandScheduler {
        private static CommandScheduler instance;

        /** The current scheduler, made on first use. */
        public static synchronized CommandScheduler getInstance() {
            if (instance == null) instance = new CommandScheduler();
            return instance;
        }

        private final Map<Command, Boolean> scheduled = new LinkedHashMap<Command, Boolean>();
        private final List<Command> toFinish = new ArrayList<Command>();
        private final List<Consumer<Command>> initActions = new ArrayList<Consumer<Command>>();
        private final List<Consumer<Command>> executeActions = new ArrayList<Consumer<Command>>();
        private final List<Consumer<Command>> interruptActions = new ArrayList<Consumer<Command>>();
        private final List<Consumer<Command>> finishActions = new ArrayList<Consumer<Command>>();

        /** Cancels every command and drops this instance. */
        public void reset() {
            cancelAll();
            synchronized (CommandScheduler.class) {
                if (instance == this) instance = null;
            }
        }

        /** Schedules a command that is not running: initializes it and calls the initialize hooks. */
        public void schedule(Command c) {
            if (c == null || scheduled.containsKey(c)) return;
            c.initialize();
            scheduled.put(c, Boolean.TRUE);
            for (int i = 0; i < initActions.size(); i++) initActions.get(i).accept(c);
        }

        /** Ends a running command as interrupted and calls the interrupt hooks. */
        public void cancel(Command c) {
            if (c == null || !scheduled.containsKey(c)) return;
            c.end(true);
            for (int i = 0; i < interruptActions.size(); i++) interruptActions.get(i).accept(c);
            scheduled.remove(c);
        }

        /** Cancels every running command. */
        public void cancelAll() {
            for (Command c : new ArrayList<Command>(scheduled.keySet())) cancel(c);
        }

        /** True while the command runs. */
        public boolean isScheduled(Command c) {
            return scheduled.containsKey(c);
        }

        /** One loop: executes each running command (with the execute hooks), then finishes the ones that are done. */
        public void run() {
            toFinish.clear();
            for (Map.Entry<Command, Boolean> e : scheduled.entrySet()) {
                Command c = e.getKey();
                c.execute();
                for (int i = 0; i < executeActions.size(); i++) executeActions.get(i).accept(c);
                if (c.isFinished()) toFinish.add(c);
            }
            for (int k = 0; k < toFinish.size(); k++) {
                Command c = toFinish.get(k);
                c.end(false);
                for (int i = 0; i < finishActions.size(); i++) finishActions.get(i).accept(c);
                scheduled.remove(c);
            }
        }

        /** Adds an action called with each command when it starts. */
        public void onCommandInitialize(Consumer<Command> action) {
            initActions.add(action);
        }

        /** Adds an action called with each running command every run. */
        public void onCommandExecute(Consumer<Command> action) {
            executeActions.add(action);
        }

        /** Adds an action called with each command when it is canceled. */
        public void onCommandInterrupt(Consumer<Command> action) {
            interruptActions.add(action);
        }

        /** Adds an action called with each command when it finishes on its own. */
        public void onCommandFinish(Consumer<Command> action) {
            finishActions.add(action);
        }
    }

    // ------------------------------------------------------------------------------------------------ the demo

    /** Sim time of the current step (seconds), read by the commands. */
    private static double nowS;
    /** The cycle number of the last step (-1 before the first), and the step's time within its cycle. */
    private static long cycle = -1;
    private static double lastInCycle;
    private static Command drive, intake, spinUp, score, park;

    /** Builds the commands and drops any scheduler left from an earlier start. */
    public static void start() {
        CommandScheduler.getInstance().reset();
        drive = new TimedCommand("Drive", 0);
        intake = new TimedCommand("Intake", 2);
        spinUp = new TimedCommand("SpinUp", 1.5);
        score = new TimedCommand("Score", 3);
        park = new TimedCommand("Park", 2);
        cycle = -1;
        lastInCycle = 0;
        nowS = 0;
    }

    /**
     * Runs the scheduler for one step at sim time {@code tS} (seconds), starts or cancels the commands the cycle calls
     * for, and publishes the scheduler through Kinetic.
     *
     * @param tS seconds since the sim started
     */
    public static void loop(double tS) {
        if (drive == null) start();
        nowS = tS;
        long c = (long) Math.floor(tS / CYCLE_S);
        double inCycle = tS - c * CYCLE_S;
        if (c != cycle) {
            if (cycle >= 0 && c % RUNS_PER_RESET == 0) {
                CommandScheduler.getInstance().reset(); // a run ended: the next getInstance() is a new scheduler
            }
            cycle = c;
            lastInCycle = -1;
            CommandScheduler.getInstance().schedule(drive);
            CommandScheduler.getInstance().schedule(intake);
        }
        CommandScheduler s = CommandScheduler.getInstance();
        if (crossed(3)) s.schedule(spinUp);
        if (crossed(5)) s.schedule(score);
        if (crossed(6.5)) s.cancel(score);
        if (crossed(8)) s.schedule(park);
        lastInCycle = inCycle;
        s.run();
        KineticFtcLib.commandScheduler(CommandScheduler.getInstance());
    }

    /** True on the first step at or after {@code atS} seconds into the cycle. */
    private static boolean crossed(double atS) {
        double inCycle = nowS - cycle * CYCLE_S;
        return lastInCycle < atS && inCycle >= atS;
    }
}
