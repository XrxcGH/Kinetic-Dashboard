package com.kinetic.auto;

import com.kinetic.Kinetic;

import java.util.ArrayList;
import java.util.List;

/**
 * Factories for {@link KineticCommand}s (AUTO-DESIGN.md 3.3), WPILib style:
 * <pre>
 *   KineticCommands.sequential(
 *       KineticAuto.pathCommand("To basket"),
 *       KineticCommands.instant(new Runnable() { public void run() { claw.open(); } }),
 *       KineticCommands.waitSeconds(0.3),
 *       KineticCommands.deadline(KineticAuto.pathCommand("To samples"), KineticCommands.named("intake")));
 * </pre>
 * Group semantics: {@code sequential} runs its children one after another, and when one finishes the next one's
 * initialize and execute run in the same loop; {@code parallel} ends when every child has ended; {@code race} ends when
 * any child ends and interrupts the others; {@code deadline} ends when its first child ends and interrupts the others.
 * Empty groups end at once. An exception thrown by a child is caught: it is logged, reported as a warning, and that
 * child counts as finished, so the rest of the auto continues.
 * <p>
 * A command object keeps state: do not put the same instance in two places that can run at the same time.
 */
public final class KineticCommands {
    private KineticCommands() {
    }

    /** Receives warnings (unknown named commands, commands that threw). Set by the auto runner. */
    interface WarningSink {
        void warn(String message);
    }

    private static volatile KineticClock clock = null;
    static volatile WarningSink warningSink = null;

    // ------------------------------------------------------------------------------------------------ time

    /** Replaces the clock (tests and the simulator); null restores System.nanoTime(). */
    public static void setClock(KineticClock c) {
        clock = c;
    }

    /** Seconds from the current clock. */
    public static double nowS() {
        KineticClock c = clock;
        if (c != null) {
            try {
                return c.nowS();
            } catch (Throwable ignored) {
                // fall back to the system clock
            }
        }
        return System.nanoTime() / 1e9;
    }

    static void warn(String message) {
        WarningSink s = warningSink;
        if (s != null) {
            try {
                s.warn(message);
                return;
            } catch (Throwable ignored) {
                // log below
            }
        }
        try {
            Kinetic.log("warn", "auto", message);
        } catch (Throwable ignored) {
        }
    }

    /** A short description of a command for messages ("command “intake”", "WaitCommand"). */
    static String describe(KineticCommand c) {
        if (c instanceof Guarded) return describe(((Guarded) c).inner);
        if (c instanceof NamedCommand) return "command “" + ((NamedCommand) c).name + "”";
        if (c == null) return "a missing command";
        String n = c.getClass().getSimpleName();
        return n == null || n.isEmpty() ? "a command" : n;
    }

    // ------------------------------------------------------------------------------------------------ leaves

    /** Finishes at once and does nothing. */
    public static KineticCommand none() {
        return new Instant(null);
    }

    /** Runs {@code action} once (in initialize) and finishes. */
    public static KineticCommand instant(Runnable action) {
        return new Instant(action);
    }

    /** Runs {@code action} every loop and never finishes (put it in a race or a deadline, or interrupt it). */
    public static KineticCommand run(Runnable action) {
        return new RunUntil(action, null);
    }

    /** Runs {@code action} every loop until {@code done} returns true. */
    public static KineticCommand runUntil(Runnable action, KineticCondition done) {
        return new RunUntil(action, done);
    }

    /** Runs {@code onStart} once, never finishes on its own, and runs {@code onEnd} when it ends or is interrupted. */
    public static KineticCommand startEnd(Runnable onStart, Runnable onEnd) {
        return new StartEnd(onStart, onEnd);
    }

    /** Waits for {@code seconds} (0 or less finishes at once). */
    public static KineticCommand waitSeconds(double seconds) {
        return new Wait(seconds);
    }

    /** Waits until {@code condition} returns true (checked once per loop). */
    public static KineticCommand waitUntil(KineticCondition condition) {
        return new RunUntil(null, condition);
    }

