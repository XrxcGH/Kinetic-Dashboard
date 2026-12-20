// SPDX-License-Identifier: Apache-2.0
package com.kinetic.auto;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.HashMap;
import java.util.Map;

/**
 * Ready-made {@link KineticDrivetrain}s:
 * <pre>
 *   KineticDrivetrain d = KineticDrivetrains.mecanum(poseSource, KineticMecanum.fromProject(KineticAuto.project()),
 *           frontLeft, frontRight, backLeft, backRight);       // any motor objects with setPower(double)
 *   KineticDrivetrain d = KineticDrivetrains.robotRelative(poseSource, new KineticDrivetrains.RobotRelativeOutput() {
 *       public void drive(double forward, double left, double omega) { myDrive.drive(forward, left, omega); }
 *   });
 *   KineticDrivetrain d = KineticDrivetrains.tank(poseSource, KineticAuto.project(),      // tank: non-holonomic paths
 *           new Object[]{leftFront, leftBack}, new Object[]{rightFront, rightBack});
 * </pre>
 */
public final class KineticDrivetrains {
    private KineticDrivetrains() {
    }

    /** The localizer: pose in the project frame (inches, radians) and a way to reset it. */
    public interface PoseSource {
        double[] pose();

        void setPose(double x, double y, double headingRad);
    }

    /** A drive that takes robot-relative speeds: forward in/s, left in/s, counter-clockwise rad/s. */
    public interface RobotRelativeOutput {
        void drive(double forwardInPerS, double leftInPerS, double omegaRadPerS);
    }

    /** Base for the adapters: remembers the last pose so the heading is not read from the hardware twice a loop. */
    private abstract static class Adapter implements KineticDrivetrain {
        final PoseSource source;
        double[] last;

        Adapter(PoseSource source) {
            this.source = source;
        }

        @Override
        public double[] pose() {
            double[] p = source.pose();
            last = p;
            return p;
        }

        @Override
        public void setPose(double x, double y, double headingRad) {
            source.setPose(x, y, headingRad);
            last = new double[]{x, y, headingRad};
        }

        double heading() {
            double[] p = last;
            if (p == null || p.length < 3) {
                p = source.pose();
                last = p;
            }
            return p != null && p.length > 2 && !Double.isNaN(p[2]) ? p[2] : 0;
        }
    }

    /** Wraps a robot-relative drive: rotates the field command by −heading each call. */
    public static KineticDrivetrain robotRelative(PoseSource pose, final RobotRelativeOutput out) {
        return new Adapter(pose) {
            @Override
            public void driveFieldRelative(double vx, double vy, double omega) {
                double h = heading();
                double c = Math.cos(h);
                double s = Math.sin(h);
                out.drive(vx * c + vy * s, -vx * s + vy * c, omega);
            }
        };
    }

    /**
     * Mecanum powers through {@link KineticMecanum}; the motors (FL, FR, BL, BR) may be any objects with a
     * setPower(double) method (DcMotor, DcMotorEx, CRServo, ...), found by reflection, or FTCLib, SolversLib, or NextFTC
     * motors (see {@link #setPower(Object, double)}).
     */
    public static KineticDrivetrain mecanum(PoseSource pose, final KineticMecanum mecanum, final Object fl,
            final Object fr, final Object bl, final Object br) {
        return new Adapter(pose) {
            @Override
            public void driveFieldRelative(double vx, double vy, double omega) {
                double[] p = mecanum.fieldRelative(vx, vy, omega, heading());
                setPower(fl, p[0]);
                setPower(fr, p[1]);
                setPower(bl, p[2]);
                setPower(br, p[3]);
            }
        };
    }

    /** A tank (differential) drive's output: the left and right side surface speeds in in/s, forward positive. */
    public interface TankOutput {
        void drive(double leftInPerS, double rightInPerS);
    }

