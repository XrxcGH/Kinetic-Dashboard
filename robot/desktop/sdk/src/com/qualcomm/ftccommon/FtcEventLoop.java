package com.qualcomm.ftccommon;

import android.app.Activity;
import android.hardware.usb.UsbDevice;

import com.qualcomm.hardware.HardwareFactory;
import com.qualcomm.robotcore.eventloop.EventLoopManager;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegister;
import com.qualcomm.robotcore.exception.RobotCoreException;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.configuration.ConfigurationTypeManager;
import com.qualcomm.robotcore.hardware.configuration.Utility;
import com.qualcomm.robotcore.hardware.usb.RobotUsbModule;
import com.qualcomm.robotcore.robocol.Command;
import com.qualcomm.robotcore.robocol.TelemetryMessage;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.SerialNumber;

import org.firstinspires.ftc.robotcore.internal.network.CallbackResult;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Desktop replacement for FIRST's Robot Controller event loop. It keeps every public and protected member and does
 * what the robot's loop does for OpModes: registers them, answers INIT, START, and STOP commands through FIRST's real
 * {@link OpModeManagerImpl}, honors {@code requestOpModeStop}, and passes user telemetry on. What it leaves to the
 * simulator host: building the hardware map (set it with {@code getOpModeManager().setHardwareMap(...)}) and, each
 * cycle, calling {@code getOpModeManager().runActiveOpMode(...)} with its gamepads and then {@link #loop()}. On a robot
 * FIRST's {@code loop()} makes the {@code runActiveOpMode} call itself, with the Driver Station's gamepads, and also
 * sends gamepad and battery telemetry; this loop does neither, so the host owns the gamepads and the OpMode cadence
 * ({@link #processCommand} still sends the battery report with each command, as FIRST's does).
 * USB attachment and the Robot Controller screen have no desktop counterpart and are ignored.
 */
@SuppressWarnings("WeakerAccess")
public class FtcEventLoop extends FtcEventLoopBase {
    /** Always null on the desktop: the configuration screens are not part of the simulator. */
    protected final Utility utility = null;
    protected final OpModeManagerImpl opModeManager;
    protected UsbModuleAttachmentHandler usbModuleAttachmentHandler;
    protected final Map<String, Long> recentlyAttachedUsbDevices = new ConcurrentHashMap<>();
    protected final AtomicReference<OpMode> opModeStopRequested = new AtomicReference<>();

    public FtcEventLoop(HardwareFactory hardwareFactory, OpModeRegister userOpmodeRegister, UpdateUI.Callback callback,
                        Activity activityContext) {
        super(hardwareFactory, userOpmodeRegister, callback, activityContext);
        this.opModeManager = createOpModeManager(activityContext);
        this.usbModuleAttachmentHandler = new DefaultUsbModuleAttachmentHandler();
    }

    protected static OpModeManagerImpl createOpModeManager(Activity activityContext) {
        return new OpModeManagerImpl(activityContext, new HardwareMap(activityContext, null));
    }

    @Override public OpModeManagerImpl getOpModeManager() { return opModeManager; }

    public UsbModuleAttachmentHandler getUsbModuleAttachmentHandler() { return usbModuleAttachmentHandler; }

    public void setUsbModuleAttachmentHandler(UsbModuleAttachmentHandler handler) { usbModuleAttachmentHandler = handler; }

    /**
     * The robot's start-up order, without the parts that need a robot: the OpMode manager, OpMode registration, the
     * active configuration and user device types sent to the host, the OpMode list, and the telemetry handler.
     */
    @Override public void init(EventLoopManager eventLoopManager) throws RobotCoreException, InterruptedException {
        RobotLog.ii(TAG, "======= INIT START (desktop) =======");
        super.init(eventLoopManager);
        opModeManager.init(eventLoopManager);
        registeredOpModes.registerAllOpModes(userOpmodeRegister);
        sendActiveConfig();
        ConfigurationTypeManager.getInstance().sendUserDeviceTypes();
        sendOpModeList();
        ftcEventLoopHandler.init(eventLoopManager);
        RobotLog.ii(TAG, "======= INIT FINISH (desktop) =======");
    }

    @Override public void loop() {
        super.loop();
        OpMode toStop = opModeStopRequested.getAndSet(null);
        if (toStop != null && opModeManager.getActiveOpMode() == toStop) {
            RobotLog.ii(TAG, "auto-stopping OpMode '%s'", opModeManager.getActiveOpModeName());
            opModeManager.stopActiveOpMode();
        }
    }

    /** User telemetry goes through FIRST's handler, which adds the battery line and paces it as on a robot. */
    @Override public void refreshUserTelemetry(TelemetryMessage telemetry, double sInterval) {
        ftcEventLoopHandler.refreshUserTelemetry(telemetry, sInterval);
    }

    @Override public void teardown() throws RobotCoreException, InterruptedException {
        RobotLog.ii(TAG, "======= TEARDOWN (desktop) =======");
        opModeManager.stopActiveOpMode();
        opModeManager.teardown();
        super.teardown();
    }

    /**
     * FIRST's order: the battery report first, then the base class's commands, then the OpMode commands for a command
     * the base class did not stop.
     */
    @Override public CallbackResult processCommand(Command command) throws InterruptedException, RobotCoreException {
        ftcEventLoopHandler.sendBatteryInfo();
        CallbackResult result = super.processCommand(command);
        if (!result.stopDispatch()) {
            CallbackResult localResult = CallbackResult.HANDLED;
            String name = command.getName();
            String extra = command.getExtra();
            if (CommandList.CMD_INIT_OP_MODE.equals(name)) {
                handleCommandInitOpMode(extra);
            } else if (CommandList.CMD_RUN_OP_MODE.equals(name)) {
                handleCommandRunOpMode(extra);
            } else if (CommandList.CMD_SET_MATCH_NUMBER.equals(name)) {
                handleCommandSetMatchNumber(extra);
            } else {
                localResult = CallbackResult.NOT_HANDLED;
            }
            if (localResult == CallbackResult.HANDLED) result = localResult;
        }
        return result;
    }

    @Override protected void sendOpModeList() {
        super.sendOpModeList();
        EventLoopManager manager = ftcEventLoopHandler.getEventLoopManager();
        if (manager != null) manager.refreshSystemTelemetryNow();
    }

    protected void handleCommandSetMatchNumber(String extra) {
        try {
            opModeManager.setMatchNumber(Integer.parseInt(extra));
        } catch (NumberFormatException e) {
            RobotLog.ee(TAG, "match number is not a number: %s", extra);
        }
    }

    protected void handleCommandInitOpMode(String extra) {
        opModeManager.initOpMode(ftcEventLoopHandler.getOpMode(extra));
    }

    protected void handleCommandRunOpMode(String extra) {
        String name = ftcEventLoopHandler.getOpMode(extra);
        if (!opModeManager.getActiveOpModeName().equals(name)) opModeManager.initOpMode(name);
        opModeManager.startActiveOpMode();
    }

    @Override public void requestOpModeStop(OpMode opModeToStopIfActive) {
        opModeStopRequested.set(opModeToStopIfActive);
    }

    @Override public void onUsbDeviceAttached(UsbDevice usbDevice) { }

    protected SerialNumber getSerialNumberOfUsbDevice(UsbDevice usbDevice) { return null; }

    @Override public void pendUsbDeviceAttachment(SerialNumber serialNumber, long time, TimeUnit unit) { }

    @Override public void processedRecentlyAttachedUsbDevices() throws RobotCoreException, InterruptedException { }

    @Override public void handleUsbModuleDetach(RobotUsbModule module) throws RobotCoreException, InterruptedException { }

    @Override public void handleUsbModuleAttach(RobotUsbModule module) throws RobotCoreException, InterruptedException { }

    /** USB modules never attach or detach on the desktop. */
    public class DefaultUsbModuleAttachmentHandler implements UsbModuleAttachmentHandler {
        public DefaultUsbModuleAttachmentHandler() { }

        @Override public void handleUsbModuleAttach(RobotUsbModule module) { }

        @Override public void handleUsbModuleDetach(RobotUsbModule module) { }
    }
}
