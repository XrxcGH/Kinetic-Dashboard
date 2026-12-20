package com.kinetic.desktop.drive;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.hardware.SimHardware;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.hardware.lynx.LynxI2cDeviceSynch;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.Pose2D;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

/**
 * FS5 acceptance: FIRST's real GoBildaPinpointDriver and SparkFunOTOS classes, set up as a team's code sets them up,
 * read the simulated chips: with errors off the pose equals the true pose; with seeded errors on, the Pinpoint's heading
 * drifts by exactly the seeded rate and the same seed gives the same readings.
 */
public class OdometryChipsTest {
    /** A drive that exercises every axis: forward, strafe, and turn at once, changing over time. */
    private static void wander(SimDrivetrain dt, HardwareMap map, double seconds, Runnable eachStep) {
        int n = (int) Math.round(seconds / 0.01);
        for (int i = 0; i < n; i++) {
            double t = i * 0.01;
            DriveTestRobots.drive(map, 0.5 * Math.cos(0.7 * t), 0.4 * Math.sin(0.5 * t), 0.3 * Math.sin(0.9 * t + 0.4));
            dt.step(0.01);
            eachStep.run();
        }
    }

    private static GoBildaPinpointDriver setUpPinpoint(HardwareMap map, DriveSpec spec) {
        GoBildaPinpointDriver pp = map.get(GoBildaPinpointDriver.class, "pinpoint");
        pp.setOffsets(spec.forwardPodYIn, spec.strafePodXIn, DistanceUnit.INCH);
        pp.setEncoderResolution(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
        pp.setEncoderDirections(GoBildaPinpointDriver.EncoderDirection.FORWARD, GoBildaPinpointDriver.EncoderDirection.FORWARD);
        pp.resetPosAndIMU();
        return pp;
    }

    @Test
    public void pinpointPoseEqualsTruthWithErrorsOff() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        SimLynxI2cClient port = (SimLynxI2cClient) DriveTestRobots.addPinpoint(hw, spec).getDeviceClient();
        final SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 7);
        // binding the chip does not initialize FIRST's driver: that waits for the OpMode's get, as on a robot
        assertEquals(LynxI2cDeviceSynch.BusSpeed.STANDARD_100K, port.busSpeed());
        final HardwareMap map = hw.hardwareMap();
        final GoBildaPinpointDriver pp = setUpPinpoint(map, spec);
        assertEquals(LynxI2cDeviceSynch.BusSpeed.FAST_400K, port.busSpeed());
        assertEquals(PinpointModel.ID, pp.getDeviceID());
        pp.update();
        assertEquals(GoBildaPinpointDriver.DeviceStatus.READY, pp.getDeviceStatus());
        final double[] worst = new double[2];
        wander(dt, map, 8, new Runnable() {
            @Override
            public void run() {
                pp.update();
                Pose2D p = pp.getPosition();
                worst[0] = Math.max(worst[0], Math.hypot(p.getX(DistanceUnit.INCH) - dt.x(), p.getY(DistanceUnit.INCH) - dt.y()));
                worst[1] = Math.max(worst[1], Math.abs(AngleUnit.normalizeRadians(p.getHeading(AngleUnit.RADIANS) - dt.heading())));
            }
        });
        double[] truth = dt.truePose();
        assertTrue("the robot really moved: " + truth[0] + ", " + truth[1] + ", " + truth[2],
                Math.hypot(truth[0], truth[1]) > 10 && Math.abs(truth[2]) > 0.2);
        // pod counts are whole ticks (0.05 mm) and the chip's registers are 32-bit floats
        assertTrue("Pinpoint position within 0.01 in of truth, worst " + worst[0], worst[0] < 0.01);
        assertTrue("Pinpoint heading within 1e-5 rad of truth, worst " + worst[1], worst[1] < 1e-5);
        assertEquals(truth[0], pp.getPosX(DistanceUnit.INCH), 0.01);
        assertTrue("the Pinpoint's velocities are read too", Math.abs(pp.getVelX(DistanceUnit.INCH)) + Math.abs(pp.getVelY(DistanceUnit.INCH)) > 0);
        // setPosition moves the chip's pose, as on the robot
        pp.setPosition(new Pose2D(DistanceUnit.INCH, 10, -20, AngleUnit.DEGREES, 90));
        pp.update();
        assertEquals(10, pp.getPosX(DistanceUnit.INCH), 1e-4);
        assertEquals(-20, pp.getPosY(DistanceUnit.INCH), 1e-4);
        assertEquals(90, pp.getHeading(AngleUnit.DEGREES), 1e-4);
    }

    @Test
    public void pinpointWithWrongOffsetsInTheCodeIsWrong() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        DriveTestRobots.addPinpoint(hw, spec);
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 7);
        HardwareMap map = hw.hardwareMap();
        GoBildaPinpointDriver pp = setUpPinpoint(map, spec);
        pp.setOffsets(0, 0, DistanceUnit.INCH); // the code forgot its pod offsets
        for (int i = 0; i < 300; i++) {
            DriveTestRobots.drive(map, 0, 0, 0.5);
            dt.step(0.01);
        }
        pp.update();
        double err = Math.hypot(pp.getPosX(DistanceUnit.INCH) - dt.x(), pp.getPosY(DistanceUnit.INCH) - dt.y());
        assertTrue("turning in place with zero offsets shows a false translation: " + err, err > 1);
    }

    @Test
    public void pinpointDriftsByTheSeededAmountWithErrorsOn() {
        AndroidShims.assume(getClass());
        DriveErrors errors = DriveErrors.seeded(1234);
        assertTrue(errors.on());
        double max = new DriveErrors.Max().pinpointDrift;
        assertTrue("the seeded drift is between half and all of the maximum: " + errors.pinpointDrift,
                Math.abs(errors.pinpointDrift) >= max / 2 && Math.abs(errors.pinpointDrift) <= max);

        SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        DriveTestRobots.addPinpoint(hw, spec);
        SimDrivetrain dt = new SimDrivetrain(spec, hw, errors, 7);
        HardwareMap map = hw.hardwareMap();
        GoBildaPinpointDriver pp = setUpPinpoint(map, spec);
        // standing still for a minute: the heading drifts by exactly the seeded rate; the firmware takes the drift for
        // a turn, so it moves the center by the arc the pod offsets would sweep (as a real Pinpoint does)
        DriveTestRobots.drive(map, 0, 0, 0);
        DriveTestRobots.run(dt, 60);
        pp.update();
        assertEquals(0, dt.heading(), 0);
        double th = errors.pinpointDrift * 60, ox = spec.forwardPodYIn, oy = -spec.strafePodXIn;
        assertEquals(th, pp.getHeading(AngleUnit.RADIANS), 1e-5);
        assertEquals(ox * Math.sin(th) + oy * (Math.cos(th) - 1), pp.getPosX(DistanceUnit.INCH), 1e-4);
        assertEquals(ox * (1 - Math.cos(th)) + oy * Math.sin(th), pp.getPosY(DistanceUnit.INCH), 1e-4);
        assertEquals(0, dt.x(), 0);

        // driving: the same seed reads the same, another seed does not, and the error is the error model's
        double[] a = drivenPinpoint(1234), b = drivenPinpoint(1234), c = drivenPinpoint(99), none = drivenPinpoint(-1);
        assertEquals(a[0], b[0], 0);
        assertEquals(a[1], b[1], 0);
        assertEquals(a[2], b[2], 0);
        assertNotEquals(a[0], c[0], 1e-6);
        assertTrue("errors on read differently from errors off: " + a[0] + " vs " + none[0], Math.abs(a[0] - none[0]) > 1e-3);
    }

    /** The Pinpoint's pose after a fixed drive with errors seeded by {@code seed} (negative: errors off). */
    private static double[] drivenPinpoint(long seed) {
        SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        DriveTestRobots.addPinpoint(hw, spec);
        SimDrivetrain dt = new SimDrivetrain(spec, hw, seed < 0 ? DriveErrors.NONE : DriveErrors.seeded(seed), 7);
        HardwareMap map = hw.hardwareMap();
        final GoBildaPinpointDriver pp = setUpPinpoint(map, spec);
        wander(dt, map, 5, new Runnable() {
            @Override
            public void run() {
            }
        });
        pp.update();
        return new double[]{pp.getPosX(DistanceUnit.INCH), pp.getPosY(DistanceUnit.INCH), pp.getHeading(AngleUnit.RADIANS)};
    }

    @Test
    public void otosPoseEqualsTruthWithErrorsOff() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        DriveTestRobots.addOtos(hw, spec);
        final SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 7);
        final HardwareMap map = hw.hardwareMap();
        final SparkFunOTOS otos = map.get(SparkFunOTOS.class, "otos");
        assertTrue("the OTOS answers with its product id", otos.isConnected());
        otos.setLinearUnit(DistanceUnit.INCH);
        otos.setAngularUnit(AngleUnit.RADIANS);
        otos.setOffset(new SparkFunOTOS.Pose2D(spec.otosOffsetXIn, spec.otosOffsetYIn, 0));
        otos.setLinearScalar(spec.otosLinearScalar);
        otos.setAngularScalar(spec.otosAngularScalar);
        assertTrue(otos.calibrateImu(255, false));
        otos.resetTracking();
        final double[] worst = new double[2];
        wander(dt, map, 8, new Runnable() {
            @Override
            public void run() {
                SparkFunOTOS.Pose2D p = otos.getPosition();
                worst[0] = Math.max(worst[0], Math.hypot(p.x - dt.x(), p.y - dt.y()));
                worst[1] = Math.max(worst[1], Math.abs(AngleUnit.normalizeRadians(p.h - dt.heading())));
            }
        });
        assertTrue("the robot really moved", Math.hypot(dt.x(), dt.y()) > 10);
        // the chip's registers are 16-bit (0.012 in and 0.0001 rad steps), and FIRST's driver truncates the offset to
        // them: a reading step plus the offset's step swept through the turns (at most twice 0.013 in)
        assertTrue("OTOS position within its register steps of truth, worst " + worst[0], worst[0] < 0.04);
        assertTrue("OTOS heading within a register step of truth, worst " + worst[1], worst[1] < 1.5e-4);

        // without the scalars the sensor's own 3% short reading shows
        otos.setLinearScalar(1.0);
        otos.setPosition(new SparkFunOTOS.Pose2D(0, 0, 0));
        double x0 = dt.x(), y0 = dt.y();
        for (int i = 0; i < 100; i++) {
            DriveTestRobots.drive(map, 0.6, 0, 0);
            dt.step(0.01);
        }
        SparkFunOTOS.Pose2D p = otos.getPosition();
        double truth = Math.hypot(dt.x() - x0, dt.y() - y0), read = Math.hypot(p.x, p.y);
        assertEquals("an unscaled OTOS reads short by its scalar", truth / spec.otosLinearScalar, read, 0.05);
    }
}
