package com.kinetic.desktop.hardware;

import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.ImuOrientationOnRobot;

import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity;
import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;

import java.util.Collections;
import java.util.Map;
import java.util.WeakHashMap;

/**
 * What a simulated IMU chip senses, in the chip's own frame (as the real BHI260AP reports it, before the SDK applies
 * the mounting the code passes in {@code IMU.Parameters}): its orientation in the world as a quaternion, and its
 * angular velocity about its own axes. The plant (FS5) sets both from the robot's pose and the hub's real mounting; the
 * desktop SDK's {@code BHI260IMU} turns them into robot yaw, pitch, and roll with FIRST's own helper.
 */
public final class SimImu {
    private static final Map<IMU, SimImu> IMUS = Collections.synchronizedMap(new WeakHashMap<IMU, SimImu>());

    /** The state of an IMU device, created on first use. */
    public static SimImu of(IMU imu) {
        synchronized (IMUS) {
            SimImu s = IMUS.get(imu);
            if (s == null) {
                s = new SimImu();
                IMUS.put(imu, s);
            }
            return s;
        }
    }

    private volatile Quaternion orientation = new Quaternion(1, 0, 0, 0, 0);
    private volatile double rateX, rateY, rateZ; // radians per second, chip frame
    private volatile long acquisitionTime;
    private volatile boolean present = true;

    private SimImu() {
    }

    /** The chip's orientation in the world (w, x, y, z), and when it was sensed (System.nanoTime() or sim nanoseconds). */
    public void setOrientation(double w, double x, double y, double z, long nanoTime) {
        orientation = new Quaternion((float) w, (float) x, (float) y, (float) z, nanoTime);
        acquisitionTime = nanoTime;
    }

    /** The chip's angular velocity about its own x, y, and z axes, in radians per second. */
    public void setAngularVelocity(double xRadPerSec, double yRadPerSec, double zRadPerSec, long nanoTime) {
        rateX = xRadPerSec;
        rateY = yRadPerSec;
        rateZ = zRadPerSec;
        acquisitionTime = nanoTime;
    }

    /**
     * The chip reading for a robot whose orientation in the world is {@code robotInWorld}, with the hub mounted as
     * {@code mounting} says (the robot's real mounting, which the team's code may or may not describe correctly). This
     * inverts the SDK's own conversion in {@code QuaternionBasedImuHelper}, so code that passes the same mounting reads
     * the robot's true orientation back.
     */
    public void setRobotOrientation(Quaternion robotInWorld, ImuOrientationOnRobot mounting, long nanoTime) {
        Quaternion r = mounting.imuCoordinateSystemOrientationFromPerspectiveOfRobot();
        Quaternion offset = mounting.imuRotationOffset();
        Quaternion chip = r.inverse().multiply(robotInWorld, nanoTime).multiply(offset.inverse(), nanoTime)
                .multiply(r, nanoTime).normalized();
        setOrientation(chip.w, chip.x, chip.y, chip.z, nanoTime);
    }

    /** The chip reading for a robot turning at the given rates about its own x, y, and z axes (radians per second). */
    public void setRobotAngularVelocity(double xRadPerSec, double yRadPerSec, double zRadPerSec,
                                        ImuOrientationOnRobot mounting, long nanoTime) {
        Quaternion t = mounting.angularVelocityTransform().inverse();
        Quaternion v = t.multiply(new Quaternion(0, (float) xRadPerSec, (float) yRadPerSec, (float) zRadPerSec, nanoTime), nanoTime)
                .multiply(t.inverse(), nanoTime);
        setAngularVelocity(v.x, v.y, v.z, nanoTime);
    }

    /** A chip lying flat, turned by {@code radians} about the world's vertical axis (counterclockwise from above). */
    public void setFlatHeading(double radians, long nanoTime) {
        setOrientation(Math.cos(radians / 2), 0, 0, Math.sin(radians / 2), nanoTime);
    }

    /** False makes the device behave as if the chip did not answer (initialize returns false). */
    public void setPresent(boolean value) {
        present = value;
    }

    public boolean isPresent() {
        return present;
    }

    public Quaternion orientation() {
        return orientation;
    }

    public AngularVelocity angularVelocity() {
        return new AngularVelocity(AngleUnit.RADIANS, (float) rateX, (float) rateY, (float) rateZ, acquisitionTime);
    }
}
