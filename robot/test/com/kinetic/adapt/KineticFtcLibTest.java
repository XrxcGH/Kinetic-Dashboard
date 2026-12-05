package com.kinetic.adapt;

import com.kinetic.Kinetic;
import com.kinetic.KineticRoles;
import com.kinetic.adapt.fakes.ftclib.MotorEx;
import com.kinetic.adapt.fakes.ftclib.Odometry;
import com.kinetic.adapt.fakes.ftclib.PIDFController;
import com.kinetic.adapt.fakes.ftclib.ProfiledPIDController;
import com.kinetic.adapt.fakes.ftclib.SdkMotor;
import com.kinetic.core.CoreTestAccess;
import com.kinetic.core.KineticCore;
import com.kinetic.core.LogSink;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;
import org.junit.After;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Test;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * {@code KineticFtcLib} (INTEROP-SPEC §4.7, item 10 S10): {@code ftclibMotor} (the motor, its setpoint, and its
 * velocity, feedforward, and position gains), {@code pidController} (setpoint, measured, error, at-target, the goal of a
 * profiled controller, and P, I, D, and F as gain tunables written back through the controller's own setters on the
 * calling thread), and the {@code ftclib} pose in inches or meters. Every fake is synthetic (member names only).
 */
public class KineticFtcLibTest {
    private static final double EPS = 1e-9;

    private final List<String> logs = Collections.synchronizedList(new ArrayList<String>());

    @Before
    public void setUp() {
        KineticAdapters.resetForTests();
        KineticFtcLib.resetForTests();
        KineticCore.get().setLogSink(new LogSink() {
            @Override
            public void log(String level, String src, String msg) {
                logs.add(msg);
            }
        });
    }

    @After
    public void tearDown() {
        KineticCore.get().setLogSink(null);
        KineticCore.get().setCompetitionVote(KineticCore.VOTE_CODE, false);
    }

    // ------------------------------------------------------------------------------------------------ helpers

    private static TopicStore store() {
        return KineticCore.get().topics();
    }

    private static Topic topic(String name) {
        Topic t = store().get(name);
        assertNotNull("topic " + name, t);
        return t;
    }

    private static double num(String name) {
        return ((Number) topic(name).value()).doubleValue();
    }

    private static Object meta(String name, String key) {
        Map<String, Object> m = topic(name).meta();
        return m == null ? null : m.get(key);
    }

    /** The app's "set" command; null on success, else its error message. */
    private static String appSet(String name, double v) {
        try {
            CoreTestAccess.set(KineticCore.get(), name, v);
            return null;
        } catch (RuntimeException e) {
            return e.getMessage();
        }
    }

    private int logsContaining(String text) {
        int n = 0;
        synchronized (logs) {
            for (String l : logs) if (l.contains(text)) n++;
        }
        return n;
    }

    private static void assertGain(String topic, String group, String gain, double value) {
        Topic t = topic(topic);
        assertTrue(topic + " is writable", t.writable());
        assertEquals("number", t.kind());
        assertEquals(KineticRoles.GAIN, meta(topic, KineticRoles.META_ROLE));
        assertEquals(group, meta(topic, KineticRoles.META_GROUP));
        assertEquals(gain, meta(topic, KineticRoles.META_GAIN));
        assertEquals(value, num(topic), EPS);
    }

    // ------------------------------------------------------------------------------------------------ synthetic motors

    /** FTCLib-shaped run modes. */
    public enum RunMode {
        VelocityControl, PositionControl, RawPower
    }

    /** A feedforward with final ks, kv, and ka fields (it is replaced, never changed, as in FTCLib). */
    public static class Feedforward {
        public final double ks, kv, ka;

        public Feedforward(double ks, double kv, double ka) {
            this.ks = ks;
            this.kv = kv;
            this.ka = ka;
        }
    }

    /**
     * An FTCLib-shaped MotorEx with its protected {@code veloController}, {@code positionController},
     * {@code feedforward}, and {@code runmode}, and the coefficient getters and setters.
     */
    public static class GainMotor extends MotorEx {
        protected PIDFController veloController = new PIDFController(1, 0, 0, 0);
        protected PIDFController positionController = new PIDFController(1, 0, 0, 0);
        protected Feedforward feedforward = new Feedforward(0, 1, 0);
        protected RunMode runmode = RunMode.RawPower;
        public int veloSets, ffSets, positionSets;
        public Thread setThread;

