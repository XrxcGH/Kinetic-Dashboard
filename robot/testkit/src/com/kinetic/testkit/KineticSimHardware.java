package com.kinetic.testkit;

import com.kinetic.sim.physics.BatteryModel;
import com.kinetic.sim.physics.MotorModel;
import com.kinetic.sim.physics.SimMotor;
import com.kinetic.sim.physics.SimpleMotorPlant;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;

/**
 * FTC SDK hardware for JUnit tests on a laptop, backed by the Kinetic simulator's plants (MECHANISM-TOOLS-SPEC §5.1):
 * each device is a {@link java.lang.reflect.Proxy} that implements the SDK's own interface ({@code DcMotorEx},
 * {@code VoltageSensor}, {@code DigitalChannel}), so a mechanism's hardware IO code runs on them unchanged.
 *
 * <pre>
 *   KineticSimHardware hw = new KineticSimHardware();
 *   SimMotor m = hw.motor("arm", "gobilda-5203-117");                    // a catalog motor on a port named "arm"
 *   ArmPlant plant = hw.plant(new ArmPlant(0.3, 0.16, lo, hi, start, m)); // the physics it turns
 *   DcMotorEx motor = hw.get(DcMotorEx.class, "arm");                     // what hardwareMap.get would return
 *   SteppedRunner run = new SteppedRunner(hw, 0.02).install();           // simulated time is Kinetic's clock
 *   run.run(2.0, () -&gt; arm.update());                                  // team code, then 20 ms of physics
 * </pre>
 *
 * <p>There is no {@code HardwareMap}: the SDK's own needs a running robot app (its device lookup reads Android system
 * services), so code is handed its devices through its IO layer (the template's mechanism classes take an IO). Running
 * whole OpModes with a {@code hardwareMap} is the Kinetic FTC simulator's job.
 *
 * <p>Motors follow the simulator's run-mode rule ({@link SimMotor}): only RUN_WITHOUT_ENCODER moves a motor, and a
 * non-zero power in RUN_USING_ENCODER or RUN_TO_POSITION throws with a plain reason. Methods the testkit does not
 * simulate throw {@link UnsupportedOperationException} naming the method. One voltage sensor, {@link #HUB}, reads the
 * simulated battery.
 *
 * <p>Opt-in extras, off unless attached: a {@link DutyClamp} per motor ({@link #dutyClamp}) and {@link FuseGauge}s over
 * one or more motors ({@link #fuse}). With neither attached, every motor gets exactly the power team code set and the
 * plants step exactly as the simulator steps them.
 *
 * <p>The jar needs the Kinetic library on the classpath (every Kinetic team project has it) and, for the device proxies,
 * the FTC SDK (a TeamCode unit test has it). Java 8; not thread-safe (one test thread).
 */
public final class KineticSimHardware {
    /** The name of the voltage sensor every instance has (the hub's battery reading). */
    public static final String HUB = "Control Hub";
    /** Where the SDK's hardware interfaces live. */
    static final String SDK = "com.qualcomm.robotcore.hardware.";

    private static MotorModel.Catalog catalog;

    private final BatteryModel battery;
    private final Map<String, Object> devices = new LinkedHashMap<String, Object>();
    private final Map<String, Object> proxies = new LinkedHashMap<String, Object>();
    private final List<Port> ports = new ArrayList<Port>();
    private final List<SimpleMotorPlant> plants = new ArrayList<SimpleMotorPlant>();
    private final List<Fuse> fuses = new ArrayList<Fuse>();
    private long nanos;

    /** Hardware on a default simulated battery ({@link BatteryModel#BatteryModel()}). */
    public KineticSimHardware() {
        this(new BatteryModel());
    }

    /** Hardware on {@code battery}. */
    public KineticSimHardware(BatteryModel battery) {
        if (battery == null) throw new IllegalArgumentException("Simulated hardware needs a battery model.");
        this.battery = battery;
        voltageSensor(HUB);
    }

    // ------------------------------------------------------------------------------------------------ catalog

    /**
     * The motor catalog bundled in the jar (Kinetic's {@code app/shared/motorCatalog.json} when the jar was built), or
     * the simulator's built-in rows (tagged estimates) when it is missing.
     */
    public static synchronized MotorModel.Catalog catalog() {
        if (catalog == null) {
            InputStream in = KineticSimHardware.class.getResourceAsStream("motorCatalog.json");
            if (in == null) {
                catalog = MotorModel.Catalog.builtInOnly();
            } else {
                try {
                    catalog = MotorModel.Catalog.parse(readUtf8(in), "the testkit's motor catalog", null);
                } catch (IOException e) {
                    catalog = MotorModel.Catalog.builtInOnly();
                }
            }
        }
        return catalog;
    }

