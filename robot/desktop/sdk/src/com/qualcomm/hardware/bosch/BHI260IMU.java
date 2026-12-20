package com.qualcomm.hardware.bosch;

import com.kinetic.desktop.hardware.SimImu;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchDeviceWithParameters;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchSimple;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.QuaternionBasedImuHelper;
import com.qualcomm.robotcore.hardware.configuration.annotations.DeviceProperties;
import com.qualcomm.robotcore.hardware.configuration.annotations.I2cDeviceType;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity;
import org.firstinspires.ftc.robotcore.external.navigation.AxesOrder;
import org.firstinspires.ftc.robotcore.external.navigation.AxesReference;
import org.firstinspires.ftc.robotcore.external.navigation.Orientation;
import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;
import org.firstinspires.ftc.robotcore.external.navigation.YawPitchRollAngles;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code BHI260IMU}, the Control Hub's IMU (the real class reads its
 * firmware from Android resources and talks to the chip over I2C). It keeps the SDK's class and members and FIRST's
 * own {@link QuaternionBasedImuHelper}, which applies the mounting the code passes (for example a
 * {@code RevHubOrientationOnRobot}), resets yaw, and builds yaw, pitch, and roll exactly as on a robot. The chip's
 * reading comes from {@link SimImu}, which the plant (FS5) sets. It keeps FIRST's class annotations too: FIRST's
 * configuration scan reads them to map the {@code ControlHubImuBHI260AP} tag to this class.
 */
@I2cDeviceType
@DeviceProperties(name = "@string/lynx_embedded_bhi260ap_imu_name", xmlTag = "ControlHubImuBHI260AP",
        description = "@string/lynx_embedded_imu_description", builtIn = true)
public class BHI260IMU extends I2cDeviceSynchDeviceWithParameters<I2cDeviceSynchSimple, IMU.Parameters> implements IMU {
    private static final String TAG = "BHI260IMU";
    public static final boolean DIAGNOSTIC_MODE = false;
    public static final boolean DIAGNOSTIC_MODE_FIFO_PARSING = false;
    private static final int BUNDLED_FW_VERSION = 20;

    private int fwVersion = 0;
    private final QuaternionBasedImuHelper helper;

    /** True when the chip answers; on the simulator, unless the host marked the IMU absent. */
    public static boolean imuIsPresent(I2cDeviceSynchSimple deviceClient) {
        return true;
    }

    /** The robot flashes the chip's firmware here; a simulated chip needs none. */
    public static void flashFirmwareIfNecessary(I2cDeviceSynchSimple deviceClient) {
    }

    public BHI260IMU(I2cDeviceSynchSimple i2cDeviceSynchSimple, boolean deviceClientIsOwned) {
        super(i2cDeviceSynchSimple, deviceClientIsOwned, new IMU.Parameters(new RevHubOrientationOnRobot(
                RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
        helper = new QuaternionBasedImuHelper(parameters.imuOrientationOnRobot);
        if (imuIsPresent(deviceClient) && internalInitialize(parameters)) {
            helper.resetYaw(TAG, this::getRawQuaternion, 500);
        }
    }

    @Override
    protected boolean internalInitialize(IMU.Parameters parameters) {
        if (!parameters.getClass().equals(IMU.Parameters.class)) {
            RobotLog.addGlobalWarningMessage("The parameters for a different IMU type were passed to the BHI260AP IMU");
        }
        this.parameters = parameters.copy();
        helper.setImuOrientationOnRobot(this.parameters.imuOrientationOnRobot);
        if (!SimImu.of(this).isPresent()) {
            RobotLog.ee(TAG, "Could not find Control Hub IMU (BHI260AP)");
            return false;
        }
        fwVersion = BUNDLED_FW_VERSION;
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
        return helper.getRobotAngularVelocity(getRawAngularVelocity(), angleUnit);
    }

    /** The chip's orientation in its own frame, from the simulator. */
    protected Quaternion getRawQuaternion() throws QuaternionBasedImuHelper.FailedToRetrieveQuaternionException {
        SimImu sim = SimImu.of(this);
        if (!sim.isPresent()) throw new QuaternionBasedImuHelper.FailedToRetrieveQuaternionException();
        return sim.orientation();
    }

    /** The chip's angular velocity about its own axes, from the simulator. */
    protected AngularVelocity getRawAngularVelocity() {
        return SimImu.of(this).angularVelocity();
    }

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Bosch BHI260AP IMU";
    }

    @Override
    public String getConnectionInfo() {
        return deviceClient.getConnectionInfo();
    }

    public int getFirmwareVersion() {
        return fwVersion;
    }

    @Override
    public boolean initialize(IMU.Parameters parameters) {
        return super.initialize(parameters);
    }
}
