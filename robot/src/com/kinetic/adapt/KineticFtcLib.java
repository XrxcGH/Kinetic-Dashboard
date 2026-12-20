// SPDX-License-Identifier: Apache-2.0
package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.KineticDoubleGetter;
import com.kinetic.KineticDoubleSetter;
import com.kinetic.KineticRoles;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;

import java.lang.ref.WeakReference;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Publishers for FTCLib and SolversLib motors, controllers, and odometry (INTEROP-SPEC §4.7), so a team keeps its own
 * {@code MotorEx}, {@code PIDFController}, and {@code Odometry} and still sees and tunes them in Kinetic. Call one per
 * loop, after the team's own control code:
 *
 * <pre>
 *   flywheel.set(1.0);                                     // MotorEx in velocity control
 *   KineticFtcLib.ftclibMotor("Flywheel", flywheel);       // Flywheel/power, velocity, Setpoint, kP, kI, kD, kS, kV, kA
 *   double power = liftPid.calculate(lift.getCurrentPosition());
 *   KineticFtcLib.pidController("Lift", liftPid);          // Lift/Setpoint, Measured, Error, AtTarget, kP, kI, kD, kF
 *   odometry.updatePose();
 *   KineticFtcLib.ftclib(odometry, "Robot", "in");         // Field/Robot, Robot/HeadingDeg
 * </pre>
 *
 * <p><b>Gains.</b> Each gain becomes a writable number with {@code meta.role = "gain"}, {@code meta.group}, and
 * {@code meta.gain} ({@code kP}, {@code kI}, {@code kD}, {@code kF}, {@code kS}, {@code kV}, or {@code kA}), so the
 * app's PID and flywheel tuners list it. The value is read from the controller every call (so the team's own changes
 * show), and an edit in the app is written back through the library's own setter ({@code setP},
 * {@code setVeloCoefficients}, {@code setFeedforwardCoefficients}, {@code setPositionCoefficient}, {@code setPIDF}) on
 * the thread that calls the publisher, never on a network thread. Edits last until the robot app restarts; type the
 * tuned values into the code to keep them. A gain that can be read but not written is left out and logged once.
 *
 * <p><b>Rules.</b> Like {@link KineticAdapters}: reflection only (nothing from FTCLib or SolversLib is imported, and
 * both packages are read by member name), never throws (a null argument or a class without the expected members logs
 * once and returns), reads only except for a gain the app changed, never calls {@code get()} (its meaning differs
 * between the two libraries), {@code calculate}, or {@code reset}, members are looked up once per class, and every
 * publisher returns at once in competition mode. Drive each name from one thread. Do not use the same name for
 * {@code Kinetic.pidf} or {@code Kinetic.gains} (they publish the same {@code <name>/kP}).
 */
public final class KineticFtcLib {
    private KineticFtcLib() {
    }

    private static final Object[] NO_ARGS = Reflect.NO_ARGS;

    // ================================================================================================ gains

    /** Where one family of gains lives, by member name (resolved once per class into a {@link GainAccess}). */
    private static final class GainSpec {
        final String what;
        /** The {@code meta.gain} value of each gain, which is also its topic leaf. */
        final String[] gains;
        /** Inner controller fields to look in when the object has no gain fields of its own. */
        final String[] holders;
        /** Per gain: field names on the base object (primitive numbers). */
        final String[][] fields;
        /** Per gain: a no-argument getter and a one-argument setter on the base object (null = none). */
        final String[] getters, setters;
        /** A getter on the object itself returning every gain as {@code double[]} (or one number), or null. */
        final String whole;
        /** A setter on the object itself taking the gains in order (fewer arguments allowed), or null. */
        final String group;
        /** True to write through {@link #group} before the per-gain setters (the motor's public API). */
        final boolean groupFirst;

        GainSpec(String what, String[] gains, String[] holders, String[][] fields, String[] getters, String[] setters,
                String whole, String group, boolean groupFirst) {
            this.what = what;
            this.gains = gains;
            this.holders = holders;
            this.fields = fields;
            this.getters = getters;
            this.setters = setters;
            this.whole = whole;
            this.group = group;
            this.groupFirst = groupFirst;
        }
    }

    private static final String[] PID_FIELDS_P = {"kP", "m_kp"};
    private static final String[] PID_FIELDS_I = {"kI", "m_ki"};
    private static final String[] PID_FIELDS_D = {"kD", "m_kd"};
    private static final String[] PID_FIELDS_F = {"kF", "m_kf"};

    /** A PIDF controller: its own kP..kF fields, or an inner controller's (a profiled controller's), or getP..getF. */
    private static final GainSpec PID = new GainSpec("gain", new String[]{"kP", "kI", "kD", "kF"},
            new String[]{"m_controller", "controller", "pidController", "pid"},
            new String[][]{PID_FIELDS_P, PID_FIELDS_I, PID_FIELDS_D, PID_FIELDS_F},
            new String[]{"getP", "getI", "getD", "getF"}, new String[]{"setP", "setI", "setD", "setF"},
            "getCoefficients", "setPIDF", false);

    /** A motor's velocity controller ({@code veloController}), else {@code getVeloCoefficients()}. */
    private static final GainSpec VELOCITY = new GainSpec("velocity gain", new String[]{"kP", "kI", "kD"},
            new String[]{"veloController", "velocityController"},
            new String[][]{PID_FIELDS_P, PID_FIELDS_I, PID_FIELDS_D},
            new String[]{"getP", "getI", "getD"}, new String[]{"setP", "setI", "setD"},
            "getVeloCoefficients", "setVeloCoefficients", true);

    /** A motor's feedforward ({@code feedforward}: ks, kv, ka), else {@code getFeedforwardCoefficients()}. */
    private static final GainSpec FEEDFORWARD = new GainSpec("feedforward gain", new String[]{"kS", "kV", "kA"},
            new String[]{"feedforward"},
            new String[][]{{"ks", "kS"}, {"kv", "kV"}, {"ka", "kA"}},
            new String[]{"getKs", "getKv", "getKa"}, new String[]{null, null, null},
            "getFeedforwardCoefficients", "setFeedforwardCoefficients", true);

    /** A motor's position controller ({@code positionController}), else {@code getPositionCoefficient()}. */
    private static final GainSpec POSITION = new GainSpec("position gain", new String[]{"kP"},
            new String[]{"positionController"}, new String[][]{PID_FIELDS_P},
            new String[]{"getP"}, new String[]{"setP"},
            "getPositionCoefficient", "setPositionCoefficient", true);

