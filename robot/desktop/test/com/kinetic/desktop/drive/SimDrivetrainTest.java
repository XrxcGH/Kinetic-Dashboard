package com.kinetic.desktop.drive;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.kinetic.sim.physics.DrivePlant;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.hardware.motors.GoBILDA5202Series;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** The drivetrain binding: sim file, motor directions, encoders, IMU mounting, dead wheels, tank, walls, and truth. */
public class SimDrivetrainTest {
    private static String fixture(String name) throws Exception {
        String dir = System.getProperty("kinetic.desktop.fixtures");
        assertNotNull("set kinetic.desktop.fixtures to robot/desktop/fixtures", dir);
        return new String(Files.readAllBytes(new File(dir, "config/" + name).toPath()), StandardCharsets.UTF_8);
    }

    @Test
    public void readsTheDriveFromASimFile() throws Exception {
        String file = fixture("control-hub-expansion-hub.kinetic-sim.json");
        DriveSpec s = DriveSpec.fromSimFile(file, DriveTestRobots.CATALOG);
        assertEquals(DriveSpec.Type.MECANUM, s.type);
        assertEquals(Arrays.asList("left_front_drive", "right_front_drive", "left_back_drive", "right_back_drive"), s.driveMotorNames());
        assertEquals(DriveSpec.OdometryKind.OTOS, s.odometry);
        assertEquals("otos", s.odometryDevice);
        assertEquals(-3, s.otosOffsetXIn, 0);
        assertEquals(1.5, s.otosOffsetYIn, 0);
        assertEquals("imu", s.imuDevice);
        assertNull("a null inertia is estimated", s.moiLbIn2);
        assertEquals("gobilda-5203-312", s.driveMotor().id);

        // the true values follow from the motor and the body
        DrivePlant.Truth t = s.truth();
        double topSpeed = 12.0 / t.kV; // in/s at 12 V with no load
        double expected = s.driveMotor().freeRpm / 60 * Math.PI * s.wheelDiameterIn / s.gearRatio;
        assertEquals("kV gives the motor's free speed at the wheel", expected, topSpeed, expected * 0.05);
        assertTrue("kA and kS are physical: " + t.kA + ", " + t.kS, t.kA > 0.001 && t.kA < 0.05 && t.kS > 0.1 && t.kS < 3);
        assertEquals(t.kV / 0.85, t.kVLateral, 1e-12);
        assertEquals(s.driveMotor().encoderCountsPerRev, t.wheelCountsPerRev, 1e-9);

        // what the reader names when the file cannot drive
        try {
            DriveSpec.fromSimFile(file.replace("\"type\": \"mecanum\"", "\"type\": \"swerve\""), DriveTestRobots.CATALOG);
            fail("swerve is not in schema version 1");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("drivetrain.type"));
        }
        try {
            DriveSpec.fromSimFile(file.replace("\"left_back_drive\": {", "\"unused\": {"), DriveTestRobots.CATALOG);
            fail("a drive motor without a motor model");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("motors.left_back_drive"));
        }
        try {
            DriveSpec.fromSimFile(file.replace("\"usb\": \"FORWARD\"", "\"usb\": \"UP\""), DriveTestRobots.CATALOG);
            fail("a hub with its logo and USB ports facing the same way");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("imu.logo"));
        }
    }

    @Test
    public void namesADriveMotorTheConfigurationLacks() {
        AndroidShims.assume(getClass());
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        spec.backRight = "rear_right";
        spec.motors.put("rear_right", spec.driveMotor());
        try {
            new SimDrivetrain(spec, DriveTestRobots.mecanumHardware(), DriveErrors.NONE, 1);
            fail("the configuration has no rear_right");
        } catch (IllegalArgumentException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("\"rear_right\""));
        }
    }

    @Test
    public void motorDirectionsFollowTheCodeOrTheConvention() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw, DriveErrors.NONE, 1);
        HardwareMap map = hw.hardwareMap();
        DriveTestRobots.drive(map, 0.5, 0, 0); // left side reversed in the code
        DriveTestRobots.run(dt, 0.5);
        assertTrue("forward drives forward: " + dt.x(), dt.x() > 5);
        assertEquals(0, dt.y(), 1e-9);
        // every drive encoder counts up in the code's direction, as on a correctly set up robot
        for (String n : dt.driveMotors()) {
            DcMotorEx m = map.get(DcMotorEx.class, n);
            assertTrue(n + " counts forward: " + m.getCurrentPosition(), m.getCurrentPosition() > 100);
            assertTrue(n + " has a forward velocity: " + m.getVelocity(), m.getVelocity() > 100);
            assertTrue(n + " draws current", m.getCurrent(CurrentUnit.AMPS) > 0);
        }
        // the conventional mounting: code that forgets to reverse the left side spins the robot
        SimHardware hw2 = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt2 = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw2, DriveErrors.NONE, 1);
        dt2.setMounting(SimDrivetrain.Mounting.LEFT_SIDE_REVERSED);
        for (String n : dt2.driveMotors()) hw2.hardwareMap().get(DcMotor.class, n).setPower(0.5);
        DriveTestRobots.run(dt2, 0.5);
        assertTrue("all forward with the left side mirrored turns counterclockwise: " + dt2.heading(), dt2.heading() > 0.3);
        assertEquals(0, dt2.x(), 0.5);
    }

    @Test
    public void hubImuReadsTheTrueHeadingThroughItsMounting() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        spec.imuLogo = "LEFT";
        spec.imuUsb = "UP"; // the hub stands on its edge
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        HardwareMap map = hw.hardwareMap();
        IMU imu = map.get(IMU.class, "imu");
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.LEFT,
                RevHubOrientationOnRobot.UsbFacingDirection.UP)));
        DriveTestRobots.drive(map, 0, 0, 0.4);
        DriveTestRobots.run(dt, 1.0);
        double truth = dt.heading();
        assertTrue("the robot turned counterclockwise: " + truth, truth > 0.5);
        assertEquals("yaw matches with the code's mounting right", truth,
                imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS), 1e-4);
        assertEquals(dt.plant().velocity(DrivePlant.W),
                imu.getRobotAngularVelocity(AngleUnit.RADIANS).zRotationRate, 1e-3);
        assertEquals(0, imu.getRobotYawPitchRollAngles().getPitch(AngleUnit.RADIANS), 1e-4);

        // code that says the hub lies flat sees the turn on another axis, as on a real robot
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,
                RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity v = imu.getRobotAngularVelocity(AngleUnit.RADIANS);
        double w = dt.plant().velocity(DrivePlant.W);
        assertTrue("the robot is still turning: " + w, Math.abs(w) > 0.5);
        assertEquals("a wrong mounting in the code reads no yaw rate", 0, v.zRotationRate, 1e-3);
        assertEquals("the turn shows on a tilt axis", Math.abs(w), Math.abs(v.xRotationRate) + Math.abs(v.yRotationRate), 1e-3);
    }

    @Test
    public void hubImuDriftsByTheSeededAmount() {
        AndroidShims.assume(getClass());
        DriveErrors errors = DriveErrors.seeded(55);
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw, errors, 1);
        IMU imu = hw.hardwareMap().get(IMU.class, "imu");
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,
                RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        DriveTestRobots.run(dt, 30);
        assertEquals(0, dt.heading(), 0);
        assertEquals(errors.hubImuDrift * 30, imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS), 1e-5);
    }

    @Test
    public void deadWheelsCountTheTrueMotion() {
        AndroidShims.assume(getClass());
        // pods on the encoder ports of an Expansion Hub's otherwise unused motors
        SimHardware hw = new SimHardwareBuilder().controlHub("Control Hub")
                .motor(0, DriveTestRobots.FL).motor(1, DriveTestRobots.BL).motor(2, DriveTestRobots.FR).motor(3, DriveTestRobots.BR)
                .imu(0, "imu")
                .expansionHub("Expansion Hub", 2).motor(0, "par0").motor(1, "par1").motor(2, "perp")
                .build();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        spec.odometry = DriveSpec.OdometryKind.DEAD_WHEELS_3;
        spec.pods.add(pod("par0", true, 0, 6, false));
        spec.pods.add(pod("par1", true, 0, -6, true));
        spec.pods.add(pod("perp", false, -4, 0, false));
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        HardwareMap map = hw.hardwareMap();
        DriveTestRobots.drive(map, 0.4, 0.3, 0.2);
        DriveTestRobots.run(dt, 1.0);
        DriveTestRobots.drive(map, 0, 0, 0);
        DriveTestRobots.run(dt, 1.0);
        double ticksPerIn = 2000 / (Math.PI * 1.26);
        int par0 = map.get(DcMotor.class, "par0").getCurrentPosition();
        int par1 = map.get(DcMotor.class, "par1").getCurrentPosition();
        int perp = map.get(DcMotor.class, "perp").getCurrentPosition();
        // par0 (6 in left) reads X - 6 h; par1 (6 in right, reversed) reads -(X + 6 h): their sum is the turn
        assertTrue("the robot turned: " + dt.heading(), dt.heading() > 0.2);
        assertEquals("the pods measure the turn", dt.heading(), (-par1 - par0) / ticksPerIn / 12.0, 0.002);
        assertTrue("the strafe pod moved: " + perp, Math.abs(perp) > 100);
        // the drive motors keep their own encoders
        assertTrue(map.get(DcMotor.class, DriveTestRobots.FR).getCurrentPosition() > 100);
    }

    private static DriveSpec.Pod pod(String encoder, boolean forward, double x, double y, boolean reversed) {
        DriveSpec.Pod p = new DriveSpec.Pod();
        p.encoder = encoder;
        p.forward = forward;
        p.xIn = x;
        p.yIn = y;
        p.wheelDiameterIn = 1.26;
        p.ticksPerRev = 2000;
        p.reversed = reversed;
        return p;
    }

    @Test
    public void tankDrivesAndTurns() {
        AndroidShims.assume(getClass());
        SimHardware hw = new SimHardwareBuilder().controlHub("Control Hub")
                .motor(0, "left").motor(1, "right").imu(0, "imu").build();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        spec.type = DriveSpec.Type.TANK;
        spec.left = Arrays.asList("left");
        spec.right = Arrays.asList("right");
        spec.motors.clear();
        spec.motors.put("left", DriveTestRobots.CATALOG.get(DriveTestRobots.MOTOR));
        spec.motors.put("right", DriveTestRobots.CATALOG.get(DriveTestRobots.MOTOR));
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        HardwareMap map = hw.hardwareMap();
        DcMotor l = map.get(DcMotor.class, "left"), r = map.get(DcMotor.class, "right");
        l.setDirection(DcMotor.Direction.REVERSE);
        l.setPower(0.5);
        r.setPower(0.5);
        DriveTestRobots.run(dt, 0.5);
        assertTrue("tank drives forward: " + dt.x(), dt.x() > 5);
        assertEquals(0, dt.y(), 1e-9);
        assertEquals(0, dt.heading(), 1e-9);
        assertTrue("the left encoder counts forward in the code's direction", l.getCurrentPosition() > 100);
        l.setPower(-0.5);
        DriveTestRobots.run(dt, 1.0);
        assertTrue("left back, right forward turns counterclockwise: " + dt.heading(), dt.heading() > 0.3);
    }

    @Test
    public void wallsStopARunawayRobotAndTruthIsPublished() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw, DriveErrors.NONE, 1);
        final int[] published = new int[1];
        dt.setTruthSink(new TruthSink() {
            @Override
            public void truePose(double x, double y, double h, double t) {
                published[0]++;
            }
        });
        dt.place(40, -30, Math.PI / 2);
        assertEquals(40, dt.x(), 0);
        assertEquals(-30, dt.y(), 0);
        DriveTestRobots.drive(hw.hardwareMap(), 1, 0, 0); // full speed toward the far wall
        DriveTestRobots.run(dt, 5);
        assertEquals("stops at the wall: 72 in less half the robot", 72 - 9, dt.y(), 1e-6);
        assertEquals(40, dt.x(), 1e-6);
        assertEquals(1, dt.wallContacts());
        assertEquals(500, published[0]);
        assertEquals("Field/Truth", TruthSink.TOPIC);
        // a start outside the field is moved inside
        dt.place(100, 0, 0);
        assertEquals(63, dt.x(), 1e-9);
    }
    @Test
    public void aRobotFlushAgainstAWallTurnsInPlaceAndSlidesAlongIt() {
        AndroidShims.assume(getClass());
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw, DriveErrors.NONE, 1);
        dt.place(0, 72 - 9, Math.PI / 2); // its front flush against the far wall
        DriveTestRobots.drive(hw.hardwareMap(), 0, 0, 0.5);
        DriveTestRobots.run(dt, 1);
        assertTrue("it turns against the wall: " + dt.heading(), dt.heading() > Math.PI / 2 + 0.5);
        assertTrue("and stays in the field: " + dt.y(), dt.y() <= 72 - 9 + 1e-9);

        dt.place(0, 72 - 9, 0); // its left side flush against the far wall
        DriveTestRobots.drive(hw.hardwareMap(), 0.6, 0.4, 0); // forward, and left into the wall
        DriveTestRobots.run(dt, 1);
        assertTrue("it slides along the wall: " + dt.x(), dt.x() > 10);
        assertEquals(72 - 9, dt.y(), 1e-6);
    }

    @Test
    public void aCounterclockwiseMotorTypeDrivesTheWayTheCodeAsks() {
        AndroidShims.assume(getClass());
        // goBILDA's type turns counterclockwise for FORWARD, as FIRST's DcMotorImpl applies it to the port's power
        SimHardware hw = new SimHardwareBuilder().controlHub("Control Hub")
                .motor(0, DriveTestRobots.FL, GoBILDA5202Series.class).motor(1, DriveTestRobots.BL, GoBILDA5202Series.class)
                .motor(2, DriveTestRobots.FR, GoBILDA5202Series.class).motor(3, DriveTestRobots.BR, GoBILDA5202Series.class)
                .imu(0, "imu").build();
        SimDrivetrain dt = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw, DriveErrors.NONE, 1);
        DriveTestRobots.drive(hw.hardwareMap(), 0.5, 0, 0);
        DriveTestRobots.run(dt, 0.5);
        assertTrue("forward in the code is forward on the field: " + dt.x(), dt.x() > 5);
        assertEquals(0, dt.heading(), 0.01);
    }

    @Test
    public void warnsWhenTheSimFilesImuIsNotInTheConfiguration() {
        AndroidShims.assume(getClass());
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        SimDrivetrain named = new SimDrivetrain(spec, DriveTestRobots.mecanumHardware(), DriveErrors.NONE, 1);
        assertEquals("the configuration has the IMU", 0, named.warnings().size());

        spec.imuDevice = "imu2";
        spec.imuLogo = "LEFT";
        spec.imuUsb = "UP";
        SimDrivetrain missing = new SimDrivetrain(spec, DriveTestRobots.mecanumHardware(), DriveErrors.NONE, 1);
        assertEquals(missing.warnings().toString(), 1, missing.warnings().size());
        String w = missing.warnings().get(0);
        assertTrue(w, w.contains("\"imu2\"") && w.contains("has no device by that name") && w.contains("logo UP, USB FORWARD"));
        // a name the configuration gives another kind of device says what it is
        DriveSpec motorNamed = DriveTestRobots.mecanumSpec();
        motorNamed.imuDevice = motorNamed.frontLeft;
        String m = new SimDrivetrain(motorNamed, DriveTestRobots.mecanumHardware(), DriveErrors.NONE, 1).warnings().get(0);
        assertTrue(m, m.contains("that name is a") && m.endsWith("not an IMU; the sim file's mounting (logo UP, USB FORWARD) is not used,"
                + " and every hub IMU is simulated as mounted logo UP, USB FORWARD."));

        // the hub IMU the configuration has reads the turn as mounted flat, not on its edge as the sim file says
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        IMU imu = hw.hardwareMap().get(IMU.class, "imu");
        imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,
                RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        DriveTestRobots.drive(hw.hardwareMap(), 0, 0, 0.4);
        DriveTestRobots.run(dt, 1.0);
        assertEquals(dt.heading(), imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS), 1e-4);

        // the odometry chip the simulator adds is in the warnings too
        DriveSpec pin = DriveTestRobots.mecanumSpec();
        pin.odometry = DriveSpec.OdometryKind.PINPOINT;
        pin.odometryDevice = "pinpoint";
        SimDrivetrain added = new SimDrivetrain(pin, DriveTestRobots.mecanumHardware(), DriveErrors.NONE, 1);
        assertEquals(added.warnings().toString(), 1, added.warnings().size());
        assertTrue(added.warnings().get(0), added.warnings().get(0).contains("Pinpoint named \"pinpoint\""));
    }

    @Test
    public void mixedDriveMotorsEachUseTheirOwnModel() {
        AndroidShims.assume(getClass());
        MotorModel slow = DriveTestRobots.CATALOG.get(DriveTestRobots.MOTOR);
        // a generic faster motor with a different winding and encoder (typed values, as a sim file's custom motor)
        MotorModel fast = new MotorModel("custom-fast", "", "typed values", 435, 1.85, 9.2, 0.3, 12.0, 384.5,
                "kinetic-sim.json", MotorModel.ESTIMATE, 1, 1);
        DriveSpec same = DriveTestRobots.mecanumSpec();
        DriveSpec mixed = DriveTestRobots.mecanumSpec();
        mixed.motors.put(DriveTestRobots.FR, fast);
        mixed.motors.put(DriveTestRobots.BR, fast);
        assertEquals(fast, mixed.driveMotor(DriveTestRobots.FR));
        assertEquals("the first motor's model, for code that asks for one", slow, mixed.driveMotor());

        // the chassis pools the four motors: its gains lie between the all-slow and the all-fast robot's
        DriveSpec allFast = DriveTestRobots.mecanumSpec();
        for (String n : allFast.driveMotorNames()) allFast.motors.put(n, fast);
        DrivePlant.Truth ts = same.truth(), tm = mixed.truth(), tf = allFast.truth();
        assertTrue(ts.kV + " > " + tm.kV + " > " + tf.kV, ts.kV > tm.kV && tm.kV > tf.kV);
        assertTrue(ts.kA + ", " + tm.kA + ", " + tf.kA, Math.min(ts.kA, tf.kA) < tm.kA && tm.kA < Math.max(ts.kA, tf.kA));
        // one model for all four is the single-motor formula, as before
        double rIn = same.wheelDiameterIn / 2;
        assertEquals(same.gearRatio / (slow.kvRadPerSecPerVolt * rIn), ts.kV, 1e-12);

        // each port's current and encoder follow its own motor
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(mixed, hw, DriveErrors.NONE, 1);
        // the plant's battery load uses each port's own motor too
        for (String n : dt.driveMotors()) assertEquals(n, mixed.driveMotor(n), dt.plant().motor(dt.driveMotors().indexOf(n)));
        DriveTestRobots.drive(hw.hardwareMap(), 0.5, 0, 0);
        DriveTestRobots.run(dt, 1.0);
        double volts = dt.plant().batteryVoltsExact(), shaft = dt.plant().velocity(DrivePlant.X) / rIn * mixed.gearRatio;
        for (String n : dt.driveMotors()) {
            MotorModel own = mixed.driveMotor(n);
            int port = dt.driveMotors().indexOf(n);
            double expected = Math.abs(own.currentPerMotorA(dt.plant().power(port) * volts, shaft));
            assertEquals(n + "'s current", expected, hw.motor(n).current(), 1e-9);
        }
        assertTrue("the two models draw differently", Math.abs(hw.motor(DriveTestRobots.FR).current()
                - hw.motor(DriveTestRobots.FL).current()) > 0.05);
        HardwareMap map = hw.hardwareMap();
        double fl = map.get(DcMotor.class, DriveTestRobots.FL).getCurrentPosition();
        double fr = map.get(DcMotor.class, DriveTestRobots.FR).getCurrentPosition();
        assertEquals("the same wheel travel in each motor's own counts", fast.encoderCountsPerRev / slow.encoderCountsPerRev,
                fr / fl, 0.01);
    }
}