    /** Default {@link #tank(PoseSource, double, double, TankOutput)} steering gain (1/s); the default rotation kP. */
    public static final double TANK_STEER_GAIN = 3.0;
    /** Below this forward speed (in/s) the tank adapter does not steer toward the path (turning in place). */
    public static final double TANK_STEER_MIN_SPEED_IN = 1.0;
    /**
     * Below this forward speed (in/s) the steering fades out in proportion, so the robot does not swing around while
     * it settles at the end of a path (a tank drive cannot remove a sideways error while standing still).
     */
    public static final double TANK_STEER_FULL_SPEED_IN = 12.0;
    /** Largest steering angle (rad) the tank adapter adds: 45 degrees. */
    public static final double TANK_STEER_MAX_RAD = Math.PI / 4;

    /**
     * Tank (differential) drive for non-holonomic paths (project drivetrain "tank"). A tank drive cannot drive
     * sideways, so the controller's sideways correction becomes a turn toward it: the robot points its forward axis
     * (its back when reversing) along the commanded direction, which brings it back onto the path instead of letting
     * it drift beside it.
     * <pre>
     *   f, l = the command turned into the robot frame (forward, left)
     *   steer = |f| &lt; 1 in/s ? 0 : clamp(atan(l / f), ±45°)·min(1, |f| / 12 in/s);   w' = w + steerGain·steer
     *   left side = f − w'·trackWidth / 2;   right side = f + w'·trackWidth / 2          (in/s)
     * </pre>
     * steerGain 0 drops the sideways correction (no steering).
     */
    public static KineticDrivetrain tank(PoseSource pose, double trackWidthIn, final double steerGain,
            final TankOutput out) {
        final double half = (trackWidthIn > 0 && !Double.isInfinite(trackWidthIn) ? trackWidthIn : 14) / 2;
        final double gain = Double.isNaN(steerGain) || Double.isInfinite(steerGain) ? TANK_STEER_GAIN : steerGain;
        return new Adapter(pose) {
            @Override
            public void driveFieldRelative(double vx, double vy, double omega) {
                double h = heading();
                double c = Math.cos(h);
                double s = Math.sin(h);
                double f = vx * c + vy * s;
                double l = -vx * s + vy * c;
                double w = omega + gain * tankSteer(f, l);
                double left = f - w * half;
                double right = f + w * half;
                if (Double.isNaN(left) || Double.isNaN(right) || Double.isInfinite(left) || Double.isInfinite(right)) {
                    left = 0;
                    right = 0;
                }
                if (out != null) out.drive(left, right);
            }
        };
    }

    /** {@link #tank(PoseSource, double, double, TankOutput)} with the default steering gain. */
    public static KineticDrivetrain tank(PoseSource pose, double trackWidthIn, TankOutput out) {
        return tank(pose, trackWidthIn, TANK_STEER_GAIN, out);
    }

    /**
     * Tank drive straight to motors: track width and max wheel speed from the project's Robot tab, power = side speed
     * / max wheel speed (both sides scaled down together when one would exceed 1). Pass the motors of each side (any
     * objects with setPower(double); null entries are skipped). Positive power must drive each side forward.
     */
    public static KineticDrivetrain tank(PoseSource pose, KineticProject project, final Object[] leftMotors,
            final Object[] rightMotors) {
        KineticProject p = project == null ? KineticProject.defaults() : project;
        final double max = p.robot.maxWheelSpeedIn > 0 ? p.robot.maxWheelSpeedIn : 1;
        return tank(pose, p.robot.trackWidthIn, TANK_STEER_GAIN, new TankOutput() {
            @Override
            public void drive(double leftInPerS, double rightInPerS) {
                double l = leftInPerS / max;
                double r = rightInPerS / max;
                double m = Math.max(1, Math.max(Math.abs(l), Math.abs(r)));
                setPowers(leftMotors, l / m);
                setPowers(rightMotors, r / m);
            }
        });
    }

    /** The steering angle (rad) toward a robot-relative command (forward f, left l); 0 when barely moving. */
    static double tankSteer(double f, double l) {
        if (!(Math.abs(f) >= TANK_STEER_MIN_SPEED_IN) || Double.isNaN(l) || Double.isInfinite(l)) return 0;
        double a = Math.atan(l / f);
        a = a > TANK_STEER_MAX_RAD ? TANK_STEER_MAX_RAD : (a < -TANK_STEER_MAX_RAD ? -TANK_STEER_MAX_RAD : a);
        return a * Math.min(1, Math.abs(f) / TANK_STEER_FULL_SPEED_IN);
    }

