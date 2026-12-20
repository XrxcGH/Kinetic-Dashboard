package com.kinetic.desktop.drive;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.sim.physics.DrivePlant;
import com.qualcomm.robotcore.eventloop.opmode.KineticOpModeAccess;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.robocol.TelemetryMessage;

import org.firstinspires.ftc.robotcontroller.external.samples.BasicOmniOpMode_Linear;
import org.firstinspires.ftc.robotcore.internal.opmode.OpModeServices;
import org.junit.Test;

import java.util.concurrent.Callable;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * FS5 acceptance: FIRST's own mecanum sample (BasicOmniOpMode_Linear, unchanged) drives a square on the simulated
 * drivetrain from the gamepad, and the true pose after each side is the one Kinetic's DrivePlant gives for the same wheel
 * powers: forward, strafe right, back, strafe left, ending where it started, heading unchanged.
 */
public class MecanumSquareTest {
    static final double STICK = 0.5, LEG_S = 1.0, COAST_S = 2.5;

    /** The minimal host: FIRST's OpModeManagerImpl calls on the OpMode, telemetry dropped. */
    static final class Host implements OpModeServices {
        final Gamepad gamepad1 = new Gamepad(), gamepad2 = new Gamepad();
        final OpMode op;

        Host(OpMode op, SimHardware hw) {
            this.op = op;
            KineticOpModeAccess.prepare(op, hw.hardwareMap(), new Gamepad(), new Gamepad(), this);
        }

        @Override
        public void refreshUserTelemetry(TelemetryMessage message, double sInterval) {
        }

        @Override
        public void requestOpModeStop(OpMode opModeToStopIfActive) {
        }

        void send() {
            KineticOpModeAccess.newGamepadData(op, gamepad1, gamepad2);
        }

        void until(String what, Callable<Boolean> condition) throws Exception {
            long end = System.currentTimeMillis() + 5000;
            while (true) {
                KineticOpModeAccess.eventLoopIteration(op);
                if (condition.call()) return;
                Throwable failure = KineticOpModeAccess.failure(op);
                if (failure != null) throw new AssertionError("OpMode failed while waiting for " + what, failure);
                if (System.currentTimeMillis() > end) throw new AssertionError("timed out waiting for " + what);
                Thread.sleep(2);
            }
        }
    }

    @Test
    public void firstsMecanumSampleDrivesASquare() throws Exception {
        AndroidShims.assume(getClass());
        final SimHardware hw = DriveTestRobots.mecanumHardware();
        DriveSpec spec = DriveTestRobots.mecanumSpec();
        SimDrivetrain dt = new SimDrivetrain(spec, hw, DriveErrors.NONE, 1);
        final double[] published = new double[4];
        dt.setTruthSink(new TruthSink() {
            @Override
            public void truePose(double x, double y, double h, double t) {
                published[0] = x;
                published[1] = y;
                published[2] = h;
                published[3] = t;
            }
        });
        final Host host = new Host(new BasicOmniOpMode_Linear(), hw);
        KineticOpModeAccess.init(host.op);
        host.until("INIT", () -> hw.motor(DriveTestRobots.FL).power() == 0.0);
        KineticOpModeAccess.start(host.op);

        // the same wheel powers on Kinetic's plant alone, for the expected side lengths
        DrivePlant ref = new DrivePlant(spec.truth(), spec.driveMotor(), null, 1);
        double[] forwardLeg = leg(ref, STICK, STICK, STICK, STICK);
        double[] strafeLeg = leg(ref, STICK, -STICK, -STICK, STICK); // strafe right (FL, FR, BL, BR)
        assertTrue("the forward side is a real distance: " + forwardLeg[0], forwardLeg[0] > 10);
        assertEquals(0, forwardLeg[1], 1e-9);
        assertTrue("the strafe side goes right: " + strafeLeg[1], strafeLeg[1] < -5);

        double[][] sticks = {{-STICK, 0}, {0, STICK}, {STICK, 0}, {0, -STICK}}; // left_stick_y, left_stick_x
        double[][] corners = {
                {forwardLeg[0], 0},
                {forwardLeg[0], strafeLeg[1]},
                {0, strafeLeg[1]},
                {0, 0}};
        for (int side = 0; side < 4; side++) {
            command(host, hw, (float) sticks[side][0], (float) sticks[side][1]);
            DriveTestRobots.run(dt, LEG_S);
            command(host, hw, 0f, 0f);
            DriveTestRobots.run(dt, COAST_S);
            assertEquals("x after side " + (side + 1), corners[side][0], dt.x(), 1e-6);
            assertEquals("y after side " + (side + 1), corners[side][1], dt.y(), 1e-6);
            assertEquals("heading after side " + (side + 1), 0, dt.heading(), 1e-9);
        }
        assertEquals("Field/Truth got the last pose", dt.x(), published[0], 0);
        assertEquals(dt.time(), published[3], 0);
        assertEquals(0, dt.wallContacts());
        KineticOpModeAccess.stop(host.op);
    }

    /** Sets the sticks and waits (wall time, physics held) until the sample has set the new powers. */
    private static void command(final Host host, final SimHardware hw, float leftY, float leftX) throws Exception {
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
