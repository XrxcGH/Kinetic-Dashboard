package com.kinetic.desktop.host;

import com.kinetic.desktop.AndroidShims;
import com.kinetic.desktop.TestRobot;
import com.kinetic.desktop.config.RobotConfigXml;
import com.kinetic.desktop.host.testcode.HostSensorOpMode;
import com.kinetic.desktop.sensors.OutputLog;
import com.qualcomm.robotcore.util.RobotLog;

import org.junit.After;
import org.junit.Test;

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

    private void steps(int n) throws InterruptedException {
        for (int i = 0; i < n; i++) host.step();
    }

    private void stepUntil(BooleanSupplier done, int maxSteps) throws InterruptedException {
        for (int i = 0; i < maxSteps && !done.getAsBoolean(); i++) host.step();
        assertTrue("not reached in " + maxSteps + " steps; events " + events.lines, done.getAsBoolean());
    }
}
