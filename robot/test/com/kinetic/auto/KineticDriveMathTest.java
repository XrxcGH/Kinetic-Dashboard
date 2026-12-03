package com.kinetic.auto;

import com.kinetic.Kinetic;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.kinetic.core.TopicStore;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** KineticMecanum, the drivetrain adapters, and the holonomic controller. */
public class KineticDriveMathTest {
    static final double E = 1e-9;

    @Test
    public void mecanumDirections() {
        KineticMecanum m = new KineticMecanum(60, 14, 13);
        assertArrayEquals(new double[]{0.5, 0.5, 0.5, 0.5}, m.robotRelative(30, 0, 0), E);
        // strafe left: front left and back right run backwards
        assertArrayEquals(new double[]{-0.5, 0.5, 0.5, -0.5}, m.robotRelative(0, 30, 0), E);
        // counter-clockwise: the left side runs backwards; r = (14 + 13) / 2
        double w = 30 / 13.5;
        assertArrayEquals(new double[]{-0.5, 0.5, -0.5, 0.5}, m.robotRelative(0, 0, w), E);
        // too fast: all four scale down together
        double[] p = m.robotRelative(60, 30, 0);
        assertEquals(1, Math.max(Math.abs(p[0]), Math.abs(p[1])), E);
        assertEquals(p[1] / 3, p[0], E);
        // field-relative at heading 90°: field +y is robot forward, field +x is robot right
        assertArrayEquals(m.robotRelative(30, 0, 0), m.fieldRelative(0, 30, 0, Math.PI / 2), E);
        assertArrayEquals(m.robotRelative(0, -30, 0), m.fieldRelative(30, 0, 0, Math.PI / 2), E);
        assertArrayEquals(new double[]{0, 0, 0, 0}, m.fieldRelative(0, 0, 0, 1), E);
    }

    @Test
    public void mecanumFeedforwardAndStrafe() {
        KineticMecanum m = new KineticMecanum(60, 14, 13).feedforward(0.01, 0.001, 0.05);
        assertArrayEquals(new double[]{0.35, 0.35, 0.35, 0.35}, m.robotRelative(30, 0, 0), E);
        assertArrayEquals(new double[]{-0.35, -0.35, -0.35, -0.35}, m.robotRelative(-30, 0, 0), E);
        assertArrayEquals(new double[]{0.36, 0.36, 0.36, 0.36}, m.robotRelative(30, 0, 0, 10, 0, 0), E);
        assertArrayEquals(new double[]{0, 0, 0, 0}, m.robotRelative(0, 0, 0), E);
        KineticMecanum s = new KineticMecanum(60, 14, 13).strafeMultiplier(1.2);
        assertEquals(-0.6, s.robotRelative(0, 30, 0)[0], E);
        KineticMecanum fp = KineticMecanum.fromProject(KineticProject.defaults());
        assertEquals(30 / KineticProject.defaults().robot.maxWheelSpeedIn, fp.robotRelative(30, 0, 0)[0], E);
    }

    /** A motor double with setPower(double), driven by reflection. */
    public static final class FakeMotor {
        double power = Double.NaN;

        public void setPower(double p) {
            power = p;
        }
    }

    @Test
    public void adapters() {
        final double[] pose = {10, 20, Math.PI / 2};
        KineticDrivetrains.PoseSource src = new KineticDrivetrains.PoseSource() {
            @Override
            public double[] pose() {
                return pose.clone();
            }

            @Override
            public void setPose(double x, double y, double headingRad) {
                pose[0] = x;
                pose[1] = y;
                pose[2] = headingRad;
            }
        };
        final List<double[]> out = new ArrayList<double[]>();
        KineticDrivetrain rr = KineticDrivetrains.robotRelative(src, new KineticDrivetrains.RobotRelativeOutput() {
            @Override
            public void drive(double f, double l, double w) {
                out.add(new double[]{f, l, w});
            }
        });
        rr.pose();
        rr.driveFieldRelative(10, 0, 1);
        assertArrayEquals(new double[]{0, -10, 1}, out.get(0), E);
        rr.setPose(0, 0, 0);
        rr.driveFieldRelative(10, 0, 0);
        assertArrayEquals(new double[]{10, 0, 0}, out.get(1), E);

        FakeMotor fl = new FakeMotor();
        FakeMotor fr = new FakeMotor();
        FakeMotor bl = new FakeMotor();
        FakeMotor br = new FakeMotor();
        KineticDrivetrain mec = KineticDrivetrains.mecanum(src, new KineticMecanum(60, 14, 13), fl, fr, bl, br);
        mec.setPose(0, 0, 0);
        mec.driveFieldRelative(30, 0, 0);
        assertEquals(0.5, fl.power, E);
        assertEquals(0.5, br.power, E);
        mec.driveFieldRelative(0, 0, 0);
        assertEquals(0, fr.power, E);
        // objects without setPower are skipped with a warning, not an exception
        KineticDrivetrains.setPower("not a motor", 1);
    }

