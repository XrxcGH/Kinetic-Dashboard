// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim;

import com.kinetic.core.KineticCore;
import com.kinetic.core.TesterWatch;
import com.kinetic.core.Topic;
import com.kinetic.sim.DemoConstants.Hardware;

import org.junit.Before;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * The simulator's Robot Check sensors (DIAGNOSTICS-SPEC §5 and §4.11, item 11 S19): the sim Device Tester takes
 * {@code watch}, publishes {@code Tester/Sensor/<name>/<field>} at about 10 Hz through the library's
 * {@link TesterWatch}, ends a watch 2 s after the last resend, refuses a fifth sensor, and ends every watch when the
 * OpMode stops. The demo robot with the simulated clock; the Device Tester is running. Synthetic names only; no server.
 */
public class TesterWatchSimTest {
    private static final String IMU = Hardware.IMU, TOUCH = SimTesterSensors.TOUCH,
            DISTANCE = SimTesterSensors.DISTANCE;

    private KineticSim s;
    private KineticSim.SimOpModeControl ops;
    private int tick;

    @Before
    public void setUp() {
        s = new KineticSim();
        s.simClock = true;
        s.applySeed(KineticSim.defaultSeed(KineticSim.PROFILE_DEMO));
        for (String m : new String[]{Hardware.FRONT_LEFT_MOTOR, Hardware.FRONT_RIGHT_MOTOR, Hardware.BACK_LEFT_MOTOR,
                Hardware.BACK_RIGHT_MOTOR, Hardware.FLYWHEEL, Hardware.INTAKE_MOTOR}) {
            s.motors.put(m, new double[3]);
        }
        for (String c : new String[]{Hardware.FEEDER, Hardware.LEFT_INTAKE_SERVO, Hardware.RIGHT_INTAKE_SERVO}) {
            s.crServos.put(c, new double[3]);
        }
        s.setUpRoleTopics();
        s.simHubs.readToggles();
        ops = s.new SimOpModeControl();
        ops.init(KineticCore.DEVICE_TESTER_OPMODE);
        step(1);
        ops.start();
        step(1);
        set(SimTesterSensors.TOUCH_TOGGLE, Boolean.FALSE);
        set(SimTesterSensors.DISTANCE_NUMBER, SimTesterSensors.DISTANCE_DEFAULT_MM);
    }

    private void step(int n) {
        for (int i = 0; i < n; i++) s.step(tick++);
    }

    private String cmd(String name, double value) {
        return s.testerCommand(name, "watch", value);
    }

