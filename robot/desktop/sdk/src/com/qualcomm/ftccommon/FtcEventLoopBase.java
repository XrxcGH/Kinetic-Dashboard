package com.qualcomm.ftccommon;

import android.app.Activity;

import com.qualcomm.ftccommon.configuration.RobotConfigFile;
import com.qualcomm.ftccommon.configuration.RobotConfigFileManager;
import com.qualcomm.ftccommon.configuration.USBScanManager;
import com.qualcomm.hardware.HardwareFactory;
import com.qualcomm.hardware.lynx.LynxUsbDevice;
import com.qualcomm.robotcore.eventloop.EventLoop;
import com.qualcomm.robotcore.eventloop.EventLoopManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeRegister;
import com.qualcomm.robotcore.exception.RobotCoreException;
import com.qualcomm.robotcore.hardware.USBAccessibleLynxModule;
import com.qualcomm.robotcore.robocol.Command;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.SerialNumber;

import org.firstinspires.ftc.robotcore.internal.collections.SimpleGson;
import org.firstinspires.ftc.robotcore.internal.network.CallbackResult;
import org.firstinspires.ftc.robotcore.internal.network.NetworkConnectionHandler;
import org.firstinspires.ftc.robotcore.internal.network.RobotCoreCommandList;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;

import java.util.ArrayList;
import java.util.List;

/**
 * Desktop replacement for the base of FIRST's Robot Controller event loop. It keeps every public and protected member.
 * Commands that only make sense on a robot (USB scans, Lynx firmware, Wi-Fi, Bluetooth, inspection, and dialogs) are
 * accepted and ignored; the ones the simulator needs (active configuration, OpMode list, restart) work.
 */
@SuppressWarnings("WeakerAccess")
public abstract class FtcEventLoopBase implements EventLoop {
    public static final String TAG = "FtcEventLoop";

    protected NetworkConnectionHandler networkConnectionHandler = NetworkConnectionHandler.getInstance();
    protected Activity activityContext;
    protected RobotConfigFileManager robotCfgFileMgr;
    protected FtcEventLoopHandler ftcEventLoopHandler;
    protected boolean runningOnDriverStation = false;
    /** Always null on the desktop: there is no USB bus to scan. */
    protected final USBScanManager usbScanManager = null;
    protected final OpModeRegister userOpmodeRegister;
    protected final RegisteredOpModes registeredOpModes;

    protected FtcEventLoopBase(HardwareFactory hardwareFactory, OpModeRegister userOpmodeRegister,
                               UpdateUI.Callback callback, Activity activityContext) {
        this.userOpmodeRegister = userOpmodeRegister;
        this.activityContext = activityContext;
        this.robotCfgFileMgr = new RobotConfigFileManager(activityContext);
        this.ftcEventLoopHandler = new FtcEventLoopHandler(hardwareFactory, callback, activityContext);
        this.registeredOpModes = RegisteredOpModes.getInstance();
    }

    @Override public void teardown() throws RobotCoreException, InterruptedException { }

    @Override public CallbackResult processCommand(Command command) throws InterruptedException, RobotCoreException {
        String name = command.getName();
        String extra = command.getExtra();
        switch (name) {
            case CommandList.CMD_RESTART_ROBOT: handleCommandRestartRobot(); return CallbackResult.HANDLED;
            case CommandList.CMD_REQUEST_CONFIGURATIONS: handleCommandRequestConfigurations(); return CallbackResult.HANDLED;
            case CommandList.CMD_ACTIVATE_CONFIGURATION: handleCommandActivateConfiguration(extra); return CallbackResult.HANDLED;
            case RobotCoreCommandList.CMD_REQUEST_OP_MODE_LIST: sendOpModeList(); return CallbackResult.HANDLED;
            default: return CallbackResult.NOT_HANDLED;
        }
    }

    /** Makes the named configuration file the active one and tells the host. */
    protected void handleCommandActivateConfiguration(String data) {
        RobotConfigFile cfg = robotCfgFileMgr.getConfigFromString(data);
        robotCfgFileMgr.setActiveConfigAndUpdateUI(runningOnDriverStation, cfg);
        sendActiveConfig();
    }

