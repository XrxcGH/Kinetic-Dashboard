package com.kinetic.desktop.drive;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.sim.physics.DrivePlant;
import com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.HardwareMap;

import org.firstinspires.ftc.robotcontroller.external.samples.BasicOmniOpMode_Linear;
import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * X-drive (Phase 1, Wave 2 answer): four omni wheels at 45 degrees, one at each corner. FIRST's own omni sample
 * (BasicOmniOpMode_Linear, unchanged; "either a Mecanum-Drive or an X-Drive train") drives a square from the gamepad;
 * the robot strafes as fast as it drives forward, turns in place, and each wheel's encoder counts the distance that
 * wheel really rolls: 1/sqrt(2) of the chassis's forward or sideways travel, and the turn times
 * (track + wheelbase) / 2 / sqrt(2).
 */
public class XDriveTest {
    static final double STICK = 0.5, LEG_S = 1.0, COAST_S = 2.5;
    static final double ROOT2 = Math.sqrt(2);

    /** The test robot (DriveTestRobots) as an X-drive. Its strafe efficiency is a mecanum value, which an X-drive ignores. */
    static DriveSpec xdriveSpec() {
        DriveSpec s = DriveTestRobots.mecanumSpec();
        s.type = DriveSpec.Type.XDRIVE;
        return s;
    }

    /** The inches a drive wheel's surface rolled, from its encoder in the code's direction (one count is about 0.024 in). */
    static double rolledIn(HardwareMap map, String motor, DriveSpec s) {
        double counts = s.driveMotor(motor).encoderCountsPerRev * s.gearRatio;
        return map.get(DcMotor.class, motor).getCurrentPosition() / counts * Math.PI * s.wheelDiameterIn;
    }

    static double inPerCount(DriveSpec s) {
        return Math.PI * s.wheelDiameterIn / (s.driveMotor().encoderCountsPerRev * s.gearRatio);
    }

    @Test
    public void readsAnXDriveFromASimFile() throws Exception {
        String dir = System.getProperty("kinetic.desktop.fixtures");
        assertNotNull("set kinetic.desktop.fixtures to robot/desktop/fixtures", dir);
        String file = new String(Files.readAllBytes(new File(dir, "config/control-hub-expansion-hub.kinetic-sim.json").toPath()),
                StandardCharsets.UTF_8);
        String xdrive = file.replace("\"type\": \"mecanum\"", "\"type\": \"xdrive\"");
        assertTrue("the fixture names its drive type", !xdrive.equals(file));
        DriveSpec x = DriveSpec.fromSimFile(xdrive, DriveTestRobots.CATALOG);
        DriveSpec m = DriveSpec.fromSimFile(file, DriveTestRobots.CATALOG);
        assertEquals(DriveSpec.Type.XDRIVE, x.type);
        assertEquals("the four corner motors, as mecanum names them", m.driveMotorNames(), x.driveMotorNames());

        // the true values: each wheel rolls 1/sqrt(2) of the travel, so the chassis is sqrt(2) faster and pushes
        // sqrt(2) less hard than the same motors on mecanum wheels, and strafes exactly as it drives
        DrivePlant.Truth tx = x.truth(), tm = m.truth();
        assertEquals(tm.kV / ROOT2, tx.kV, 1e-12);
        assertEquals(tm.kA * ROOT2, tx.kA, 1e-12);
        assertEquals(1, tx.lateralMultiplier, 0);
        assertEquals(tx.kV, tx.kVLateral, 0);
        assertEquals(tx.kA, tx.kALateral, 0);
        assertEquals(tx.kS, tx.kSLateral, 0);
        assertEquals(tx.coastA, tx.coastALateral, 0);
        assertEquals(tx.coastB, tx.coastBLateral, 0);
        assertEquals("the wheel counts per turn do not change", tm.wheelCountsPerRev, tx.wheelCountsPerRev, 0);
        assertTrue(x.toString(), x.toString().startsWith("X-drive"));
    }

