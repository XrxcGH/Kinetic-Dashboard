package com.kinetic.adapt.fakes.ftclib;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Synthetic command scheduler with the member shapes of FTCLib's and SolversLib's {@code CommandScheduler} (written for
 * these tests, only the names are the library's): a static {@code getInstance()} and an instance {@code reset()} that drops it (as
 * {@code CommandOpMode} does at the end of a run), {@code schedule}, {@code cancel}, {@code run}, {@code isScheduled},
 * and the four {@code onCommandInitialize}, {@code onCommandExecute}, {@code onCommandInterrupt}, and
 * {@code onCommandFinish} hook registrars taking a {@code Consumer<Command>} (hooks cannot be removed). This class has
 * no {@code getScheduledCommands()} (the FTCLib shape); {@link Listed} and {@link Setted} add it as a list and as a set
 * (the SolversLib shape). Counts hook registrations, so a test can check each instance is hooked once.
 */
public class CommandScheduler {
    /** The command shape: lifecycle methods and a name. */
    public interface Command {
        void initialize();

        void execute();

        boolean isFinished();

        void end(boolean interrupted);

        /** The name; the default is the simple class name, as in FTCLib. */
        String getName();
    }

    /** A command that runs for a number of {@link #run()} calls (0 = until canceled), with a fixed name. */
    public static class Steps implements Command {
        private final String name;
        private final int steps;
        private int done;

        public Steps(String name, int steps) {
            this.name = name;
            this.steps = steps;
        }

        @Override
        public void initialize() {
            done = 0;
        }

        @Override
        public void execute() {
            done++;
        }

        @Override
        public boolean isFinished() {
            return steps > 0 && done >= steps;
        }

        @Override
        public void end(boolean interrupted) {
        }

        @Override
        public String getName() {
            return name;
        }
    }

    /** A command with no name method at all (its name is its class name). */
    public static class Unnamed {
        public void initialize() {
        }
    }

    private static CommandScheduler instance;

    /** The current scheduler, made on first use. */
    public static synchronized CommandScheduler getInstance() {
        if (instance == null) instance = new CommandScheduler();
        return instance;
    }

    /** Sets the instance {@link #getInstance()} returns (a {@link Listed} or {@link Setted} scheduler in tests). */
    public static synchronized void setInstance(CommandScheduler s) {
        instance = s;
    }

    protected final Map<Object, Boolean> scheduled = new LinkedHashMap<Object, Boolean>();
    private final List<Consumer<Object>> initActions = new ArrayList<Consumer<Object>>();
    private final List<Consumer<Object>> executeActions = new ArrayList<Consumer<Object>>();
    private final List<Consumer<Object>> interruptActions = new ArrayList<Consumer<Object>>();
    private final List<Consumer<Object>> finishActions = new ArrayList<Consumer<Object>>();
    public int hookRegistrations;
    /** Counts changes to {@link #scheduled}, so {@link Listed} rebuilds its list only after one (no allocation). */
    protected int changes;

    /** Drops this instance: the next {@link #getInstance()} is a new scheduler. */
    public void reset() {
        synchronized (CommandScheduler.class) {
            if (instance == this) instance = null;
        }
    }

    /** Schedules commands not running yet: initializes each and calls the initialize hooks. */
    public void schedule(Object... commands) {
        for (Object c : commands) {
            if (scheduled.containsKey(c)) continue;
            if (c instanceof Command) ((Command) c).initialize();
            scheduled.put(c, Boolean.TRUE);
            changes++;
            for (Consumer<Object> a : initActions) a.accept(c);
        }
    }

    /** Ends running commands as interrupted and calls the interrupt hooks. */
    public void cancel(Object... commands) {
        for (Object c : commands) {
            if (!scheduled.containsKey(c)) continue;
            if (c instanceof Command) ((Command) c).end(true);
            for (Consumer<Object> a : interruptActions) a.accept(c);
            scheduled.remove(c);
            changes++;
        }
    }

    /** Cancels every running command. */
    public void cancelAll() {
        cancel(scheduled.keySet().toArray());
    }

    /** True while the command runs. */
    public boolean isScheduled(Object command) {
        return scheduled.containsKey(command);
    }

    /** One loop: executes each running command (with the execute hooks), then finishes the ones that are done. */
    public void run() {
        for (Object c : new ArrayList<Object>(scheduled.keySet())) {
            if (c instanceof Command) ((Command) c).execute();
            for (Consumer<Object> a : executeActions) a.accept(c);
            if (c instanceof Command && ((Command) c).isFinished()) {
                ((Command) c).end(false);
                for (Consumer<Object> a : finishActions) a.accept(c);
                scheduled.remove(c);
                changes++;
            }
        }
    }

    public void onCommandInitialize(Consumer<Object> action) {
        hookRegistrations++;
        initActions.add(action);
    }

    public void onCommandExecute(Consumer<Object> action) {
        hookRegistrations++;
        executeActions.add(action);
    }

    public void onCommandInterrupt(Consumer<Object> action) {
        hookRegistrations++;
        interruptActions.add(action);
    }

    public void onCommandFinish(Consumer<Object> action) {
        hookRegistrations++;
        finishActions.add(action);
    }

    /** The SolversLib shape: {@code getScheduledCommands()} as a list (kept up to date, read by index). */
    public static class Listed extends CommandScheduler {
        private final List<Object> list = new ArrayList<Object>();
        private final List<Object> view = Collections.unmodifiableList(list);
        private int seen = -1;
        public int polls;

        public List<Object> getScheduledCommands() {
            polls++;
            if (seen != changes) {
                seen = changes;
                list.clear();
                list.addAll(scheduled.keySet());
            }
            return view;
        }
    }

    /** The SolversLib shape with {@code getScheduledCommands()} as a set. */
    public static class Setted extends CommandScheduler {
        public Set<Object> getScheduledCommands() {
            return new LinkedHashSet<Object>(scheduled.keySet());
        }
    }

    /** A scheduler whose instances all compare equal, so only an identity check tells two of them apart. */
    public static class AllEqual extends CommandScheduler {
        @Override
        public boolean equals(Object o) {
            return o instanceof AllEqual;
        }

        @Override
        public int hashCode() {
            return 1;
        }
    }

    /** A command named by {@code name()} (no {@code getName()}). */
    public static class NamedByName {
        public String name() {
            return "Lift";
        }
    }

    /** A command whose {@code getName()} is not a string, so its {@code name()} is used. */
    public static class OddGetName {
        public int getName() {
            return 7;
        }

        public String name() {
            return "Wrist";
        }
    }

    /** A scheduler with none of the members Kinetic reads. */
    public static class Bare {
        public void run() {
        }
    }
}