    protected void sendActiveConfig() {
        RobotConfigFile cfg = robotCfgFileMgr.getActiveConfig();
        networkConnectionHandler.sendCommand(new Command(CommandList.CMD_NOTIFY_ACTIVE_CONFIGURATION, cfg.toString()));
    }

    /** Sends the OpMode list as the robot does, once registration has finished. */
    protected void sendOpModeList() {
        registeredOpModes.waitOpModesRegistered();
        String list = SimpleGson.getInstance().toJson(registeredOpModes.getOpModes());
        networkConnectionHandler.sendCommand(new Command(RobotCoreCommandList.CMD_NOTIFY_OP_MODE_LIST, list));
    }

    /** OnBotJava, external libraries, and Blocks do not change under the simulator; nothing to re-register. */
    protected void checkForChangedOpModes() { }

    @Override public void init(EventLoopManager eventLoopManager) throws RobotCoreException, InterruptedException {
        RobotLog.vv(TAG, "desktop event loop init");
    }

    @Override public void loop() {
        checkForChangedOpModes();
    }

    /** The host decides what a restart means; the request is passed on as a command. */
    protected void handleCommandRestartRobot() {
        networkConnectionHandler.sendCommand(new Command(CommandList.CMD_RESTART_ROBOT));
    }

    protected void handleCommandRequestParticularConfiguration(String data) { }

    protected void handleCommandDeleteConfiguration(String fileInfo) { }

    protected void handleCommandSaveConfiguration(String fileInfo) { }

    protected void handleCommandRequestConfigurations() {
        List<RobotConfigFile> files = robotCfgFileMgr.getXMLFiles();
        networkConnectionHandler.sendCommand(new Command(CommandList.CMD_REQUEST_CONFIGURATIONS_RESP,
                RobotConfigFileManager.serializeXMLConfigList(files)));
    }

    protected void handleCommandRequestRememberedGroups() { }

    protected void handleCommandClearRememberedGroups() { }

    protected void handleCommandScan(String extra) throws RobotCoreException, InterruptedException { }

    protected void handleCommandDiscoverLynxModules(String extra) throws RobotCoreException { }

    protected void handleCommandLynxFirmwareUpdate(Command commandRequest) { }

    /** Hub firmware cannot be updated on the desktop. */
    protected RobotCoreCommandList.LynxFirmwareUpdateResp updateLynxFirmware(SerialNumber serialNumber,
            RobotCoreCommandList.FWImage imageFileName, String requestId) {
        RobotCoreCommandList.LynxFirmwareUpdateResp r = new RobotCoreCommandList.LynxFirmwareUpdateResp();
        r.success = false;
        r.originatorId = requestId;
        return r;
    }

    protected void handleCommandGetUSBAccessibleLynxModules(Command commandRequest) { }

    protected LynxUsbDevice getLynxUsbDeviceForFirmwareUpdate(SerialNumber serialNumber) { return null; }

    /** No USB hubs on the desktop. */
    protected List<USBAccessibleLynxModule> getUSBAccessibleLynxDevices(boolean includeModuleNumbers)
            throws RobotCoreException {
        return new ArrayList<>();
    }

    protected void handleCommandLynxChangeModuleAddresses(Command command) { }

    protected void handleCommandGetCandidateLynxFirmwareImages(Command commandRequest) { }

    protected void handleCommandRequestConfigurationTemplates() { }

    protected void handleCommandStartDriverStationProgramAndManage() { }

    protected void handleCommandShowDialog(Command command) { }

    protected void handleCommandDismissDialog(Command command) { }

    protected void handleCommandDismissAllDialogs(Command command) { }

    protected void handleCommandShowProgress(Command command) { }

    protected void handleCommandDismissProgress(Command command) { }

    protected void handleCommandShowToast(Command command) { }

    protected void handleCommandRequestInspectionReport() { }

    protected void handleCommandDisableBluetooth() { }

    protected void handleCommandRequestAboutInfo(Command command) { }

    protected void handleCommandDisconnectWifiDirect() { }

    protected CallbackResult handleCommandVisuallyIdentify(Command command) { return CallbackResult.HANDLED; }

    protected CallbackResult handleCommandVisuallyConfirmWifiReset() { return CallbackResult.HANDLED; }

    protected CallbackResult handleCommandVisuallyConfirmWifiBandSwitch(Command command) { return CallbackResult.HANDLED; }
}
