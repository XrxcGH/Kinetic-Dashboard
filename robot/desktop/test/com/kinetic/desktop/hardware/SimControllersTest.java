package com.kinetic.desktop.hardware;

import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;
import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ServoImplEx;
import com.qualcomm.robotcore.hardware.TouchSensor;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** FIRST's own device classes over the simulated controllers: what the code commands lands in the port state. */
public class SimControllersTest {
    @org.junit.Before
    public void needsAndroidShims() {
        com.kinetic.desktop.AndroidShims.assume(getClass());
    }

    static SimHardware robot() {
        return new SimHardwareBuilder()
                .controlHub("Control Hub")
                    .motor(0, "drive", com.qualcomm.hardware.motors.GoBILDA5202Series.class)
                    .motor(1, "plain")
                    .servo(0, "claw")
                    .crServo(1, "intake")
                    .touchSensor(1, "limit")
                    .digital(2, "led")
                .build();
    }

    @Test
    public void motorPowerDirectionAndZeroPowerBehavior() {
        SimHardware robot = robot();
        DcMotor m = robot.hardwareMap().get(DcMotor.class, "plain");
        SimMotorController.MotorPort port = robot.motor("plain");
        assertEquals(DcMotor.ZeroPowerBehavior.FLOAT, port.zeroPowerBehavior());
        m.setPower(0.5);
        assertEquals(0.5, port.power(), 1e-9);
        m.setDirection(DcMotorSimple.Direction.REVERSE);
        m.setPower(0.5);
        assertEquals(-0.5, port.power(), 1e-9);
        assertEquals(0.5, m.getPower(), 1e-9);
        m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        assertEquals(DcMotor.ZeroPowerBehavior.BRAKE, port.zeroPowerBehavior());
        try {
            m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.UNKNOWN);
            fail();
        } catch (IllegalArgumentException expected) {
            // as the hub rejects it
        }
    }

    @Test
    public void motorTypeComesFromFirstsAnnotations() {
        SimHardware robot = robot();
        DcMotor m = robot.hardwareMap().get(DcMotor.class, "drive");
        assertEquals(2786.0, m.getMotorType().getTicksPerRev(), 0.01);
        assertEquals(60.0, m.getMotorType().getMaxRPM(), 0.01);
        // FIRST's annotation marks goBILDA motors CCW, so the SDK flips FORWARD at the hub, as on a robot
        m.setPower(0.5);
        assertEquals(-0.5, robot.motor("drive").power(), 1e-9);
        // a motor with no type is the SDK's "Unspecified Motor", as in a robot configuration
        DcMotor plain = robot.hardwareMap().get(DcMotor.class, "plain");
        assertEquals("Unspecified Motor", plain.getMotorType().getName());
        assertEquals(1440.0, plain.getMotorType().getTicksPerRev(), 0.01);
    }

    @Test
    public void encoderModesTargetsAndVelocity() {
        SimHardware robot = robot();
        DcMotorEx m = robot.hardwareMap().get(DcMotorEx.class, "drive");
        SimMotorController.MotorPort port = robot.motor("drive");
        m.setDirection(DcMotorSimple.Direction.REVERSE); // undoes the goBILDA CCW flip: code and hub signs now match
        port.setEncoderTicks(1234);
        assertEquals(1234, m.getCurrentPosition());
        m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        assertEquals(0, m.getCurrentPosition());
        port.setEncoderTicks(1300);
        assertEquals(66, m.getCurrentPosition());

        m.setTargetPosition(500);
        m.setMode(DcMotor.RunMode.RUN_TO_POSITION);
        assertEquals(DcMotor.RunMode.RUN_TO_POSITION, port.mode());
        assertEquals(500, port.targetPosition());
        m.setPower(1.0);
        assertTrue(m.isBusy());
        port.setEncoderTicks(1234 + 498); // within the hub's 5-tick tolerance
        assertFalse(m.isBusy());
        port.setBusy(true); // the plant's own controller can say otherwise
        assertTrue(m.isBusy());
        port.setBusy(null);

        m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        m.setVelocity(1000);
        assertTrue(port.isVelocityCommanded());
        assertEquals(1000, port.velocityCommand(), 1e-9);
        port.setVelocity(950);
        assertEquals(950, m.getVelocity(), 1e-9);
        assertEquals(950.0 / 2786.0 * 360.0, m.getVelocity(AngleUnit.DEGREES), 0.01);

        PIDFCoefficients pidf = new PIDFCoefficients(12, 1, 0.5, 13);
        m.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, pidf);
        assertEquals(13, m.getPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER).f, 1e-9);

        port.setCurrent(4.5);
        assertEquals(4500, m.getCurrent(CurrentUnit.MILLIAMPS), 1e-6);
        m.setCurrentAlert(4, CurrentUnit.AMPS);
        assertTrue(m.isOverCurrent());
        m.setMotorDisable();
        assertEquals(0.0, port.power(), 1e-9);
    }

    @Test
    public void servoPositionsPwmAndCrPower() {
        SimHardware robot = robot();
        HardwareMap map = robot.hardwareMap();
        Servo claw = map.get(Servo.class, "claw");
        SimServoController.ServoPort port = robot.servo("claw");
        assertTrue(Double.isNaN(port.position()));
        assertFalse(port.isPwmEnabled());
        claw.setPosition(0.25);
        assertEquals(0.25, port.position(), 1e-9);
        assertTrue(port.isPwmEnabled());
        PwmControl.PwmRange range = PwmControl.PwmRange.defaultRange; // 600 to 2400 us
        assertEquals(range.usPulseLower + 0.25 * (range.usPulseUpper - range.usPulseLower), port.pulseWidthUs(), 1e-6);
        claw.scaleRange(0.2, 0.6);
        claw.setPosition(0.5);
        assertEquals(0.4, port.position(), 1e-9);
        claw.setDirection(Servo.Direction.REVERSE);
        claw.setPosition(0.0);
        assertEquals(0.6, port.position(), 1e-9);

        ServoImplEx ex = (ServoImplEx) claw;
        ex.setPwmRange(new PwmControl.PwmRange(1000, 2000));
        ex.setPwmDisable();
        assertFalse(port.isPwmEnabled());

        CRServo intake = map.get(CRServo.class, "intake");
        SimServoController.ServoPort crPort = robot.servo("intake");
        assertEquals(0.0, crPort.crPower(), 1e-9);
        intake.setPower(0.6);
        assertEquals(0.6, crPort.crPower(), 1e-6);
        intake.setDirection(DcMotorSimple.Direction.REVERSE);
        intake.setPower(0.6);
        assertEquals(-0.6, crPort.crPower(), 1e-6);
    }

    @Test
    public void digitalChannelsAndTouchSensor() {
        SimHardware robot = robot();
        HardwareMap map = robot.hardwareMap();
        TouchSensor limit = map.get(TouchSensor.class, "limit");
        assertFalse(limit.isPressed());
        robot.digital("limit").setInput(false);
        assertTrue(limit.isPressed());

        DigitalChannel led = map.get(DigitalChannel.class, "led");
        led.setMode(DigitalChannel.Mode.OUTPUT);
        led.setState(true);
        assertTrue(robot.digital("led").output());
        assertTrue(led.getState());
    }

    @Test
    public void voltageSensorReadsTheHubBattery() {
        SimHardware robot = robot();
        VoltageSensor v = robot.hardwareMap().voltageSensor.get("Control Hub");
        robot.hub("Control Hub").setInputVoltage(12.7);
        assertEquals(12.7, v.getVoltage(), 1e-9);
    }

    @Test
    public void resetForOpModeFloatsMotorsAndTurnsServosOff() {
        SimHardware robot = robot();
        HardwareMap map = robot.hardwareMap();
        DcMotor m = map.get(DcMotor.class, "drive");
        m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        m.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
        m.setPower(0.7);
        map.get(Servo.class, "claw").setPosition(0.3);
        robot.resetForOpMode();
        assertEquals(0.0, robot.motor("drive").power(), 1e-9);
        assertEquals(DcMotor.ZeroPowerBehavior.FLOAT, robot.motor("drive").zeroPowerBehavior());
        assertEquals(DcMotor.RunMode.RUN_WITHOUT_ENCODER, robot.motor("drive").mode());
        assertFalse(robot.servo("claw").isPwmEnabled());
    }
    @Test
    public void hubBehaviorsFirstsControllerHas() {
        SimHardware robot = robot();
        HardwareMap map = robot.hardwareMap();
        DcMotorEx m = map.get(DcMotorEx.class, "plain");
        SimMotorController.MotorPort port = robot.motor("plain");
        SimHub hub = robot.hub("Control Hub");

        // a velocity command in RUN_WITHOUT_ENCODER switches the motor to RUN_USING_ENCODER
        assertEquals(DcMotor.RunMode.RUN_WITHOUT_ENCODER, m.getMode());
        m.setVelocity(100);
        assertEquals(DcMotor.RunMode.RUN_USING_ENCODER, m.getMode());
        assertTrue(port.isVelocityCommanded());

        // the same power again sends nothing to the hub
        m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        m.setPower(0.3);
        long calls = hub.calls();
        m.setPower(0.3);
        assertEquals("a repeated power is not sent", calls, hub.calls());
        m.setPower(0.4);
        assertTrue("a new power is", hub.calls() > calls);

        // voltage and current reads are hub transactions
        calls = hub.calls();
        map.voltageSensor.iterator().next().getVoltage();
        m.getCurrent(CurrentUnit.AMPS);
        assertEquals(calls + 2, hub.calls());

        // the code's PIDF lasts one OpMode: the next starts from the motor type's (here the firmware's defaults)
        m.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, new PIDFCoefficients(1, 2, 3, 4));
        assertEquals(1, port.pidf(DcMotor.RunMode.RUN_USING_ENCODER).p, 0);
        robot.resetForOpMode();
        assertEquals(SimMotorController.DEFAULT_VELOCITY_PIDF.p, port.pidf(DcMotor.RunMode.RUN_USING_ENCODER).p, 0);
        assertEquals(DcMotor.RunMode.RUN_WITHOUT_ENCODER, m.getMode());

        // a public offset for the plants: the counts the code reads are the hub's less the reset offset
        port.setEncoderTicks(500);
        m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        assertEquals(500, port.encoderOffset(), 0);
        assertEquals(0, m.getCurrentPosition());
    }
}