    @Test
    public void controllerFeedforwardAndCorrection() {
        KineticHolonomicController c = new KineticHolonomicController(new KineticProject.Gains(2, 0, 0, 4, 0, 0, 0, 0, 0));
        // target moving along +y at 10 in/s, rotation 90°, turning at 30 deg/s
        double[] v = new double[KineticTrajectory.STATE_SIZE];
        v[KineticTrajectory.X] = 10;
        v[KineticTrajectory.Y] = 20;
        v[KineticTrajectory.HEADING] = 90;
        v[KineticTrajectory.ROTATION] = 90;
        v[KineticTrajectory.VEL] = 10;
        v[KineticTrajectory.ANG_VEL] = 30;
        KineticTrajectory.State s = new KineticTrajectory.State(v);
        double[] onTarget = c.calculate(s, new double[]{10, 20, Math.PI / 2}, 0.02);
        assertArrayEquals(new double[]{0, 10, 30 * Math.PI / 180}, onTarget, 1e-9);
        // 1 in behind in x and 1 in ahead in y
        c.reset();
        double[] off = c.calculate(s, new double[]{9, 21, Math.PI / 2}, 0.02);
        assertEquals(2, off[0], 1e-9);
        assertEquals(10 - 2, off[1], 1e-9);
        assertEquals(1, c.lastErrorXIn(), 1e-12);
        assertEquals(-1, c.lastErrorYIn(), 1e-12);
        assertEquals(Math.sqrt(2), c.lastErrorDistanceIn(), 1e-12);
        // rotation error takes the short way through 180°
        v[KineticTrajectory.ROTATION] = 179;
        v[KineticTrajectory.ANG_VEL] = 0;
        c.reset();
        double[] wrap = c.calculate(new KineticTrajectory.State(v), new double[]{10, 20, -179 * Math.PI / 180}, 0.02);
        assertEquals(-2, c.lastErrorRotDeg(), 1e-9);
        assertTrue(wrap[2] < 0);
        assertEquals(4 * -2 * Math.PI / 180, wrap[2], 1e-9);
    }

    // ------------------------------------------------------------------------------------------------ volts, live (S3)

    private static void setNumber(String name, double v) {
        TopicStore store = KineticCore.get().topics();
        Topic t = store.get(name);
        assertNotNull(name, t);
        store.setValue(t, Double.valueOf(v), KineticCore.now());
    }

    private static void removeTopics(String prefix) {
        TopicStore store = KineticCore.get().topics();
        for (String n : new String[]{"kV", "kA", "kStatic"}) store.remove(prefix + n);
    }

    @Test
    public void mecanumVoltsMode() {
        // (0.12·30 + 0.6) V = 4.2 V
        KineticMecanum m = new KineticMecanum(60, 14, 13).feedforwardVolts(0.12, 0.012, 0.6).batteryVolts(12);
        assertTrue(m.isVolts());
        assertArrayEquals(new double[]{0.35, 0.35, 0.35, 0.35}, m.robotRelative(30, 0, 0), E);
        assertArrayEquals(new double[]{0.4, 0.4, 0.4, 0.4}, m.batteryVolts(10.5).robotRelative(30, 0, 0), E);
        // kA in volts per in/s²: + 0.12 V
        assertEquals(4.32 / 10.5, m.robotRelative(30, 0, 0, 10, 0, 0)[0], E);
        // power mode ignores the battery
        KineticMecanum pw = new KineticMecanum(60, 14, 13).feedforward(0.01, 0.001, 0.05).batteryVolts(10);
        assertFalse(pw.isVolts());
        assertArrayEquals(new double[]{0.35, 0.35, 0.35, 0.35}, pw.robotRelative(30, 0, 0), E);
        // kV = 0 still means speed / maxWheelSpeed
        assertEquals(0.5, new KineticMecanum(60, 14, 13).feedforwardVolts(0, 0, 0.6).batteryVolts(9).robotRelative(30, 0, 0)[0], E);
        // scaled down together past full power
        double[] fast = m.batteryVolts(12).robotRelative(120, 0, 0);
        assertEquals(1, fast[0], E);

        // no reading: the hub's Robot/Battery, then the nominal 12 V (out-of-range readings ignored)
        TopicStore store = KineticCore.get().topics();
        Topic bt = store.get("Robot/Battery");
        Object before = bt == null ? null : bt.value();
        try {
            KineticMecanum h = new KineticMecanum(60, 14, 13).feedforwardVolts(0.12, 0, 0.6).batteryVolts(Double.NaN);
            Kinetic.battery(11.2);
            assertEquals(4.2 / 11.2, h.robotRelative(30, 0, 0)[0], E);
            Kinetic.battery(0.0);
            assertEquals(4.2 / KineticMecanum.NOMINAL_VOLTS, h.robotRelative(30, 0, 0)[0], E);
            assertEquals(4.2 / KineticMecanum.NOMINAL_VOLTS, h.batteryVolts(40).robotRelative(30, 0, 0)[0], E);
        } finally {
            if (before instanceof Number) Kinetic.battery(((Number) before).doubleValue());
            else store.remove("Robot/Battery");
        }
    }