    /** One family of gains resolved on one class. */
    private static final class GainAccess {
        /** Names the class in log lines. */
        String key;
        /** The inner controller field, or null when the object itself holds the gains. */
        Field holder;
        Field[] fields;
        Method[] getters, setters;
        Method whole, group;
        /** The widest group setter's argument count (0 = none). */
        int groupArity;
        /** The group setter by argument count (index 0 unused; null where the class has none of that count). */
        Method[] groups;
        boolean[] readable, writable;
    }

    private static final ConcurrentHashMap<GainSpec, ConcurrentHashMap<Class<?>, GainAccess>> GAIN_ACCESS =
            new ConcurrentHashMap<GainSpec, ConcurrentHashMap<Class<?>, GainAccess>>();

    private static GainAccess gainAccess(GainSpec spec, Class<?> c, String who) {
        ConcurrentHashMap<Class<?>, GainAccess> byClass = GAIN_ACCESS.get(spec);
        if (byClass == null) {
            ConcurrentHashMap<Class<?>, GainAccess> n = new ConcurrentHashMap<Class<?>, GainAccess>();
            byClass = GAIN_ACCESS.putIfAbsent(spec, n);
            if (byClass == null) byClass = n;
        }
        GainAccess a = byClass.get(c);
        if (a == null) {
            a = resolve(spec, c, who);
            byClass.putIfAbsent(c, a);
        }
        return a;
    }

    /**
     * Finds where the gains are: the object's own gain fields, else an inner controller that has them, else the
     * object's own getters, else any inner controller, else the object itself (whole-array getter and group setter).
     */
    private static GainAccess resolve(GainSpec spec, Class<?> c, String who) {
        GainAccess a = new GainAccess();
        a.key = who + ": " + c.getName();
        int n = spec.gains.length;
        Class<?> base = c;
        boolean found = numberField(c, spec.fields[0]) != null;
        if (!found) {
            for (String h : spec.holders) {
                Field f = Reflect.field(c, h);
                if (f != null && !f.getType().isPrimitive() && numberField(f.getType(), spec.fields[0]) != null) {
                    a.holder = f;
                    base = f.getType();
                    found = true;
                    break;
                }
            }
        }
        if (!found && spec.getters[0] != null && numberGetter(c, spec.getters[0]) != null) found = true;
        if (!found && Reflect.method(c, spec.whole, 0) == null) {
            for (String h : spec.holders) {
                Field f = Reflect.field(c, h);
                if (f != null && !f.getType().isPrimitive()) {
                    a.holder = f;
                    base = f.getType();
                    break;
                }
            }
        }
        a.fields = new Field[n];
        a.getters = new Method[n];
        a.setters = new Method[n];
        a.readable = new boolean[n];
        a.writable = new boolean[n];
        a.whole = spec.whole == null ? null : Reflect.method(c, spec.whole, 0);
        a.groups = new Method[n + 1];
        if (spec.group != null) {
            for (int k = n; k >= 1; k--) {
                a.groups[k] = doubleSetter(c, spec.group, k);
                if (a.groups[k] != null && a.group == null) {
                    a.group = a.groups[k];
                    a.groupArity = k;
                }
            }
        }
        for (int i = 0; i < n; i++) {
            a.fields[i] = numberField(base, spec.fields[i]);
            a.getters[i] = spec.getters[i] == null ? null : numberGetter(base, spec.getters[i]);
            a.setters[i] = spec.setters[i] == null ? null : doubleSetter(base, spec.setters[i], 1);
            a.readable[i] = a.fields[i] != null || a.getters[i] != null || a.whole != null;
            boolean fieldWritable = a.fields[i] != null && !Modifier.isFinal(a.fields[i].getModifiers());
            a.writable[i] = a.setters[i] != null || (a.group != null && i < a.groupArity) || fieldWritable;
        }
        return a;
    }

    /** The first of {@code names} that is a primitive numeric field (own or inherited, private included), or null. */
    private static Field numberField(Class<?> c, String[] names) {
        for (String name : names) {
            Field f = Reflect.field(c, name);
            if (f != null && f.getType().isPrimitive() && f.getType() != boolean.class && f.getType() != char.class
                    && !Modifier.isStatic(f.getModifiers())) {
                return f;
            }
        }
        return null;
    }

    /** A public no-argument getter returning a number, or null. */
    private static Method numberGetter(Class<?> c, String name) {
        Method m = Reflect.method(c, name, 0);
        if (m == null) return null;
        Class<?> t = m.getReturnType();
        return t.isPrimitive() && t != boolean.class && t != char.class || Number.class.isAssignableFrom(t) ? m : null;
    }

    /**
     * A public method named {@code name} whose {@code arity} parameters are all {@code double}, whatever it returns
     * (FTCLib's setters return nothing, which {@link Reflect#doubleArgMethod} skips), or null. Looked up once per class.
     */
    private static Method doubleSetter(Class<?> c, String name, int arity) {
        if (c == null || name == null) return null;
        try {
            for (Method m : c.getMethods()) {
                if (!m.getName().equals(name)) continue;
                Class<?>[] p = m.getParameterTypes();
                if (p.length != arity) continue;
                boolean ok = true;
                for (Class<?> t : p) ok &= t == double.class;
                if (!ok) continue;
                try {
                    m.setAccessible(true);
                } catch (Throwable ignored) {
                    // a public method of a public class works without it
                }
                return m;
            }
        } catch (Throwable ignored) {
            // no such setter
        }
        return null;
    }

    /**
     * The gains of one name: the topics, the object they are read from now, and one getter and setter object per gain
     * (made once, so a loop allocates nothing; no lambdas, for Java 8 and OnBot Java).
     */
    private static final class Gains {
        final GainSpec spec;
        final String group;
        final String[] topics;
        final Ref[] refs;
        final Object[][] groupArgs;
        final Object[] oneArg = new Object[1];
        Class<?> cls;
        GainAccess access;
        Object target;

        Gains(GainSpec spec, String group) {
            this.spec = spec;
            this.group = group;
            int n = spec.gains.length;
            topics = new String[n];
            refs = new Ref[n];
            groupArgs = new Object[n + 1][];
            for (int k = 1; k <= n; k++) groupArgs[k] = new Object[k];
            for (int i = 0; i < n; i++) refs[i] = new Ref(this, i);
        }

        /** Reads and publishes every gain, and applies an edit made in the app since the last call. */
        void update(Object target, String who) {
            Class<?> c = target.getClass();
            if (c != cls) {
                access = gainAccess(spec, c, who);
                cls = c;
                define();
            }
            this.target = target;
            for (int i = 0; i < topics.length; i++) {
                if (topics[i] != null) Kinetic.tunable(topics[i], refs[i], refs[i]);
            }
        }

