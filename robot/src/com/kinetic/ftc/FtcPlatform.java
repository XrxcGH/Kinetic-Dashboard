package com.kinetic.ftc;

import com.kinetic.core.DeviceInfo;
import com.kinetic.core.DeviceProvider;
import com.kinetic.core.GamepadSink;
import com.kinetic.core.GamepadState;
import com.kinetic.core.HardwareMonitor;
import com.kinetic.core.OpModeControl;
import com.kinetic.core.OpModeInfo;
import com.kinetic.core.KineticCore;
import com.qualcomm.ftccommon.configuration.RobotConfigFile;
import com.qualcomm.ftccommon.configuration.RobotConfigFileManager;
import com.qualcomm.hardware.lynx.LynxModule;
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

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;
import org.firstinspires.ftc.robotcore.internal.opmode.RegisteredOpModes;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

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
final class FtcPlatform implements OpModeControl, DeviceProvider, HardwareMonitor, GamepadSink,
        OpModeManagerNotifier.Notifications {

    private final OpModeManagerImpl manager;
    private final KineticCore core;
    private volatile String lastName;
    private volatile KineticTelemetry currentTelemetry;

    FtcPlatform(OpModeManagerImpl manager, KineticCore core) {
        this.manager = manager;
        this.core = core;
    }

    OpModeManagerImpl manager() {
        return manager;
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
            out.add(new OpModeInfo(m.name, group, flavorOf(m.flavor), m.source == null ? null : m.source.name()));
        }
        return out;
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

    @Override
    public void start() {
        manager.startActiveOpMode();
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
        try {
            String name = activeName(opMode);
            if (name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) {
                currentTelemetry = null;
                core.setOpModeState(null, "STOPPED");
                return;
            }
            lastName = name;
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
                byName.put(name, new DeviceInfo(name, type, d.getClass().getName(), conn, port));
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

    @Override
    public void sample(KineticCore core, boolean includeCurrent) {
        HardwareMap hm = hardwareMap();
        if (hm == null) return;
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
            }
        }
    }

    // ------------------------------------------------------------------------------------------------ gamepad

    @Override
    public void apply(int slot, GamepadState s) {
        OpMode op = manager.getActiveOpMode();
        if (op == null) return;
        String name = manager.getActiveOpModeName();
        if (name == null || OpModeManagerImpl.DEFAULT_OP_MODE_NAME.equals(name)) return;
        Gamepad target = slot == 1 ? op.gamepad1 : op.gamepad2;
        if (target == null) return;
        Gamepad v = new Gamepad();
        v.copy(target); // keeps id, user, and type
        if (s == null) s = new GamepadState();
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
        // copy() serializes and parses, which also updates the PS aliases, trigger flags, and edge detection
        target.copy(v);
    }
}