    @Test
    public void firstsOmniSampleDrivesASquareOnAnXDrive() throws Exception {
        AndroidShims.assume(getClass());
        final SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = xdriveSpec();
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        final MecanumSquareTest.Host host = new MecanumSquareTest.Host(new BasicOmniOpMode_Linear(), hw);
        KineticOpModeAccess.init(host.op);
        host.until("INIT", () -> hw.motor(DriveTestRobots.FL).power() == 0.0);
        KineticOpModeAccess.start(host.op);

        // the same wheel powers on Kinetic's plant alone, for the expected side lengths
        DrivePlant ref = new DrivePlant(spec.truth(), spec.driveMotor(), null, 1);
        double[] forwardLeg = leg(ref, STICK, STICK, STICK, STICK);
        double[] strafeLeg = leg(ref, STICK, -STICK, -STICK, STICK); // strafe right (FL, FR, BL, BR)
        assertTrue("the forward side is a real distance: " + forwardLeg[0], forwardLeg[0] > 10);
        assertEquals(0, forwardLeg[1], 1e-9);
        assertEquals("an X-drive strafes as far as it drives forward", -forwardLeg[0], strafeLeg[1], 1e-9);
        assertEquals(0, strafeLeg[0], 1e-9);

        double[][] sticks = {{-STICK, 0}, {0, STICK}, {STICK, 0}, {0, -STICK}}; // left_stick_y, left_stick_x
        double[][] corners = {
                {forwardLeg[0], 0},
                {forwardLeg[0], strafeLeg[1]},
                {0, strafeLeg[1]},
                {0, 0}};
        HardwareMap map = hw.hardwareMap();
        double count = inPerCount(spec);
        for (int side = 0; side < 4; side++) {
            command(host, hw, (float) sticks[side][0], (float) sticks[side][1]);
            DriveTestRobots.run(dt, LEG_S);
            command(host, hw, 0f, 0f);
            DriveTestRobots.run(dt, COAST_S);
            assertEquals("x after side " + (side + 1), corners[side][0], dt.x(), 1e-6);
            assertEquals("y after side " + (side + 1), corners[side][1], dt.y(), 1e-6);
            assertEquals("heading after side " + (side + 1), 0, dt.heading(), 1e-9);
            if (side == 1) {
                // forward f then right d: the front left and back right wheels rolled (f + d) / sqrt(2), the others
                // (f - d) / sqrt(2), which is zero here since d = f
                double f = forwardLeg[0], d = -strafeLeg[1];
                assertEquals((f + d) / ROOT2, rolledIn(map, DriveTestRobots.FL, spec), count);
                assertEquals((f + d) / ROOT2, rolledIn(map, DriveTestRobots.BR, spec), count);
                assertEquals((f - d) / ROOT2, rolledIn(map, DriveTestRobots.FR, spec), count);
                assertEquals((f - d) / ROOT2, rolledIn(map, DriveTestRobots.BL, spec), count);
            }
        }
        // back where it started, so every wheel rolled back to zero
        for (String n : dt.driveMotors()) assertEquals(n, 0, rolledIn(map, n, spec), count);
        assertEquals(0, dt.wallContacts());
        KineticOpModeAccess.stop(host.op);
    }

