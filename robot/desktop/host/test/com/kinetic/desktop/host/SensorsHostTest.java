package com.kinetic.desktop.host;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.TestRobot;
import com.kinetic.desktop.config.RobotConfigXml;
import com.kinetic.desktop.host.testcode.HostSensorOpMode;
import com.kinetic.desktop.sensors.OutputLog;
import com.kinetic.sim.physics.MotorModel;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;

import org.junit.After;
import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

/**
 * FS7's acceptance on the host: an OpMode reading a configured I2C sensor the simulator does not model yet runs to the
 * end, reads zeros from it, and the host says so once; the simulated sensors beside it read the field.
 */
public class SensorsHostTest {
    private static final String CONFIG = "<Robot type=\"FirstInspires-FTC\">"
            + "<LynxUsbDevice name=\"Control Hub Portal\" serialNumber=\"(embedded)\" parentModuleAddress=\"173\">"
            + "<LynxModule name=\"Control Hub\" port=\"173\">"
            + "<RevBlinkinLedDriver name=\"lights\" port=\"4\" />"
            + "<HuskyLens name=\"lens\" port=\"0\" bus=\"1\" />"
            + "<REV_VL53L0X_RANGE_SENSOR name=\"front_distance\" port=\"0\" bus=\"2\" />"
            + "<RevColorSensorV3 name=\"floor_color\" port=\"0\" bus=\"3\" />"
            + "</LynxModule></LynxUsbDevice></Robot>";

    private SimHost host;
    private final HostLifecycleTest.Recorder events = new HostLifecycleTest.Recorder();

    @After public void closeHost() {
        if (host != null) host.close();
        RobotLog.clearGlobalErrorMsg();
    }

    @Test public void anOpModeReadingAnUnsimulatedI2cSensorRunsGetsZerosAndOneNotice() throws Exception {
        AndroidShims.assume(getClass());
        ConfigBinder binder = ConfigBinder.of(RobotConfigXml.parse(CONFIG, "Sensors", ConfigBinder.SDK_KINDS));
        assertTrue(binder.notBuilt().toString(), binder.notBuilt().isEmpty());
        binder.sensors().scene().setPose(36, 0, 0); // 36 in from the +x wall
        host = new SimHost(new SimHost.Options().robot(TestRobot.get()).mode(SimClock.Mode.LOCKSTEP).binder(binder)
                .listener(events)).start();
        HostSensorOpMode.finished = false;
        host.init("Host: Sensors");
        steps(5);
        host.startOpMode();
        stepUntil(() -> HostSensorOpMode.finished, 200);
        stepUntil(() -> host.activeOpMode() == null, 100);

        assertEquals(events.lines.toString(), 0, events.starting("error:").size());
        assertEquals(0, HostSensorOpMode.blocksSeen);
        assertEquals(36, HostSensorOpMode.frontInches, 0.05);
        assertTrue(HostSensorOpMode.colorAlpha > 0);
        List<String> lens = new ArrayList<String>();
        for (String l : events.starting("notice:")) if (l.contains("\"lens\"")) lens.add(l);
        assertEquals(events.lines.toString(), 1, lens.size());
        assertTrue(lens.get(0), lens.get(0).contains("\"lens\" (HuskyLens) is not simulated yet, so it reads zeros."));
        for (String l : events.starting("notice:")) {
            assertTrue("only the HuskyLens is unsimulated: " + l, !l.contains("not simulated yet") || l.contains("\"lens\""));
        }
        assertEquals("GREEN", binder.sensors().outputs().latest(OutputLog.BLINKIN, "lights"));
    }

    /** The host attaches the sensors to the drivetrain: a forward distance sensor closes on the wall as the robot drives. */
    @Test public void aDistanceSensorFollowsTheSimulatedRobotTowardAWall() throws Exception {
        AndroidShims.assume(getClass());
        File config = new File(System.getProperty("kinetic.desktop.fixtures"), "config");
        File testDir = new File(System.getProperty("kinetic.desktop.testDir"));
        host = new SimHost(new SimHost.Options().robot(TestRobot.get()).mode(SimClock.Mode.LOCKSTEP).stepMillis(10)
                .binder(ConfigBinder.fromFile(new File(config, "control-hub-expansion-hub.xml"))).listener(events)
                .simFile(new File(config, "control-hub-expansion-hub.kinetic-sim.json"))
                .catalog(MotorModel.Catalog.load(new File(testDir, "../../../app/shared/motorCatalog.json")))).start();
        HardwareMap map = host.binder().hardwareMap();
        DistanceSensor front = map.get(DistanceSensor.class, "front_distance");
        double before = front.getDistance(DistanceUnit.INCH);
        assertEquals("from the field center to the wall", 72, before, 0.5);
        for (String n : new String[]{"left_front_drive", "left_back_drive"}) {
            map.get(DcMotor.class, n).setDirection(DcMotor.Direction.REVERSE);
        }
        String[] drive = {"left_front_drive", "left_back_drive", "right_front_drive", "right_back_drive"};
        for (String n : drive) map.get(DcMotor.class, n).setPower(0.5);
        steps(100);
        for (String n : drive) map.get(DcMotor.class, n).setPower(0);
        steps(100); // stopped, so the sensor's last measurement is where the robot stands
        double[] pose = host.physics().drivetrain().truePose();
        assertTrue("the robot drove forward: " + pose[0], pose[0] > 5);
        double after = front.getDistance(DistanceUnit.INCH);
        assertTrue("the reading closed on the wall: " + before + " then " + after, after < before - 5);
        assertEquals("the sensor sits where the robot is", 72 - pose[0], after, 0.5);
    }

    private void steps(int n) throws InterruptedException {
        for (int i = 0; i < n; i++) host.step();
    }

    private void stepUntil(BooleanSupplier done, int maxSteps) throws InterruptedException {
        for (int i = 0; i < maxSteps && !done.getAsBoolean(); i++) host.step();
        assertTrue("not reached in " + maxSteps + " steps; events " + events.lines, done.getAsBoolean());
    }
}