        /** Gives each readable and writable gain its topic and metadata; logs once for a gain that is read-only. */
        private void define() {
            GainAccess a = access;
            for (int i = 0; i < topics.length; i++) {
                String g = spec.gains[i];
                if (a.readable[i] && a.writable[i]) {
                    if (topics[i] == null) {
                        topics[i] = group + "/" + g;
                        Kinetic.topic(topics[i]).role(KineticRoles.GAIN).group(group).meta(KineticRoles.META_GAIN, g);
                    }
                } else if (a.readable[i]) {
                    Reflect.note(a.key + ":" + spec.what + ":" + g, a.key + " has no setter for the " + spec.what + " "
                            + g + ", so it is not published");
                }
            }
        }

        private Object base() {
            Object t = target;
            Field h = access.holder;
            return h == null ? t : Reflect.get(t, h, access.key);
        }

        double read(int i) {
            GainAccess a = access;
            if (a == null || target == null) return Double.NaN;
            if (a.fields[i] != null) return Reflect.getDouble(base(), a.fields[i], a.key);
            if (a.getters[i] != null) return Reflect.invokeDouble(base(), a.getters[i], a.key);
            if (a.whole != null) {
                Object r = Reflect.invoke(target, a.whole, NO_ARGS, a.key);
                if (r instanceof double[]) {
                    double[] arr = (double[]) r;
                    return i < arr.length ? arr[i] : Double.NaN;
                }
                if (r instanceof Number && i == 0) return ((Number) r).doubleValue();
            }
            return Double.NaN;
        }

        void write(int i, double v) {
            GainAccess a = access;
            if (a == null || target == null) return;
            int arity = 0;
            for (int k = a.groupArity; k > i && arity == 0; k--) {
                if (a.groups[k] != null && othersReadable(i, k)) arity = k;
            }
            if (arity > 0 && (spec.groupFirst || a.setters[i] == null)) {
                Object[] args = groupArgs[arity];
                for (int k = 0; k < arity; k++) args[k] = k == i ? v : read(k);
                Reflect.invoke(target, a.groups[arity], args, a.key);
            } else if (a.setters[i] != null) {
                oneArg[0] = v;
                Reflect.invoke(base(), a.setters[i], oneArg, a.key);
            } else if (a.fields[i] != null && !Modifier.isFinal(a.fields[i].getModifiers())) {
                Object b = base();
                if (b == null) return;
                try {
                    a.fields[i].setDouble(b, v);
                } catch (Throwable t) {
                    Reflect.fail(a.key, t);
                }
            } else if (a.group != null && i < a.groupArity) {
                Reflect.note(a.key + ":" + spec.what + ":unread", a.key + ": the " + spec.what + "s could not all be "
                        + "read, so the edit to " + spec.gains[i] + " was skipped to keep the others unchanged");
            }
        }

        /**
         * True when every gain a group setter of {@code arity} arguments takes, other than {@code i}, reads as a number
         * now, so writing the group never puts NaN into a gain the app did not edit (for example a coefficient array
         * shorter than the widest setter's argument list, where a narrower setter is used instead).
         */
        private boolean othersReadable(int i, int arity) {
            for (int k = 0; k < arity; k++) {
                if (k != i && Double.isNaN(read(k))) return false;
            }
            return true;
        }
    }

    /** One gain's getter and setter for {@link Kinetic#tunable(String, KineticDoubleGetter, KineticDoubleSetter)}. */
    private static final class Ref implements KineticDoubleGetter, KineticDoubleSetter {
        private final Gains owner;
        private final int index;

        Ref(Gains owner, int index) {
            this.owner = owner;
            this.index = index;
        }

        @Override
        public double get() {
            return owner.read(index);
        }

        @Override
        public void set(double value) {
            owner.write(index, value);
        }
    }

    // ================================================================================================ ftclibMotor

    /** A motor class's control members: its run mode and its two controllers' setpoints. */
    private static final class MotorAccess {
        final String key;
        final Field runMode, veloController, positionController;
        final Field veloSetPoint, positionSetPoint;
        final Method veloGetSetPoint, positionGetSetPoint;

        MotorAccess(Class<?> c) {
            key = "Kinetic.ftclibMotor: " + c.getName();
            Field rm = Reflect.field(c, "runmode");
            runMode = rm != null ? rm : Reflect.field(c, "runMode");
            Field vc = Reflect.field(c, "veloController");
            veloController = vc != null ? vc : Reflect.field(c, "velocityController");
            positionController = Reflect.field(c, "positionController");
            veloSetPoint = setPointField(veloController);
            positionSetPoint = setPointField(positionController);
            veloGetSetPoint = veloSetPoint != null || veloController == null ? null
                    : numberGetter(veloController.getType(), "getSetPoint");
            positionGetSetPoint = positionSetPoint != null || positionController == null ? null
                    : numberGetter(positionController.getType(), "getSetPoint");
        }

        private static Field setPointField(Field controller) {
            if (controller == null || controller.getType().isPrimitive()) return null;
            return numberField(controller.getType(), SET_POINT_FIELDS);
        }
    }

    private static final String[] SET_POINT_FIELDS = {"setPoint", "setpoint"};

    /** The topics of one motor name. */
    private static final class MotorState {
        final Out.Slot setpoint;
        final Map<String, Object> velocityMeta, positionMeta;
        final Gains velocity, feedforward, position;

        MotorState(String name) {
            velocityMeta = Out.meta("role", KineticRoles.SETPOINT, "group", name, "units", "ticks/s");
            positionMeta = Out.meta("role", KineticRoles.SETPOINT, "group", name, "units", "ticks");
            setpoint = Out.doubleSlot(name + "/Setpoint", velocityMeta);
            velocity = new Gains(VELOCITY, name);
            feedforward = new Gains(FEEDFORWARD, name);
            position = new Gains(POSITION, name + "/Position");
        }
    }

    private static final ConcurrentHashMap<Class<?>, MotorAccess> MOTOR_ACCESS = new ConcurrentHashMap<Class<?>, MotorAccess>();
    private static final ConcurrentHashMap<String, MotorState> MOTORS = new ConcurrentHashMap<String, MotorState>();