        public GainMotor(SdkMotor m) {
            super(m);
        }

        public void setRunMode(RunMode mode) {
            runmode = mode;
        }

        public void setVeloCoefficients(double kp, double ki, double kd) {
            veloSets++;
            setThread = Thread.currentThread();
            veloController.setPIDF(kp, ki, kd, 0);
        }

        public double[] getVeloCoefficients() {
            return veloController.getCoefficients();
        }

        public void setFeedforwardCoefficients(double ks, double kv) {
            setFeedforwardCoefficients(ks, kv, 0);
        }

        public void setFeedforwardCoefficients(double ks, double kv, double ka) {
            ffSets++;
            feedforward = new Feedforward(ks, kv, ka);
        }

        public double[] getFeedforwardCoefficients() {
            return new double[]{feedforward.ks, feedforward.kv, feedforward.ka};
        }

        public void setPositionCoefficient(double kp) {
            positionSets++;
            positionController.setP(kp);
        }

        public double getPositionCoefficient() {
            return positionController.getP();
        }

        /** Runs the velocity loop once (sets the controller's setpoint, as the library's set(output) does). */
        public void runVelocity(double ticksPerSecond) {
            veloController.calculate(getVelocity(), ticksPerSecond);
        }

        public void setTargetPosition(int target) {
            positionController.setSetPoint(target);
        }
    }

    /**
     * A SolversLib-shaped motor with no controller fields: gains only through {@code getVeloCoefficients()},
     * a two-argument {@code setFeedforwardCoefficients}, and the position coefficient getter and setter.
     */
    public static class ArrayMotor {
        private double[] velo = {0.5, 0.1, 0.01};
        private double[] ff = {0.2, 0.9, 0.05};
        private double pos = 0.03;

        public double getRawPower() {
            return 0.25;
        }

        public void setVeloCoefficients(double kp, double ki, double kd) {
            velo = new double[]{kp, ki, kd};
        }

        public double[] getVeloCoefficients() {
            return velo.clone();
        }

        public void setFeedforwardCoefficients(double ks, double kv) {
            ff = new double[]{ks, kv, ff[2]};
        }

        public double[] getFeedforwardCoefficients() {
            return ff.clone();
        }

        public void setPositionCoefficient(double kp) {
            pos = kp;
        }

        public double getPositionCoefficient() {
            return pos;
        }
    }

    /** A controller with only {@code getCoefficients()} and {@code setPIDF} for its gains, and a number setpoint. */
    public static class CoefficientController {
        private final double[] k = {0.4, 0, 0.02, 0.1};
        public int setCalls;

        public double[] getCoefficients() {
            return k.clone();
        }

        public void setPIDF(double p, double i, double d, double f) {
            setCalls++;
            k[0] = p;
            k[1] = i;
            k[2] = d;
            k[3] = f;
        }

        public double getSetpoint() {
            return 12;
        }

        public double getPositionError() {
            return 2;
        }