    /** Runs the command registered as {@code name} (looked up when it starts); unknown names do nothing and warn. */
    public static KineticCommand named(String name) {
        return new NamedCommand(name);
    }

    // ------------------------------------------------------------------------------------------------ groups

    /** Runs the commands one after another. */
    public static KineticCommand sequential(KineticCommand... commands) {
        return new Sequential(guardAll(commands));
    }

    /** Runs the commands together; ends when all of them have ended. */
    public static KineticCommand parallel(KineticCommand... commands) {
        return new Parallel(guardAll(commands), Parallel.ALL);
    }

    /** Runs the commands together; ends when any of them ends and interrupts the others. */
    public static KineticCommand race(KineticCommand... commands) {
        return new Parallel(guardAll(commands), Parallel.RACE);
    }

    /** Runs the commands together; ends when {@code deadline} ends and interrupts the others. */
    public static KineticCommand deadline(KineticCommand deadline, KineticCommand... others) {
        KineticCommand[] all = new KineticCommand[1 + (others == null ? 0 : others.length)];
        all[0] = deadline;
        for (int i = 1; i < all.length; i++) all[i] = others[i - 1];
        return new Parallel(guardAll(all), Parallel.DEADLINE);
    }

    /**
     * Wraps a command so that an exception thrown by any of its methods is caught, logged, reported as a warning, and
     * the command counts as finished. Group children are wrapped automatically.
     */
    public static KineticCommand safe(KineticCommand command) {
        if (command instanceof Guarded) return command;
        return new Guarded(command);
    }

    private static List<KineticCommand> guardAll(KineticCommand[] commands) {
        List<KineticCommand> out = new ArrayList<KineticCommand>();
        if (commands == null) return out;
        for (KineticCommand c : commands) out.add(safe(c));
        return out;
    }

    // ------------------------------------------------------------------------------------------------ classes

    static final class Instant implements KineticCommand {
        private final Runnable action;

        Instant(Runnable action) {
            this.action = action;
        }

        @Override
        public void initialize() {
            if (action != null) action.run();
        }

        @Override
        public void execute() {
        }

        @Override
        public boolean isFinished() {
            return true;
        }

        @Override
        public void end(boolean interrupted) {
        }
    }

    static final class RunUntil implements KineticCommand {
        private final Runnable action;
        private final KineticCondition done;

        RunUntil(Runnable action, KineticCondition done) {
            this.action = action;
            this.done = done;
        }

        @Override
        public void initialize() {
        }

        @Override
        public void execute() {
            if (action != null) action.run();
        }

        @Override
        public boolean isFinished() {
            return done != null && done.get();
        }

        @Override
        public void end(boolean interrupted) {
        }
    }

    static final class StartEnd implements KineticCommand {
        private final Runnable onStart;
        private final Runnable onEnd;

        StartEnd(Runnable onStart, Runnable onEnd) {
            this.onStart = onStart;
            this.onEnd = onEnd;
        }

        @Override
        public void initialize() {
            if (onStart != null) onStart.run();
        }

        @Override
        public void execute() {
        }

        @Override
        public boolean isFinished() {
            return false;
        }

        @Override
        public void end(boolean interrupted) {
            if (onEnd != null) onEnd.run();
        }
    }

    static final class Wait implements KineticCommand {
        final double seconds;
        private double start;

        Wait(double seconds) {
            this.seconds = seconds;
        }

        @Override
        public void initialize() {
            start = nowS();
        }

        @Override
        public void execute() {
        }

        @Override
        public boolean isFinished() {
            return !(seconds > 0) || nowS() - start >= seconds;
        }

        @Override
        public void end(boolean interrupted) {
        }
    }

    /** Resolves a named command when it starts (so it may be registered after the auto was built). */
    static final class NamedCommand implements KineticCommand {
        final String name;
        private KineticCommand inner;

        NamedCommand(String name) {
            this.name = name == null ? "" : name;
        }

