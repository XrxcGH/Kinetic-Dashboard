// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.AnalogReadings;
import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceLinks;
import com.kinetic.core.DeviceProvider;
import com.kinetic.core.GamepadFeedback;
import com.kinetic.core.GamepadSink;
import com.kinetic.core.GamepadSnapshot;
import com.kinetic.core.GamepadSource;
import com.kinetic.core.GamepadState;
import com.kinetic.core.HardwareMonitor;
import com.kinetic.core.HubMonitor;
import com.kinetic.core.OpModeControl;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Tunables;
import com.qualcomm.ftccommon.configuration.RobotConfigFile;
import com.qualcomm.ftccommon.configuration.RobotConfigFileManager;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.lynx.LynxUsbDevice;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpMode;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerNotifier;
import com.qualcomm.robotcore.hardware.AnalogInput;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.ColorSensor;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.Gamepad;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.LED;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;
import com.qualcomm.robotcore.hardware.VoltageSensor;
import com.qualcomm.robotcore.util.ElapsedTime;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;
import org.firstinspires.ftc.robotcore.internal.system.AppUtil;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

/**
 * FTC implementation of the Kinetic platform hooks, bound to one event loop's OpModeManagerImpl. Also the OpMode
 * listener (the SDK keeps listeners in a WeakReferenceSet, so {@link KineticHooks} holds this object strongly).
 *
 * Hardware is always enumerated with {@code HardwareMap.unsafeIterable()} when the SDK has it: there the regular
 * iterator logs a warning and initializes every lazily initialized I2C device, which Kinetic must never trigger.
 *
 * Device classes that only newer SDKs or vendors provide (Limelight 3A, goBILDA Pinpoint) are recognized by class name,
 * never imported, so this compiles and runs on every SDK Kinetic supports.
 */
