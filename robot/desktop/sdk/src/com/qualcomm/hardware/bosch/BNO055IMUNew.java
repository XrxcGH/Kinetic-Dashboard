package com.qualcomm.hardware.bosch;

import com.kinetic.desktop.hardware.SimImu;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.I2cAddr;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchDeviceWithParameters;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchSimple;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.ImuOrientationOnRobot;
import com.qualcomm.robotcore.hardware.QuaternionBasedImuHelper;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity;
import org.firstinspires.ftc.robotcore.external.navigation.AxesOrder;
import org.firstinspires.ftc.robotcore.external.navigation.AxesReference;
import org.firstinspires.ftc.robotcore.external.navigation.Orientation;
import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;
import org.firstinspires.ftc.robotcore.external.navigation.YawPitchRollAngles;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code BNO055IMUNew}, the {@code IMU} driver of the BNO055 in older
 * Control Hubs and Expansion Hubs (FIRST's {@code LynxEmbeddedBNO055IMUNew}, the {@code LynxEmbeddedIMU} tag, extends
 * it unchanged). The real class reads the chip's quaternion over I2C; this one reads it from {@link SimImu}, which the
 * plant (FS5) sets, exactly as the desktop {@code BHI260IMU} does, and keeps FIRST's own
 * {@link QuaternionBasedImuHelper} for the mounting, yaw reset, and yaw, pitch, and roll. Code that uses the older
 * {@code BNO055IMU} interface gets FIRST's {@code LynxEmbeddedIMU} instead, which the simulator does not model.
 */
public abstract class BNO055IMUNew extends I2cDeviceSynchDeviceWithParameters<I2cDeviceSynchSimple, IMU.Parameters> implements IMU {
    private static final String TAG = "BNO055IMUNew";

    /** FIRST's BNO055 parameters: the mounting, plus the chip's address and calibration (unused by the simulator). */
    public static class Parameters extends IMU.Parameters {
        public I2cAddr i2cAddr = BNO055IMU.I2CADDR_DEFAULT;
        public BNO055IMU.CalibrationData calibrationData = null;
        public String calibrationDataFile = null;

        public Parameters(ImuOrientationOnRobot imuOrientationOnRobot) {
            super(imuOrientationOnRobot);
        }

        @Override
        public Parameters copy() {
            Parameters p = new Parameters(imuOrientationOnRobot);
            p.i2cAddr = i2cAddr;
            p.calibrationData = calibrationData;
            p.calibrationDataFile = calibrationDataFile;
            return p;
        }
    }

    private final QuaternionBasedImuHelper helper;

    public BNO055IMUNew(I2cDeviceSynchSimple i2cDeviceSynchSimple, boolean deviceClientIsOwned) {
        this(i2cDeviceSynchSimple, deviceClientIsOwned, BNO055IMU.I2CADDR_DEFAULT);
    }

    public BNO055IMUNew(I2cDeviceSynchSimple i2cDeviceSynchSimple, boolean deviceClientIsOwned, I2cAddr i2cAddr) {
        super(i2cDeviceSynchSimple, deviceClientIsOwned, new Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        helper = new QuaternionBasedImuHelper(parameters.imuOrientationOnRobot);
        deviceClient.setI2cAddress(i2cAddr);
        if (SimImu.of(this).isPresent() && initialize(parameters)) {
            helper.resetYaw(TAG, this::getRawQuaternion, 500);
        }
    }

    @Override
    protected boolean internalInitialize(IMU.Parameters parameters) {
        this.parameters = parameters.copy();
        helper.setImuOrientationOnRobot(this.parameters.imuOrientationOnRobot);
        if (!SimImu.of(this).isPresent()) {
            RobotLog.ee(TAG, "Could not find the BNO055 IMU");
            return false;
        }
        return true;
    }

    @Override
    public void resetYaw() {
        helper.resetYaw(TAG, this::getRawQuaternion, 500);
    }

    @Override
    public YawPitchRollAngles getRobotYawPitchRollAngles() {
        return helper.getRobotYawPitchRollAngles(TAG, this::getRawQuaternion);
    }

    @Override
    public Orientation getRobotOrientation(AxesReference reference, AxesOrder order, AngleUnit angleUnit) {
        return helper.getRobotOrientation(TAG, this::getRawQuaternion, reference, order, angleUnit);
    }

    @Override
    public Quaternion getRobotOrientationAsQuaternion() {
        return helper.getRobotOrientationAsQuaternion(TAG, this::getRawQuaternion, true);
    }

    @Override
    public AngularVelocity getRobotAngularVelocity(AngleUnit angleUnit) {
        return helper.getRobotAngularVelocity(SimImu.of(this).angularVelocity(), angleUnit);
    }

    /** The chip's orientation in its own frame, from the simulator. */
    private Quaternion getRawQuaternion() throws QuaternionBasedImuHelper.FailedToRetrieveQuaternionException {
        SimImu sim = SimImu.of(this);
        if (!sim.isPresent()) throw new QuaternionBasedImuHelper.FailedToRetrieveQuaternionException();
        return sim.orientation();
    }

    @Override
    public abstract String getDeviceName();

    @Override
    public abstract Manufacturer getManufacturer();

    @Override
    public boolean initialize(IMU.Parameters parameters) {
        return super.initialize(parameters);
    }
}