    /**
     * Publishes an FTCLib or SolversLib motor ({@code Motor}, {@code MotorEx}, or a {@code MotorGroup}'s leader) with its
     * setpoint and its gains, and applies gain edits made in the app. Call it every loop after {@code set(...)}.
     *
     * <ul>
     *   <li>The motor itself, as {@link Kinetic#motor(String, Object)} publishes it: {@code <name>/power},
     *   {@code position}, and {@code velocity} (read through {@code getRawPower()}, {@code getCorrectedVelocity()}, or
     *   the inner SDK motor where the wrapper has no {@code getPower()}).</li>
     *   <li>{@code <name>/Setpoint} (role {@code setpoint}): the velocity controller's setpoint in ticks per second in
     *   velocity control, or the position controller's in position control (in ticks, or in the encoder's distance
     *   unit when the team set a distance per pulse); nothing in raw power mode.</li>
     *   <li>{@code <name>/kP}, {@code kI}, and {@code kD} (the velocity controller, from its fields or
     *   {@code getVeloCoefficients()}, written with {@code setVeloCoefficients}); {@code <name>/kS}, {@code kV}, and
     *   {@code kA} (the feedforward, from its fields or {@code getFeedforwardCoefficients()}, written with
     *   {@code setFeedforwardCoefficients}); and {@code <name>/Position/kP} (group {@code <name>/Position}, from the
     *   position controller or {@code getPositionCoefficient()}, written with {@code setPositionCoefficient}). Each is a
     *   gain tunable with {@code meta.gain}.</li>
     * </ul>
     *
     * <p>Cost: the motor reads are hub transactions unless the team turned on bulk caching; the setpoint and gains are
     * field reads. Does nothing in competition mode.
     *
     * @param name    the topic prefix, for example "Flywheel"; null or empty logs once and returns
     * @param motorEx the FTCLib or SolversLib motor; null logs once and returns
     */
    public static void ftclibMotor(String name, Object motorEx) {
        if (Reflect.off()) return;
        try {
            if (motorEx == null || name == null || name.isEmpty()) {
                Reflect.note("ftclibMotor:null", "Kinetic.ftclibMotor: the motor or its name is null; nothing published");
                return;
            }
            Kinetic.motor(name, motorEx);
            Class<?> c = motorEx.getClass();
            MotorAccess a = MOTOR_ACCESS.get(c);
            if (a == null) {
                a = new MotorAccess(c);
                MOTOR_ACCESS.putIfAbsent(c, a);
            }
            MotorState st = MOTORS.get(name);
            if (st == null) {
                MotorState n = new MotorState(name);
                st = MOTORS.putIfAbsent(name, n);
                if (st == null) st = n;
            }
            setpoint(motorEx, a, st);
            st.velocity.update(motorEx, "Kinetic.ftclibMotor");
            st.feedforward.update(motorEx, "Kinetic.ftclibMotor");
            st.position.update(motorEx, "Kinetic.ftclibMotor");
        } catch (Throwable t) {
            Reflect.fail("Kinetic.ftclibMotor", t);
        }
    }

    private static void setpoint(Object motor, MotorAccess a, MotorState st) {
        if (a.runMode == null) return;
        String mode = Reflect.enumName(Reflect.get(motor, a.runMode, a.key));
        if (mode == null) return;
        if (mode.indexOf("Velocity") >= 0 || mode.indexOf("VELOCITY") >= 0) {
            Object ctl = Reflect.get(motor, a.veloController, a.key);
            double sp = a.veloSetPoint != null ? Reflect.getDouble(ctl, a.veloSetPoint, a.key)
                    : Reflect.invokeDouble(ctl, a.veloGetSetPoint, a.key);
            st.setpoint.meta(st.velocityMeta);
            if (!Double.isNaN(sp)) st.setpoint.put(sp);
        } else if (mode.indexOf("Position") >= 0 || mode.indexOf("POSITION") >= 0) {
            Object ctl = Reflect.get(motor, a.positionController, a.key);
            double sp = a.positionSetPoint != null ? Reflect.getDouble(ctl, a.positionSetPoint, a.key)
                    : Reflect.invokeDouble(ctl, a.positionGetSetPoint, a.key);
            st.setpoint.meta(st.positionMeta);
            if (!Double.isNaN(sp)) st.setpoint.put(sp);
        }
    }

    // ================================================================================================ pidController

    /** A controller class's members: setpoint, goal (profiled), error, and at-target. */
    private static final class PidAccess {
        final String key;
        final Field setPointField, errorField;
        final Method setPoint, goal, error, atTarget;
        /** The {@code position} field of the setpoint's and goal's state type (profiled controllers), or null. */
        final Field setPointPosition, goalPosition;

        PidAccess(Class<?> c) {
            key = "Kinetic.pidController: " + c.getName();
            setPointField = numberField(c, SET_POINT_FIELDS);
            Method sp = Reflect.method(c, 0, "getSetPoint", "getSetpoint");
            setPoint = setPointField == null ? sp : null;
            setPointPosition = statePosition(setPoint);
            goal = Reflect.method(c, "getGoal", 0);
            goalPosition = statePosition(goal);
            errorField = numberField(c, ERROR_FIELDS);
            error = errorField == null ? numberGetter(c, "getPositionError") : null;
            Method at = goal != null ? boolMethod(c, "atGoal") : null;
            if (at == null) at = boolMethod(c, "atSetPoint");
            if (at == null) at = boolMethod(c, "atSetpoint");
            atTarget = at;
            if (setPointField == null && setPoint == null && error == null && errorField == null) {
                Reflect.note(key, key + " has no getSetPoint(), getSetpoint(), or getPositionError(); only its gains "
                        + "are published");
            }
        }

        /** For a getter returning a state object (not a number), that type's {@code position} field. */
        private static Field statePosition(Method m) {
            if (m == null) return null;
            Class<?> t = m.getReturnType();
            if (t.isPrimitive() || Number.class.isAssignableFrom(t)) return null;
            return numberField(t, POSITION_FIELDS);
        }

        private static Method boolMethod(Class<?> c, String name) {
            Method m = Reflect.method(c, name, 0);
            return m != null && (m.getReturnType() == boolean.class || m.getReturnType() == Boolean.class) ? m : null;
        }
    }

    private static final String[] ERROR_FIELDS = {"errorVal_p"};
    private static final String[] POSITION_FIELDS = {"position"};

    /** The topics of one controller name. */
    private static final class PidState {
        final Out.Slot setpoint, measured, error, atTarget, goal;
        final Gains gains;

        PidState(String name) {
            setpoint = Out.doubleSlot(name + "/Setpoint", Out.meta("role", KineticRoles.SETPOINT, "group", name));
            measured = Out.doubleSlot(name + "/Measured", Out.meta("role", KineticRoles.MEASURED, "group", name));
            error = Out.doubleSlot(name + "/Error", Out.meta("role", KineticRoles.ERROR, "group", name));
            atTarget = Out.boolSlot(name + "/AtTarget", Out.meta("role", KineticRoles.AT_TARGET, "group", name));
            goal = Out.doubleSlot(name + "/Goal", Out.meta("role", KineticRoles.GOAL, "group", name));
            gains = new Gains(PID, name);
        }
    }

    private static final ConcurrentHashMap<Class<?>, PidAccess> PID_ACCESS = new ConcurrentHashMap<Class<?>, PidAccess>();
    private static final ConcurrentHashMap<String, PidState> PIDS = new ConcurrentHashMap<String, PidState>();

