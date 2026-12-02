package com.kinetic.auto;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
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
}
