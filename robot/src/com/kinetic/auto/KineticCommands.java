// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import com.kinetic.Kinetic;

import java.lang.reflect.Array;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * Factories for {@link KineticCommand}s, WPILib style:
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

    // ------------------------------------------------------------------------------------------------ other libraries

    /** The interface {@link #toIvy} implements, loaded by name (Kinetic does not depend on Ivy). */
    static final String IVY_COMMAND = "com.pedropathing.ivy.Command";

    /**
     * Runs a command from another library in <b>direct mode</b> (the default): Kinetic calls the command's lifecycle
     * itself, the way it runs its own commands, and never touches that library's scheduler. The shapes, matched by
     * member names and looked up once per class:
     * <ul>
     *   <li>FTCLib and SolversLib: {@code initialize()}, {@code execute()}, {@code isFinished()}, and
     *   {@code end(boolean)};</li>
     *   <li>NextFTC 1: {@code start()}, {@code update()}, {@code isDone()}, and {@code stop(boolean)};</li>
     *   <li>Ivy: {@code start()}, {@code execute()}, {@code done()}, and {@code end(EndCondition)} (see
     *   {@link #fromIvy}).</li>
     * </ul>
     * Interrupting it (a race, a deadline, or the end of the OpMode) calls {@code end(true)} (NextFTC:
     * {@code stop(true)}). Use direct mode for commands inside Kinetic groups and when your code runs no scheduler. The
     * library's requirements and default commands do not apply in direct mode; for those, see
     * {@link #foreignScheduled}. The mode is your choice: Kinetic never picks it from the object, because every FTCLib
     * and SolversLib command has both the lifecycle methods and {@code schedule()}.
     * <p>
     * The name in warnings comes from {@code getName()} or {@code name()}, else the simple class name. Never throws:
     * an exception from the command is reported as a warning and the command counts as finished, and an object of no
     * known shape (or null) becomes a command that warns once and ends. A {@link KineticCommand} is returned as is.
     *
     * @param command an FTCLib, SolversLib, NextFTC 1, or Ivy command
     * @return a command for Kinetic autos and groups
     */
    public static KineticCommand foreign(Object command) {
        if (command instanceof KineticCommand) return (KineticCommand) command;
        return new Foreign(command, shapeOf(command, SHAPE_ANY), false);
    }

    /**
     * Runs a command from another library in <b>proxy mode</b>, for code that calls its library's
     * {@code CommandScheduler.run()} every loop: Kinetic calls the command's {@code schedule()} when it starts, counts
     * it as finished when {@code isScheduled()} turns false, and calls {@code cancel()} when it is interrupted. The
     * library's scheduler runs the command, so its requirements and default commands stay correct.
     * <p>
     * Scheduling a command that belongs to one of the library's own groups throws, so proxy mode runs inside
     * {@link #safe}: the error becomes a warning and the step counts as finished. Use direct mode
     * ({@link #foreign}) for grouped commands. Never throws; an object without {@code schedule()},
     * {@code isScheduled()}, and {@code cancel()} becomes a command that warns once and ends.
     *
     * @param command an FTCLib, SolversLib, or Ivy command
     * @return a command for Kinetic autos and groups
     */
    public static KineticCommand foreignScheduled(Object command) {
        if (command instanceof KineticCommand) return (KineticCommand) command;
        return safe(new Foreign(command, scheduledShape(command), true));
    }

    /**
     * Runs a Pedro Pathing Ivy command in direct mode: {@code start()}, then {@code execute()} until {@code done()},
     * then {@code end(EndCondition)}, with the end condition found by name through that method's parameter type (a
     * finished constant such as {@code FINISHED}, or an interrupted one such as {@code INTERRUPTED}). Ivy's scheduler API
     * and its full set of end conditions are UNVERIFIED, so direct mode is the default; for scheduled mode
     * ({@code schedule()}, {@code isScheduled()}, and {@code cancel()}), pass the command to {@link #foreignScheduled}.
     * Never throws; an object without the Ivy shape becomes a command that warns once and ends.
     *
     * @param ivyCommand an Ivy command
     * @return a command for Kinetic autos and groups
     */
    public static KineticCommand fromIvy(Object ivyCommand) {
        if (ivyCommand instanceof KineticCommand) return (KineticCommand) ivyCommand;
        return new Foreign(ivyCommand, shapeOf(ivyCommand, SHAPE_IVY), false);
    }

    /**
     * Wraps a Kinetic command as a Pedro Pathing Ivy command, so an Ivy scheduler or group can run it. Returns a
     * {@link Proxy} implementing {@code com.pedropathing.ivy.Command} (loaded by name, so Kinetic does not depend on
     * Ivy) that answers every method of that interface itself: {@code start()}, {@code execute()}, {@code done()}, and
     * {@code end(EndCondition)} run the command, and the rest return Ivy's defaults: {@code interruptedBehavior()} END,
     * {@code blockedBehavior()} CANCEL, {@code conflictBehavior()} OVERRIDE, {@code priority()} 0, and
     * {@code requirements()} empty unless you give requirements. Each constant is found by name through the return
     * type of its method. The interface's method set is UNVERIFIED; any other method returns a neutral value.
     * <p>
     * Returns null and logs once when Ivy is not in the project or a constant does not resolve. Never throws; an
     * exception from the command is reported as a warning and the command counts as finished.
     *
     * @param command the Kinetic command (null runs nothing and finishes)
     * @param requirements the subsystems the command needs (none means no requirements)
     * @return the Ivy command, or null
     */
    public static Object toIvy(KineticCommand command, Object... requirements) {
        return toIvy(IVY_COMMAND, command, requirements);
    }

    /**
     * Runs a NextFTC 1 command in direct mode: {@code start()}, then {@code update()} until {@code isDone()}, then
     * {@code stop(boolean)} ({@code stop(true)} when interrupted). The explicit form of the NextFTC 1 shape that
     * {@link #foreign} also accepts. The name in warnings comes from {@code name()} or {@code getName()}. Never throws;
     * an object without that shape becomes a command that warns once and ends.
     *
     * @param command a NextFTC 1 command
     * @return a command for Kinetic autos and groups
     */
    public static KineticCommand fromNextFtcV1(Object command) {
        if (command instanceof KineticCommand) return (KineticCommand) command;
        return new Foreign(command, shapeOf(command, SHAPE_NEXTFTC1), false);
    }

    // ---- foreign command helpers (private)

    private static final int SHAPE_NONE = 0;
    private static final int SHAPE_FTCLIB = 1;
    private static final int SHAPE_NEXTFTC1 = 2;
    private static final int SHAPE_IVY = 3;
    private static final int SHAPE_SCHEDULED = 4;
    private static final int SHAPE_ANY = -1;

    /** Shared argument arrays (never modified by {@code Method.invoke}), so a loop allocates nothing. */
    private static final Object[] NO_ARGS = new Object[0];
    private static final Object[] ARGS_TRUE = {Boolean.TRUE};
    private static final Object[] ARGS_FALSE = {Boolean.FALSE};

    /** End-condition names read as "finished on its own" and as "interrupted" (Ivy's set is unverified). */
    private static final String[] FINISHED_NAMES = {"FINISHED", "FINISH", "COMPLETED", "COMPLETE", "DONE", "NORMAL",
            "ENDED", "SUCCESS"};
    private static final String[] INTERRUPTED_NAMES = {"INTERRUPTED", "INTERRUPT", "CANCELED", "CANCEL", "STOPPED"};

    /** The members Kinetic calls on one foreign class, found once (null when missing). */
    private static final class Members {
        Method initialize, execute, isFinished, endBoolean;
        Method start, update, isDone, stop;
        Method done, endCondition;
        Object[] endFinished, endInterrupted;
        Method schedule, isScheduled, cancel;
        Method getName, name;

        boolean has(int shape) {
            switch (shape) {
                case SHAPE_FTCLIB:
                    return initialize != null && execute != null && isFinished != null && endBoolean != null;
                case SHAPE_NEXTFTC1:
                    return start != null && update != null && isDone != null && stop != null;
                case SHAPE_IVY:
                    return start != null && execute != null && done != null && endCondition != null;
                case SHAPE_SCHEDULED:
                    return schedule != null && isScheduled != null && cancel != null;
                default:
                    return false;
            }
        }
    }

    private static final Map<Class<?>, Members> MEMBERS = new HashMap<Class<?>, Members>();

    private static Members members(Class<?> c) {
        synchronized (MEMBERS) {
            Members m = MEMBERS.get(c);
            if (m == null) {
                m = findMembers(c);
                MEMBERS.put(c, m);
            }
            return m;
        }
    }

    private static Members findMembers(Class<?> c) {
        Members m = new Members();
        m.initialize = method(c, "initialize", null);
        m.execute = method(c, "execute", null);
        m.isFinished = method(c, "isFinished", boolean.class);
        m.endBoolean = method(c, "end", null, boolean.class);
        m.start = method(c, "start", null);
        m.update = method(c, "update", null);
        m.isDone = method(c, "isDone", boolean.class);
        m.stop = method(c, "stop", null, boolean.class);
        m.done = method(c, "done", boolean.class);
        m.schedule = method(c, "schedule", null);
        m.isScheduled = method(c, "isScheduled", boolean.class);
        m.cancel = method(c, "cancel", null);
        m.getName = method(c, "getName", String.class);
        m.name = method(c, "name", String.class);
        try {
            for (Method k : c.getMethods()) {
                Class<?>[] p = k.getParameterTypes();
                if (k.getName().equals("end") && p.length == 1 && p[0].isEnum()) {
                    open(k);
                    m.endCondition = k;
                    m.endFinished = new Object[]{endConstant(p[0], FINISHED_NAMES, null)};
                    m.endInterrupted = new Object[]{endConstant(p[0], INTERRUPTED_NAMES, m.endFinished[0])};
                    break;
                }
            }
        } catch (Throwable ignored) {
            // no Ivy shape
        }
        return m;
    }

    /**
     * The public no-argument (or one-argument, {@code arg}) method {@code name}, or null. {@code returns} null accepts
     * any return type.
     */
    private static Method method(Class<?> c, String name, Class<?> returns, Class<?>... arg) {
        try {
            Method k = c.getMethod(name, arg);
            if (returns != null && k.getReturnType() != returns) return null;
            open(k);
            return k;
        } catch (Throwable t) {
            return null;
        }
    }

    private static void open(Method k) {
        try {
            k.setAccessible(true); // a public method declared on a non-public class needs this to be invoked
        } catch (Throwable ignored) {
        }
    }

    /** The constant of {@code type} with one of {@code names}, else the first one that is not {@code not}, else null. */
    private static Object endConstant(Class<?> type, String[] names, Object not) {
        Object[] all = type.getEnumConstants();
        if (all == null || all.length == 0) return null;
        for (String n : names) {
            for (Object c : all) if (((Enum<?>) c).name().equals(n)) return c;
        }
        for (Object c : all) if (c != not) return c;
        return all[0];
    }

    private static boolean isFinishedName(Object condition) {
        if (!(condition instanceof Enum)) return condition == null;
        String n = ((Enum<?>) condition).name();
        for (String f : FINISHED_NAMES) if (f.equals(n)) return true;
        return false;
    }

    /** The shape Kinetic runs {@code command} with: {@code want}, or the first of FTCLib, NextFTC 1, and Ivy. */
    private static int shapeOf(Object command, int want) {
        if (command == null) return SHAPE_NONE;
        Members m = members(command.getClass());
        if (want != SHAPE_ANY) return m.has(want) ? want : SHAPE_NONE;
        if (m.has(SHAPE_FTCLIB)) return SHAPE_FTCLIB;
        if (m.has(SHAPE_NEXTFTC1)) return SHAPE_NEXTFTC1;
        if (m.has(SHAPE_IVY)) return SHAPE_IVY;
        return SHAPE_NONE;
    }

    private static int scheduledShape(Object command) {
        return command != null && members(command.getClass()).has(SHAPE_SCHEDULED) ? SHAPE_SCHEDULED : SHAPE_NONE;
    }

    /**
     * The library a class's lifecycle shape suggests, for a command whose package names no library:
     * {@code "ftclib"}, {@code "nextftc1"}, {@code "ivy"}, or null (KineticNamedCommands' source list).
     */
    static String shapeSource(Class<?> c) {
        if (c == null) return null;
        Members m = members(c);
        if (m.has(SHAPE_FTCLIB)) return "ftclib";
        if (m.has(SHAPE_NEXTFTC1)) return "nextftc1";
        if (m.has(SHAPE_IVY)) return "ivy";
        return null;
    }

    /** The command's name: {@code getName()}, else {@code name()}, else the simple class name. Never throws. */
    private static String foreignName(Object command, Members m) {
        if (command == null) return "a missing command";
        Method[] tries = {m.getName, m.name};
        for (Method k : tries) {
            if (k == null) continue;
            try {
                Object v = k.invoke(command, NO_ARGS);
                if (v instanceof String && !((String) v).trim().isEmpty()) return (String) v;
            } catch (Throwable ignored) {
                // next
            }
        }
        String n = command.getClass().getSimpleName();
        return n == null || n.isEmpty() ? command.getClass().getName() : n;
    }

    private static Throwable cause(Throwable t) {
        return t instanceof InvocationTargetException && t.getCause() != null ? t.getCause() : t;
    }

    /** A foreign command run in direct mode (its lifecycle) or proxy mode (its scheduler). Never throws. */
    static final class Foreign implements KineticCommand {
        final Object target;
        final String name;
        private final Members m;
        private final int shape;
        private final boolean scheduled;
        private boolean failed;
        private boolean warned;

        Foreign(Object target, int shape, boolean scheduled) {
            this.target = target;
            this.m = target == null ? new Members() : members(target.getClass());
            this.shape = shape;
            this.scheduled = scheduled;
            this.name = foreignName(target, m);
        }

        private void fail(String what, Throwable t) {
            failed = true;
            warn("The command “" + name + "” failed in " + what + ": " + cause(t) + "; the auto continues");
        }

        private Object call(Method k, Object[] args, String what) {
            if (k == null) return null;
            try {
                return k.invoke(target, args);
            } catch (Throwable t) {
                fail(what, t);
                return null;
            }
        }

        @Override
        public void initialize() {
            failed = false;
            if (shape == SHAPE_NONE) {
                failed = true;
                if (!warned) {
                    warned = true;
                    warn(scheduled
                            ? "The command “" + name + "” has no schedule(), isScheduled(), and cancel(), so Kinetic"
                            + " cannot schedule it; it was skipped"
                            : "The command “" + name + "” is not a command shape Kinetic knows (FTCLib, SolversLib,"
                            + " NextFTC 1, or Ivy); it was skipped");
                }
                return;
            }
            if (shape == SHAPE_SCHEDULED) call(m.schedule, NO_ARGS, "schedule");
            else if (shape == SHAPE_FTCLIB) call(m.initialize, NO_ARGS, "initialize");
            else call(m.start, NO_ARGS, "start");
        }

        @Override
        public void execute() {
            if (failed) return;
            if (shape == SHAPE_FTCLIB || shape == SHAPE_IVY) call(m.execute, NO_ARGS, "execute");
            else if (shape == SHAPE_NEXTFTC1) call(m.update, NO_ARGS, "update");
            // proxy mode: the library's scheduler runs it
        }

        @Override
        public boolean isFinished() {
            if (failed) return true;
            Object v;
            if (shape == SHAPE_SCHEDULED) {
                v = call(m.isScheduled, NO_ARGS, "isScheduled");
                return failed || !Boolean.TRUE.equals(v);
            }
            if (shape == SHAPE_FTCLIB) v = call(m.isFinished, NO_ARGS, "isFinished");
            else if (shape == SHAPE_NEXTFTC1) v = call(m.isDone, NO_ARGS, "isDone");
            else v = call(m.done, NO_ARGS, "done");
            return failed || Boolean.TRUE.equals(v);
        }

        @Override
        public void end(boolean interrupted) {
            if (shape == SHAPE_NONE) return;
            boolean wasFailed = failed;
            boolean stopped = interrupted || wasFailed;
            try {
                if (shape == SHAPE_SCHEDULED) {
                    if (stopped && Boolean.TRUE.equals(m.isScheduled.invoke(target, NO_ARGS))) {
                        m.cancel.invoke(target, NO_ARGS);
                    }
                } else if (shape == SHAPE_FTCLIB) {
                    m.endBoolean.invoke(target, stopped ? ARGS_TRUE : ARGS_FALSE);
                } else if (shape == SHAPE_NEXTFTC1) {
                    m.stop.invoke(target, stopped ? ARGS_TRUE : ARGS_FALSE);
                } else {
                    m.endCondition.invoke(target, stopped ? m.endInterrupted : m.endFinished);
                }
            } catch (Throwable t) {
                if (!wasFailed) fail(shape == SHAPE_SCHEDULED ? "cancel" : "end", t);
            }
        }
    }

    // ---- toIvy (private)

    private static final Object NOTE_LOCK = new Object();
    private static final Map<String, Boolean> NOTED = new HashMap<String, Boolean>();

    /** Logs {@code message} once per {@code key} for the whole process. Never throws. */
    private static void noteOnce(String key, String message) {
        synchronized (NOTE_LOCK) {
            if (NOTED.put(key, Boolean.TRUE) != null) return;
        }
        try {
            Kinetic.log("warn", "auto", message);
        } catch (Throwable ignored) {
        }
    }

    /** {@link #toIvy(KineticCommand, Object...)} with the interface named (tests use a second, synthetic one). */
    static Object toIvy(String interfaceName, KineticCommand command, Object[] requirements) {
        try {
            Class<?> iface = load(interfaceName);
            if (iface == null || !iface.isInterface()) {
                noteOnce("toIvy:absent:" + interfaceName, "KineticCommands.toIvy: Ivy (" + interfaceName + ") is not in"
                        + " this project, so it returned null");
                return null;
            }
            IvyCommand h = new IvyCommand(safe(command == null ? none() : command), describe(command));
            for (Method k : iface.getMethods()) {
                String n = k.getName();
                if (k.getParameterTypes().length != 0) continue;
                String want = "interruptedBehavior".equals(n) ? "END" : "blockedBehavior".equals(n) ? "CANCEL"
                        : "conflictBehavior".equals(n) ? "OVERRIDE" : null;
                if (want != null) {
                    Object c = constant(k.getReturnType(), want);
                    if (c == null) {
                        noteOnce("toIvy:constant:" + interfaceName + ":" + n, "KineticCommands.toIvy: " + n + "() has no"
                                + " constant " + want + " in " + k.getReturnType().getName() + ", so it returned null");
                        return null;
                    }
                    h.answers.put(n, c);
                } else if ("requirements".equals(n)) {
                    h.answers.put(n, requirementsValue(k.getReturnType(), requirements));
                }
            }
            ClassLoader cl = iface.getClassLoader();
            if (cl == null) cl = KineticCommands.class.getClassLoader();
            return Proxy.newProxyInstance(cl, new Class<?>[]{iface}, h);
        } catch (Throwable t) {
            noteOnce("toIvy:failed:" + interfaceName, "KineticCommands.toIvy failed (" + t + "), so it returned null");
            return null;
        }
    }

    private static Class<?> load(String name) {
        ClassLoader[] loaders = {KineticCommands.class.getClassLoader(), Thread.currentThread().getContextClassLoader()};
        for (ClassLoader cl : loaders) {
            try {
                return Class.forName(name, false, cl);
            } catch (Throwable ignored) {
                // next loader
            }
        }
        return null;
    }

    /** The enum constant {@code name} of {@code type}, or null when {@code type} is not an enum or lacks it. */
    private static Object constant(Class<?> type, String name) {
        if (type == null || !type.isEnum()) return null;
        Object[] all = type.getEnumConstants();
        if (all != null) for (Object c : all) if (((Enum<?>) c).name().equals(name)) return c;
        return null;
    }

    /** {@code requirements} as the return type wants them: an array, a set, or a list (null when none fits). */
    private static Object requirementsValue(Class<?> type, Object[] requirements) {
        List<Object> given = new ArrayList<Object>();
        if (requirements != null) for (Object r : requirements) if (r != null) given.add(r);
        if (type.isArray()) {
            Class<?> el = type.getComponentType();
            List<Object> fit = new ArrayList<Object>();
            for (Object r : given) if (!el.isPrimitive() && el.isInstance(r)) fit.add(r);
            Object arr = Array.newInstance(el, fit.size());
            for (int i = 0; i < fit.size(); i++) Array.set(arr, i, fit.get(i));
            return arr;
        }
        if (type.isAssignableFrom(LinkedHashSet.class)) return new LinkedHashSet<Object>(given);
        if (type.isAssignableFrom(ArrayList.class)) return given;
        return null;
    }

    /** The {@link InvocationHandler} behind {@link #toIvy}: every method of the Ivy interface is answered here. */
    private static final class IvyCommand implements InvocationHandler {
        final KineticCommand command;
        final String label;
        final Map<String, Object> answers = new HashMap<String, Object>();

        IvyCommand(KineticCommand command, String label) {
            this.command = command;
            this.label = label;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) {
            String n = method.getName();
            int argc = args == null ? 0 : args.length;
            if (method.getDeclaringClass() == Object.class) {
                if ("equals".equals(n)) return Boolean.valueOf(argc == 1 && proxy == args[0]);
                if ("hashCode".equals(n)) return Integer.valueOf(System.identityHashCode(proxy));
                return "Kinetic " + label + " for Ivy";
            }
            if (argc == 0) {
                if ("start".equals(n)) {
                    command.initialize();
                    return null;
                }
                if ("execute".equals(n)) {
                    command.execute();
                    return null;
                }
                if ("done".equals(n)) return Boolean.valueOf(command.isFinished());
                if (answers.containsKey(n)) return answers.get(n);
            } else if (argc == 1 && "end".equals(n)) {
                command.end(!isFinishedName(args[0]));
                return null;
            }
            return neutral(method.getReturnType());
        }

        /** 0, false, or null for the return type (priority() is 0, Ivy's default). */
        private Object neutral(Class<?> t) {
            if (t == boolean.class) return Boolean.FALSE;
            if (t == int.class) return Integer.valueOf(0);
            if (t == long.class) return Long.valueOf(0);
            if (t == double.class) return Double.valueOf(0);
            if (t == float.class) return Float.valueOf(0);
            if (t == short.class) return Short.valueOf((short) 0);
            if (t == byte.class) return Byte.valueOf((byte) 0);
            if (t == char.class) return Character.valueOf((char) 0);
            if (t == String.class) return label;
            return null;
        }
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