    /**
     * Publishes an FTCLib or SolversLib controller ({@code PIDFController}, {@code PIDController}, {@code PController},
     * {@code PDController}, or a profiled controller) and makes its gains tunable. Call it every loop after
     * {@code calculate(...)}.
     *
     * <ul>
     *   <li>{@code <name>/Setpoint} (role {@code setpoint}): {@code getSetPoint()}, or the {@code position} of a
     *   profiled controller's {@code getSetpoint()} (the profile's current step).</li>
     *   <li>{@code <name>/Goal} (role {@code goal}): the {@code position} of a profiled controller's
     *   {@code getGoal()}.</li>
     *   <li>{@code <name>/Error} (role {@code error}): {@code getPositionError()}, and {@code <name>/Measured} (role
     *   {@code measured}) = setpoint minus error.</li>
     *   <li>{@code <name>/AtTarget} (role {@code atTarget}): {@code atGoal()} for a profiled controller, else
     *   {@code atSetPoint()} (or {@code atSetpoint()}).</li>
     *   <li>{@code <name>/kP}, {@code kI}, {@code kD}, and {@code kF}: gain tunables read from the controller's fields
     *   (or a profiled controller's inner controller, or {@code getP()} and so on) and written with {@code setP},
     *   {@code setI}, {@code setD}, and {@code setF} (or {@code setPIDF}).</li>
     * </ul>
     *
     * <p>Values the controller only updates in {@code calculate} (the error, at-target) are as of the last
     * {@code calculate}. Does nothing in competition mode.
     *
     * @param name       the topic prefix, for example "Lift"; null or empty logs once and returns
     * @param controller the controller; null logs once and returns
     */
    public static void pidController(String name, Object controller) {
        if (Reflect.off()) return;
        try {
            if (controller == null || name == null || name.isEmpty()) {
                Reflect.note("pidController:null",
                        "Kinetic.pidController: the controller or its name is null; nothing published");
                return;
            }
            Class<?> c = controller.getClass();
            PidAccess a = PID_ACCESS.get(c);
            if (a == null) {
                a = new PidAccess(c);
                PID_ACCESS.putIfAbsent(c, a);
            }
            PidState st = PIDS.get(name);
            if (st == null) {
                PidState n = new PidState(name);
                st = PIDS.putIfAbsent(name, n);
                if (st == null) st = n;
            }
            double sp = a.setPointField != null ? Reflect.getDouble(controller, a.setPointField, a.key)
                    : numberOrPosition(controller, a.setPoint, a.setPointPosition, a.key);
            double err = a.errorField != null ? Reflect.getDouble(controller, a.errorField, a.key)
                    : Reflect.invokeDouble(controller, a.error, a.key);
            if (!Double.isNaN(sp)) st.setpoint.put(sp);
            if (!Double.isNaN(err)) st.error.put(err);
            if (!Double.isNaN(sp) && !Double.isNaN(err)) st.measured.put(sp - err);
            if (a.goal != null) {
                double g = numberOrPosition(controller, a.goal, a.goalPosition, a.key);
                if (!Double.isNaN(g)) st.goal.put(g);
            }
            if (a.atTarget != null) {
                Object at = Reflect.invoke(controller, a.atTarget, NO_ARGS, a.key);
                if (at instanceof Boolean) st.atTarget.put(((Boolean) at).booleanValue());
            }
            st.gains.update(controller, "Kinetic.pidController");
        } catch (Throwable t) {
            Reflect.fail("Kinetic.pidController", t);
        }
    }

    /** A getter's number, or the {@code position} field of the state object it returns; NaN when absent. */
    private static double numberOrPosition(Object target, Method m, Field position, String key) {
        if (m == null) return Double.NaN;
        if (position == null) return Reflect.invokeDouble(target, m, key);
        return Reflect.getDouble(Reflect.invoke(target, m, NO_ARGS, key), position, key);
    }

    // ================================================================================================ ftclib pose

    /** One pose or odometry class: where its pose comes from, and how a pose is read. */
    private static final class PoseAccess {
        final String key;
        /** {@code getPose()} or {@code getPoseMeters()} on an odometry object; null when the object is the pose. */
        final Method pose;
        final boolean meters;

        PoseAccess(Class<?> c) {
            key = "Kinetic.ftclib: " + c.getName();
            Method p = Reflect.method(c, "getPose", 0);
            boolean m = false;
            if (p == null) {
                p = Reflect.method(c, "getPoseMeters", 0);
                m = p != null;
            }
            pose = p;
            meters = m;
        }
    }

    /** A pose class's getters: {@code getX()}, {@code getY()}, and {@code getHeading()} or {@code getRotation()}. */
    private static final class Pose2dAccess {
        final String key;
        final Method x, y, heading, rotation;

        Pose2dAccess(Class<?> c) {
            key = "Kinetic.ftclib: " + c.getName();
            x = numberGetter(c, "getX");
            y = numberGetter(c, "getY");
            heading = numberGetter(c, "getHeading");
            rotation = heading == null ? Reflect.method(c, "getRotation", 0) : null;
            if (x == null || y == null || (heading == null && rotation == null)) {
                Reflect.note(key, key + " has no getX(), getY(), and getHeading() or getRotation(); nothing published");
            }
        }
    }

    private static final ConcurrentHashMap<Class<?>, PoseAccess> POSE_SOURCES = new ConcurrentHashMap<Class<?>, PoseAccess>();
    private static final ConcurrentHashMap<Class<?>, Pose2dAccess> POSES = new ConcurrentHashMap<Class<?>, Pose2dAccess>();
    private static final ConcurrentHashMap<Class<?>, Method> RADIANS = new ConcurrentHashMap<Class<?>, Method>();
    /** Marks a rotation class without {@code getRadians()} in {@link #RADIANS}. */
    private static final Method NO_METHOD = noMethod();

