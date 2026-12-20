package com.qualcomm.hardware.lynx;

import com.kinetic.desktop.hardware.SimHub;
import com.qualcomm.hardware.lynx.commands.LynxCommand;
import com.qualcomm.hardware.lynx.commands.LynxDatagram;
import com.qualcomm.hardware.lynx.commands.LynxInterface;
import com.qualcomm.hardware.lynx.commands.LynxMessage;
import com.qualcomm.hardware.lynx.commands.LynxRespondable;
import com.qualcomm.hardware.lynx.commands.LynxResponse;
import com.qualcomm.hardware.lynx.commands.core.LynxDekaInterfaceCommand;
import com.qualcomm.robotcore.exception.RobotCoreException;
import com.qualcomm.robotcore.hardware.Blinker;
import com.qualcomm.robotcore.hardware.HardwareDeviceHealth;
import com.qualcomm.robotcore.hardware.LynxModuleImuType;
import com.qualcomm.robotcore.hardware.VisuallyIdentifiableHardwareDevice;
import com.qualcomm.robotcore.hardware.usb.RobotArmingStateNotifier;
import com.qualcomm.robotcore.util.SerialNumber;

import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.external.navigation.TempUnit;
import org.firstinspires.ftc.robotcore.external.navigation.VoltageUnit;
import org.firstinspires.ftc.robotcore.internal.usb.LynxModuleSerialNumber;

import java.lang.reflect.Constructor;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Kinetic desktop SDK stand-in for FTC SDK 12.0's {@code LynxModule}: a Control Hub's or Expansion Hub's module, as
 * {@code hardwareMap.getAll(LynxModule.class)} returns it. Every SDK member is kept. What a team's code uses works on
 * the simulated hub ({@link SimHub}): bulk caching (OFF, AUTO, MANUAL, {@code clearBulkCache}, {@code getBulkData}),
 * the input voltage and currents, the temperature, the module address and serial number, firmware text, warnings, and
 * the LED pattern. The hub's wire protocol (commands, pings, and the like) is not simulated and says so if called.
 */
