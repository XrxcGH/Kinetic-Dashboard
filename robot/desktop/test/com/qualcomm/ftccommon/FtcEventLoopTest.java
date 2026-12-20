package com.qualcomm.ftccommon;

import com.kinetic.desktop.DesktopNetwork;
import com.kinetic.desktop.DesktopRobot;
import com.kinetic.desktop.DesktopWebcam;
import com.kinetic.desktop.TestRobot;
import com.kinetic.desktop.testcode.TestHooks;
import com.kinetic.desktop.testcode.TestIterativeOpMode;
import com.kinetic.desktop.testcode.TestLinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.robocol.Command;
import com.qualcomm.robotcore.robocol.TelemetryMessage;
import com.qualcomm.robotcore.util.RobotLog;

import org.firstinspires.ftc.robotcontroller.external.samples.ConceptAprilTag;
import org.firstinspires.ftc.robotcore.internal.network.RobotCoreCommandList;
import org.junit.BeforeClass;
import org.junit.FixMethodOrder;
import org.junit.Test;
import org.junit.runners.MethodSorters;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * The desktop FtcEventLoop driving FIRST's real OpModeManagerImpl: boot in FIRST's order with the app hooks, the
 * OpMode list sent to the driver station, Driver Station INIT and START commands, telemetry, and stop. Also the
 * acceptance check that FIRST's ConceptAprilTag sample gets through INIT with the inert vision portal. Methods run
 * in name order; the last one shuts the robot down.
 */
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
public class FtcEventLoopTest {
    private static DesktopRobot robot;
    private static final List<Map<String, String>> telemetry = new CopyOnWriteArrayList<>();
    private static final Gamepad G1 = new Gamepad();
    private static final Gamepad G2 = new Gamepad();

    @BeforeClass public static void boot() throws Exception {
        DesktopNetwork.setDataSink(p -> {
            if (p instanceof TelemetryMessage) telemetry.add(new java.util.HashMap<>(((TelemetryMessage) p).getDataStrings()));
        });
        robot = TestRobot.get();
        robot.opModeManager().getHardwareMap().put("Webcam 1", new DesktopWebcam("Webcam 1"));
    }

    @Test public void a_hooksRanInFirstsOrder() {
        assertTrue(TestHooks.calls.toString(), TestHooks.calls.toString().startsWith("create;menu;eventLoop;"));
        assertTrue(robot.menu().visibleTitles().contains("Test hook item"));
        assertTrue(TestHooks.eventLoop == robot.eventLoop());
    }

    @Test public void b_opModeListReachesTheDriverStation() {
        Command list = last(RobotCoreCommandList.CMD_NOTIFY_OP_MODE_LIST);
        assertNotNull("no OpMode list sent", list);
        for (String name : new String[] { "Test: Linear", "Test: Iterative", "Test: Instance", "Concept: AprilTag" }) {
            assertTrue(name + " missing from " + list.getExtra(), list.getExtra().contains("\"" + name + "\""));
        }
        Command config = last(CommandList.CMD_NOTIFY_ACTIVE_CONFIGURATION);
        assertNotNull(config);
        assertTrue(config.getExtra(), config.getExtra().contains("sample-robot"));
    }

    @Test public void b2_sinisterTookOverTheRegistryWhenPresent() {
        boolean sloth;
        try {
            Class.forName("dev.frozenmilk.sinister.sdk.opmodes.SinisterRegisteredOpModes", false, getClass().getClassLoader());
            sloth = true;
        } catch (ClassNotFoundException e) {
            sloth = false;
        }
        org.junit.Assume.assumeTrue("Sloth is not on the class path", sloth);
        assertEquals("SinisterRegisteredOpModes",
                org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes.getInstance().getClass().getSimpleName());
    }

    @Test public void c_linearOpModeRunsThroughInitStartAndStop() throws Exception {
        int inits = TestLinearOpMode.inits;
        robot.eventLoop().processCommand(new Command(CommandList.CMD_INIT_OP_MODE, "Test: Linear"));
        drive(() -> TestLinearOpMode.inits > inits);
        assertEquals("Test: Linear", robot.opModeManager().getActiveOpModeName());
        drive(() -> telemetryShows("phase"));

        robot.eventLoop().processCommand(new Command(CommandList.CMD_RUN_OP_MODE, "Test: Linear"));
        drive(() -> TestLinearOpMode.starts > 0);

        int ends = TestLinearOpMode.ends;
        robot.opModeManager().stopActiveOpMode();
        drive(() -> TestLinearOpMode.ends > ends);
        drive(() -> OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(robot.opModeManager().getActiveOpModeName()));
    }

    @Test public void d_iterativeOpModeLoopsUntilStopped() throws Exception {
        robot.eventLoop().processCommand(new Command(CommandList.CMD_INIT_OP_MODE, "Test: Iterative"));
        drive(() -> TestIterativeOpMode.inits > 0);
        robot.eventLoop().processCommand(new Command(CommandList.CMD_RUN_OP_MODE, "Test: Iterative"));
        drive(() -> TestIterativeOpMode.loops > 3);
        robot.opModeManager().stopActiveOpMode();
        drive(() -> TestIterativeOpMode.stops > 0);
    }

    @Test public void e_conceptAprilTagPassesInitWithInertVision() throws Exception {
        RobotLog.clearGlobalErrorMsg();
        telemetry.clear();
        robot.eventLoop().processCommand(new Command(CommandList.CMD_INIT_OP_MODE, "Concept: AprilTag"));
        drive(() -> robot.opModeManager().getActiveOpMode() instanceof ConceptAprilTag);
        // the sample builds its portal in INIT and then sends its INIT telemetry
        drive(() -> telemetryShows("DS preview"));
        for (int i = 0; i < 20; i++) step();
        assertFalse(RobotLog.getGlobalErrorMsg(), RobotLog.hasGlobalErrorMsg());
        assertTrue(robot.opModeManager().getActiveOpMode() instanceof ConceptAprilTag);
        robot.opModeManager().stopActiveOpMode();
        drive(() -> OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(robot.opModeManager().getActiveOpModeName()));
        assertFalse(RobotLog.getGlobalErrorMsg(), RobotLog.hasGlobalErrorMsg());
    }

    @Test public void z_stopRunsTheDestroyHooks() {
        robot.stop();
        assertTrue(TestHooks.calls.toString(), TestHooks.calls.toString().endsWith("destroy;"));
    }

    /** FIRST's telemetry sends each line as a sort key and its "caption : value" text. */
    private static boolean telemetryShows(String text) {
        for (Map<String, String> t : telemetry) {
            for (Map.Entry<String, String> e : t.entrySet()) {
                if (e.getKey().contains(text) || String.valueOf(e.getValue()).contains(text)) return true;
            }
        }
        return false;
    }

    private static Command last(String name) {
        Command found = null;
        for (Command c : DesktopNetwork.recent()) if (name.equals(c.getName())) found = c;
        return found;
    }

    /** Runs FIRST's event loop cycle (OpMode manager, then the event loop) until the condition holds, at most 5 s. */
    private static void drive(BooleanSupplier until) throws Exception {
        long end = System.currentTimeMillis() + 5000;
        while (!until.getAsBoolean()) {
            if (System.currentTimeMillis() > end) throw new AssertionError("timed out");
            step();
        }
    }

    private static void step() throws Exception {
        robot.opModeManager().runActiveOpMode(new Gamepad[] { G1, G2 }, G1, G2);
        robot.eventLoop().loop();
        Thread.sleep(5);
    }
}