    private String refusal(String name, double value) {
        try {
            s.testerCommand(name, "watch", value);
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
        fail("accepted watch " + name + " " + value);
        return null;
    }

    private static Topic topic(String name) {
        return KineticCore.get().topics().get(name);
    }

    private static long writes(String name) {
        Topic t = topic(name);
        return t == null ? 0 : t.writeCount();
    }

    /** As the app's "set" does: the sim reads the input on its next step. */
    private static void set(String name, Object value) {
        Topic t = topic(name);
        assertNotNull(name, t);
        KineticCore.get().topics().setValue(t, value, 0);
    }

    private int watched() {
        return s.testerSensors.watch.count(s.clockMs());
    }

    @Test
    public void twoWatchedSensorsPublishAtAboutTenHz() {
        assertEquals("Watching imu (yaw, angularVelocity)", cmd(IMU, 1));
        assertEquals("Watching distanceSensor (distance)", cmd(DISTANCE, 1));
        String yaw = TesterWatch.topic(IMU, TesterWatch.YAW), dist = TesterWatch.topic(DISTANCE, TesterWatch.DISTANCE);
        assertEquals("Tester/Sensor/imu/yaw", yaw);
        long yaw0 = writes(yaw), dist0 = writes(dist);
        // one second of 20 ms steps, the app resending every 500 ms
        for (int i = 0; i < 50; i++) {
            if (i % 25 == 0) {
                assertEquals("Watching imu", cmd(IMU, 1));
                assertEquals("Watching distanceSensor", cmd(DISTANCE, 1));
            }
            step(1);
        }
        long yawReads = writes(yaw) - yaw0, distReads = writes(dist) - dist0;
        assertTrue("about 10 Hz: " + yawReads, yawReads >= 9 && yawReads <= 11);
        assertTrue("about 10 Hz: " + distReads, distReads >= 9 && distReads <= 11);
        assertEquals(SimTesterSensors.DISTANCE_DEFAULT_MM, (Double) topic(dist).value(), 0);
        assertEquals("mm", topic(dist).meta().get("units"));
        assertEquals("deg", topic(yaw).meta().get("units"));
        assertEquals("deg/s", topic(TesterWatch.topic(IMU, TesterWatch.ANGULAR_VELOCITY)).meta().get("units"));
        // the yaw follows the sim heading
        assertEquals(Math.toDegrees(KineticSim.wrap(s.heading)), (Double) topic(yaw).value(), 1e-9);
        // a watch drives nothing
        for (double[] m : s.motors.values()) assertEquals(0, m[0], 0);
        for (double[] c : s.crServos.values()) assertEquals(0, c[0], 0);
    }

    @Test
    public void theInputsDriveTheTouchAndDistanceSensors() {
        cmd(TOUCH, 1);
        cmd(DISTANCE, 1);
        step(5);
        String state = TesterWatch.topic(TOUCH, TesterWatch.STATE), dist = TesterWatch.topic(DISTANCE, TesterWatch.DISTANCE);
        assertEquals(Boolean.FALSE, topic(state).value());
        set(SimTesterSensors.TOUCH_TOGGLE, Boolean.TRUE);
        set(SimTesterSensors.DISTANCE_NUMBER, 120.0);
        step(6);
        assertEquals(Boolean.TRUE, topic(state).value());
        assertEquals(120.0, (Double) topic(dist).value(), 0);
    }

    @Test
    public void theYawFollowsTheHeading() {
        cmd(IMU, 1);
        s.heading = Math.toRadians(30);
        step(6);
        assertEquals(30, (Double) topic(TesterWatch.topic(IMU, TesterWatch.YAW)).value(), 1e-9);
        step(5);
        assertEquals("at rest", 0, (Double) topic(TesterWatch.topic(IMU, TesterWatch.ANGULAR_VELOCITY)).value(), 1e-9);
    }

    @Test
    public void aWatchEndsTwoSecondsAfterTheLastResend() {
        cmd(DISTANCE, 1);
        step(99); // 1.98 s
        assertEquals(1, watched());
        step(1); // 2 s
        assertEquals(0, watched());
        String dist = TesterWatch.topic(DISTANCE, TesterWatch.DISTANCE);
        long n = writes(dist);
        step(20);
        assertEquals("no read after it ended", n, writes(dist));
        // the app starts it again
        assertEquals("Watching distanceSensor (distance)", cmd(DISTANCE, 1));
        assertEquals("Stopped watching distanceSensor", cmd(DISTANCE, 0));
        assertEquals(0, watched());
    }

    @Test
    public void aFifthSensorIsRefused() {
        // two synthetic switches fill two slots (the demo robot has three sensors), then the robot's own
        long now = s.clockMs();
        s.testerSensors.watch.watch("bumperLeft", TesterWatch.KIND_SWITCH, "bumperLeft", now);
        s.testerSensors.watch.watch("bumperRight", TesterWatch.KIND_SWITCH, "bumperRight", now);
        cmd(IMU, 1);
        cmd(TOUCH, 1);
        assertEquals("At most 4 sensors can be watched at once; stop watching one first (now watching bumperLeft,"
                + " bumperRight, imu, and touchSensor)", refusal(DISTANCE, 1));
        assertEquals(4, watched());
    }

    @Test
    public void theOpModeStopEndsEveryWatch() {
        cmd(IMU, 1);
        cmd(TOUCH, 1);
        step(2);
        assertEquals(2, watched());
        ops.stop();
        step(1);
        assertEquals(0, watched());
        long n = writes(TesterWatch.topic(IMU, TesterWatch.YAW));
        step(10);
        assertEquals(n, writes(TesterWatch.topic(IMU, TesterWatch.YAW)));
    }

    @Test
    public void theRefusalsUseTheRobotsTexts() {
        assertEquals("'" + Hardware.FLYWHEEL + "' is not a sensor the Robot Check reads (an IMU, a distance sensor, a"
                + " touch sensor, a digital channel, or a color sensor)", refusal(Hardware.FLYWHEEL, 1));
        assertEquals("No sensor named 'nothing' in the active configuration", refusal("nothing", 1));
        assertEquals("watch needs 1 (start or keep watching) or 0 (stop), not 2", refusal(IMU, 2));
        assertEquals("imu was not being watched", cmd(IMU, 0));
    }

    @Test
    public void theSensorsAreConfiguredDevices() {
        boolean touch = false, distance = false;
        for (com.kinetic.core.DeviceInfo d : s.devices()) {
            if (TOUCH.equals(d.name)) {
                touch = true;
                assertEquals("TouchSensor", d.type);
                assertEquals(KineticSim.SimHubs.CONTROL_HUB, d.hubName);
            }
            if (DISTANCE.equals(d.name)) {
                distance = true;
                assertEquals("DistanceSensor", d.type);
                assertEquals(Integer.valueOf(2), d.bus);
            }
        }
        assertTrue(touch && distance);
        assertFalse(SimTesterSensors.kindsOf("DcMotor") != 0);
    }
}