public class LynxModule extends LynxCommExceptionHandler implements LynxModuleIntf, RobotArmingStateNotifier,
        RobotArmingStateNotifier.Callback, Blinker, VisuallyIdentifiableHardwareDevice {
    public static final String TAG = "LynxModule";
    public static BlinkerPolicy blinkerPolicy = new CountModuleAddressBlinkerPolicy();
    protected static final int msInitialContact = 500;
    protected static final int msKeepAliveTimeout = 2500;
    protected static final byte moduleStatusPersistentBits = 28;
    protected static Map<Integer, MessageClassAndCtor> standardMessages = new HashMap<Integer, MessageClassAndCtor>();
    protected static Map<Class<? extends LynxCommand>, MessageClassAndCtor> responseClasses =
            new HashMap<Class<? extends LynxCommand>, MessageClassAndCtor>();

    protected LynxUsbDevice lynxUsbDevice;
    protected List<LynxController> controllers = new ArrayList<LynxController>();
    protected final Object addrAndSerialLock = new Object();
    protected int moduleAddress;
    protected SerialNumber moduleSerialNumber;
    protected AtomicInteger nextMessageNumber = new AtomicInteger(0);
    protected boolean isParent;
    protected volatile boolean isSystemSynthetic;
    protected volatile boolean isUserModule;
    protected int systemOperationCounter;
    protected boolean isEngaged = true;
    protected final Object engagementLock = new Object();
    protected volatile boolean isOpen = true;
    protected volatile boolean isNotResponding;
    protected final Object startStopLock = new Object();
    protected final ConcurrentHashMap<Integer, LynxRespondable> unfinishedCommands = new ConcurrentHashMap<Integer, LynxRespondable>();
    protected final ConcurrentHashMap<Integer, MessageClassAndCtor> commandClasses = new ConcurrentHashMap<Integer, MessageClassAndCtor>();
    protected final Set<Class<? extends LynxCommand>> supportedCommands = new HashSet<Class<? extends LynxCommand>>();
    protected final ConcurrentHashMap<String, LynxInterface> interfacesQueried = new ConcurrentHashMap<String, LynxInterface>();
    protected final Object i2cLock = new Object();
    protected ArrayList<Blinker.Step> currentSteps = new ArrayList<Blinker.Step>();
    protected Deque<ArrayList<Blinker.Step>> previousSteps = new ArrayDeque<ArrayList<Blinker.Step>>();
    protected boolean isVisuallyIdentifying;
    protected ScheduledExecutorService executor;
    protected Future<?> pingFuture;
    protected final Object pingFutureLock = new Object();
    protected Future<?> moduleStatusFuture;
    protected boolean attentionRequiredPreviously;
    protected int previousModuleStatus;
    protected final Object moduleStatusLock = new Object();
    protected boolean ftdiResetWatchdogActive;
    protected boolean ftdiResetWatchdogActiveWhenEngaged;
    protected final Object bulkCachingLock = new Object();
    protected BulkCachingMode bulkCachingMode = BulkCachingMode.OFF;
    protected Map<String, List<LynxDekaInterfaceCommand<?>>> bulkCachingHistory = new HashMap<String, List<LynxDekaInterfaceCommand<?>>>();
    protected BulkData lastBulkData;

    private final SerialNumber usbSerialNumber;
    private final List<RobotArmingStateNotifier.Callback> callbacks = new ArrayList<RobotArmingStateNotifier.Callback>();

    @Override
    protected String getTag() {
        return TAG;
    }

    protected static void addStandardMessage(Class<? extends LynxMessage> clazz) {
        // the simulated hub has no wire protocol
    }

    protected static void correlateStandardResponse(Class<? extends LynxCommand> commandClass) {
        // the simulated hub has no wire protocol
    }

    public static void correlateResponse(Class<? extends LynxCommand> commandClass,
                                         Class<? extends LynxResponse> responseClass) throws NoSuchMethodException {
        // the simulated hub has no wire protocol
    }

    /**
     * A hub module at {@code moduleAddress} (173 for a Control Hub's own module). {@code lynxUsbDevice} may be null on
     * the simulator; the hub's connection text then comes from {@link SimHub#usbConnection()}.
     */
    public LynxModule(LynxUsbDevice lynxUsbDevice, int moduleAddress, boolean isParent, boolean isUserModule) {
        this.lynxUsbDevice = lynxUsbDevice;
        this.moduleAddress = moduleAddress;
        this.isParent = isParent;
        this.isUserModule = isUserModule;
        this.usbSerialNumber = lynxUsbDevice != null ? lynxUsbDevice.getSerialNumber()
                : isParent ? SerialNumber.createEmbedded() : SerialNumber.createFake();
        this.moduleSerialNumber = new LynxModuleSerialNumber(usbSerialNumber, moduleAddress);
    }

    private SimHub sim() {
        return SimHub.of(this);
    }

    @Override
    public String toString() {
        return String.format(Locale.US, "LynxModule(mod#=%d, serial=%s)", getModuleAddress(), getSerialNumber());
    }

    @Override
    public void close() {
        synchronized (startStopLock) {
            isOpen = false;
        }
    }

    @Override
    public boolean isOpen() {
        return isOpen;
    }

    public boolean isUserModule() {
        return isUserModule;
    }

    public void setUserModule(boolean isUserModule) {
        this.isUserModule = isUserModule;
    }

    public boolean isSystemSynthetic() {
        return isSystemSynthetic;
    }

    public void setSystemSynthetic(boolean systemSynthetic) {
        isSystemSynthetic = systemSynthetic;
    }

    public void noteController(LynxController controller) {
        controllers.add(controller);
    }

    /** REV's product number for a Control Hub or Expansion Hub module. */
    public int getRevProductNumber() {
        return 3215698;
    }

    @Override
    public int getModuleAddress() {
        synchronized (addrAndSerialLock) {
            return moduleAddress;
        }
    }

    public void setNewModuleAddress(int newModuleAddress) {
        synchronized (addrAndSerialLock) {
            moduleAddress = newModuleAddress;
        }
    }

    protected byte getNewMessageNumber() {
        return (byte) nextMessageNumber.incrementAndGet();
    }

    @Override
    public void setAttentionRequired(boolean value) {
        attentionRequiredPreviously = value;
    }

    protected void noteDatagramReceived() {
        isNotResponding = false;
    }

    @Override
    public void noteNotResponding() {
        isNotResponding = true;
    }

    @Override
    public boolean isNotResponding() {
        return isNotResponding || sim().isNotResponding();
    }

    protected void warnIfClosed() {
        if (!isOpen) com.qualcomm.robotcore.util.RobotLog.ww(TAG, "%s: the module is closed", this);
    }

    protected void stopAttentionRequired() {
    }

    protected void sendGetModuleStatusAndProcessResponse(boolean clearStatus) {
    }

    protected void forgetLastKnown() {
        synchronized (bulkCachingLock) {
            lastBulkData = null;
        }
    }

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return String.format(Locale.US, "%s (%s)", "Expansion Hub", getFirmwareVersionString());
    }

    @Override
    public String getFirmwareVersionString() {
        String fw = getNullableFirmwareVersionString();
        return fw == null ? "firmware version unavailable" : fw;
    }

    @Override
    public String getNullableFirmwareVersionString() {
        return sim().firmwareVersion();
    }

    @Override
    public String getConnectionInfo() {
        String usb = lynxUsbDevice != null ? lynxUsbDevice.getConnectionInfo() : sim().usbConnection();
        return String.format(Locale.US, "%s; module %d", usb, getModuleAddress());
    }

    @Override
    public int getVersion() {
        return 1;
    }

    /** As on a robot: each OpMode starts with bulk caching OFF. */
    @Override
    public void resetDeviceConfigurationForOpMode() {
        warnIfClosed();
        setBulkCachingMode(BulkCachingMode.OFF);
    }

    /** The hub's own warnings (a fault the host injects, or not responding), as the Driver Station shows them. */
    public List<String> getGlobalWarnings() {
        warnIfClosed();
        List<String> out = new ArrayList<String>();
        if (isNotResponding()) out.add(String.format(Locale.US, "%s is not responding", getConnectionInfo()));
        out.addAll(sim().warnings());
        return out;
    }

    public static String getHealthStatusWarningMessage(HardwareDeviceHealth hardwareDeviceHealth) {
        switch (hardwareDeviceHealth.getHealthStatus()) {
            case UNHEALTHY:
                return String.format(Locale.US, "%s is unhealthy", nameOf(hardwareDeviceHealth));
            case CLOSED:
                return String.format(Locale.US, "%s is closed", nameOf(hardwareDeviceHealth));
            default:
                return "";
        }
    }

    private static String nameOf(Object device) {
        return device instanceof com.qualcomm.robotcore.hardware.HardwareDevice
                ? ((com.qualcomm.robotcore.hardware.HardwareDevice) device).getDeviceName() : String.valueOf(device);
    }

    public SerialNumber getModuleSerialNumber() {
        synchronized (addrAndSerialLock) {
            return moduleSerialNumber;
        }
    }

    @Override
    public SerialNumber getSerialNumber() {
        return lynxUsbDevice != null ? lynxUsbDevice.getSerialNumber() : usbSerialNumber;
    }

    @Override
    public ARMINGSTATE getArmingState() {
        return isOpen ? ARMINGSTATE.ARMED : ARMINGSTATE.CLOSED;
    }

    @Override
    public void registerCallback(RobotArmingStateNotifier.Callback callback, boolean doInitialCallback) {
        synchronized (callbacks) {
            if (!callbacks.contains(callback)) callbacks.add(callback);
        }
        if (doInitialCallback) callback.onModuleStateChange(this, getArmingState());
    }

    @Override
    public void unregisterCallback(RobotArmingStateNotifier.Callback callback) {
        synchronized (callbacks) {
            callbacks.remove(callback);
        }
    }

    @Override
    public void onModuleStateChange(RobotArmingStateNotifier module, ARMINGSTATE state) {
        List<RobotArmingStateNotifier.Callback> list;
        synchronized (callbacks) {
            list = new ArrayList<RobotArmingStateNotifier.Callback>(callbacks);
        }
        for (RobotArmingStateNotifier.Callback c : list) c.onModuleStateChange(this, state);
    }

    @Override
    public void engage() {
        synchronized (engagementLock) {
            isEngaged = true;
        }
    }

    @Override
    public void disengage() {
        synchronized (engagementLock) {
            isEngaged = false;
        }
    }

    @Override
    public boolean isEngaged() {
        synchronized (engagementLock) {
            return isEngaged;
        }
    }

    // ------------------------------------------------------------------------------------------------ LED (Blinker)

    @Override
    public void visuallyIdentify(boolean shouldIdentify) {
        isVisuallyIdentifying = shouldIdentify;
    }

    @Override
    public int getBlinkerPatternMaxLength() {
        return 16;
    }

    @Override
    public void setConstant(int color) {
        Blinker.Step step = new Blinker.Step(color, 1, java.util.concurrent.TimeUnit.SECONDS);
        List<Blinker.Step> steps = new ArrayList<Blinker.Step>();
        steps.add(step);
        setPattern(steps);
    }

    @Override
    public void stopBlinking() {
        setConstant(0);
    }

    @Override
    public synchronized void setPattern(Collection<Blinker.Step> steps) {
        currentSteps = steps == null ? new ArrayList<Blinker.Step>() : new ArrayList<Blinker.Step>(steps);
        sendLEDPatternSteps(currentSteps);
    }

    @Override
    public synchronized Collection<Blinker.Step> getPattern() {
        return new ArrayList<Blinker.Step>(currentSteps);
    }

    protected void resendCurrentPattern() {
        sendLEDPatternSteps(currentSteps);
    }

    @Override
    public synchronized void pushPattern(Collection<Blinker.Step> steps) {
        internalPushPattern(steps);
    }

    protected void internalPushPattern(Collection<Blinker.Step> steps) {
        previousSteps.push(currentSteps);
        setPattern(steps);
    }

    @Override
    public synchronized boolean patternStackNotEmpty() {
        return !previousSteps.isEmpty();
    }

    @Override
    public synchronized boolean popPattern() {
        if (previousSteps.isEmpty()) {
            setPattern(null);
            return false;
        }
        setPattern(previousSteps.pop());
        return true;
    }

    void sendLEDPatternSteps(Collection<Blinker.Step> steps) {
        // the simulated hub's LED is the pattern itself (getPattern)
    }

    @Override
    public boolean isParent() {
        return isParent;
    }

    // ------------------------------------------------------------------------------------------------ start-up

    public void pingAndQueryKnownInterfacesAndEtc() throws RobotCoreException, InterruptedException {
    }

    protected void initializeLEDS() {
    }

    protected void initializeDebugLogging() throws RobotCoreException, InterruptedException {
    }

    protected void pingInitialContact() throws RobotCoreException, InterruptedException {
    }

    // ------------------------------------------------------------------------------------------------ wire protocol

    @Override
    public void validateCommand(LynxMessage lynxMessage) throws LynxUnsupportedCommandException {
        throw notSimulated("validateCommand");
    }

    @Override
    public boolean isCommandSupported(Class<? extends LynxCommand> command) {
        return false;
    }

    protected boolean queryInterface(LynxInterface theInterface) throws InterruptedException {
        return false;
    }

    @Override
    public LynxInterface getInterface(String interfaceName) {
        return interfacesQueried.get(interfaceName);
    }

    protected void ping() {
    }

    protected void ping(boolean initialPing) throws RobotCoreException, InterruptedException, LynxNackException {
    }

    protected int getMsModulePingInterval() {
        return 1950;
    }

    @Override
    public void resetPingTimer(LynxMessage message) {
    }

    protected void startPingTimer() {
    }

    protected void stopPingTimer(boolean wait) {
    }

    protected void startFtdiResetWatchdog() {
    }

    protected void stopFtdiResetWatchdog() {
    }

    protected void stopFtdiResetWatchdog(boolean disengaging) {
    }

    protected void setFtdiResetWatchdog(boolean enabled) {
        ftdiResetWatchdogActive = enabled;
    }

    protected void startExecutor() {
    }

    protected void stopExecutor() {
    }

    // ------------------------------------------------------------------------------------------------ bulk caching

    /** A fresh bulk read of the hub (motor encoders and velocities, busy, over-current, digital inputs). */
    public BulkData getBulkData() {
        warnIfClosed();
        BulkData data = new BulkData(sim().bulkRead(), this, false);
        synchronized (bulkCachingLock) {
            lastBulkData = data;
        }
        return data;
    }

    public BulkCachingMode getBulkCachingMode() {
        synchronized (bulkCachingLock) {
            return bulkCachingMode;
        }
    }

    /** As the SDK: switching to OFF drops the cache; switching between AUTO and MANUAL keeps it. */
    public void setBulkCachingMode(BulkCachingMode mode) {
        warnIfClosed();
        synchronized (bulkCachingLock) {
            if (mode == BulkCachingMode.OFF) {
                lastBulkData = null;
                bulkCachingHistory.clear();
            }
            bulkCachingMode = mode;
        }
        sim().setBulkCachingMode(mode);
    }

    public void clearBulkCache() {
        synchronized (bulkCachingLock) {
            lastBulkData = null;
            bulkCachingHistory.clear();
        }
        sim().clearBulkCache();
    }

    BulkData recordBulkCachingCommandIntent(LynxDekaInterfaceCommand<?> command) {
        return recordBulkCachingCommandIntent(command, "");
    }

    BulkData recordBulkCachingCommandIntent(LynxDekaInterfaceCommand<?> command, String tag) {
        throw notSimulated("recordBulkCachingCommandIntent (FIRST's Lynx controllers do not run in the simulator)");
    }

    // ------------------------------------------------------------------------------------------------ power

    public void failSafe() throws RobotCoreException, InterruptedException, LynxNackException {
    }

    @Override
    public void attemptFailSafeAndIgnoreErrors() {
    }

    public void enablePhoneCharging(boolean enable) throws RobotCoreException, InterruptedException, LynxNackException {
    }

    public boolean isPhoneChargingEnabled() throws RobotCoreException, InterruptedException, LynxNackException {
        return false;
    }

    /** The hub's total current draw. */
    public double getCurrent(CurrentUnit unit) {
        sim().adcRead(); // each ADC value is its own hub command, as on a robot
        return unit.convert(sim().current(), CurrentUnit.AMPS);
    }

    public double getGpioBusCurrent(CurrentUnit unit) {
        sim().adcRead();
        return unit.convert(sim().gpioBusCurrent(), CurrentUnit.AMPS);
    }

    public double getI2cBusCurrent(CurrentUnit unit) {
        sim().adcRead();
        return unit.convert(sim().i2cBusCurrent(), CurrentUnit.AMPS);
    }

    /** The battery voltage at the hub. */
    public double getInputVoltage(VoltageUnit unit) {
        sim().adcRead();
        return unit.convert(sim().inputVoltage(), VoltageUnit.VOLTS);
    }

    public double getAuxiliaryVoltage(VoltageUnit unit) {
        sim().adcRead();
        return unit.convert(sim().auxiliaryVoltage(), VoltageUnit.VOLTS);
    }

    public double getTemperature(TempUnit unit) {
        sim().adcRead();
        return unit.fromCelsius(sim().temperature());
    }

    public LynxModuleImuType getImuType() {
        return isParent ? LynxModuleImuType.BHI260 : LynxModuleImuType.NONE;
    }

    public void setDebug(DebugGroup group, DebugVerbosity verbosity) throws InterruptedException {
    }

    public <T> T acquireI2cLockWhile(Supplier<T> supplier) throws InterruptedException, RobotCoreException, LynxNackException {
        synchronized (i2cLock) {
            return supplier.get();
        }
    }

    @Override
    public void acquireNetworkTransmissionLock(LynxMessage message) throws InterruptedException {
    }

    @Override
    public void releaseNetworkTransmissionLock(LynxMessage message) throws InterruptedException {
    }

    @Override
    public void sendCommand(LynxMessage command) throws InterruptedException, LynxUnsupportedCommandException {
        throw notSimulated("sendCommand");
    }

    @Override
    public void retransmit(LynxMessage message) throws InterruptedException {
        throw notSimulated("retransmit");
    }

    @Override
    public void finishedWithMessage(LynxMessage message) {
    }

    public void pretendFinishExtantCommands() throws InterruptedException {
    }

    public void onIncomingDatagramReceived(LynxDatagram datagram) {
    }

    public void abandonUnfinishedCommands() {
        unfinishedCommands.clear();
    }

    protected void nackUnfinishedCommands() {
    }

    private UnsupportedOperationException notSimulated(String what) {
        return new UnsupportedOperationException("Kinetic simulator: LynxModule." + what + " is not simulated (the hub's "
                + "wire protocol); use the SDK's device classes instead");
    }

    // ------------------------------------------------------------------------------------------------ nested types

    /** How the module caches bulk reads; see {@link SimHub} for what each mode does. */
    public enum BulkCachingMode {
        OFF, MANUAL, AUTO
    }

    /** One bulk read of the hub: what each motor port and digital channel read at that moment. */
    public static class BulkData {
        private final Map<String, Object> values;
        private final boolean fake;
        private final LynxModule module;

        BulkData(Map<String, Object> values, LynxModule module, boolean fake) {
            this.values = values == null ? Collections.<String, Object>emptyMap() : values;
            this.module = module;
            this.fake = fake;
        }

        private Object find(String prefix, int port, String what) {
            String suffix = "." + port + (what == null ? "" : "." + what);
            for (Map.Entry<String, Object> e : values.entrySet()) {
                if (e.getKey().startsWith(prefix) && e.getKey().endsWith(suffix)) return e.getValue();
            }
            return null;
        }

        public boolean getDigitalChannelState(int digitalInputZ) {
            Object v = find("digital", digitalInputZ, null);
            return v instanceof Boolean ? (Boolean) v : false;
        }

        public int getMotorCurrentPosition(int motorZ) {
            Object v = find("motor", motorZ, "position");
            return v instanceof Integer ? (Integer) v : 0;
        }

        public int getMotorVelocity(int motorZ) {
            Object v = find("motor", motorZ, "velocity");
            return v instanceof Integer ? (Integer) v : 0;
        }

        public boolean isMotorBusy(int motorZ) {
            Object v = find("motor", motorZ, "busy");
            return v instanceof Boolean ? (Boolean) v : false;
        }

        public boolean isMotorOverCurrent(int motorZ) {
            Object v = find("motor", motorZ, "overCurrent");
            return v instanceof Boolean ? (Boolean) v : false;
        }

        /** Analog inputs are simulated in FS7; until then they read 0 V. */
        public double getAnalogInputVoltage(int inputZ) {
            return getAnalogInputVoltage(inputZ, VoltageUnit.VOLTS);
        }

        public double getAnalogInputVoltage(int inputZ, VoltageUnit unit) {
            Object v = find("analog", inputZ, null);
            double volts = v instanceof Number ? ((Number) v).doubleValue() : 0.0;
            return unit.convert(volts, VoltageUnit.VOLTS);
        }

        public boolean isFake() {
            return fake;
        }
    }

    /** What the module's LED shows when idle and when the Driver Station asks it to identify itself. */
    public interface BlinkerPolicy {
        List<Blinker.Step> getIdlePattern(LynxModule module);

        List<Blinker.Step> getVisuallyIdentifyPattern(LynxModule module);
    }

    public static class BreathingBlinkerPolicy implements BlinkerPolicy {
        public BreathingBlinkerPolicy() {
        }

        @Override
        public List<Blinker.Step> getIdlePattern(LynxModule module) {
            List<Blinker.Step> steps = new ArrayList<Blinker.Step>();
            steps.add(new Blinker.Step(0x00FF00, 1, java.util.concurrent.TimeUnit.SECONDS));
            return steps;
        }

        @Override
        public List<Blinker.Step> getVisuallyIdentifyPattern(LynxModule module) {
            List<Blinker.Step> steps = new ArrayList<Blinker.Step>();
            steps.add(new Blinker.Step(0x00FFFF, 150, java.util.concurrent.TimeUnit.MILLISECONDS));
            steps.add(new Blinker.Step(0x000000, 75, java.util.concurrent.TimeUnit.MILLISECONDS));
            return steps;
        }
    }

    /** The SDK's default: green, then one blue blink per module address. */
    public static class CountModuleAddressBlinkerPolicy extends BreathingBlinkerPolicy {
        public CountModuleAddressBlinkerPolicy() {
        }

        @Override
        public List<Blinker.Step> getIdlePattern(LynxModule module) {
            List<Blinker.Step> steps = new ArrayList<Blinker.Step>();
            steps.add(new Blinker.Step(0x00FF00, 4, java.util.concurrent.TimeUnit.SECONDS));
            int count = Math.min(module.getModuleAddress(), 8);
            for (int i = 0; i < count; i++) {
                steps.add(new Blinker.Step(0x0000FF, 500, java.util.concurrent.TimeUnit.MILLISECONDS));
                steps.add(new Blinker.Step(0x000000, 500, java.util.concurrent.TimeUnit.MILLISECONDS));
            }
            return steps;
        }
    }

    public enum DebugGroup {
        NONE(0), MAIN(1), TOHOST(2), FROMHOST(3), ADC(4), PWMSERVO(5), MODULELED(6), DIGITALIO(7), I2C(8),
        MOTOR0(9), MOTOR1(10), MOTOR2(11), MOTOR3(12);

        public final byte bVal;

        DebugGroup(int value) {
            this.bVal = (byte) value;
        }

        public static DebugGroup fromInt(int b) {
            for (DebugGroup g : values()) if (g.bVal == (byte) b) return g;
            return NONE;
        }
    }

    public enum DebugVerbosity {
        OFF(0), LOW(1), MEDIUM(2), HIGH(3);

        public final byte bVal;

        DebugVerbosity(int value) {
            this.bVal = (byte) value;
        }

        public static DebugVerbosity fromInt(int b) {
            for (DebugVerbosity v : values()) if (v.bVal == (byte) b) return v;
            return OFF;
        }
    }

    /** A Lynx message class and its constructor (the wire protocol's table; empty on the simulator). */
    protected static class MessageClassAndCtor {
        public Class<? extends LynxMessage> clazz;
        public Constructor<? extends LynxMessage> ctor;

        protected MessageClassAndCtor() {
        }

        public void assignCtor() throws NoSuchMethodException {
            ctor = clazz.getConstructor(LynxModuleIntf.class);
        }
    }
}
