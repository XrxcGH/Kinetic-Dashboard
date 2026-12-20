package com.kinetic.desktop.drive;

import com.kinetic.desktop.hardware.SimHardware;
import com.kinetic.desktop.hardware.SimHardwareBuilder;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.HardwareMap;

import java.util.Arrays;

/**
 * Generic test robots (no team data): an 18 in, 25 lb mecanum robot on goBILDA 312 rpm motors with 104 mm wheels,
 * named as FIRST's BasicOmniOpMode_Linear sample names its motors, plus the odometry each test needs.
 */
final class DriveTestRobots {
    static final String FL = "front_left_drive", BL = "back_left_drive", FR = "front_right_drive", BR = "back_right_drive";
    static final MotorModel.Catalog CATALOG = MotorModel.Catalog.builtInOnly();
    static final String MOTOR = "gobilda-5203-312";

    private DriveTestRobots() {
    }

    /** The mecanum drive: one Control Hub with the four drive motors and its IMU. */
    static SimHardwareBuilder.Hub mecanumHub() {
        return new SimHardwareBuilder().controlHub("Control Hub")
                .motor(0, FL).motor(1, BL).motor(2, FR).motor(3, BR)
                .imu(0, "imu");
    }

    static SimHardware mecanumHardware() {
        return mecanumHub().build();
    }

    /** The sim file's view of that robot (mecanum, no odometry chip, the hub IMU flat with USB forward). */
    static DriveSpec mecanumSpec() {
        DriveSpec s = new DriveSpec();
        s.type = DriveSpec.Type.MECANUM;
        s.frontLeft = FL;
        s.frontRight = FR;
        s.backLeft = BL;
        s.backRight = BR;
        s.wheelDiameterIn = 104 / 25.4;
        s.gearRatio = 1;
        s.trackWidthIn = 14.5;
        s.wheelbaseIn = 13;
        s.strafeEfficiency = 0.85;
        s.massLb = 25;
        s.widthIn = 18;
        s.lengthIn = 18;
        for (String n : Arrays.asList(FL, FR, BL, BR)) s.motors.put(n, CATALOG.get(MOTOR));
        s.odometry = DriveSpec.OdometryKind.DRIVE_ENCODERS;
        s.imuDevice = "imu";
        s.imuLogo = "UP";
        s.imuUsb = "FORWARD";
        return s;
    }

    /** Adds a Pinpoint named "pinpoint" on the Control Hub's I2C bus 1 with its X pod 4.25 in left and Y pod 2.5 in back. */
    static GoBildaPinpointDriver addPinpoint(SimHardware hw, DriveSpec spec) {
        spec.odometry = DriveSpec.OdometryKind.PINPOINT;
        spec.odometryDevice = "pinpoint";
        spec.forwardPodYIn = 4.25;
        spec.strafePodXIn = -2.5;
        spec.podTicksPerMm = PinpointModel.GOBILDA_4_BAR_TICKS_PER_MM;
        return SimOdometryDevices.pinpoint(hw.hardwareMap(), hw.module("Control Hub"), 1, "pinpoint", new PinpointModel());
    }

    /** Adds an OTOS named "otos" on the Control Hub's I2C bus 2, 3 in back and 1.5 in left, reading 3% short and 2% slow. */
    static SparkFunOTOS addOtos(SimHardware hw, DriveSpec spec) {
        spec.odometry = DriveSpec.OdometryKind.OTOS;
        spec.odometryDevice = "otos";
        spec.otosOffsetXIn = -3;
        spec.otosOffsetYIn = 1.5;
        spec.otosOffsetHeadingDeg = 0;
        spec.otosLinearScalar = 1.03;
        spec.otosAngularScalar = 1.02;
        return SimOdometryDevices.otos(hw.hardwareMap(), hw.module("Control Hub"), 2, "otos", new OtosModel());
    }

    /** Sets the four drive powers the way a team's code does (through FIRST's DcMotorImplEx), left side reversed. */
    static void drive(HardwareMap map, double forward, double left, double turnCcw) {
        DcMotor fl = map.get(DcMotor.class, FL), fr = map.get(DcMotor.class, FR);
        DcMotor bl = map.get(DcMotor.class, BL), br = map.get(DcMotor.class, BR);
        fl.setDirection(DcMotor.Direction.REVERSE);
        bl.setDirection(DcMotor.Direction.REVERSE);
        double a = forward, l = -left, y = -turnCcw; // FIRST's sample: lateral right, yaw clockwise
        double pfl = a + l + y, pfr = a - l - y, pbl = a - l + y, pbr = a + l - y;
        double max = Math.max(1, Math.max(Math.max(Math.abs(pfl), Math.abs(pfr)), Math.max(Math.abs(pbl), Math.abs(pbr))));
        fl.setPower(pfl / max);
        fr.setPower(pfr / max);
        bl.setPower(pbl / max);
        br.setPower(pbr / max);
    }

    /** Steps {@code seconds} of simulated time in 10 ms steps. */
    static void run(SimDrivetrain dt, double seconds) {
        int n = (int) Math.round(seconds / 0.01);
        for (int i = 0; i < n; i++) dt.step(0.01);
    }
}