    @Test
    public void anXDriveStrafesAndTurnsInPlace() {
        AndroidShims.assume(getClass());
        DriveSpec spec = xdriveSpec();
        double count = inPerCount(spec);

        // strafe left: no forward motion, no turn; each wheel rolls 1/sqrt(2) of the travel
        SimHardware hw = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        HardwareMap map = hw.hardwareMap();
        DriveTestRobots.drive(map, 0, 0.5, 0);
        DriveTestRobots.run(dt, 0.5);
        DriveTestRobots.drive(map, 0, 0, 0);
        DriveTestRobots.run(dt, COAST_S);
        double left = dt.y();
        assertTrue("it strafes left: " + left, left > 5);
        assertEquals(0, dt.x(), 1e-9);
        assertEquals(0, dt.heading(), 1e-9);
        assertEquals(-left / ROOT2, rolledIn(map, DriveTestRobots.FL, spec), count);
        assertEquals(left / ROOT2, rolledIn(map, DriveTestRobots.FR, spec), count);
        assertEquals(left / ROOT2, rolledIn(map, DriveTestRobots.BL, spec), count);
        assertEquals(-left / ROOT2, rolledIn(map, DriveTestRobots.BR, spec), count);

        // turn counterclockwise in place: the left wheels roll back, the right ones forward, each the turn times its
        // lever arm, (track + wheelbase) / 2 / sqrt(2)
        SimHardware hw2 = DriveTestRobots.mecanumHardware();
        SimDrivetrain dt2 = new SimDrivetrain(spec, hw2, DriveErrors.NONE, 1);
        HardwareMap map2 = hw2.hardwareMap();
        DriveTestRobots.drive(map2, 0, 0, 0.5);
        DriveTestRobots.run(dt2, 0.5);
        DriveTestRobots.drive(map2, 0, 0, 0);
        DriveTestRobots.run(dt2, COAST_S);
        double turn = dt2.heading();
        assertTrue("it turns counterclockwise: " + turn, turn > 0.3);
        assertEquals(0, dt2.x(), 1e-9);
        assertEquals(0, dt2.y(), 1e-9);
        double arm = (spec.trackWidthIn + spec.wheelbaseIn) / 2 / ROOT2;
        assertEquals(-turn * arm, rolledIn(map2, DriveTestRobots.FL, spec), count);
        assertEquals(-turn * arm, rolledIn(map2, DriveTestRobots.BL, spec), count);
        assertEquals(turn * arm, rolledIn(map2, DriveTestRobots.FR, spec), count);
        assertEquals(turn * arm, rolledIn(map2, DriveTestRobots.BR, spec), count);

        // the same motors and wheels as mecanum: the X-drive is faster forward, and a mecanum's lossy rollers make it
        // strafe slower still
        SimHardware hw3 = DriveTestRobots.mecanumHardware();
        SimDrivetrain mec = new SimDrivetrain(DriveTestRobots.mecanumSpec(), hw3, DriveErrors.NONE, 1);
        DriveTestRobots.drive(hw3.hardwareMap(), 0, 0.5, 0);
        DriveTestRobots.run(mec, 0.5);
        DriveTestRobots.drive(hw3.hardwareMap(), 0, 0, 0);
        DriveTestRobots.run(mec, COAST_S);
        assertTrue("X-drive " + left + " in, mecanum " + mec.y() + " in", left > mec.y() * 1.2);
    }

    /** Sets the sticks and waits (wall time, physics held) until the sample has set the new powers. */
    private static void command(final MecanumSquareTest.Host host, final SimHardware hw, float leftY, float leftX)
            throws Exception {
        host.gamepad1.left_stick_y = leftY;
        host.gamepad1.left_stick_x = leftX;
        host.send();
        final double axial = -leftY, lateral = leftX;
        final double fl = axial + lateral, fr = axial - lateral;
        host.until("powers " + fl + ", " + fr, () ->
                Math.abs(hw.motor(DriveTestRobots.FL).power() + fl) < 1e-9 // the sample reverses the left side
                        && Math.abs(hw.motor(DriveTestRobots.FR).power() - fr) < 1e-9);
    }

    /** One side on the bare plant: the wheel powers for LEG_S, then coasting; returns the move {dx, dy}. */
    private static double[] leg(DrivePlant p, double fl, double fr, double bl, double br) {
        double x0 = p.x(), y0 = p.y();
        double[] w = {fl, fr, bl, br};
        for (int i = 0; i < 4; i++) p.setPower(i, w[i]);
        for (int i = 0; i < Math.round(LEG_S / 0.001); i++) p.advance(0.001);
        for (int i = 0; i < 4; i++) p.setPower(i, 0);
        for (int i = 0; i < Math.round(COAST_S / 0.001); i++) p.advance(0.001);
        return new double[]{p.x() - x0, p.y() - y0};
    }
}
