// Self-check for robot/sdkstubs, compiled (never run) by robot/examples/check-examples. It uses the SDK surface that the
// Kinetic examples and the mechanism code generator write, together with the public Kinetic API, so a stub that drifts
// from what team code calls fails here before it fails in an example. Not an example: do not copy it into TeamCode.
package probe;

import com.kinetic.Kinetic;
import com.kinetic.KineticMechanism;
import com.kinetic.KineticPidf;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.eventloop.opmode.Disabled;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.PIDFCoefficients;
import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.ServoImplEx;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.Func;
import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;

public final class StubProbe {
    private StubProbe() {
    }

    @TeleOp(name = "Stub probe TeleOp", group = "Kinetic")
    @Disabled
    public static class Iterative extends OpMode {
        private DcMotorEx lift;
        private Servo wrist;
        private CRServo roller;
        private DigitalChannel liftDown;
        private VoltageSensor battery;
        private final KineticPidf gains = Kinetic.pidf("Lift/PIDF", 0.01, 0.0, 0.0, 0.0);
        private final KineticMechanism mech = Kinetic.mechanism("Lift").units("in").tolerance(0.5);
        private double target;

        @Override
        public void init() {
            lift = hardwareMap.get(DcMotorEx.class, "lift");
            lift.setDirection(DcMotorSimple.Direction.REVERSE);
            lift.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
            lift.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
            lift.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
            if (lift.getMode().isPIDMode() || lift.getDirection().inverted() == DcMotorSimple.Direction.FORWARD) {
                lift.setVelocityPIDFCoefficients(10.0, 3.0, 0.0, 12.0);
                PIDFCoefficients c = lift.getPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER);
                lift.setPIDFCoefficients(DcMotor.RunMode.RUN_USING_ENCODER, new PIDFCoefficients(c.p, c.i, c.d, c.f));
            }

            wrist = hardwareMap.get(Servo.class, "wrist");
            wrist.setDirection(Servo.Direction.FORWARD);
            wrist.scaleRange(Servo.MIN_POSITION, Servo.MAX_POSITION);
            ServoImplEx wristEx = hardwareMap.get(ServoImplEx.class, "wrist");
            wristEx.setPwmRange(new PwmControl.PwmRange(500, 2500));
            ((PwmControl) wrist).setPwmEnable();

            roller = hardwareMap.crservo.get("roller");
            liftDown = hardwareMap.get(DigitalChannel.class, "liftDown");
            liftDown.setMode(DigitalChannel.Mode.INPUT);
            battery = hardwareMap.voltageSensor.iterator().next();
            HardwareDevice.Manufacturer maker = lift.getManufacturer();
            telemetry.addData("Lift", "%s on port %d", maker, lift.getPortNumber());
            telemetry.setDisplayFormat(Telemetry.DisplayFormat.MONOSPACE);

            Kinetic.motor("Lift", lift, true);
            Kinetic.motor("Wrist", wrist);
            Kinetic.controls("Stub probe TeleOp")
                    .driver("dpad_up", "Lift up").press()
                    .operator("right_trigger", "Roller in").hold();
        }

        @Override
        public void loop() {
            Gamepad driver = gamepad1;
            Gamepad operator = gamepad2;
            if (driver.dpadUpWasPressed()) target = 20;
            else if (driver.aWasPressed()) target = 0;
            double pos = lift.getCurrentPosition();
            double err = target - pos;
            double power = gains.p() * err + gains.f();
            if (!liftDown.getState() && power < 0) power = 0;
            lift.setPower(power * 12.0 / battery.getVoltage());
            roller.setPower(operator.right_trigger - operator.left_trigger);
            wrist.setPosition(gamepad1.left_bumper ? 0.2 : 0.8);
            if (lift.isOverCurrent() || lift.getCurrent(CurrentUnit.AMPS) > 8.0) gamepad1.rumble(200);

            mech.setpoint(target).measured(pos).output(power).velocity(lift.getVelocity())
                    .current(lift.getCurrent(CurrentUnit.AMPS)).send();
            telemetry.addData("Velocity (deg/s)", lift.getVelocity(AngleUnit.DEGREES));
            telemetry.addData("Runtime", new Func<Double>() {
                @Override
                public Double value() {
                    return getRuntime();
                }
            });
            telemetry.addLine("Lift").addData("power", "%.2f", power);
            telemetry.update();
        }
    }

    @Autonomous(name = "Stub probe Auto", group = "Kinetic", preselectTeleOp = "Stub probe TeleOp")
    @Disabled
    public static class Linear extends LinearOpMode {
        @Override
        public void runOpMode() throws InterruptedException {
            DcMotor arm = hardwareMap.dcMotor.get("arm");
            arm.setTargetPosition(100);
            arm.setMode(DcMotor.RunMode.RUN_TO_POSITION);
            waitForStart();
            while (opModeIsActive() && arm.isBusy() && !isStopRequested()) {
                arm.setPower(0.5);
                telemetry.addData("Arm", arm.getCurrentPosition());
                telemetry.update();
                idle();
            }
            sleep(100);
        }
    }
}