        public boolean atSetpoint() {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ pidController

    @Test
    public void pidControllerPublishesSetpointMeasuredErrorAndAtTarget() {
        PIDFController c = new PIDFController(0.02, 0, 0.001, 0.1);
        c.setTolerance(5);
        c.calculate(80, 100);
        KineticFtcLib.pidController("FlPid", c);

        assertEquals(100, num("FlPid/Setpoint"), EPS);
        assertEquals(20, num("FlPid/Error"), EPS);
        assertEquals(80, num("FlPid/Measured"), EPS);
        assertEquals(Boolean.FALSE, topic("FlPid/AtTarget").value());
        assertEquals(KineticRoles.SETPOINT, meta("FlPid/Setpoint", "role"));
        assertEquals(KineticRoles.MEASURED, meta("FlPid/Measured", "role"));
        assertEquals(KineticRoles.ERROR, meta("FlPid/Error", "role"));
        assertEquals(KineticRoles.AT_TARGET, meta("FlPid/AtTarget", "role"));
        assertEquals("FlPid", meta("FlPid/Setpoint", "group"));
        assertNull("no goal without a profile", store().get("FlPid/Goal"));

        c.calculate(98);
        KineticFtcLib.pidController("FlPid", c);
        assertEquals(98, num("FlPid/Measured"), EPS);
        assertEquals(Boolean.TRUE, topic("FlPid/AtTarget").value());
        assertEquals("calculate is the team's: Kinetic never calls it", 2, c.calculateCalls);
        assertEquals(0, c.resetCalls);
    }

    @Test
    public void pidGainsAreTunablesWrittenBackOnTheCallingThread() {
        PIDFController c = new PIDFController(0.02, 0, 0.001, 0.1);
        KineticFtcLib.pidController("FlGain", c);
        assertGain("FlGain/kP", "FlGain", "kP", 0.02);
        assertGain("FlGain/kI", "FlGain", "kI", 0);
        assertGain("FlGain/kD", "FlGain", "kD", 0.001);
        assertGain("FlGain/kF", "FlGain", "kF", 0.1);

        // the team changes a gain in code: the topic follows, nothing is written
        c.setP(0.03);
        int sets = c.setCalls;
        KineticFtcLib.pidController("FlGain", c);
        assertEquals(0.03, num("FlGain/kP"), EPS);
        assertEquals(sets, c.setCalls);

        // the app edits kD: written through setD at the next call, on this thread
        assertNull(appSet("FlGain/kD", 0.004));
        assertEquals(0.001, c.getD(), EPS);
        KineticFtcLib.pidController("FlGain", c);
        assertEquals(0.004, c.getD(), EPS);
        assertEquals(0.03, c.getP(), EPS);
        assertEquals(sets + 1, c.setCalls);
        KineticFtcLib.pidController("FlGain", c);
        assertEquals(sets + 1, c.setCalls);
        assertEquals("gains are read from fields, not the array getter", 0, c.coefficientCalls);
    }

    @Test
    public void aNewControllerUnderTheSameNameIsFollowed() {
        PIDFController a = new PIDFController(0.1, 0, 0, 0);
        PIDFController b = new PIDFController(0.2, 0, 0, 0);
        KineticFtcLib.pidController("FlSwap", a);
        KineticFtcLib.pidController("FlSwap", b);
        assertEquals(0.2, num("FlSwap/kP"), EPS);
        assertNull(appSet("FlSwap/kP", 0.25));
        KineticFtcLib.pidController("FlSwap", b);
        assertEquals(0.25, b.getP(), EPS);
        assertEquals(0.1, a.getP(), EPS);
    }

    @Test
    public void profiledControllerPublishesGoalAndProfileSetpoint() {
        ProfiledPIDController c = new ProfiledPIDController(0.05, 0, 0.002);
        c.setGoal(40);
        c.calculate(0, 10);
        KineticFtcLib.pidController("FlProf", c);
        assertEquals(40, num("FlProf/Goal"), EPS);
        assertEquals(KineticRoles.GOAL, meta("FlProf/Goal", "role"));
        assertEquals(10, num("FlProf/Setpoint"), EPS);
        assertEquals(10, num("FlProf/Error"), EPS);
        assertEquals(0, num("FlProf/Measured"), EPS);
        assertEquals(Boolean.FALSE, topic("FlProf/AtTarget").value());

        // gains come from the inner controller
        assertGain("FlProf/kP", "FlProf", "kP", 0.05);
        assertGain("FlProf/kD", "FlProf", "kD", 0.002);
        assertNull(appSet("FlProf/kP", 0.07));
        KineticFtcLib.pidController("FlProf", c);
        assertEquals(0.07, c.getP(), EPS);

        // at the setpoint but not the goal: atGoal() is false
        c.calculate(20, 10);
        c.calculate(20, 0);
        KineticFtcLib.pidController("FlProf", c);
        assertEquals(Boolean.FALSE, topic("FlProf/AtTarget").value());
        c.calculate(39.99, 20);
        KineticFtcLib.pidController("FlProf", c);
        assertEquals(40, num("FlProf/Setpoint"), EPS);
        assertEquals(Boolean.TRUE, topic("FlProf/AtTarget").value());
    }

    @Test
    public void coefficientArrayAndSetPidfAreTheFallback() {
        CoefficientController c = new CoefficientController();
        KineticFtcLib.pidController("FlCoef", c);
        assertGain("FlCoef/kP", "FlCoef", "kP", 0.4);
        assertGain("FlCoef/kF", "FlCoef", "kF", 0.1);
        assertEquals(12, num("FlCoef/Setpoint"), EPS);
        assertEquals(10, num("FlCoef/Measured"), EPS);
        assertEquals(Boolean.FALSE, topic("FlCoef/AtTarget").value());

        assertNull(appSet("FlCoef/kF", 0.15));
        KineticFtcLib.pidController("FlCoef", c);
        assertArrayEquals(new double[]{0.4, 0, 0.02, 0.15}, c.getCoefficients(), EPS);
        assertEquals(1, c.setCalls);
    }

    // ------------------------------------------------------------------------------------------------ ftclibMotor

    @Test
    public void ftclibMotorPublishesTheMotorSetpointAndGains() {
        SdkMotor sdk = new SdkMotor(0.6, 1200, 1500);
        GainMotor m = new GainMotor(sdk);
        m.setVeloCoefficients(0.002, 0, 0.0001);
        m.setFeedforwardCoefficients(0.05, 0.0004, 0.00002);
        m.setPositionCoefficient(0.01);
        m.setRunMode(RunMode.VelocityControl);
        m.runVelocity(1800);
        KineticFtcLib.ftclibMotor("FlFly", m);

        // the motor through Kinetic.motor (power from the inner SDK motor; get() is never called)
        assertEquals(0.6, num("FlFly/power"), EPS);
        assertEquals(1500, num("FlFly/velocity"), EPS);
        assertEquals(0, m.getCalls);

        assertEquals(1800, num("FlFly/Setpoint"), EPS);
        assertEquals(KineticRoles.SETPOINT, meta("FlFly/Setpoint", "role"));
        assertEquals("ticks/s", meta("FlFly/Setpoint", "units"));

        assertGain("FlFly/kP", "FlFly", "kP", 0.002);
        assertGain("FlFly/kI", "FlFly", "kI", 0);
        assertGain("FlFly/kD", "FlFly", "kD", 0.0001);
        assertGain("FlFly/kS", "FlFly", "kS", 0.05);
        assertGain("FlFly/kV", "FlFly", "kV", 0.0004);
        assertGain("FlFly/kA", "FlFly", "kA", 0.00002);
        assertGain("FlFly/Position/kP", "FlFly/Position", "kP", 0.01);

        // position control: the setpoint is the target in ticks
        m.setRunMode(RunMode.PositionControl);
        m.setTargetPosition(400);
        KineticFtcLib.ftclibMotor("FlFly", m);
        assertEquals(400, num("FlFly/Setpoint"), EPS);
        assertEquals("ticks", meta("FlFly/Setpoint", "units"));

        // raw power: the last setpoint stays, nothing new
        m.setRunMode(RunMode.RawPower);
        m.setTargetPosition(900);
        KineticFtcLib.ftclibMotor("FlFly", m);
        assertEquals(400, num("FlFly/Setpoint"), EPS);
    }

    @Test
    public void motorGainEditsGoThroughTheCoefficientSetters() {
        GainMotor m = new GainMotor(new SdkMotor(0, 0, 0));
        m.setVeloCoefficients(0.002, 0.0003, 0.0001);
        m.setFeedforwardCoefficients(0.05, 0.0004, 0.00002);
        KineticFtcLib.ftclibMotor("FlEdit", m);
        int velo = m.veloSets, ff = m.ffSets;

        assertNull(appSet("FlEdit/kV", 0.0005));
        assertNull(appSet("FlEdit/kI", 0.0007));
        assertNull(appSet("FlEdit/Position/kP", 0.02));
        KineticFtcLib.ftclibMotor("FlEdit", m);
        assertArrayEquals(new double[]{0.05, 0.0005, 0.00002}, m.getFeedforwardCoefficients(), EPS);
        assertArrayEquals(new double[]{0.002, 0.0007, 0.0001, 0}, m.getVeloCoefficients(), EPS);
        assertEquals(0.02, m.getPositionCoefficient(), EPS);
        assertEquals(velo + 1, m.veloSets);
        assertEquals(ff + 1, m.ffSets);
        assertEquals(1, m.positionSets);
        assertEquals(Thread.currentThread(), m.setThread);

        // the replaced feedforward object is read on the next call
        KineticFtcLib.ftclibMotor("FlEdit", m);
        assertEquals(0.0005, num("FlEdit/kV"), EPS);
        assertEquals(ff + 1, m.ffSets);
    }

    @Test
    public void solversLibShapedMotorUsesTheCoefficientArrays() {
        ArrayMotor m = new ArrayMotor();
        KineticFtcLib.ftclibMotor("FlArr", m);
        assertEquals(0.25, num("FlArr/power"), EPS);
        assertGain("FlArr/kP", "FlArr", "kP", 0.5);
        assertGain("FlArr/kD", "FlArr", "kD", 0.01);
        assertGain("FlArr/kS", "FlArr", "kS", 0.2);
        assertGain("FlArr/kV", "FlArr", "kV", 0.9);
        assertGain("FlArr/Position/kP", "FlArr/Position", "kP", 0.03);
        // only a two-argument feedforward setter: kA cannot be written, so it is left out and logged once
        assertNull(store().get("FlArr/kA"));
        assertEquals(1, logsContaining("has no setter for the feedforward gain kA"));
        assertNull("no run mode: no setpoint", store().get("FlArr/Setpoint"));

        assertNull(appSet("FlArr/kV", 1.1));
        assertNull(appSet("FlArr/kP", 0.6));
        KineticFtcLib.ftclibMotor("FlArr", m);
        assertArrayEquals(new double[]{0.2, 1.1, 0.05}, m.getFeedforwardCoefficients(), EPS);
        assertArrayEquals(new double[]{0.6, 0.1, 0.01}, m.getVeloCoefficients(), EPS);
        KineticFtcLib.ftclibMotor("FlArr", m);
        assertEquals(1, logsContaining("has no setter for the feedforward gain kA"));
    }

    /**
     * A motor whose {@code getFeedforwardCoefficients()} returns only ks and kv while its setters take two or three
     * arguments: an edit never writes NaN into a gain it could not read.
     */
    public static class ShortArrayMotor {
        /** Named unlike any gain field, so only the coefficient methods are found. */
        public double staticGain = 0.1, velocityGain = 0.8, accelGain = 0.02;
        public int twoArgSets, threeArgSets;

        public double getRawPower() {
            return 0;
        }

        public void setFeedforwardCoefficients(double s, double v) {
            twoArgSets++;
            staticGain = s;
            velocityGain = v;
        }

        public void setFeedforwardCoefficients(double s, double v, double a) {
            threeArgSets++;
            staticGain = s;
            velocityGain = v;
            accelGain = a;
        }

        public double[] getFeedforwardCoefficients() {
            return new double[]{staticGain, velocityGain};
        }
    }

    @Test
    public void aShortCoefficientArrayNeverWritesNaN() {
        ShortArrayMotor m = new ShortArrayMotor();
        KineticFtcLib.ftclibMotor("FlShort", m);
        assertGain("FlShort/kV", "FlShort", "kV", 0.8);

        // kA cannot be read, so the kV edit goes through the two-argument setter and kA keeps its value
        assertNull(appSet("FlShort/kV", 0.9));
        KineticFtcLib.ftclibMotor("FlShort", m);
        assertEquals(0.9, m.velocityGain, EPS);
        assertEquals(0.1, m.staticGain, EPS);
        assertEquals(0.02, m.accelGain, EPS);
        assertEquals(1, m.twoArgSets);
        assertEquals(0, m.threeArgSets);

        // a kA edit uses the three-argument setter, with ks and kv as read
        assertNull(appSet("FlShort/kA", 0.03));
        KineticFtcLib.ftclibMotor("FlShort", m);
        assertEquals(0.03, m.accelGain, EPS);
        assertEquals(0.9, m.velocityGain, EPS);
        assertEquals(1, m.threeArgSets);
    }

    // ------------------------------------------------------------------------------------------------ ftclib pose

    @Test
    public void ftclibPoseInInchesAndMeters() {
        Odometry o = new Odometry();
        o.pose = new Odometry.Pose2d(12, -24, Math.PI / 4);
        KineticFtcLib.ftclib(o, "FlOdo", "in");
        assertArrayEquals(new double[]{12, -24, Math.PI / 4}, (double[]) topic("Field/FlOdo").value(), EPS);
        assertEquals("pose", topic("Field/FlOdo").kind());
        assertEquals(45, num("FlOdo/HeadingDeg"), EPS);
        assertEquals(0, o.updateCalls);

        KineticFtcLib.ftclib(o, "FlOdoM", "m");
        assertArrayEquals(new double[]{12 * Kinetic.Units.IN_PER_M, -24 * Kinetic.Units.IN_PER_M, Math.PI / 4},
                (double[]) topic("Field/FlOdoM").value(), 1e-6);

        // getPoseMeters with a rotation-only pose; null units means meters for getPoseMeters
        Odometry.Meters w = new Odometry.Meters();
        w.pose = new Odometry.RotationOnlyPose(1, 0.5, -Math.PI / 2);
        KineticFtcLib.ftclib(w, "FlOdoW", null);
        assertArrayEquals(new double[]{Kinetic.Units.IN_PER_M, 0.5 * Kinetic.Units.IN_PER_M, -Math.PI / 2},
                (double[]) topic("Field/FlOdoW").value(), 1e-6);

        // a Pose2d passed directly; null units means inches
        KineticFtcLib.ftclib(new Odometry.Pose2d(3, 4, 0), "FlOdoP", null);
        assertArrayEquals(new double[]{3, 4, 0}, (double[]) topic("Field/FlOdoP").value(), EPS);
    }

    @Test
    public void unknownUnitsNullsAndOddObjectsLogOnceAndNeverThrow() {
        Odometry o = new Odometry();
        KineticFtcLib.ftclib(o, "FlBad", "furlongs");
        KineticFtcLib.ftclib(o, "FlBad", "furlongs");
        assertEquals(1, logsContaining("unknown unit \"furlongs\""));
        assertNull(store().get("Field/FlBad"));

        KineticFtcLib.ftclib(null, "FlBad", "in");
        KineticFtcLib.ftclib(o, null, "in");
        assertEquals(1, logsContaining("Kinetic.ftclib: the pose or its name is null"));
        KineticFtcLib.ftclibMotor(null, new Object());
        KineticFtcLib.ftclibMotor("FlBad", null);
        assertEquals(1, logsContaining("Kinetic.ftclibMotor: the motor or its name is null"));
        KineticFtcLib.pidController("", new PIDFController(0, 0, 0, 0));
        KineticFtcLib.pidController("FlBad", null);
        assertEquals(1, logsContaining("Kinetic.pidController: the controller or its name is null"));

        KineticFtcLib.ftclib(new StringBuilder("odd"), "FlOdd", "in");
        KineticFtcLib.pidController("FlOdd", new StringBuilder("odd"));
        KineticFtcLib.pidController("FlOdd", new StringBuilder("odd"));
        assertEquals(1, logsContaining("has no getSetPoint(), getSetpoint(), or getPositionError()"));
        KineticFtcLib.ftclibMotor("FlOdd", new StringBuilder("odd"));
        assertNull(store().get("Field/FlOdd"));
        assertNull(store().get("FlOdd/Setpoint"));
        assertNull(store().get("FlOdd/kP"));
    }

    @Test
    public void anUnchangedFieldBackedControllerAllocatesNothing() {
        ThreadMXBean b = ManagementFactory.getThreadMXBean();
        Assume.assumeTrue("per-thread allocation counter unavailable", b instanceof com.sun.management.ThreadMXBean);
        com.sun.management.ThreadMXBean bean = (com.sun.management.ThreadMXBean) b;
        Assume.assumeTrue("per-thread allocation counter unavailable", bean.isThreadAllocatedMemorySupported());
        if (!bean.isThreadAllocatedMemoryEnabled()) bean.setThreadAllocatedMemoryEnabled(true);

        PIDFController c = new PIDFController(0.02, 0, 0.001, 0.1);
        c.calculate(80, 100);
        long id = Thread.currentThread().getId();
        for (int i = 0; i < 20000; i++) KineticFtcLib.pidController("FlAlloc", c);
        long used = Long.MAX_VALUE;
        for (int run = 0; run < 3 && used >= 1024; run++) {
            long before = bean.getThreadAllocatedBytes(id);
            for (int i = 0; i < 100000; i++) KineticFtcLib.pidController("FlAlloc", c);
            used = Math.min(used, bean.getThreadAllocatedBytes(id) - before);
        }
        assertTrue("100 000 unchanged calls allocated " + used + " bytes", used < 1024);
        assertFalse(Double.isNaN(num("FlAlloc/kP")));
    }
}