final class FtcPlatform implements OpModeControl, DeviceProvider, HardwareMonitor, HubMonitor, GamepadSink,
        GamepadSource, GamepadFeedback.Platform, OpModeManagerNotifier.Notifications {

    private final OpModeManagerImpl manager;
    private final KineticCore core;
    /** Hub health: identity, readings, warnings, and the device-to-hub map. */
    private final FtcHubs hubs = new FtcHubs(this);
    private volatile String lastName;
    private volatile KineticTelemetry currentTelemetry;
    /** The analog inputs' read rate (at most 5 Hz); the hardware monitor thread only. */
    private final AnalogReadings analog = new AnalogReadings();

    FtcPlatform(OpModeManagerImpl manager, KineticCore core) {
        this.manager = manager;
        this.core = core;
        // the app's classes for Kinetic.tunablesFromAnnotations
        core.tunables().setAppClasses(DexClasses.INSTANCE);
        GamepadFeedback.setPlatform(this); // the newest event loop's platform reads and cues the gamepads
    }

    // class enumeration for Kinetic.tunablesFromAnnotations
    /**
     * Lists the app's own classes from its dex, the route FTC Dashboard uses ({@code dalvik.system.DexFile} on the
     * app's package code path, by reflection, because the class is deprecated). Library packages are skipped
     * ({@link Tunables#scanSkips}), and classes are loaded without running their static initializers. Called once, on
     * Kinetic's background search thread. Not yet hub-tested on SDK 11 and 12.
     */
    static final class DexClasses implements Tunables.AppClasses {
        static final DexClasses INSTANCE = new DexClasses();

        private DexClasses() {
        }

        @Override
        public Iterable<Class<?>> list() throws Exception {
            String path = AppUtil.getInstance().getApplication().getPackageCodePath();
            Class<?> dexClass = Class.forName("dalvik.system.DexFile");
            Object dex = dexClass.getConstructor(String.class).newInstance(path);
            List<Class<?>> out = new ArrayList<Class<?>>();
            try {
                Enumeration<?> names = (Enumeration<?>) dexClass.getMethod("entries").invoke(dex);
                ClassLoader loader = FtcPlatform.class.getClassLoader();
                while (names.hasMoreElements()) {
                    Object n = names.nextElement();
                    if (!(n instanceof String) || Tunables.scanSkips((String) n)) continue;
                    try {
                        out.add(Class.forName((String) n, false, loader));
                    } catch (Throwable ignored) {
                        // a class that cannot load (a missing optional library) is not the team's @Config class
                    }
                }
            } finally {
                try {
                    dexClass.getMethod("close").invoke(dex);
                } catch (Throwable ignored) {
                    // closing is best effort
                }
            }
            return out;
        }
    }

    OpModeManagerImpl manager() {
        return manager;
    }

    FtcHubs hubs() {
        return hubs;
    }

    HardwareMap hardwareMap() {
        try {
            return manager.getHardwareMap();
        } catch (Throwable t) {
            return null;
        }
    }

    // ------------------------------------------------------------------------------------------------ OpMode list

    static String flavorOf(OpModeMeta.Flavor f) {
        if (f == OpModeMeta.Flavor.AUTONOMOUS) return "AUTONOMOUS";
        if (f == OpModeMeta.Flavor.SYSTEM) return "SYSTEM";
        return "TELEOP"; // TELEOP and UTILITY
    }

    @Override
    public List<OpModeInfo> listOpModes() {
        List<OpModeInfo> out = new ArrayList<OpModeInfo>();
        List<OpModeMeta> metas = RegisteredOpModes.getInstance().getOpModes();
        for (OpModeMeta m : metas) {
            if (m == null || m.name == null) continue;
            if (m.flavor == OpModeMeta.Flavor.SYSTEM || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(m.name)) continue;
            String group = m.group == null || OpModeMeta.DefaultGroup.equals(m.group) ? "" : m.group;
            out.add(new OpModeInfo(m.name, group, flavorOf(m.flavor), m.source == null ? null : m.source.name(),
                    autoTransitionOf(m)));
        }
        return out;
    }

    // autoTransition from the SDK's OpMode metadata
    /** Marks {@link #autoTransitionField} as looked up (a missing field is looked up once, not on every list). */
    private static volatile boolean autoTransitionLooked;
    private static volatile Field autoTransitionField;

    /**
     * The TeleOp an Autonomous preselects when it ends ({@code OpModeMeta.autoTransition}, read by reflection because
     * not every SDK Kinetic supports has it), or null when it has none, the field is missing, or the read fails. An
     * empty value stays null ({@link OpModeInfo} drops it). Never throws.
     */
    static String autoTransitionOf(OpModeMeta m) {
        try {
            if (!autoTransitionLooked) {
                Field f = null;
                try {
                    f = OpModeMeta.class.getField("autoTransition");
                    if (f.getType() != String.class) f = null;
                } catch (Throwable ignored) {
                    // this SDK has no autoTransition
                }
                autoTransitionField = f;
                autoTransitionLooked = true;
            }
            Field f = autoTransitionField;
            if (f == null || m == null) return null;
            Object v = f.get(m);
            if (!(v instanceof String)) return null;
            String s = ((String) v).trim();
            return s.isEmpty() ? null : s;
        } catch (Throwable t) {
            return null;
        }
    }

    /** Re-reads the OpMode list in the background (waits for registration to finish) and publishes it. */
    void refreshOpModesAsync() {
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    RegisteredOpModes.getInstance().waitOpModesRegistered();
                    core.setOpModes(listOpModes());
                } catch (Throwable e) {
                    core.logInternal("warn", "Cannot list the OpModes: " + e);
                }
            }
        }, "kinetic-opmodes");
        t.setDaemon(true);
        t.start();
    }

    // ------------------------------------------------------------------------------------------------ OpModeControl

    @Override
    public void init(String name) {
        manager.initOpMode(name);
    }

    /**
     * The SDK's START has no name: it starts the OpMode of an INIT that is queued or under way, also one from the Driver
     * Station that no listener has heard of yet.
     */
    @Override
    public String start(String name) {
        String next = nextOrActive();
        if (!name.equals(next)) return next;
        manager.startActiveOpMode();
        next = nextOrActive();
        if (name.equals(next)) return null;
        dropQueuedStart(); // an INIT from the Driver Station came between the check and START
        return next;
    }

    private static Object sdkField(Object o, Class<?> c, String field) throws Exception {
        Field f = c.getDeclaredField(field);
        f.setAccessible(true);
        return f.get(o);
    }

    private Object queued() throws Exception {
        return ((AtomicReference<?>) sdkField(manager, OpModeManagerImpl.class, "nextOpModeState")).get();
    }

    /** Reads the fields of SDK 12.0.0; null when this SDK has others. */
    @Override
    public String nextOpMode() {
        try {
            Object queued = queued();
            Object meta = queued == null ? null : sdkField(queued, queued.getClass(), "queuedOpModeMetadata");
            if (meta == null && Boolean.TRUE.equals(sdkField(manager, OpModeManagerImpl.class, "opModeSwapNeeded"))) {
                meta = sdkField(manager, OpModeManagerImpl.class, "queuedOpModeMetadata");
            }
            return meta != null ? ((OpModeMeta) meta).name : activeOrStop();
        } catch (Throwable t) {
            core.logInternal("warn", "With this FTC SDK, START cannot see an INIT that is still under way: " + t);
            return null;
        }
    }

    private String nextOrActive() {
        String next = nextOpMode();
        return next == null ? activeOrStop() : next;
    }

    private String activeOrStop() {
        String active = manager.getActiveOpModeName();
        return active == null ? OpModeManagerImpl.DEFAULT_OP_MODE_NAME : active;
    }

    /** Takes only START out of the queue: a STOP or an INIT that came meanwhile stays. */
    private void dropQueuedStart() {
        try {
            Object queued = queued();
            if (queued == null) return;
            Field f = queued.getClass().getDeclaredField("callToStartNeeded");
            f.setAccessible(true);
            f.set(queued, Boolean.FALSE);
        } catch (Throwable t) {
            core.logInternal("warn", "START could not be taken back: " + t);
        }
    }

    @Override
    public void stop() {
        // exactly what the Driver Station's STOP button does (handled on the event loop thread)
        manager.initOpMode(OpModeManagerImpl.DEFAULT_OP_MODE_NAME);
    }

    // ------------------------------------------------------------------------------------------------ listener

    private String activeName(OpMode opMode) {
        String n = null;
        try {
            n = manager.getActiveOpModeName();
        } catch (Throwable ignored) {
        }
        if (n == null || n.isEmpty()) n = opMode == null ? null : opMode.getClass().getSimpleName();
        return n;
    }

    @Override
    public void onOpModePreInit(OpMode opMode) {
        installPads(opMode);
        try {
            String name = activeName(opMode);
            if (name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) {
                currentTelemetry = null;
                core.setOpModeState(null, "STOPPED");
                return;
            }
            lastName = name;
            hubs.resetMinimums();
            KineticHooks.updateLimelightHost();
            if (core.off()) {
                // competition mode: the OpMode keeps the SDK's own telemetry object (zero overhead)
                currentTelemetry = null;
            } else if (opMode != null && opMode.telemetry != null && !(opMode.telemetry instanceof KineticTelemetry)) {
                KineticTelemetry w = new KineticTelemetry(opMode.telemetry, name, core);
                opMode.telemetry = w;
                currentTelemetry = w;
            } else if (opMode != null && opMode.telemetry instanceof KineticTelemetry) {
                currentTelemetry = (KineticTelemetry) opMode.telemetry;
            }
            core.setOpModeState(name, "INIT");
            core.refreshDevices();
            refreshOpModesAsync();
        } catch (Throwable t) {
            core.logInternal("error", "onOpModePreInit failed: " + t);
        }
    }

    @Override
    public void onOpModePreStart(OpMode opMode) {
        try {
            String name = activeName(opMode);
            if (name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) return;
            lastName = name;
            KineticTelemetry w = currentTelemetry;
            if (opMode != null && opMode.telemetry instanceof KineticTelemetry) w = (KineticTelemetry) opMode.telemetry;
            if (w != null) w.onStart();
            core.setOpModeState(name, "RUNNING");
        } catch (Throwable t) {
            core.logInternal("error", "onOpModePreStart failed: " + t);
        }
    }

    @Override
    public void onOpModePostStop(OpMode opMode) {
        try {
            String name = activeName(opMode);
            if (name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) {
                // the idle OpMode stopped (or the name is already gone): only report if we still think one runs
                if ("STOPPED".equals(core.opModeState())) return;
                name = lastName;
            }
            if (name == null) return;
            currentTelemetry = null;
            core.setOpModeState(name, "STOPPED");
        } catch (Throwable t) {
            core.logInternal("error", "onOpModePostStop failed: " + t);
        }
    }

    // ------------------------------------------------------------------------------------------------ devices

    static String typeOf(HardwareDevice d) {
        if (d instanceof DcMotor) return "DcMotor";
        if (d instanceof CRServo) return "CRServo";
        if (d instanceof Servo) return "Servo";
        String cn = d.getClass().getName();
        if (isLimelight(cn)) return "Limelight";
        if (cn.contains("Pinpoint")) return "Pinpoint";
        if (d instanceof IMU) return "IMU";
        if (d instanceof VoltageSensor) return "VoltageSensor";
        if (d instanceof ColorSensor) return "ColorSensor";
        if (d instanceof DistanceSensor) return "DistanceSensor";
        if (d instanceof TouchSensor) return "TouchSensor";
        if (d instanceof AnalogInput) return "AnalogInput";
        if (d instanceof DigitalChannel) return "DigitalChannel";
        if (d instanceof LED) return "LED";
        if (d instanceof WebcamName) return "Webcam";
        if (d instanceof LynxModule) return "LynxModule";
        return "Other";
    }

    private static int rank(String type) {
        if ("VoltageSensor".equals(type)) return 1;
        if ("Other".equals(type)) return 0;
        return 2;
    }

    static String nameOf(HardwareMap hm, HardwareDevice d) {
        Set<String> names = hm.getNamesOf(d);
        if (names == null || names.isEmpty()) return null;
        return names.iterator().next();
    }

    /** The Limelight 3A driver class (com.qualcomm.hardware.limelightvision.Limelight3A, SDK 10.0 and newer). */
    static boolean isLimelight(String className) {
        return className != null && className.endsWith(".Limelight3A");
    }

    /**
     * Whether the hardware map holds a Limelight 3A: TRUE or FALSE once it holds any device, null while it is empty
     * (the configuration is not loaded yet, or has no devices at all).
     */
    static Boolean limelightConfigured(List<HardwareDevice> devices) {
        if (devices == null || devices.isEmpty()) return null;
        for (HardwareDevice d : devices) {
            if (d != null && isLimelight(d.getClass().getName())) return Boolean.TRUE;
        }
        return Boolean.FALSE;
    }

    private static volatile boolean unsafeIterableLookedUp;
    private static volatile Method unsafeIterable;

    /**
     * hm.unsafeIterable() when the SDK has it (it skips the lazy I2C initialization the regular iterator triggers);
     * the map itself on older SDKs, which initialize every device when the configuration loads anyway.
     */
    @SuppressWarnings("unchecked")
    private static Iterable<HardwareDevice> iterableOf(HardwareMap hm) throws Exception {
        if (!unsafeIterableLookedUp) {
            Method m = null;
            try {
                m = HardwareMap.class.getMethod("unsafeIterable");
            } catch (Throwable ignored) {
            }
            unsafeIterable = m;
            unsafeIterableLookedUp = true;
        }
        Method m = unsafeIterable;
        return m != null ? (Iterable<HardwareDevice>) m.invoke(hm) : hm;
    }

    /** Devices of the hardware map, without initializing anything. */
    static List<HardwareDevice> devicesOf(HardwareMap hm) {
        List<HardwareDevice> out = new ArrayList<HardwareDevice>();
        if (hm == null) return out;
        try {
            Iterator<HardwareDevice> it = iterableOf(hm).iterator();
            while (it.hasNext()) {
                HardwareDevice d = it.next();
                if (d != null) out.add(d);
            }
        } catch (Throwable ignored) {
            // the configuration is being (re)loaded; try again later
        }
        return out;
    }

    @Override
    public List<DeviceInfo> listDevices() {
        HardwareMap hm = hardwareMap();
        Map<String, DeviceInfo> byName = new LinkedHashMap<String, DeviceInfo>();
        if (hm == null) return new ArrayList<DeviceInfo>();
        for (HardwareDevice d : devicesOf(hm)) {
            try {
                // the SDK's own entry for a hub's USB connection ("Control Hub Portal"): not a device anyone's code uses
                if (d instanceof LynxUsbDevice || DeviceLinks.sdkPortal(d.getClass().getName())) continue;
                String name = nameOf(hm, d);
                if (name == null) continue;
                String type = typeOf(d);
                DeviceInfo prev = byName.get(name);
                if (prev != null && rank(prev.type) >= rank(type)) continue;
                String conn = null;
                try {
                    conn = d.getConnectionInfo();
                } catch (Throwable ignored) {
                }
                Integer port = null;
                try {
                    if (d instanceof DcMotor) port = ((DcMotor) d).getPortNumber();
                    else if (d instanceof CRServo) port = ((CRServo) d).getPortNumber();
                    else if (d instanceof Servo) port = ((Servo) d).getPortNumber();
                } catch (Throwable ignored) {
                }
                DeviceInfo info = new DeviceInfo(name, type, d.getClass().getName(), conn, port);
                if (d instanceof LynxModule) {
                    // the firmware read is a hub command: none in competition mode
                    info.hub = hubs.identity(d, !core.off());
                } else if (d instanceof DcMotor || d instanceof Servo || d instanceof CRServo) {
                    info.hubName = hubs.hubOf(d);
                } else {
                    // I2C, analog, and digital devices: their hub (and I2C bus) from the connection text; a network
                    // device on USB (a Limelight 3A), an Ethernet device, or a USB device says so
                    info.link = DeviceLinks.link(conn);
                    if (info.link == null && DeviceLinks.module(conn) != null) {
                        info.hubName = hubs.hubOf(d);
                        info.bus = DeviceLinks.i2cBus(conn);
                    }
                }
                byName.put(name, info);
            } catch (Throwable ignored) {
                // skip this device
            }
        }
        return new ArrayList<DeviceInfo>(byName.values());
    }

    @Override
    public String configName() {
        try {
            RobotConfigFile f = new RobotConfigFileManager().getActiveConfig();
            return f == null ? null : f.getName();
        } catch (Throwable t) {
            return null;
        }
    }

    /** Devices of the current hardware map (empty until the configuration is loaded). */
    List<HardwareDevice> devices() {
        return devicesOf(hardwareMap());
    }

    /** Lowest voltage of all voltage sensors (hubs) among the given devices, or NaN. */
    static double batteryVolts(List<HardwareDevice> devices) {
        double min = Double.NaN;
        for (HardwareDevice d : devices) {
            if (!(d instanceof VoltageSensor)) continue;
            try {
                double v = ((VoltageSensor) d).getVoltage();
                if (v > 0.5 && !Double.isNaN(v) && (Double.isNaN(min) || v < min)) min = v;
            } catch (Throwable ignored) {
            }
        }
        return min;
    }

    // ------------------------------------------------------------------------------------------------ monitor

    /**
     * One per-device pass: motors (power, position, velocity, and current when {@code includeCurrent}), servos, and
     * analog inputs ({@code HW/<name>/voltage} in volts, at most 5 times a second: {@link AnalogReadings}). Each read is
     * caught on its own; a failed read publishes nothing.
     */
    @Override
    public void sample(KineticCore core, boolean includeCurrent) {
        HardwareMap hm = hardwareMap();
        if (hm == null) return;
        boolean readAnalog = analog.due(System.nanoTime());
        for (HardwareDevice d : devicesOf(hm)) {
            String name;
            try {
                name = nameOf(hm, d);
            } catch (Throwable t) {
                continue;
            }
            if (name == null) continue;
            String p = "HW/" + name + "/";
            if (d instanceof DcMotor) {
                DcMotor m = (DcMotor) d;
                try {
                    core.putHardware(p + "power", m.getPower());
                } catch (Throwable ignored) {
                }
                try {
                    core.putHardware(p + "position", m.getCurrentPosition());
                } catch (Throwable ignored) {
                }
                if (d instanceof DcMotorEx) {
                    DcMotorEx mx = (DcMotorEx) d;
                    try {
                        core.putHardware(p + "velocity", mx.getVelocity());
                    } catch (Throwable ignored) {
                    }
                    if (includeCurrent) {
                        try {
                            core.putHardware(p + "current", mx.getCurrent(CurrentUnit.AMPS));
                        } catch (Throwable ignored) {
                        }
                    }
                }
            } else if (d instanceof CRServo) {
                try {
                    core.putHardware(p + "power", ((CRServo) d).getPower());
                } catch (Throwable ignored) {
                }
            } else if (d instanceof Servo) {
                try {
                    core.putHardware(p + "position", ((Servo) d).getPosition());
                } catch (Throwable ignored) {
                }
            } else if (readAnalog && d instanceof AnalogInput) {
                double v;
                try {
                    v = ((AnalogInput) d).getVoltage();
                } catch (Throwable t) {
                    v = Double.NaN;
                }
                AnalogReadings.put(core, name, v);
            }
        }
    }

    /** The hub pass (KineticCore decides the rate: at most 2 Hz, slow readings on every 4th pass). */
    @Override
    public void sampleHubs(KineticCore core, boolean slow) {
        hubs.sample(core, slow);
    }

    // ------------------------------------------------------------------------------------------------ gamepad

    /** The gamepads that Kinetic put in the place of the SDK's; null when this SDK did not let it. */
    private volatile LaptopPad pad1, pad2;
    private volatile boolean padsFailed;

    /**
     * Puts a {@link LaptopPad} in the place of each of the SDK's two shared Gamepad objects and of the new OpMode's
     * fields. The SDK calls this before the OpMode's own code runs, so nothing holds the old objects yet. When an SDK
     * has other names, the gamepads stay as they are and {@link #apply} writes into them. In competition mode the new
     * OpMode gets plain Gamepad objects again.
     */
    private void installPads(OpMode op) {
        if (op == null || padsFailed) return;
        try {
            boolean off = core.off();
            if (off && pad1 == null) return;
            Field f = OpModeManagerImpl.class.getDeclaredField("eventLoopManager");
            f.setAccessible(true);
            Object events = f.get(manager);
            if (events == null) return;
            Gamepad[] shared = (Gamepad[]) events.getClass().getMethod("getOpModeGamepads").invoke(events);
            if (shared[0] instanceof LaptopPad != off && shared[1] instanceof LaptopPad != off) return;
            if (shared[0] != op.gamepad1 || shared[1] != op.gamepad2) return;
            Gamepad one = off ? new Gamepad() : new LaptopPad();
            Gamepad two = off ? new Gamepad() : new LaptopPad();
            one.copy(shared[0]);
            two.copy(shared[1]);
            // the SDK sets these two once per OpMode, before this call: rumble and lights go to this user's gamepad
            Method user = Gamepad.class.getMethod("setUserForEffects", byte.class);
            user.invoke(one, (byte) 1);
            user.invoke(two, (byte) 2);
            pad1 = off ? null : (LaptopPad) one;
            pad2 = off ? null : (LaptopPad) two;
            shared[0] = one;
            shared[1] = two;
            op.gamepad1 = one;
            op.gamepad2 = two;
        } catch (Throwable t) {
            padsFailed = true;
            core.logInternal("warn", "With this FTC SDK the laptop gamepad may not reach every loop of an OpMode: " + t);
        }
    }

    @Override
    public void apply(int slot, GamepadState s) {
        OpMode op = manager.getActiveOpMode();
        Gamepad target = op == null ? null : slot == 1 ? op.gamepad1 : op.gamepad2;
        LaptopPad pad = slot == 1 ? pad1 : pad2;
        if (pad != null && (s == null || target != pad)) pad.forget();
        if (s == null) {
            // The SDK hands the same Gamepad objects from one OpMode to the next, so a zero dropped while the OpMode
            // changes would leave the stick in the next one.  The Driver Station's OpMode has them too.
            if (target == null) throw new IllegalStateException("The OpMode is changing");
        } else {
            String name = manager.getActiveOpModeName();
            if (target == null || name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) {
                if (pad != null) pad.forget();
                return;
            }
        }
        long stamp = s == null ? 0 : System.nanoTime();
        if (slot == 1) injected1 = stamp;
        else injected2 = stamp;
        if (target == pad) {
            pad.laptop(s, s == null || op instanceof LinearOpMode);
            return;
        }
        Gamepad v = new Gamepad();
        v.copy(target); // keeps id, user, and type
        fill(v, s == null ? new GamepadState() : s);
        // copy() serializes and parses, which also updates the PS aliases, trigger flags, and edge detection
        target.copy(v);
    }

    /** Writes a virtual gamepad's sticks, triggers, and buttons into v. */
    static void fill(Gamepad v, GamepadState s) {
        v.left_stick_x = s.left_stick_x;
        v.left_stick_y = s.left_stick_y;
        v.right_stick_x = s.right_stick_x;
        v.right_stick_y = s.right_stick_y;
        v.left_trigger = s.left_trigger;
        v.right_trigger = s.right_trigger;
        v.a = s.a;
        v.b = s.b;
        v.x = s.x;
        v.y = s.y;
        v.dpad_up = s.dpad_up;
        v.dpad_down = s.dpad_down;
        v.dpad_left = s.dpad_left;
        v.dpad_right = s.dpad_right;
        v.left_bumper = s.left_bumper;
        v.right_bumper = s.right_bumper;
        v.back = s.back;
        v.start = s.start;
        v.guide = s.guide;
        v.left_stick_button = s.left_stick_button;
        v.right_stick_button = s.right_stick_button;
        try {
            v.refreshTimestamp();
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------------------------------------ gamepad feedback

    /**
     * When {@link #apply} last copied a Kinetic virtual gamepad into slot 1 or 2 (System.nanoTime; 0 = never or zeroed).
     * The core applies an enabled virtual gamepad every 20 ms, so a slot written in the last
     * {@link #INJECTED_RECENT_NANOS} is still driven by it.
     */
    private volatile long injected1, injected2;
    private static final long INJECTED_RECENT_NANOS = 200L * 1000000L;

    @Override
    public Object pad(int slot) {
        try {
            OpMode op = manager.getActiveOpMode();
            String name = manager.getActiveOpModeName();
            if (op == null || name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) return null;
            return slot == 1 ? op.gamepad1 : slot == 2 ? op.gamepad2 : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Button bits of an SDK gamepad (plain field reads, like {@link #sample}: never the edge getters), with
     * {@link GamepadFeedback#NOT_A_PERSON} for a synthetic gamepad or a slot a virtual gamepad drives, and
     * {@link GamepadFeedback#DISCONNECTED} for a gamepad with the unassociated id; -1 for any other object.
     */
    @Override
    public int buttons(Object pad) {
        if (!(pad instanceof Gamepad)) return -1;
        Gamepad g = (Gamepad) pad;
        int b = pressed(g);
        int id = ID == null ? 0 : readInt(ID, g);
        if (id == ID_SYNTHETIC || injected(g)) b |= GamepadFeedback.NOT_A_PERSON;
        if (id == ID_UNASSOCIATED) b |= GamepadFeedback.DISCONNECTED;
        return b;
    }

    /** The button bits of an SDK gamepad, by plain field reads. */
    static int pressed(Gamepad g) {
        int b = 0;
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_A, g.a);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_B, g.b);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_X, g.x);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_Y, g.y);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_UP, g.dpad_up);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_DOWN, g.dpad_down);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_LEFT, g.dpad_left);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_RIGHT, g.dpad_right);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_BUMPER, g.left_bumper);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_BUMPER, g.right_bumper);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_BACK, g.back);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_START, g.start);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_GUIDE, g.guide);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_STICK_BUTTON, g.left_stick_button);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_STICK_BUTTON, g.right_stick_button);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_TOUCHPAD, readBoolean(TOUCHPAD, g));
        return b;
    }

    /** True when g is the active OpMode's gamepad1 or gamepad2 and a virtual gamepad wrote it in the last 200 ms. */
    private boolean injected(Gamepad g) {
        long now = System.nanoTime();
        long t1 = injected1, t2 = injected2;
        if (t1 != 0 && now - t1 < INJECTED_RECENT_NANOS && g == pad(1)) return true;
        return t2 != 0 && now - t2 < INJECTED_RECENT_NANOS && g == pad(2);
    }

    /** The SDK's own timer since the last heartbeat (EventLoopManager.lastHeartbeatReceived); looked up once. */
    private Field linkEvents, linkTimer;
    private volatile boolean linkFailed;

    /** When the link is lost, the SDK itself ends the OpMode only 2 s after the last packet (SDK 12.0.0). */
    @Override
    public double linkAgeS() {
        if (linkFailed) return Double.NaN;
        try {
            if (linkTimer == null) {
                Field e = OpModeManagerImpl.class.getDeclaredField("eventLoopManager");
                Field t = e.getType().getDeclaredField("lastHeartbeatReceived");
                e.setAccessible(true);
                t.setAccessible(true);
                linkEvents = e;
                linkTimer = t;
            }
            Object events = linkEvents.get(manager);
            Object timer = events == null ? null : linkTimer.get(events);
            if (timer == null) return Double.NaN;
            ElapsedTime t = (ElapsedTime) timer;
            return t.startTime() == 0 ? Double.POSITIVE_INFINITY : t.seconds(); // 0 is the SDK's own "no heartbeat"
        } catch (Throwable t) {
            linkFailed = true;
            core.logInternal("warn", "With this FTC SDK a test guard cannot see that the Driver Station link was lost: " + t);
            return Double.NaN;
        }
    }

    /**
     * Rumble and light on an SDK gamepad (SDK 7 and later have both; a gamepad without a light ignores the color). A
     * Driver Station that cannot play an effect drops it. False for any other object or when the SDK call fails.
     */
    @Override
    public boolean cue(Object pad, GamepadFeedback.Cue cue) {
        if (!(pad instanceof Gamepad) || cue == null) return false;
        Gamepad g = (Gamepad) pad;
        try {
            g.setLedColor(cue.red, cue.green, cue.blue, cue.ledMs);
        } catch (Throwable ignored) {
            // no light on this gamepad or SDK: the rumble still plays
        }
        try {
            if (cue.blips > 0) g.rumbleBlips(cue.blips);
            else if (cue.rumbleMs > 0) g.rumble(cue.rumbleMs);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    // ------------------------------------------------------------------------------------------------ gamepad monitor

    /** Gamepad fields that not every SDK has (looked up once; null when missing). */
    private static final Field TOUCHPAD = gamepadField("touchpad");
    private static final Field FINGER_1 = gamepadField("touchpad_finger_1");
    private static final Field FINGER_2 = gamepadField("touchpad_finger_2");
    private static final Field FINGER_1_X = gamepadField("touchpad_finger_1_x");
    private static final Field FINGER_1_Y = gamepadField("touchpad_finger_1_y");
    private static final Field FINGER_2_X = gamepadField("touchpad_finger_2_x");
    private static final Field FINGER_2_Y = gamepadField("touchpad_finger_2_y");
    private static final Field TYPE = gamepadField("type");
    private static final Field ID = gamepadField("id");
    private static final int ID_UNASSOCIATED = -1, ID_SYNTHETIC = -2;

    private volatile boolean missingLogged;

    private static Field gamepadField(String name) {
        try {
            return Gamepad.class.getField(name);
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Fills a gamepad snapshot of the active OpMode's gamepad1 or gamepad2 for the app's Controllers page. Plain field
     * reads only (the fields are volatile; a torn read across fields is harmless for display).
     * <p>It must never call the SDK's edge getters (the "was pressed" and "was released" methods of each button): in
     * SDK 12 they read one shared latch per button that is cleared when read, so any extra caller would steal presses
     * from the team's code. It never reads the gamepad's timestamp either (the Driver Station's clock, not the robot's).
     */
    @Override
    public String sample(int slot, double[] out) {
        OpMode op = manager.getActiveOpMode();
        String name = manager.getActiveOpModeName();
        Gamepad g = null;
        if (op != null && name != null && !OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) {
            g = slot == 1 ? op.gamepad1 : op.gamepad2;
        }
        if (g == null) {
            GamepadSnapshot.clear(out);
            GamepadSnapshot.setFlag(out, GamepadSnapshot.FLAG_NO_OPMODE, true);
            return "";
        }
        if (!missingLogged) {
            missingLogged = true;
            if (TOUCHPAD == null || FINGER_1_X == null || TYPE == null || ID == null) {
                core.logInternal("info", "This SDK's Gamepad has no touchpad, type, or id field; the Controllers page"
                        + " shows 0 or nothing for them");
            }
        }
        int b = 0;
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_A, g.a);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_B, g.b);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_X, g.x);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_Y, g.y);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_UP, g.dpad_up);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_DOWN, g.dpad_down);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_LEFT, g.dpad_left);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_DPAD_RIGHT, g.dpad_right);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_BUMPER, g.left_bumper);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_BUMPER, g.right_bumper);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_BACK, g.back);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_START, g.start);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_GUIDE, g.guide);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_LEFT_STICK_BUTTON, g.left_stick_button);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_RIGHT_STICK_BUTTON, g.right_stick_button);
        boolean f1 = readBoolean(FINGER_1, g), f2 = readBoolean(FINGER_2, g);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_TOUCHPAD, readBoolean(TOUCHPAD, g));
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_TOUCHPAD_FINGER_1, f1);
        b = GamepadSnapshot.bit(b, GamepadSnapshot.BIT_TOUCHPAD_FINGER_2, f2);
        int id = ID == null ? 0 : readInt(ID, g);
        int flags = 0;
        flags = GamepadSnapshot.bit(flags, GamepadSnapshot.FLAG_ASSIGNED, id != ID_UNASSOCIATED);
        flags = GamepadSnapshot.bit(flags, GamepadSnapshot.FLAG_SYNTHETIC, id == ID_SYNTHETIC);
        GamepadSnapshot.pack(out, g.left_stick_x, g.left_stick_y, g.right_stick_x, g.right_stick_y, g.left_trigger,
                g.right_trigger, b,
                f1 ? readFloat(FINGER_1_X, g) : 0, f1 ? readFloat(FINGER_1_Y, g) : 0,
                f2 ? readFloat(FINGER_2_X, g) : 0, f2 ? readFloat(FINGER_2_Y, g) : 0, flags);
        return typeName(g);
    }

    private static boolean readBoolean(Field f, Gamepad g) {
        if (f == null) return false;
        try {
            return f.getBoolean(g);
        } catch (Throwable t) {
            return false;
        }
    }

    private static double readFloat(Field f, Gamepad g) {
        if (f == null) return 0;
        try {
            return f.getFloat(g);
        } catch (Throwable t) {
            return 0;
        }
    }

    private static int readInt(Field f, Gamepad g) {
        try {
            return f.getInt(g);
        } catch (Throwable t) {
            return 0;
        }
    }

    /** The SDK's Gamepad.Type name (XBOX_360, LOGITECH_F310, SONY_PS4, ...), or "" when unknown. */
    private static String typeName(Gamepad g) {
        if (TYPE == null) return "";
        try {
            Object t = TYPE.get(g);
            return t instanceof Enum ? ((Enum<?>) t).name() : "";
        } catch (Throwable e) {
            return "";
        }
    }
}