        @Override
        public void initialize() {
            inner = KineticNamedCommands.create(name);
            if (inner == null) {
                warn("Unknown command “" + name + "”; it was skipped (register it with KineticNamedCommands)");
                return;
            }
            inner = safe(inner);
            inner.initialize();
        }

        @Override
        public void execute() {
            if (inner != null) inner.execute();
        }

        @Override
        public boolean isFinished() {
            return inner == null || inner.isFinished();
        }

        @Override
        public void end(boolean interrupted) {
            KineticCommand c = inner;
            inner = null;
            if (c != null) c.end(interrupted);
        }
    }

    /** Catches every exception of the wrapped command; after one, the command counts as finished. */
    static final class Guarded implements KineticCommand {
        final KineticCommand inner;
        private boolean failed;

        Guarded(KineticCommand inner) {
            this.inner = inner;
        }

        private void fail(String what, Throwable t) {
            failed = true;
            warn("The " + describe(inner) + " failed in " + what + ": " + t + "; the auto continues");
        }

        @Override
        public void initialize() {
            failed = false;
            if (inner == null) return;
            try {
                inner.initialize();
            } catch (Throwable t) {
                fail("initialize", t);
            }
        }

        @Override
        public void execute() {
            if (failed || inner == null) return;
            try {
                inner.execute();
            } catch (Throwable t) {
                fail("execute", t);
            }
        }

        @Override
        public boolean isFinished() {
            if (failed || inner == null) return true;
            try {
                return inner.isFinished();
            } catch (Throwable t) {
                fail("isFinished", t);
                return true;
            }
        }

        @Override
        public void end(boolean interrupted) {
            if (inner == null) return;
            boolean wasFailed = failed;
            try {
                inner.end(interrupted || wasFailed);
            } catch (Throwable t) {
                if (!wasFailed) fail("end", t);
            }
        }
    }

    static final class Sequential implements KineticCommand {
        final List<KineticCommand> children;
        private int index;

        Sequential(List<KineticCommand> children) {
            this.children = children;
        }

        @Override
        public void initialize() {
            index = 0;
            if (!children.isEmpty()) children.get(0).initialize();
        }

        @Override
        public void execute() {
            while (index < children.size()) {
                KineticCommand c = children.get(index);
                c.execute();
                if (!c.isFinished()) return;
                c.end(false);
                index++;
                if (index < children.size()) children.get(index).initialize();
            }
        }

        @Override
        public boolean isFinished() {
            return index >= children.size();
        }

        @Override
        public void end(boolean interrupted) {
            if (interrupted && index < children.size()) children.get(index).end(true);
            index = children.size();
        }
    }

    static final class Parallel implements KineticCommand {
        static final int ALL = 0;
        static final int RACE = 1;
        static final int DEADLINE = 2;
        final List<KineticCommand> children;
        final int mode;
        private boolean[] running;
        private boolean done;

        Parallel(List<KineticCommand> children, int mode) {
            this.children = children;
            this.mode = mode;
        }

        @Override
        public void initialize() {
            running = new boolean[children.size()];
            done = children.isEmpty();
            for (int i = 0; i < children.size(); i++) {
                running[i] = true;
                children.get(i).initialize();
            }
        }

        @Override
        public void execute() {
            if (done || running == null) return;
            boolean any = false;
            for (int i = 0; i < children.size(); i++) {
                if (!running[i]) continue;
                KineticCommand c = children.get(i);
                c.execute();
                if (c.isFinished()) {
                    c.end(false);
                    running[i] = false;
                    any = true;
                }
            }
            if (mode == ALL) {
                done = true;
                for (boolean r : running) if (r) done = false;
            } else if (mode == RACE) {
                done = any;
            } else {
                done = !running[0];
            }
            if (done) interruptRunning();
        }

        private void interruptRunning() {
            if (running == null) return;
            for (int i = 0; i < children.size(); i++) {
                if (running[i]) {
                    running[i] = false;
                    children.get(i).end(true);
                }
            }
        }

        @Override
        public boolean isFinished() {
            return done;
        }

        @Override
        public void end(boolean interrupted) {
            interruptRunning();
            done = true;
        }
    }
}