    private static void setPowers(Object[] motors, double power) {
        if (motors == null) return;
        for (Object m : motors) setPower(m, power);
    }

    /**
     * How one class takes a power, looked up once: (a) its own setPower(double); else (b) the inner SDK motor in its
     * public field motorEx, else motor (FTCLib and SolversLib wrappers; the field is read per call); else (c)
     * setThrottle(double) (NextFTC's motors). set(double) is never used: its meaning differs between libraries.
     */
    private static final class Setter {
        Method direct;
        Field inner;
        Method throttle;
        boolean warnedNullInner;
    }

    private static final Map<Class<?>, Setter> SETTERS = new HashMap<Class<?>, Setter>();

    private static Setter setter(Class<?> c) {
        synchronized (SETTERS) {
            Setter s = SETTERS.get(c);
            if (s != null) return s;
            s = new Setter();
            s.direct = method(c, "setPower");
            if (s.direct == null) {
                s.inner = innerField(c, "motorEx");
                if (s.inner == null) s.inner = innerField(c, "motor");
                s.throttle = method(c, "setThrottle");
                if (s.inner == null && s.throttle == null) {
                    KineticCommands.warn(c.getName() + " has no setPower(double), no motorEx or motor field with"
                            + " setPower(double), and no setThrottle(double); it cannot drive");
                }
            }
            SETTERS.put(c, s);
            return s;
        }
    }

    private static Method method(Class<?> c, String name) {
        try {
            return accessible(c.getMethod(name, double.class));
        } catch (Throwable t) {
            return null;
        }
    }

    /** A public, non-primitive instance field (a wrapper's inner SDK motor), or null. */
    private static Field innerField(Class<?> c, String name) {
        try {
            Field f = c.getField(name);
            if (f.getType().isPrimitive() || Modifier.isStatic(f.getModifiers())) return null;
            if (!Modifier.isPublic(f.getDeclaringClass().getModifiers())) {
                try {
                    f.setAccessible(true);
                } catch (Throwable ignored) {
                }
            }
            return f;
        } catch (Throwable t) {
            return null;
        }
    }

    /** Public methods of a non-public class (a private or anonymous motor class) need setAccessible. */
    private static Method accessible(Method m) {
        if (!Modifier.isPublic(m.getDeclaringClass().getModifiers())) {
            try {
                m.setAccessible(true);
            } catch (Throwable ignored) {
            }
        }
        return m;
    }

    /**
     * Sets a motor's power by reflection: its setPower(double), else the setPower(double) of the SDK motor inside an
     * FTCLib or SolversLib wrapper (public field motorEx or motor), else setThrottle(double) (NextFTC). Warns once per
     * class when none of them fits.
     */
    public static void setPower(Object motor, double power) {
        if (motor == null) return;
        Class<?> c = motor.getClass();
        Setter s = setter(c);
        try {
            if (s.direct != null) {
                s.direct.invoke(motor, power);
                return;
            }
            if (s.inner != null) {
                Object inner = s.inner.get(motor);
                if (inner != null && inner != motor) {
                    Method m = setter(inner.getClass()).direct;
                    if (m != null) {
                        m.invoke(inner, power);
                        return;
                    }
                } else if (s.throttle == null) {
                    boolean warn;
                    synchronized (SETTERS) {
                        warn = !s.warnedNullInner;
                        s.warnedNullInner = true;
                    }
                    if (warn) {
                        KineticCommands.warn(c.getName() + "'s " + s.inner.getName() + " field is null"
                                + (motor instanceof Iterable ? " (a motor group: pass its motors one by one)" : "")
                                + "; it cannot drive");
                    }
                    return;
                }
            }
            if (s.throttle != null) s.throttle.invoke(motor, power);
        } catch (Throwable t) {
            KineticCommands.warn("setPower failed on " + c.getSimpleName() + ": " + t);
        }
    }
}