    private static String readUtf8(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            String s = new String(bo.toByteArray(), "UTF-8");
            return !s.isEmpty() && s.charAt(0) == 0xFEFF ? s.substring(1) : s;
        } finally {
            in.close();
        }
    }

    // ------------------------------------------------------------------------------------------------ building

    public BatteryModel battery() {
        return battery;
    }

    /**
     * A motor port named {@code name} with the catalog motor {@code motorId}. An unknown id gives the built-in fallback
     * motor, tagged an estimate ({@link SimMotor#isEstimate()}), under the asked id.
     */
    public SimMotor motor(String name, String motorId) {
        return motor(new SimMotor(name, catalog().get(motorId)));
    }

    /** A motor port named {@code name} with {@code model} plugged in. */
    public SimMotor motor(String name, MotorModel model) {
        return motor(new SimMotor(name, model));
    }

    /** Adds a port made elsewhere (for example with a custom encoder); its name is the device name. */
    public SimMotor motor(SimMotor port) {
        if (port == null) throw new IllegalArgumentException("A simulated motor is needed.");
        claim(port.name());
        Port p = new Port(port, ports.size());
        ports.add(p);
        devices.put(port.name(), p);
        return port;
    }

    /** Steps {@code plant} with the others on every {@link #advance}; returns it. Each plant is added once. */
    public <P extends SimpleMotorPlant> P plant(P plant) {
        if (plant == null) throw new IllegalArgumentException("A simulated mechanism is needed.");
        for (SimpleMotorPlant p : plants) {
            if (p == plant) throw new IllegalArgumentException("That mechanism is already added.");
        }
        plants.add(plant);
        return plant;
    }

    /**
     * A digital input named {@code name} (a limit switch) whose {@code getState()} reads {@code state}, for example
     * {@code () -> !plant.atLowerStop()} for a REV Touch Sensor, which reads false while pressed.
     */
    public KineticSimHardware limitSwitch(String name, BooleanSupplier state) {
        if (state == null) throw new IllegalArgumentException("The switch " + name + " needs a state to read.");
        claim(name);
        devices.put(name, new Switch(state));
        return this;
    }

    /** Another voltage sensor reading the simulated battery (a second hub). */
    public KineticSimHardware voltageSensor(String name) {
        claim(name);
        devices.put(name, new Volts());
        return this;
    }

    private void claim(String name) {
        if (name == null || name.trim().isEmpty()) throw new IllegalArgumentException("A simulated device needs a name.");
        if (devices.containsKey(name)) {
            throw new IllegalArgumentException("The name " + name + " is already used by another simulated device.");
        }
    }

    /** Limits the power the motor {@code motorName} gets ({@code null} removes the clamp). Off unless attached. */
    public KineticSimHardware dutyClamp(String motorName, DutyClamp clamp) {
        Port p = port(motorName);
        p.clamp = clamp;
        if (clamp != null) clamp.reset();
        p.push(0);
        return this;
    }

    /**
     * Watches the summed current of {@code motorNames} with {@code gauge}; while it is tripped, those motors get no
     * power (until {@link FuseGauge#reset()}). Off unless attached.
     */
    public KineticSimHardware fuse(FuseGauge gauge, String... motorNames) {
        if (gauge == null) throw new IllegalArgumentException("A fuse gauge is needed.");
        if (motorNames == null || motorNames.length == 0) {
            throw new IllegalArgumentException("A fuse watches at least one motor.");
        }
        Fuse f = new Fuse(gauge);
        for (String n : motorNames) {
            Port p = port(n);
            f.ports.add(p);
            p.fuses.add(gauge);
        }
        fuses.add(f);
        return this;
    }

    private Port port(String name) {
        Object d = devices.get(name);
        if (!(d instanceof Port)) throw new IllegalArgumentException("No simulated motor is named " + name + ".");
        return (Port) d;
    }

    // ------------------------------------------------------------------------------------------------ devices

    /**
     * The device {@code name} as the SDK interface {@code type} ({@code DcMotorEx.class}, {@code DcMotor.class},
     * {@code VoltageSensor.class}, {@code DigitalChannel.class}, ...), the same object every call.
     */
    public <T> T get(Class<T> type, String name) {
        if (type == null) throw new IllegalArgumentException("A device type is needed.");
        Object d = device(name, type.getClassLoader());
        if (!type.isInstance(d)) {
            throw new IllegalArgumentException("The simulated device " + name + " is not a " + type.getSimpleName() + ".");
        }
        return type.cast(d);
    }

    /** The device {@code name} as its SDK proxy (a motor is a {@code DcMotorEx}). */
    public Object device(String name) {
        return device(name, null);
    }

    private Object device(String name, ClassLoader loader) {
        Object proxy = proxies.get(name);
        if (proxy != null) return proxy;
        Object d = devices.get(name);
        if (d == null) {
            throw new IllegalArgumentException("No simulated device is named " + name
                    + ". Add it with motor(...), limitSwitch(...), or voltageSensor(...).");
        }
        ClassLoader cl = loader != null ? loader : defaultLoader();
        Device dev = (Device) d;
        Class<?> iface = load(cl, dev.sdkInterface());
        proxy = Proxy.newProxyInstance(cl, new Class<?>[]{iface}, new Handler(name, dev, iface.getSimpleName()));
        proxies.put(name, proxy);
        return proxy;
    }

    private static ClassLoader defaultLoader() {
        ClassLoader cl = Thread.currentThread().getContextClassLoader();
        return cl != null ? cl : KineticSimHardware.class.getClassLoader();
    }

    private static Class<?> load(ClassLoader cl, String simpleName) {
        try {
            return Class.forName(SDK + simpleName, false, cl);
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException("The FTC SDK's " + simpleName + " is not on the test's classpath. Run the"
                    + " test in TeamCode (./gradlew :TeamCode:testDebugUnitTest), where the SDK is.", e);
        }
    }

    // ------------------------------------------------------------------------------------------------ time

    /** Simulated time (s) since this hardware was made. */
    public double timeS() {
        return nanos / 1e9;
    }

    /**
     * Advances every added plant by {@code seconds} with the powers team code set (whole nanoseconds; physics runs in
     * the plants' 1 ms substeps). Duty clamps and fuses, when attached, act every substep.
     */
    public void advance(double seconds) {
        if (!(seconds >= 0) || Double.isInfinite(seconds)) {
            throw new IllegalArgumentException("Time to advance must be zero or more seconds, got " + seconds + ".");
        }
        long total = Math.round(seconds * 1e9);
        SimpleMotorPlant[] all = plants.toArray(new SimpleMotorPlant[0]);
        boolean extras = !fuses.isEmpty();
        for (Port p : ports) extras |= p.clamp != null;
        if (!extras) {
            if (all.length > 0) SimpleMotorPlant.advanceAll(total / 1e9, battery, 0, all);
            nanos += total;
            return;
        }
        long sub = Math.round(SimpleMotorPlant.SUBSTEP_S * 1e9);
        long left = total;
        while (left > 0) {
            long n = Math.min(sub, left);
            double dt = n / 1e9;
            for (Port p : ports) {
                // clamps ramp every substep; fused ports get their power back as soon as the gauge is reset
                if (p.clamp != null || !p.fuses.isEmpty()) p.push(dt);
            }
            if (all.length > 0) SimpleMotorPlant.advanceAll(dt, battery, 0, all);
            for (Fuse f : fuses) {
                double amps = 0;
                for (Port p : f.ports) amps += p.sim.getCurrent();
                boolean was = f.gauge.tripped();
                if (f.gauge.add(amps, dt) && !was) {
                    for (Port p : f.ports) p.push(0);
                }
            }
            nanos += n;
            left -= n;
        }
    }

    /** The power team code last set on the motor {@code name} (before any clamp or fuse). */
    public double commandedPower(String name) {
        return port(name).commanded;
    }

    /** The power the motor {@code name} gets now (after its clamp, fuses, and enable). */
    public double appliedPower(String name) {
        return port(name).sim.power();
    }

    // ------------------------------------------------------------------------------------------------ devices

    /** A simulated device: the SDK interface its proxy implements and how it answers. */
    private abstract static class Device {
        abstract String sdkInterface();

        /** The answer for {@code m}, or {@link #UNHANDLED}. */
        abstract Object call(String name, Method m, Object[] a);
    }

    private static final Object UNHANDLED = new Object();

    private static String enumName(Object o) {
        return o instanceof Enum ? ((Enum<?>) o).name() : String.valueOf(o);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static Object sdkEnum(Class<?> type, String name) {
        return Enum.valueOf((Class) type, name);
    }

    /** One motor port: what team code asked for and what the motor gets. */
    private static final class Port extends Device {
        final SimMotor sim;
        final int index;
        final List<FuseGauge> fuses = new ArrayList<FuseGauge>();
        DutyClamp clamp;
        double commanded;
        boolean enabled = true;
        double alertA = Double.NaN;
        int target, tolerance;

        Port(SimMotor sim, int index) {
            this.sim = sim;
            this.index = index;
        }

        @Override
        String sdkInterface() {
            return "DcMotorEx";
        }

        boolean cut() {
            if (!enabled) return true;
            for (FuseGauge g : fuses) {
                if (g.tripped()) return true;
            }
            return false;
        }

        void setPower(double p) {
            sim.setPower(p); // the run-mode rule: throws for a non-zero power in a mode the simulator does not run
            commanded = sim.power();
            push(0);
        }

        /** Sends the power the motor gets now: the command, unless cut, through the clamp ({@code dt} for its ramp). */
        void push(double dt) {
            double out;
            if (cut()) {
                out = 0; // a disabled motor or a tripped fuse cuts the power at once, not along the clamp's ramp
                if (clamp != null) clamp.reset();
            } else {
                out = clamp == null ? commanded : clamp.apply(commanded, dt);
            }
            if (sim.refusal() == null) sim.setPower(out);
        }

        void setMode(SimMotor.RunMode m) {
            sim.setMode(m);
            commanded = sim.power();
            push(0);
        }

        static SimMotor.RunMode mode(String sdk) {
            if ("RUN_WITHOUT_ENCODERS".equals(sdk)) return SimMotor.RunMode.RUN_WITHOUT_ENCODER;
            if ("RUN_USING_ENCODERS".equals(sdk)) return SimMotor.RunMode.RUN_USING_ENCODER;
            if ("RESET_ENCODERS".equals(sdk)) return SimMotor.RunMode.STOP_AND_RESET_ENCODER;
            return SimMotor.RunMode.valueOf(sdk);
        }

        @Override
        Object call(String name, Method m, Object[] a) {
            String n = m.getName();
            int argc = a == null ? 0 : a.length;
            Class<?> rt = m.getReturnType();
            if ("setPower".equals(n) && argc == 1) {
                setPower(((Number) a[0]).doubleValue());
                return null;
            }
            if ("getPower".equals(n)) return commanded;
            if ("setDirection".equals(n)) {
                sim.setDirection(SimMotor.Direction.valueOf(enumName(a[0])));
                return null;
            }
            if ("getDirection".equals(n)) return sdkEnum(rt, sim.direction().name());
            if ("setMode".equals(n)) {
                setMode(mode(enumName(a[0])));
                return null;
            }
            if ("getMode".equals(n)) return sdkEnum(rt, sim.mode().name());
            if ("setZeroPowerBehavior".equals(n)) {
                String z = enumName(a[0]);
                if (!"BRAKE".equals(z) && !"FLOAT".equals(z)) {
                    throw new IllegalArgumentException("The zero-power behavior of " + name
                            + " must be BRAKE or FLOAT, got " + z + ".");
                }
                sim.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.valueOf(z));
                return null;
            }
            if ("getZeroPowerBehavior".equals(n)) return sdkEnum(rt, sim.zeroPowerBehavior().name());
            if ("setPowerFloat".equals(n)) {
                sim.setZeroPowerBehavior(SimMotor.ZeroPowerBehavior.FLOAT);
                setPower(0);
                return null;
            }
            if ("getPowerFloat".equals(n)) {
                return sim.zeroPowerBehavior() == SimMotor.ZeroPowerBehavior.FLOAT && commanded == 0;
            }
            if ("getCurrentPosition".equals(n)) return sim.getCurrentPosition();
            if ("getVelocity".equals(n)) {
                double cps = sim.getVelocity();
                if (argc == 0) return cps;
                double rad = cps / sim.countsPerRev() * 2 * Math.PI;
                return "DEGREES".equals(enumName(a[0])) ? Math.toDegrees(rad) : rad;
            }
            if ("getCurrent".equals(n) && argc == 1) return amps(sim.getCurrent(), a[0]);
            if ("getCurrentAlert".equals(n) && argc == 1) return amps(alertA, a[0]);
            if ("setCurrentAlert".equals(n) && argc == 2) {
                double v = ((Number) a[0]).doubleValue();
                alertA = "MILLIAMPS".equals(enumName(a[1])) ? v / 1000 : v;
                return null;
            }
            if ("isOverCurrent".equals(n)) return alertA > 0 && sim.getCurrent() > alertA;
            if ("setMotorEnable".equals(n) || "setMotorDisable".equals(n)) {
                enabled = "setMotorEnable".equals(n);
                push(0);
                return null;
            }
            if ("isMotorEnabled".equals(n)) return enabled;
            if ("setTargetPosition".equals(n)) {
                target = ((Number) a[0]).intValue();
                return null;
            }
            if ("getTargetPosition".equals(n)) return target;
            if ("isBusy".equals(n)) return false;
            if ("setTargetPositionTolerance".equals(n)) {
                tolerance = ((Number) a[0]).intValue();
                return null;
            }
            if ("getTargetPositionTolerance".equals(n)) return tolerance;
            if ("getPortNumber".equals(n)) return index;
            if ("setVelocity".equals(n)) {
                throw new UnsupportedOperationException("The testkit cannot run setVelocity on " + name + ": the hub's"
                        + " built-in velocity control is not simulated, because its units and loop rate have not been"
                        + " measured on a real hub. Use setPower in RUN_WITHOUT_ENCODER with Kinetic's volts gains.");
            }
            if ("setVelocityPIDFCoefficients".equals(n) || "setPositionPIDFCoefficients".equals(n)
                    || ("setPIDFCoefficients".equals(n) && argc == 2)) {
                return null; // accepted; the hub's controllers are not simulated, so the values have no effect
            }
            return UNHANDLED;
        }

        private static double amps(double a, Object unit) {
            return "MILLIAMPS".equals(enumName(unit)) ? a * 1000 : a;
        }
    }

    /** A hub's voltage sensor: the simulated battery's terminal volts. */
    private final class Volts extends Device {
        @Override
        String sdkInterface() {
            return "VoltageSensor";
        }

        @Override
        Object call(String name, Method m, Object[] a) {
            if ("getVoltage".equals(m.getName())) return battery.volts();
            return UNHANDLED;
        }
    }

    /** A digital input read from a test's condition. */
    private static final class Switch extends Device {
        final BooleanSupplier state;
        String mode = "INPUT";
        boolean output;

        Switch(BooleanSupplier state) {
            this.state = state;
        }

        @Override
        String sdkInterface() {
            return "DigitalChannel";
        }

        @Override
        Object call(String name, Method m, Object[] a) {
            String n = m.getName();
            if ("getState".equals(n)) return "OUTPUT".equals(mode) ? output : state.getAsBoolean();
            if ("setState".equals(n)) {
                output = (Boolean) a[0];
                return null;
            }
            if ("setMode".equals(n)) {
                mode = enumName(a[0]);
                return null;
            }
            if ("getMode".equals(n)) return sdkEnum(m.getReturnType(), mode);
            return UNHANDLED;
        }
    }

    /** A fuse gauge and the ports it watches. */
    private static final class Fuse {
        final FuseGauge gauge;
        final List<Port> ports = new ArrayList<Port>();

        Fuse(FuseGauge gauge) {
            this.gauge = gauge;
        }
    }

    /** Answers a proxy's calls: Object's methods, the device's own, then HardwareDevice's. */
    private static final class Handler implements InvocationHandler {
        private final String name, kind;
        private final Device device;

        Handler(String name, Device device, String kind) {
            this.name = name;
            this.device = device;
            this.kind = kind;
        }

        @Override
        public Object invoke(Object proxy, Method m, Object[] a) {
            String n = m.getName();
            int argc = a == null ? 0 : a.length;
            if ("equals".equals(n) && argc == 1) return proxy == a[0];
            if ("hashCode".equals(n) && argc == 0) return System.identityHashCode(proxy);
            if ("toString".equals(n) && argc == 0) return "simulated " + kind + " " + name;
            Object r = device.call(name, m, a);
            if (r != UNHANDLED) return r;
            if ("getManufacturer".equals(n)) return sdkEnum(m.getReturnType(), "Other");
            if ("getDeviceName".equals(n)) return "Kinetic testkit " + kind;
            if ("getConnectionInfo".equals(n)) return "simulated (" + name + ")";
            if ("getVersion".equals(n)) return 1;
            if ("resetDeviceConfigurationForOpMode".equals(n) || "close".equals(n)) return null;
            throw new UnsupportedOperationException("The testkit does not simulate " + kind + "." + n + "() (device "
                    + name + ").");
        }
    }
}