    @Test
    public void mecanumFromProjectUsesUnitsAndStrafe() throws Exception {
        String prefix = KineticMecanum.FEEDFORWARD_PREFIX;
        try {
            KineticProject p = KineticModelTest.project(); // power units, no strafe multiplier
            KineticRobotConfig r = p.robot;
            KineticMecanum fp = KineticMecanum.fromProject(p);
            assertFalse(fp.isVolts());
            KineticMecanum same = new KineticMecanum(r.maxWheelSpeedIn, r.trackWidthIn, r.wheelbaseIn)
                    .feedforward(p.controller.kV, p.controller.kA, p.controller.kStatic);
            assertArrayEquals(same.robotRelative(10, 20, 0.5), fp.robotRelative(10, 20, 0.5), E);

            KineticProject v = KineticProject.parse(KineticModelTest.fixture("project-extras.json"));
            KineticMecanum mv = KineticMecanum.fromProject(v).batteryVolts(12);
            assertTrue(mv.isVolts());
            // kV 0.16, kStatic 0.9 V: (0.16·20 + 0.9) / 12
            assertEquals(4.1 / 12, mv.robotRelative(20, 0, 0)[0], E);
            // strafe 1.18: wheel speed 1.18·10 for a 10 in/s strafe
            assertEquals(-(0.16 * 11.8 + 0.9) / 12, mv.robotRelative(0, 10, 0)[0], E);
            // live tuning on: the three numbers exist under Auto/Controller/Feedforward/
            for (String n : new String[]{"kV", "kA", "kStatic"}) assertNotNull(n, KineticCore.get().topics().get(prefix + n));
        } finally {
            removeTopics(prefix);
        }
    }

    @Test
    public void mecanumLiveFeedforward() {
        String prefix = "Test/S3 live/";
        KineticCore core = KineticCore.get();
        try {
            KineticMecanum m = new KineticMecanum(60, 14, 13).feedforward(0.01, 0, 0.05).liveFeedforward(prefix);
            assertEquals(0.01, (Double) core.topics().get(prefix + "kV").value(), 0);
            assertEquals(0.35, m.robotRelative(30, 0, 0)[0], E);
            // the app tunes kV: read on the next update
            setNumber(prefix + "kV", 0.02);
            assertEquals(0.65, m.robotRelative(30, 0, 0)[0], E);
            // competition mode keeps the code's values
            core.setCompetitionVote(KineticCore.VOTE_CODE, true);
            try {
                assertEquals(0.35, m.robotRelative(30, 0, 0)[0], E);
            } finally {
                core.setCompetitionVote(KineticCore.VOTE_CODE, false);
            }
            assertEquals(0.65, m.robotRelative(30, 0, 0)[0], E);
            // off again: the code's values
            assertEquals(0.35, m.liveFeedforward(null).robotRelative(30, 0, 0)[0], E);
        } finally {
            removeTopics(prefix);
        }
        try {
            // a new code value (a new project) moves a number nobody tuned; a tuned one stays
            new KineticMecanum(60, 14, 13).feedforward(0.01, 0, 0.05).liveFeedforward(prefix).robotRelative(30, 0, 0);
            KineticMecanum next = new KineticMecanum(60, 14, 13).feedforward(0.02, 0, 0.05).liveFeedforward(prefix);
            assertEquals(0.65, next.robotRelative(30, 0, 0)[0], E);
            setNumber(prefix + "kStatic", 0.1);
            KineticMecanum third = new KineticMecanum(60, 14, 13).feedforward(0.02, 0, 0.07).liveFeedforward(prefix);
            assertEquals(0.7, third.robotRelative(30, 0, 0)[0], E);
        } finally {
            removeTopics(prefix);
        }
    }
}
