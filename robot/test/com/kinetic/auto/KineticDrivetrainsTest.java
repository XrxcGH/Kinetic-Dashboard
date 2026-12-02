package com.kinetic.auto;

import com.kinetic.adapt.fakes.ftclib.Motor;
import com.kinetic.adapt.fakes.ftclib.MotorEx;
import com.kinetic.adapt.fakes.ftclib.MotorGroup;
import com.kinetic.adapt.fakes.ftclib.NextMotor;
import com.kinetic.adapt.fakes.ftclib.SdkMotor;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * KineticDrivetrains.setPower with FTCLib, SolversLib, and NextFTC motors (synthetic fakes in adapt/fakes/ftclib): the
 * inner motor's setPower, setThrottle, never set(double), and one warning when nothing fits.
 */
public class KineticDrivetrainsTest {
    final List<String> warnings = new ArrayList<String>();

    @Before
    public void setUp() {
        KineticCommands.warningSink = new KineticCommands.WarningSink() {
            @Override
            public void warn(String message) {
                warnings.add(message);
            }
        };
    }

    @After
    public void tearDown() {
        KineticCommands.warningSink = null;
    }

    @Test
    public void innerMotorSetPower() {
        SdkMotor sdk = new SdkMotor(0, 0, 0);
        Motor m = new Motor(sdk);
        KineticDrivetrains.setPower(m, 0.4);
        assertEquals(0.4, sdk.power, 0);
        // the field is read per call
        SdkMotor other = new SdkMotor(0, 0, 0);
        m.motor = other;
        KineticDrivetrains.setPower(m, -0.7);
        assertEquals(-0.7, other.power, 0);
        assertEquals(0.4, sdk.power, 0);
        assertEquals("never set(double)", 0, m.setCalls);
        assertEquals(warnings.toString(), 0, warnings.size());
    }

    @Test
    public void innerMotorExIsPreferred() {
        SdkMotor ex = new SdkMotor(0, 0, 0);
        MotorEx m = new MotorEx(ex);
        SdkMotor plain = new SdkMotor(0, 0, 0);
        m.motor = plain;
        KineticDrivetrains.setPower(m, 0.9);
        assertEquals(0.9, ex.power, 0);
        assertEquals(0, plain.setPowers);
        assertEquals(0, m.setCalls);
        assertEquals(warnings.toString(), 0, warnings.size());
    }

    @Test
    public void setThrottle() {
        NextMotor m = new NextMotor();
        KineticDrivetrains.setPower(m, 0.3);
        assertEquals(0.3, m.throttle, 0);
        assertEquals(1, m.calls);
        assertEquals(warnings.toString(), 0, warnings.size());
    }

    @Test
    public void mecanumDrivesWrappedMotors() {
        SdkMotor[] sdk = {new SdkMotor(0, 0, 0), new SdkMotor(0, 0, 0), new SdkMotor(0, 0, 0)};
        NextMotor br = new NextMotor();
        KineticDrivetrain d = KineticDrivetrains.mecanum(new KineticDrivetrains.PoseSource() {
            @Override
            public double[] pose() {
                return new double[]{0, 0, 0};
            }

            @Override
            public void setPose(double x, double y, double headingRad) {
            }
        }, KineticMecanum.fromProject(KineticProject.defaults()), new Motor(sdk[0]), new MotorEx(sdk[1]),
                new Motor(sdk[2]), br);
        d.driveFieldRelative(10, 0, 0);
        for (SdkMotor s : sdk) assertEquals(1, s.setPowers);
        assertTrue("forward drive gives positive power", sdk[0].power > 0);
        assertEquals(sdk[0].power, br.throttle, 1e-9);
        assertEquals(warnings.toString(), 0, warnings.size());
    }

    /** No setPower(double), no inner motor field, no setThrottle(double): set(double) alone must not be used. */
    public static class NoRoute {
        public int setCalls;

        public void set(double output) {
            setCalls++;
        }
    }

    @Test
    public void oneWarningWhenNothingFits() {
        NoRoute m = new NoRoute();
        KineticDrivetrains.setPower(m, 0.5);
        KineticDrivetrains.setPower(m, 0.5);
        KineticDrivetrains.setPower(new NoRoute(), 0.5);
        assertEquals(warnings.toString(), 1, warnings.size());
        String w = warnings.get(0);
        assertTrue(w, w.contains("setPower(double)") && w.contains("motorEx or motor") && w.contains("setThrottle"));
        assertEquals(0, m.setCalls);
    }

    /** A wrapper whose inner motor is not set yet. */
    public static class NullInner {
        public SdkMotor motorEx;
    }

    @Test
    public void nullInnerWarnsOnce() {
        KineticDrivetrains.setPower(new NullInner(), 0.5);
        KineticDrivetrains.setPower(new NullInner(), 0.5);
        assertEquals(warnings.toString(), 1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("motorEx field is null"));
    }

    @Test
    public void motorGroupWarnsOnceAndNeverCallsSet() {
        SdkMotor sdk = new SdkMotor(0, 0, 0);
        MotorGroup g = new MotorGroup(new Motor(sdk));
        KineticDrivetrains.setPower(g, 0.5);
        KineticDrivetrains.setPower(g, 0.5);
        assertEquals(warnings.toString(), 1, warnings.size());
        assertTrue(warnings.get(0), warnings.get(0).contains("motor group: pass its motors one by one"));
        assertEquals(0, g.setCalls);
        assertEquals(0, sdk.setPowers);
    }
}