    private static Method noMethod() {
        try {
            return Object.class.getMethod("hashCode");
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Publishes an FTCLib or SolversLib pose as {@code Field/<poseName>} (kind {@code pose}, inches and radians, in the
     * team's field frame from {@code Kinetic.setFieldFrame}) and {@code <poseName>/HeadingDeg} (role
     * {@code heading}). Call it every loop after the odometry's {@code updatePose()}.
     *
     * <p>The pose is read from an odometry object's {@code getPose()} or {@code getPoseMeters()}, or the object is the
     * pose itself ({@code Pose2d}): {@code getX()}, {@code getY()}, and {@code getHeading()} (radians) or
     * {@code getRotation().getRadians()}. FTCLib odometry uses whatever length unit its encoders were set up in, so say
     * which: {@code "in"} or {@code "m"} ({@code "cm"}, {@code "mm"}, and {@code "ft"} work too). Null means meters for
     * {@code getPoseMeters()} and inches otherwise. Does nothing in competition mode.
     *
     * @param poseOrOdometry the odometry ({@code HolonomicOdometry}, {@code DifferentialOdometry},
     *                       {@code MecanumDriveOdometry}, and so on) or a {@code Pose2d}; null logs once and returns
     * @param poseName       the pose name, for example "Robot"; null or empty logs once and returns
     * @param units          the pose's length unit: "in" or "m" (null = the default above); an unknown unit logs once
     *                       and returns
     */
    public static void ftclib(Object poseOrOdometry, String poseName, String units) {
        if (Reflect.off()) return;
        try {
            if (poseOrOdometry == null || poseName == null || poseName.isEmpty()) {
                Reflect.note("ftclib:null", "Kinetic.ftclib: the pose or its name is null; nothing published");
                return;
            }
            Class<?> c = poseOrOdometry.getClass();
            PoseAccess a = POSE_SOURCES.get(c);
            if (a == null) {
                a = new PoseAccess(c);
                POSE_SOURCES.putIfAbsent(c, a);
            }
            Object pose = a.pose == null ? poseOrOdometry : Reflect.invoke(poseOrOdometry, a.pose, NO_ARGS, a.key);
            if (pose == null) return;
            double k = units == null ? (a.meters ? Kinetic.Units.IN_PER_M : 1.0) : Reflect.inchesPer(units);
            if (Double.isNaN(k)) {
                Reflect.note("ftclib:units:" + units, "Kinetic.ftclib: unknown unit \"" + units
                        + "\"; use \"in\" or \"m\". Nothing published");
                return;
            }
            Class<?> pc = pose.getClass();
            Pose2dAccess p = POSES.get(pc);
            if (p == null) {
                p = new Pose2dAccess(pc);
                POSES.putIfAbsent(pc, p);
            }
            if (p.x == null || p.y == null) return;
            double h;
            if (p.heading != null) {
                h = Reflect.invokeDouble(pose, p.heading, p.key);
            } else {
                Object r = Reflect.invoke(pose, p.rotation, NO_ARGS, p.key);
                h = r == null ? Double.NaN : Reflect.invokeDouble(r, radians(r.getClass()), p.key);
            }
            double x = Reflect.invokeDouble(pose, p.x, p.key) * k;
            double y = Reflect.invokeDouble(pose, p.y, p.key) * k;
            Out.odom(poseName).pose(x, y, h, -1, null, true);
        } catch (Throwable t) {
            Reflect.fail("Kinetic.ftclib", t);
        }
    }

    /** {@code getRadians()} of a rotation class, or null; cached per class. */
    private static Method radians(Class<?> c) {
        Method m = RADIANS.get(c);
        if (m == null) {
            Method found = numberGetter(c, "getRadians");
            if (found == null) {
                Reflect.note("ftclib:radians:" + c.getName(), "Kinetic.ftclib: " + c.getName()
                        + " has no getRadians(); nothing published");
            }
            m = found != null ? found : NO_METHOD;
            RADIANS.putIfAbsent(c, m);
        }
        return m == NO_METHOD ? null : m;
    }

    // ================================================================================================ commandScheduler

    /** The topic of the latest command event. */
    static final String COMMAND_EVENT_TOPIC = "Commands/Event";
    /** The topic of the names of the commands running now. */
    static final String COMMANDS_RUNNING_TOPIC = "Commands/Running";

    /** The four hook registrars, in {@link #HOOK_VERBS} order. */
    private static final String[] HOOK_METHODS = {"onCommandInitialize", "onCommandExecute", "onCommandInterrupt",
            "onCommandFinish"};
    /** The event word of each hook ({@code null} for execute, which only keeps the running list). */
    private static final String[] HOOK_VERBS = {"start", null, "interrupt", "finish"};
    private static final int HOOK_START = 0, HOOK_EXECUTE = 1;

    private static final Out.Slot COMMAND_EVENT = Out.stringSlot(COMMAND_EVENT_TOPIC,
            Out.meta("role", KineticRoles.COMMAND_EVENT, "group", "Commands"));
    private static final Out.Slot COMMANDS_RUNNING = new Out.Slot(COMMANDS_RUNNING_TOPIC, Topic.STRING_ARR,
            "value", Out.meta("role", KineticRoles.COMMANDS_RUNNING, "group", "Commands"));

    /** A scheduler class's members: the hook registrars (with their {@code Consumer} types) and the running list. */
    private static final class SchedulerAccess {
        final String key;
        /** Per hook: the registrar taking one interface-typed argument, or null. */
        final Method[] hooks = new Method[HOOK_METHODS.length];
        /** {@code getScheduledCommands()} (SolversLib), or null (FTCLib: the running list comes from the events). */
        final Method scheduled;

        SchedulerAccess(Class<?> c) {
            key = "Kinetic.commandScheduler: " + c.getName();
            boolean any = false;
            for (int i = 0; i < hooks.length; i++) {
                hooks[i] = hookRegistrar(c, HOOK_METHODS[i]);
                any |= hooks[i] != null;
            }
            scheduled = Reflect.method(c, "getScheduledCommands", 0);
            if (!any && scheduled == null) {
                Reflect.note(key, key + " has no onCommandInitialize(...), onCommandExecute(...), "
                        + "onCommandInterrupt(...), onCommandFinish(...), or getScheduledCommands(); nothing published");
            } else if (hooks[HOOK_START] == null) {
                Reflect.note(key + ":hooks", key + " has no onCommandInitialize(...), so Commands/Event shows no "
                        + "command starts");
            }
        }
    }

    /**
     * A public method named {@code name} with one parameter whose type is an interface (FTCLib's
     * {@code Consumer<Command>}), whatever it returns, made accessible; null when absent.
     */
    private static Method hookRegistrar(Class<?> c, String name) {
        try {
            for (Method m : c.getMethods()) {
                if (!m.getName().equals(name)) continue;
                Class<?>[] p = m.getParameterTypes();
                if (p.length != 1 || !p[0].isInterface()) continue;
                try {
                    m.setAccessible(true);
                } catch (Throwable ignored) {
                    // a public method of a public class works without it
                }
                return m;
            }
        } catch (Throwable ignored) {
            // no such registrar
        }
        return null;
    }

    /**
     * One scheduler instance Kinetic hooked: a weak reference to it (so a scheduler dropped by {@code reset()} can be
     * collected) and its running commands. The hooks hold this object, never the scheduler. Guarded by itself.
     */
    private static final class Sched {
        final WeakReference<Object> ref;
        final SchedulerAccess access;
        /** The running commands (by identity) and their names: from the events, or the last poll. */
        Object[] cmds = new Object[8];
        String[] names = new String[8];
        int n;
        /** True when {@link #names} changed since the last publish. */
        boolean dirty = true;

        Sched(Object scheduler, SchedulerAccess access) {
            ref = new WeakReference<Object>(scheduler);
            this.access = access;
        }

        int indexOf(Object cmd) {
            for (int i = 0; i < n; i++) {
                if (cmds[i] == cmd) return i;
            }
            return -1;
        }

        /** Adds a command and its name (the caller names it once) unless it is in the list already. */
        void add(Object cmd, String name) {
            if (indexOf(cmd) >= 0) return;
            if (n == cmds.length) {
                cmds = Arrays.copyOf(cmds, n * 2);
                names = Arrays.copyOf(names, n * 2);
            }
            cmds[n] = cmd;
            names[n] = name;
            n++;
            dirty = true;
        }

        /**
         * Empties the list, dropping every command reference (called when another scheduler becomes the current one, so
         * Kinetic never keeps an old run's commands, or anything they hold, alive). If this scheduler is passed again,
         * its list fills again from its next execute (FTCLib) or its next poll (SolversLib).
         */
        void clear() {
            Arrays.fill(cmds, 0, n, null);
            Arrays.fill(names, 0, n, null);
            n = 0;
            dirty = true;
        }

        void remove(Object cmd) {
            int i = indexOf(cmd);
            if (i < 0) return;
            System.arraycopy(cmds, i + 1, cmds, i, n - i - 1);
            System.arraycopy(names, i + 1, names, i, n - i - 1);
            n--;
            cmds[n] = null;
            names[n] = null;
            dirty = true;
        }
    }

    /** One hook: a {@code java.lang.reflect.Proxy} handler for one {@code onCommand*} registrar of one scheduler. */
    private static final class Hook implements InvocationHandler {
        private final Sched sched;
        private final int kind;

        Hook(Sched sched, int kind) {
            this.sched = sched;
            this.kind = kind;
        }

        @Override
        public Object invoke(Object proxy, Method m, Object[] args) {
            if (m.getDeclaringClass() == Object.class) {
                String n = m.getName();
                if (n.equals("equals")) return args != null && args.length == 1 && args[0] == proxy;
                if (n.equals("hashCode")) return System.identityHashCode(proxy);
                return "Kinetic command hook";
            }
            if (args == null || args.length != 1 || !Modifier.isAbstract(m.getModifiers())) return null;
            if (Reflect.off()) return null;
            try {
                commandHook(sched, kind, args[0]);
            } catch (Throwable t) {
                Reflect.fail(sched.access.key, t);
            }
            return null;
        }
    }

    /** One hook call: keeps the running list (FTCLib) and publishes the event of a start, interrupt, or finish. */
    private static void commandHook(Sched s, int kind, Object cmd) {
        if (cmd == null) return;
        String verb = HOOK_VERBS[kind];
        String name = null;
        boolean events = s.access.scheduled == null;
        synchronized (s) {
            if (kind == HOOK_START || kind == HOOK_EXECUTE) {
                if (events && s.indexOf(cmd) < 0) {
                    name = commandName(cmd);
                    s.add(cmd, name);
                }
            } else if (events) {
                int i = s.indexOf(cmd);
                if (i >= 0) name = s.names[i];
                s.remove(cmd);
            }
        }
        if (verb == null) return;
        if (name == null) name = commandName(cmd);
        COMMAND_EVENT.put(verb + " " + name);
    }

    /** {@code getName()} or {@code name()} per command class, or {@link #NO_METHOD} for neither. */
    private static final ConcurrentHashMap<Class<?>, Method> COMMAND_NAMES = new ConcurrentHashMap<Class<?>, Method>();

    /** A command's name: {@code getName()}, else {@code name()}, else its simple class name. Allocates; events only. */
    private static String commandName(Object cmd) {
        Class<?> c = cmd.getClass();
        Method m = COMMAND_NAMES.get(c);
        if (m == null) {
            Method found = Reflect.method(c, "getName", 0);
            if (found == null || found.getReturnType() != String.class) found = Reflect.method(c, "name", 0);
            if (found != null && found.getReturnType() != String.class) found = null;
            m = found != null ? found : NO_METHOD;
            COMMAND_NAMES.putIfAbsent(c, m);
        }
        if (m != NO_METHOD) {
            Object r = Reflect.invoke(cmd, m, NO_ARGS, "Kinetic.commandScheduler: " + c.getName());
            if (r instanceof String && !((String) r).isEmpty()) return (String) r;
        }
        String simple = c.getSimpleName();
        if (!simple.isEmpty()) return simple;
        String full = c.getName();
        return full.substring(full.lastIndexOf('.') + 1); // an anonymous class: Outer$1
    }

    private static final ConcurrentHashMap<Class<?>, SchedulerAccess> SCHEDULER_ACCESS =
            new ConcurrentHashMap<Class<?>, SchedulerAccess>();
    /** Every scheduler instance hooked so far (identity, weak); cleared references are dropped at the next new one. */
    private static final ArrayList<Sched> SCHEDULERS = new ArrayList<Sched>();
    /** The scheduler passed in the last call. */
    private static volatile Sched currentScheduler;

    /**
     * Shows an FTCLib or SolversLib {@code CommandScheduler}'s commands in Kinetic: {@code Commands/Running} (role
     * {@code commandsRunning}, a string array of the names of the commands running now) and {@code Commands/Event}
     * (role {@code commandEvent}, the latest event: {@code "start <Name>"}, {@code "finish <Name>"}, or
     * {@code "interrupt <Name>"}). Call it every loop, after the scheduler runs, with the scheduler instance of that
     * moment:
     *
     * <pre>
     *   CommandScheduler.getInstance().run();
     *   KineticFtcLib.commandScheduler(CommandScheduler.getInstance());
     * </pre>
     *
     * <p>Call it every loop, not once in {@code init}: {@code CommandOpMode} resets the scheduler when each run ends,
     * and the next {@code getInstance()} is a new scheduler, which Kinetic notices and hooks. The first call for each
     * scheduler instance registers hooks through its {@code onCommandInitialize}, {@code onCommandExecute},
     * {@code onCommandInterrupt}, and {@code onCommandFinish} (a scheduler keeps hooks until it is reset, so each instance
     * is hooked once). When the scheduler has {@code getScheduledCommands()} (SolversLib), the running list is read from
     * it each call, and {@code onCommandExecute} is not hooked because the list does not need it. Otherwise (FTCLib) the
     * list is kept from the events, and a command already running when the hooks are added shows at its next execute,
     * without a start event. A command's name is its {@code getName()}, else its {@code name()}, else its class name.
     *
     * <p>Cost: a call allocates nothing while the running list is unchanged (one call to {@code getScheduledCommands()}
     * when present; a list or an array is read by index, any other collection costs one iterator). Each event publishes
     * at once, so when several happen in one loop the app may show only the last; {@code Commands/Running} always has the
     * full list. Does nothing in competition mode, and hooks added earlier do nothing while it lasts. Never throws: a
     * null argument or a class without these members logs once and returns.
     *
     * @param scheduler the scheduler, {@code CommandScheduler.getInstance()}; null logs once and returns
     */
    public static void commandScheduler(Object scheduler) {
        if (Reflect.off()) return;
        try {
            if (scheduler == null) {
                Reflect.note("commandScheduler:null", "Kinetic.commandScheduler: the scheduler is null; nothing published");
                return;
            }
            Sched s = currentScheduler;
            if (s == null || s.ref.get() != scheduler) s = attach(scheduler);
            if (s.access.scheduled != null) poll(scheduler, s);
            String[] snapshot = null;
            synchronized (s) {
                if (s.dirty) {
                    s.dirty = false;
                    snapshot = new String[s.n];
                    System.arraycopy(s.names, 0, snapshot, 0, s.n);
                }
            }
            if (snapshot != null) {
                Out.store().setValue(COMMANDS_RUNNING.topic(), snapshot, KineticCore.now());
            }
        } catch (Throwable t) {
            Reflect.fail("Kinetic.commandScheduler", t);
        }
    }

    /**
     * The state of a scheduler seen for the first time in a while: an instance hooked before (found by identity), or a
     * new one, which gets its hooks now. Either way it becomes the current scheduler and its list is published again.
     * The scheduler that was current before forgets its commands (see {@link Sched#clear()}).
     */
    private static Sched attach(Object scheduler) {
        synchronized (SCHEDULERS) {
            Sched found = null;
            for (int i = SCHEDULERS.size() - 1; i >= 0; i--) {
                Sched s = SCHEDULERS.get(i);
                Object o = s.ref.get();
                if (o == null) {
                    SCHEDULERS.remove(i);
                } else if (o == scheduler) {
                    found = s;
                }
            }
            if (found == null) {
                Class<?> c = scheduler.getClass();
                SchedulerAccess a = SCHEDULER_ACCESS.get(c);
                if (a == null) {
                    a = new SchedulerAccess(c);
                    SCHEDULER_ACCESS.putIfAbsent(c, a);
                }
                found = new Sched(scheduler, a);
                SCHEDULERS.add(found);
                hook(scheduler, found);
            }
            Sched prev = currentScheduler;
            if (prev != null && prev != found) {
                synchronized (prev) {
                    prev.clear();
                }
            }
            synchronized (found) {
                found.dirty = true;
            }
            currentScheduler = found;
            return found;
        }
    }

    /**
     * Registers one {@code Proxy} per {@code onCommand*} registrar the scheduler has (once per instance). The execute hook
     * is skipped when {@code getScheduledCommands()} gives the list: it would do nothing there, and each hook call
     * allocates its argument array, once per running command per loop.
     */
    private static void hook(Object scheduler, Sched s) {
        SchedulerAccess a = s.access;
        for (int i = 0; i < a.hooks.length; i++) {
            Method reg = a.hooks[i];
            if (reg == null || (i == HOOK_EXECUTE && a.scheduled != null)) continue;
            try {
                Class<?> type = reg.getParameterTypes()[0];
                ClassLoader loader = type.getClassLoader();
                if (loader == null) loader = KineticFtcLib.class.getClassLoader();
                Object proxy = Proxy.newProxyInstance(loader, new Class<?>[]{type}, new Hook(s, i));
                Reflect.invoke(scheduler, reg, new Object[]{proxy}, a.key);
            } catch (Throwable t) {
                Reflect.fail(a.key, t);
            }
        }
    }

    /**
     * Reads {@code getScheduledCommands()} into the running list; compares by identity and names commands only when the
     * list changed (a command seen before keeps its name), so an unchanged list allocates nothing.
     */
    private static void poll(Object scheduler, Sched s) {
        Object r = Reflect.invoke(scheduler, s.access.scheduled, NO_ARGS, s.access.key);
        if (r == null) return;
        Object src = r instanceof Map ? ((Map<?, ?>) r).keySet() : r;
        synchronized (s) {
            int count = polledCount(src);
            if (count < 0) {
                Reflect.note(s.access.key + ":scheduled", s.access.key + ": getScheduledCommands() returned "
                        + r.getClass().getName() + ", which is not a list, a set, or an array; Commands/Running is empty");
                return;
            }
            boolean indexed = src instanceof List || src instanceof Object[];
            boolean same = count == s.n;
            if (same && indexed) {
                for (int i = 0; same && i < count; i++) same = polledAt(src, i) == s.cmds[i];
            } else if (same) {
                same = sameIterated(src, s);
            }
            if (same) return;
            Object[] cmds = new Object[Math.max(8, count)];
            String[] names = new String[cmds.length];
            int k = 0;
            if (indexed) {
                for (int i = 0; i < count; i++) cmds[k++] = polledAt(src, i);
            } else {
                for (Object o : (Iterable<?>) src) {
                    if (k == cmds.length) break;
                    cmds[k++] = o;
                }
            }
            for (int i = 0; i < k; i++) {
                int j = s.indexOf(cmds[i]);
                names[i] = cmds[i] == null ? "" : j >= 0 ? s.names[j] : commandName(cmds[i]);
            }
            s.cmds = cmds;
            s.names = names;
            s.n = k;
            s.dirty = true;
        }
    }

    /** The element count of a polled list, set, or array; -1 for anything else. */
    private static int polledCount(Object src) {
        if (src instanceof Collection) return ((Collection<?>) src).size();
        if (src instanceof Object[]) return ((Object[]) src).length;
        return -1;
    }

    /** Element {@code i} of a polled list or array, read by index (no iterator). */
    private static Object polledAt(Object src, int i) {
        return src instanceof List ? ((List<?>) src).get(i) : ((Object[]) src)[i];
    }

    /** True when an iterable (a set) holds the same commands in the same order as the list (one iterator). */
    private static boolean sameIterated(Object src, Sched s) {
        int i = 0;
        for (Object o : (Iterable<?>) src) {
            if (i >= s.n || o != s.cmds[i]) return false;
            i++;
        }
        return i == s.n;
    }

    /** Forgets every hooked scheduler and the running list (tests only; hooks already registered stay registered). */
    static void resetSchedulerForTests() {
        synchronized (SCHEDULERS) {
            SCHEDULERS.clear();
            currentScheduler = null;
        }
    }

    // ================================================================================================ tests

    /** Forgets cached per-name state (tests only; member caches per class are kept). */
    static void resetForTests() {
        MOTORS.clear();
        PIDS.clear();
    }
}
