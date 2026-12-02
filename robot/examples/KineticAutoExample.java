package org.firstinspires.ftc.teamcode;

// Example only: copy this file into TeamCode/src/main/java/org/firstinspires/ftc/teamcode/ and change the hardware names,
// motor directions, and odometry offsets to match your robot. It is not compiled into the Kinetic library.
//
// It runs the autos you make in the Kinetic desktop app's Auto Builder: during INIT pick the auto (and the alliance)
// on the dashboard, press START, and the robot follows the paths and runs the named commands below. Files sent from the
// desktop app with "Send to robot" reload on the next INIT without rebuilding the robot app.
//
// Hardware: a mecanum drivetrain (four motors) and a goBILDA Pinpoint odometry computer. With another localizer
// (SparkFun OTOS, three-wheel odometry, Road Runner, Pedro Pathing), only the PoseSource below changes: return the robot
// pose in inches and radians in the Auto Builder project's frame, counter-clockwise positive.

import com.kinetic.auto.KineticAuto;
import com.kinetic.auto.KineticCommand;
import com.kinetic.auto.KineticCommandFactory;
import com.kinetic.auto.KineticCommands;
import com.kinetic.auto.KineticCondition;
import com.kinetic.auto.KineticDrivetrain;
import com.kinetic.auto.KineticDrivetrains;
import com.kinetic.auto.KineticMecanum;
import com.kinetic.auto.KineticNamedCommands;
import com.kinetic.ftc.KineticAutoOpMode;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.robotcore.eventloop.opmode.Autonomous;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.Servo;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.Pose2D;

@Autonomous(name = "Kinetic Auto", group = "Kinetic")
public class KineticAutoExample extends KineticAutoOpMode {
    private GoBildaPinpointDriver pinpoint;
    private DcMotor intake;
    private Servo claw;

    @Override
    protected KineticDrivetrain createDrivetrain() {
        // --- odometry: the Pinpoint reports the pose of its tracking point (set the offsets so it is the robot center,
        // or enter the same offset as "Tracking offset" in the Auto Builder's robot settings)
        pinpoint = hardwareMap.get(GoBildaPinpointDriver.class, "pinpoint");
        pinpoint.setOffsets(-84.0, -168.0, DistanceUnit.MM);   // x pod left of center, y pod behind center (yours differ)
        pinpoint.setEncoderResolution(GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_4_BAR_POD);
        pinpoint.setEncoderDirections(GoBildaPinpointDriver.EncoderDirection.FORWARD,
                GoBildaPinpointDriver.EncoderDirection.FORWARD);
        pinpoint.resetPosAndIMU();

        KineticDrivetrains.PoseSource pose = new KineticDrivetrains.PoseSource() {
            @Override
            public double[] pose() {
                pinpoint.update();
                Pose2D p = pinpoint.getPosition();
                return new double[]{p.getX(DistanceUnit.INCH), p.getY(DistanceUnit.INCH), p.getHeading(AngleUnit.RADIANS)};
            }

            @Override
            public void setPose(double x, double y, double headingRad) {
                pinpoint.setPosition(new Pose2D(DistanceUnit.INCH, x, y, AngleUnit.RADIANS, headingRad));
            }
        };

        // --- drive motors: power 1 on all four must drive the robot forward
        DcMotor fl = motor("frontLeft", DcMotorSimple.Direction.REVERSE);
        DcMotor fr = motor("frontRight", DcMotorSimple.Direction.FORWARD);
        DcMotor bl = motor("backLeft", DcMotorSimple.Direction.REVERSE);
        DcMotor br = motor("backRight", DcMotorSimple.Direction.FORWARD);

        // wheel speed, track width, wheelbase, and feedforward come from the Auto Builder project (robot and controller
        // settings); strafeMultiplier makes up for mecanum strafing slower than it drives
        KineticMecanum mecanum = KineticMecanum.fromProject(KineticAuto.project()).strafeMultiplier(1.1);
        return KineticDrivetrains.mecanum(pose, mecanum, fl, fr, bl, br);
    }

    private DcMotor motor(String name, DcMotorSimple.Direction direction) {
        DcMotor m = hardwareMap.get(DcMotor.class, name);
        m.setDirection(direction);
        m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
        m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        return m;
    }

    @Override
    protected void registerCommands() {
        intake = hardwareMap.get(DcMotor.class, "intake");
        claw = hardwareMap.get(Servo.class, "claw");

        // "score": open the claw, wait for the piece to drop, close it again
        KineticNamedCommands.register("score", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.sequential(
                        KineticCommands.instant(new Runnable() {
                            @Override
                            public void run() {
                                claw.setPosition(1.0);
                            }
                        }),
                        KineticCommands.waitSeconds(0.4),
                        KineticCommands.instant(new Runnable() {
                            @Override
                            public void run() {
                                claw.setPosition(0.0);
                            }
                        }));
            }
        });

        // "intake": run the intake until the command is interrupted (use it in a deadline group or a zoned marker)
        KineticNamedCommands.register("intake", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                return KineticCommands.startEnd(new Runnable() {
                    @Override
                    public void run() {
                        intake.setPower(1.0);
                    }
                }, new Runnable() {
                    @Override
                    public void run() {
                        intake.setPower(0.0);
                    }
                });
            }
        });

        // "waitForPiece": a condition checked every loop (here: give up after 1.5 s)
        KineticNamedCommands.register("waitForPiece", new KineticCommandFactory() {
            @Override
            public KineticCommand create() {
                final double start = KineticCommands.nowS();
                return KineticCommands.waitUntil(new KineticCondition() {
                    @Override
                    public boolean get() {
                        return KineticCommands.nowS() - start > 1.5;
                    }
                });
            }
        });
    }

    @Override
    protected void configure(KineticAuto.Options options) {
        // options.alliance = "blue";        // fix the alliance instead of using the dashboard's "Auto/Alliance" chooser
        // options.collisionMode = "refuse"; // refuse to start an auto whose paths enter a no-go area
    }

    @Override
    protected void onUpdate() {
        // per-loop subsystem work goes here (lift PID, shooter speed, ...)
    }
}
