package com.kinetic.auto;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/** KineticDrivetrains.tank: wheel math, steering toward the path, and closed-loop following of non-holonomic paths. */
public class KineticTankDriveTest {
    static final double E = 1e-9;

    /** A unicycle robot: the tank adapter's output moves it. */
    static final class Unicycle implements KineticDrivetrains.PoseSource, KineticDrivetrains.TankOutput {
        final double half;
        double x;
        double y;
        double h;
        double left;
        double right;

        Unicycle(double trackWidthIn, double x, double y, double h) {
            this.half = trackWidthIn / 2;
            this.x = x;
            this.y = y;
            this.h = h;
        }

        @Override
        public double[] pose() {
            return new double[]{x, y, h};
        }

        @Override
        public void setPose(double x, double y, double headingRad) {
            this.x = x;
            this.y = y;
            this.h = headingRad;
        }

        @Override
        public void drive(double leftInPerS, double rightInPerS) {
            left = leftInPerS;
            right = rightInPerS;
        }

        void step(double dt) {
            double f = (left + right) / 2;
            double w = (right - left) / (2 * half);
            x += f * Math.cos(h) * dt;
            y += f * Math.sin(h) * dt;
            h += w * dt;
        }
    }

    @Test
    public void wheelSpeeds() {
        Unicycle u = new Unicycle(14, 0, 0, 0);
        KineticDrivetrain d = KineticDrivetrains.tank(u, 14, u);
        d.pose();
        d.driveFieldRelative(20, 0, 0);
        assertEquals(20, u.left, E);
        assertEquals(20, u.right, E);
        // counter-clockwise turn in place: the left side runs backwards
        d.driveFieldRelative(0, 0, 1);
        assertEquals(-7, u.left, E);
        assertEquals(7, u.right, E);
        // heading 90°: field +y is forward
        u.setPose(0, 0, Math.PI / 2);
        d.setPose(0, 0, Math.PI / 2);
        d.driveFieldRelative(0, 20, 0);
        assertEquals(20, u.left, E);
        assertEquals(20, u.right, E);
        // a sideways command steers toward it (forward and left: turn left; backward and left: turn right)
        d.setPose(0, 0, 0);
        d.driveFieldRelative(20, 5, 0);
        assertTrue(u.right > u.left);
        d.driveFieldRelative(-20, 5, 0);
        assertTrue(u.right < u.left);
        // barely moving: no steering, and steering 0 drops the sideways part
        d.driveFieldRelative(0.5, 5, 0);
        assertEquals(u.left, u.right, E);
        KineticDrivetrain plain = KineticDrivetrains.tank(u, 14, 0, u);
        plain.setPose(0, 0, 0);
        plain.driveFieldRelative(20, 5, 0);
        assertEquals(20, u.left, E);
        assertEquals(20, u.right, E);
        // the steering angle is capped at 45° and fades out below 12 in/s
        assertEquals(Math.PI / 4, KineticDrivetrains.tankSteer(20, 100), E);
        assertEquals(Math.PI / 4 / 2, KineticDrivetrains.tankSteer(6, 100), E);
        assertEquals(-Math.atan(0.5), KineticDrivetrains.tankSteer(-24, 12), E);
        assertEquals(0, KineticDrivetrains.tankSteer(Double.NaN, 1), E);
    }

    @Test
    public void motorsFromProject() {
        KineticDrivetrainsMotor lf = new KineticDrivetrainsMotor();
        KineticDrivetrainsMotor rf = new KineticDrivetrainsMotor();
        KineticDrivetrainsMotor rb = new KineticDrivetrainsMotor();
        Unicycle u = new Unicycle(14, 0, 0, 0);
        KineticProject p = KineticProject.defaults();
        KineticDrivetrain d = KineticDrivetrains.tank(u, p, new Object[]{lf, null}, new Object[]{rf, rb});
        d.pose();
        d.driveFieldRelative(p.robot.maxWheelSpeedIn / 2, 0, 0);
        assertEquals(0.5, lf.power, E);
        assertEquals(0.5, rb.power, E);
        // faster than the wheels can go: both sides scale down together
        d.driveFieldRelative(p.robot.maxWheelSpeedIn * 2, 0, 0);
        assertEquals(1, lf.power, E);
        assertEquals(1, rf.power, E);
    }

    /** A motor double with setPower(double). */
    public static final class KineticDrivetrainsMotor {
        double power = Double.NaN;

        public void setPower(double p) {
            power = p;
        }
    }

    /** Follows a straight non-holonomic trajectory along x (forward or reversed) from a sideways offset. */
    private static double follow(boolean reversed, double steerGain) {
        double v = 20;
        double dir = reversed ? -1 : 1;
        Unicycle u = new Unicycle(14, 0, 3, 0);
        KineticDrivetrain d = KineticDrivetrains.tank(u, 14, steerGain, u);
        KineticHolonomicController c = new KineticHolonomicController(KineticProject.Gains.defaults());
        double dt = 0.02;
        for (int i = 0; i < 250; i++) {
            double t = i * dt;
            double[] s = new double[KineticTrajectory.STATE_SIZE];
            s[KineticTrajectory.X] = dir * v * t;
            s[KineticTrajectory.Y] = 0;
            s[KineticTrajectory.HEADING] = reversed ? 180 : 0; // direction of travel
            s[KineticTrajectory.ROTATION] = 0;                 // reversed: the back leads, so the robot still faces +x
            s[KineticTrajectory.VEL] = v;
            double[] cmd = c.calculate(new KineticTrajectory.State(s), d.pose(), dt);
            d.driveFieldRelative(cmd[0], cmd[1], cmd[2]);
            u.step(dt);
        }
        return u.y;
    }

    @Test
    public void returnsToThePath() {
        // without steering a tank drive cannot remove a sideways error; with it the robot comes back to the path
        assertEquals(3, Math.abs(follow(false, 0)), 0.05);
        assertTrue("forward: " + follow(false, KineticDrivetrains.TANK_STEER_GAIN),
                Math.abs(follow(false, KineticDrivetrains.TANK_STEER_GAIN)) < 0.3);
        assertTrue("reversed: " + follow(true, KineticDrivetrains.TANK_STEER_GAIN),
                Math.abs(follow(true, KineticDrivetrains.TANK_STEER_GAIN)) < 0.3);
    }
}
