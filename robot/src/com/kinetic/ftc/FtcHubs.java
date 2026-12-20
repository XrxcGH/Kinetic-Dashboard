// SPDX-License-Identifier: Apache-2.0
package com.kinetic.ftc;

import com.kinetic.core.DeviceLinks;
import com.kinetic.core.HubReader;
import com.kinetic.core.Json;
import com.kinetic.core.KineticCore;
import com.kinetic.core.Topic;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.HardwareMap;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Hub health over the SDK's {@code LynxModule}s (Control Hub and Expansion Hubs): identity for the devices message, the
 * {@code HW/<hub>/<prop>} readings, the SDK's hub warnings, and the motor/servo-to-hub map (DIAGNOSTICS-SPEC section 3.3).
 *
 * <p>Every health method is called by reflection, looked up once per class and method name (the {@code unsafeIterable}
 * pattern in {@link FtcPlatform}), with the unit argument ({@code VoltageUnit.VOLTS}, {@code CurrentUnit.AMPS},
 * {@code TempUnit.CELSIUS}) found through the method's own parameter type. A method an older SDK lacks leaves its topic
 * unpublished. Only reads: no hub setter is ever called and no I2C device is touched. Hubs come from
 * {@link FtcPlatform#devicesOf} (the hardware map without lazy initialization).
 *
 * <p>Also the FTC {@link HubReader} that {@link com.kinetic.core.PowerGuard} reads through (DIAGNOSTICS-SPEC section
 * 3.4); FTC-side code in this package gets it from {@link KineticHooks#hubs()}. Every reader method reads
 * {@code off()} first: in competition mode it sends no hub command and reports every reading as unknown.
 */
final class FtcHubs implements HubReader {
    private final FtcPlatform platform;

    /** Minimum input voltage per hub since the last OpMode INIT (readings at or below 0.5 V, no battery, are skipped). */
    private final ConcurrentHashMap<String, Double> minInputV = new ConcurrentHashMap<String, Double>();
    /** Topic meta per hub and units (key hub + '\n' + units; units "" = group only). */
    private final ConcurrentHashMap<String, Map<String, Object>> metas = new ConcurrentHashMap<String, Map<String, Object>>();

    // per configuration load (a new HardwareMap): the hubs and the device-to-hub answers, guarded by this
    private HardwareMap cacheMap;
    private final IdentityHashMap<Object, String> hubOfCache = new IdentityHashMap<Object, String>();
    private final IdentityHashMap<Object, Map<String, Object>> identityCache =
            new IdentityHashMap<Object, Map<String, Object>>();

    FtcHubs(FtcPlatform platform) {
        this.platform = platform;
    }

    // ------------------------------------------------------------------------------------------------ reflection

    /** A looked-up method and its unit argument (null for a method without one). */
    private static final class Call {
        final Method method;
        final Object arg;

        Call(Method method, Object arg) {
            this.method = method;
            this.arg = arg;
        }
    }

    private static final Call MISSING = new Call(null, null);
    private static final ConcurrentHashMap<String, Call> CALLS = new ConcurrentHashMap<String, Call>();

    /**
     * Calls {@code target.name()} or, when {@code unit} is set, {@code target.name(<EnumType>.<unit>)}. Returns null when
     * this SDK has no such method; an exception of the call itself is thrown on (the caller's per-hub catch).
     */
    static Object call(Object target, String name, String unit) throws Exception {
        if (target == null) return null;
        Class<?> c = target.getClass();
        String key = c.getName() + '#' + name + '#' + (unit == null ? "" : unit);
        Call call = CALLS.get(key);
        if (call == null) {
            call = lookUp(c, name, unit);
            CALLS.put(key, call);
        }
        if (call.method == null) return null;
        return call.arg == null ? call.method.invoke(target) : call.method.invoke(target, call.arg);
    }

    private static Call lookUp(Class<?> c, String name, String unit) {
        try {
            Call found = match(c.getMethods(), name, unit);
            // not public (an SDK internal such as a controller's module): walk the declared methods
            for (Class<?> k = c; found == null && k != null && k != Object.class; k = k.getSuperclass()) {
                found = match(k.getDeclaredMethods(), name, unit);
            }
            if (found == null) return MISSING;
            try {
                found.method.setAccessible(true);
            } catch (Throwable ignored) {
                // a public method of a public class needs no access change
            }
            return found;
        } catch (Throwable t) {
            return MISSING;
        }
    }

    private static Call match(Method[] methods, String name, String unit) {
        for (Method m : methods) {
            if (!name.equals(m.getName())) continue;
            Class<?>[] p = m.getParameterTypes();
            if (unit == null) {
                if (p.length == 0) return new Call(m, null);
            } else if (p.length == 1 && p[0].isEnum()) {
                Object[] constants = p[0].getEnumConstants();
                if (constants == null) continue;
                for (Object k : constants) {
                    if (unit.equals(((Enum<?>) k).name())) return new Call(m, k);
                }
            }
        }
        return null;
    }

    private static double asDouble(Object v) {
        return v instanceof Number ? ((Number) v).doubleValue() : Double.NaN;
    }

    // ------------------------------------------------------------------------------------------------ hubs

    /** The hubs of a hardware map by configured name, in configuration order. */
    static Map<String, HardwareDevice> hubsOf(HardwareMap hm) {
        Map<String, HardwareDevice> out = new LinkedHashMap<String, HardwareDevice>();
        if (hm == null) return out;
        for (HardwareDevice d : FtcPlatform.devicesOf(hm)) {
            if (!(d instanceof LynxModule)) continue;
            try {
                String name = FtcPlatform.nameOf(hm, d);
                if (name != null && !out.containsKey(name)) out.put(name, d);
            } catch (Throwable ignored) {
                // the configuration is being (re)loaded
            }
        }
        return out;
    }

    /** Drops the per-configuration caches when the hardware map changed (a configuration load). Holds this. */
    private void syncCachesLocked(HardwareMap hm) {
        if (hm != cacheMap) {
            cacheMap = hm;
            hubOfCache.clear();
            identityCache.clear();
        }
    }

    /**
     * Identity for {@code DeviceInfo.hub}: {address, parent, firmware, serial}, with null firmware or serial (and parent
     * false) when this SDK does not report them; null when even the module address is unknown. The serial is made true
     * by {@link DeviceLinks#hubIdentity} (an RS485 child names its parent hub, the built-in module says so). Called when
     * the device list is built, never from the monitor; the firmware is one hub command, so the answer is cached until the
     * configuration loads again. With {@code withFirmware} false (competition mode) no hub command is sent: the firmware
     * is null and the answer is not cached, so the next list after competition mode reads it.
     */
    Map<String, Object> identity(Object lynxModule, boolean withFirmware) {
        if (lynxModule == null) return null;
        HardwareMap hm = platform.hardwareMap();
        synchronized (this) {
            syncCachesLocked(hm);
            if (identityCache.containsKey(lynxModule)) return identityCache.get(lynxModule);
        }
        Map<String, Object> m = readIdentity(lynxModule, withFirmware);
        if (m != null) {
            // a child on RS485 reports its parent's serial, the Control Hub's own module "(embedded)": say what is true
            String parent = Boolean.FALSE.equals(m.get("parent")) ? parentName(hm, lynxModule, m.get("serial")) : null;
            m = DeviceLinks.hubIdentity(m, parent);
        }
        if (!withFirmware) return m;
        synchronized (this) {
            if (hm == cacheMap) identityCache.put(lynxModule, m);
        }
        return m;
    }

    private static Map<String, Object> readIdentity(Object lynxModule, boolean withFirmware) {
        try {
            Object address = call(lynxModule, "getModuleAddress", null);
            if (!(address instanceof Number)) return null;
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("address", ((Number) address).intValue());
            m.put("parent", Boolean.TRUE.equals(safeCall(lynxModule, "isParent", null)));
            // the nullable form returns null when the hub did not answer (the other returns an "unavailable" text)
            Object fw = withFirmware ? safeCall(lynxModule, "getNullableFirmwareVersionString", null) : null;
            if (withFirmware && fw == null && !hasMethod(lynxModule, "getNullableFirmwareVersionString")) {
                fw = safeCall(lynxModule, "getFirmwareVersionString", null);
            }
            m.put("firmware", fw == null ? null : String.valueOf(fw));
            Object sn = safeCall(lynxModule, "getSerialNumber", null);
            m.put("serial", sn == null ? null : String.valueOf(sn));
            return Collections.unmodifiableMap(m);
        } catch (Throwable t) {
            return null;
        }
    }

    /** The configured name of the parent hub (on USB or built in) that an RS485 child hangs from, or null. */
    private static String parentName(HardwareMap hm, Object child, Object childSerial) {
        try {
            Map<String, String> parents = new LinkedHashMap<String, String>();
            for (Map.Entry<String, HardwareDevice> e : hubsOf(hm).entrySet()) {
                if (e.getValue() == child || !Boolean.TRUE.equals(safeCall(e.getValue(), "isParent", null))) continue;
                Object sn = safeCall(e.getValue(), "getSerialNumber", null);
                parents.put(e.getKey(), sn == null ? null : String.valueOf(sn));
            }
            return DeviceLinks.parentOf(childSerial == null ? null : String.valueOf(childSerial), parents);
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean hasMethod(Object target, String name) {
        if (target == null) return false;
        String key = target.getClass().getName() + '#' + name + '#';
        Call call = CALLS.get(key);
        if (call == null) {
            call = lookUp(target.getClass(), name, null);
            CALLS.put(key, call);
        }
        return call.method != null;
    }

    private static Object safeCall(Object target, String name, String unit) {
        try {
            return call(target, name, unit);
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * The configured name of the hub a device (a motor, servo, I2C, analog, or digital device) is plugged into: its
     * controller's module (reflection {@code getController()} then {@code getModule()}), else the module number in its
     * connection text matched to a hub's {@code getModuleAddress()}. Null when unknown. Cached until the configuration loads again.
     */
    String hubOf(Object device) {
        if (device == null) return null;
        HardwareMap hm = platform.hardwareMap();
        if (hm == null) return null;
        synchronized (this) {
            syncCachesLocked(hm);
            if (hubOfCache.containsKey(device)) return hubOfCache.get(device);
        }
        String name = findHub(hm, device);
        synchronized (this) {
            if (hm == cacheMap) hubOfCache.put(device, name);
        }
        return name;
    }

    private String findHub(HardwareMap hm, Object device) {
        Map<String, HardwareDevice> hubs = hubsOf(hm);
        if (hubs.isEmpty()) return null;
        try {
            Object controller = call(device, "getController", null);
            Object module = controller == null ? null : call(controller, "getModule", null);
            if (module != null) {
                for (Map.Entry<String, HardwareDevice> e : hubs.entrySet()) {
                    if (e.getValue() == module) return e.getKey();
                }
                Object a = safeCall(module, "getModuleAddress", null);
                String byAddress = a instanceof Number ? hubAt(hubs, ((Number) a).intValue()) : null;
                if (byAddress != null) return byAddress;
            }
        } catch (Throwable ignored) {
            // fall back to the connection text
        }
        try {
            String conn = device instanceof HardwareDevice ? ((HardwareDevice) device).getConnectionInfo() : null;
            if (conn == null) return null;
            Integer module = DeviceLinks.module(conn);
            if (module != null) return hubAt(hubs, module);
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static String hubAt(Map<String, HardwareDevice> hubs, int address) {
        for (Map.Entry<String, HardwareDevice> e : hubs.entrySet()) {
            Object a = safeCall(e.getValue(), "getModuleAddress", null);
            if (a instanceof Number && ((Number) a).intValue() == address) return e.getKey();
        }
        return null;
    }

    // ------------------------------------------------------------------------------------------------ sampling

    /**
     * One pass over every hub (KineticCore calls it at most twice a second through FtcPlatform.sampleHubs). Every pass:
     * {@code HW/<hub>/inputV}, {@code minInputV} (V), and {@code currentA} (A). Slow passes (every 4th) add
     * {@code auxV} (the 5 V rail), {@code gpioA}, {@code i2cA}, {@code tempC}, {@code notResponding}, and
     * {@code bulkMode}. Each topic carries {@code group = <hub>}. A failed hub is skipped until the next pass.
     */
    void sample(KineticCore core, boolean slow) {
        HardwareMap hm = platform.hardwareMap();
        if (hm == null) return;
        for (Map.Entry<String, HardwareDevice> e : hubsOf(hm).entrySet()) {
            try {
                sampleHub(core, e.getKey(), e.getValue(), slow);
            } catch (Throwable t) {
                // this hub failed (unplugged, resetting): the others still report
            }
        }
    }

    private void sampleHub(KineticCore core, String hub, Object m, boolean slow) throws Exception {
        String p = "HW/" + hub + "/";
        double v = asDouble(call(m, "getInputVoltage", "VOLTS"));
        if (!Double.isNaN(v)) {
            put(core, hub, p + "inputV", v, "V");
            if (v > 0.5) {
                Double min = minInputV.get(hub);
                if (min == null || v < min) {
                    min = v;
                    minInputV.put(hub, min);
                }
                put(core, hub, p + "minInputV", min, "V");
            }
        }
        double a = asDouble(call(m, "getCurrent", "AMPS"));
        if (!Double.isNaN(a)) put(core, hub, p + "currentA", a, "A");
        if (!slow) return;
        double aux = asDouble(call(m, "getAuxiliaryVoltage", "VOLTS"));
        if (!Double.isNaN(aux)) put(core, hub, p + "auxV", aux, "V");
        double gpio = asDouble(call(m, "getGpioBusCurrent", "AMPS"));
        if (!Double.isNaN(gpio)) put(core, hub, p + "gpioA", gpio, "A");
        double i2c = asDouble(call(m, "getI2cBusCurrent", "AMPS"));
        if (!Double.isNaN(i2c)) put(core, hub, p + "i2cA", i2c, "A");
        double temp = asDouble(call(m, "getTemperature", "CELSIUS"));
        if (!Double.isNaN(temp)) put(core, hub, p + "tempC", temp, "\u00b0C");
        Object nr = call(m, "isNotResponding", null);
        if (nr instanceof Boolean) core.putHardware(p + "notResponding", Topic.BOOLEAN, nr, meta(hub, ""));
        Object bulk = call(m, "getBulkCachingMode", null);
        if (bulk != null) {
            String mode = bulk instanceof Enum ? ((Enum<?>) bulk).name() : String.valueOf(bulk);
            core.putHardware(p + "bulkMode", Topic.STRING, mode, meta(hub, ""));
        }
    }

    private void put(KineticCore core, String hub, String name, double v, String units) {
        core.putHardware(name, Topic.DOUBLE, Math.round(v * 1000.0) / 1000.0, meta(hub, units));
    }

    private Map<String, Object> meta(String hub, String units) {
        String key = hub + '\n' + units;
        Map<String, Object> m = metas.get(key);
        if (m == null) {
            m = units.isEmpty() ? Json.obj("group", hub) : Json.obj("units", units, "group", hub);
            m = Collections.unmodifiableMap(m);
            metas.put(key, m);
        }
        return m;
    }

    /** Clears the running minimum input voltages (called at every OpMode INIT). */
    void resetMinimums() {
        minInputV.clear();
    }

    // ------------------------------------------------------------------------------------------------ HubReader

    /** Competition mode (or no core): every reader method reports unknown and sends no hub command. */
    private static boolean off() {
        try {
            return KineticCore.get().off();
        } catch (Throwable t) {
            return true;
        }
    }

    /**
     * The configured hub names, in configuration order (the names of the {@code HW/<hub>/...} topics). Empty when none
     * are known: competition mode, no hardware map yet, or the configuration is loading. Reads the hardware map only.
     */
    @Override
    public List<String> hubNames() {
        if (off()) return Collections.emptyList();
        try {
            return new ArrayList<String>(hubsOf(platform.hardwareMap()).keySet());
        } catch (Throwable t) {
            return Collections.emptyList();
        }
    }

    /** The hub's 12 V input in volts (one hub command), or NaN when unknown or in competition mode. */
    @Override
    public double inputVolts(String hub) {
        if (off()) return Double.NaN;
        try {
            return asDouble(call(hubNamed(hub), "getInputVoltage", "VOLTS"));
        } catch (Throwable t) {
            return Double.NaN;
        }
    }

    /**
     * True when the SDK flags the hub as not responding ({@code isNotResponding()}, the SDK's own flag). False when the
     * hub is unknown, this SDK cannot say, or in competition mode.
     */
    @Override
    public boolean notResponding(String hub) {
        if (off()) return false;
        try {
            return Boolean.TRUE.equals(call(hubNamed(hub), "isNotResponding", null));
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * The motor's current in amps: one {@code getCurrent(AMPS)} (one hub command) on the {@code DcMotorEx} the hardware
     * map holds under that name. NaN when there is no such motor, this SDK cannot read it, the read failed, or in
     * competition mode.
     */
    @Override
    public double motorAmps(String motor) {
        if (off() || motor == null) return Double.NaN;
        try {
            HardwareMap hm = platform.hardwareMap();
            if (hm == null) return Double.NaN;
            DcMotorEx m = hm.tryGet(DcMotorEx.class, motor);
            return m == null ? Double.NaN : asDouble(call(m, "getCurrent", "AMPS"));
        } catch (Throwable t) {
            return Double.NaN;
        }
    }

    /** The hub configured under that name, or null. The hardware map's own lookup first, then the hub list. */
    private Object hubNamed(String hub) {
        if (hub == null) return null;
        HardwareMap hm = platform.hardwareMap();
        if (hm == null) return null;
        try {
            LynxModule m = hm.tryGet(LynxModule.class, hub);
            if (m != null) return m;
        } catch (Throwable ignored) {
            // an SDK without tryGet, or the configuration is loading: the hub list below
        }
        return hubsOf(hm).get(hub);
    }

    // ------------------------------------------------------------------------------------------------ warnings

    /**
     * The union of {@code getGlobalWarnings()} over every hub, in configuration order, de-duplicated and trimmed; empty
     * when there are none. Null when unknown: competition mode, no hardware map yet, this SDK has no
     * {@code getGlobalWarnings}, or a read failed (HubReader and PowerGuard treat null as "unknown", never as "no
     * warnings").
     */
    @Override
    public List<String> warnings() {
        if (off()) return null;
        HardwareMap hm = platform.hardwareMap();
        if (hm == null) return null;
        try {
            LinkedHashSet<String> out = new LinkedHashSet<String>();
            for (HardwareDevice d : hubsOf(hm).values()) {
                Object r = call(d, "getGlobalWarnings", null);
                if (r == null) return null;
                if (!(r instanceof List)) return null;
                for (Object w : (List<?>) r) {
                    if (w == null) continue;
                    String s = String.valueOf(w).trim();
                    if (!s.isEmpty()) out.add(s);
                }
            }
            return new ArrayList<String>(out);
        } catch (Throwable t) {
            return null;
        }
    }
}
