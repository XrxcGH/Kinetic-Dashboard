package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * One simulated hub (Control Hub or Expansion Hub): what the desktop SDK's {@code LynxModule} reports, and its bulk
 * read cache. The plant side (FS4) writes the electrical values; the module and the sim controllers on it read them.
 * Bulk caching follows the SDK: OFF reads each value fresh; MANUAL takes one bulk read (every cacheable value on the
 * hub at that moment) and serves it until {@code clearBulkCache()}; AUTO does the same but takes a new bulk read when
 * code reads a value it already read from the current one.
 */
public final class SimHub {
    private static final Map<LynxModule, SimHub> HUBS = Collections.synchronizedMap(new WeakHashMap<LynxModule, SimHub>());

    /** Counts hub transactions, for a per-call time cost (FS4). Called on the thread that made the call. */
    public interface CallListener {
        /** {@code what}: "bulk read", "read", or "write". */
        void onHubCall(SimHub hub, String what);
    }

    private static volatile CallListener callListener;

    /** A device on this hub that has values in a bulk read (motor encoders, digital inputs). */
    public interface BulkSource {
        /** Puts this device's current values into a new bulk read, under keys of its own choosing. */
        void snapshot(Map<String, Object> into);
    }

    /** The hub of a module, created on first use. */
    public static SimHub of(LynxModule module) {
        synchronized (HUBS) {
            SimHub hub = HUBS.get(module);
            if (hub == null) {
                hub = new SimHub(module == null ? 0 : module.getModuleAddress());
                if (module != null) HUBS.put(module, hub);
            }
            return hub;
        }
    }

    public static void setCallListener(CallListener listener) {
        callListener = listener;
    }

    private final int address;
    private final List<BulkSource> sources = new ArrayList<BulkSource>();
    private final Object cacheLock = new Object();
    private LynxModule.BulkCachingMode mode = LynxModule.BulkCachingMode.OFF;
    private Map<String, Object> cache;
    private final Set<String> readFromCache = new HashSet<String>();
    private volatile long bulkReads, calls;

    // Electrical and identity values (the plant and the host set them)
    private volatile double inputVoltage = 12.0;
    private volatile double currentAmps = 0.0;
    private volatile double gpioBusCurrentAmps = 0.0;
    private volatile double i2cBusCurrentAmps = 0.0;
    private volatile double auxiliaryVoltage = 5.0;
    private volatile double temperatureCelsius = 30.0;
    private volatile boolean notResponding = false;
    private volatile String usbConnection = "USB (embedded)";
    private volatile String firmwareVersion = "HW: 20, Maj: 1, Min: 8, Eng: 2";
    private final List<String> warnings = Collections.synchronizedList(new ArrayList<String>());
    private volatile boolean hidden;
    /** The configured hub a hidden hub's devices would sit on: its bulk caching mode and cache clears apply here too. */
    private volatile SimHub leader;
    private final List<SimHub> followers = new java.util.concurrent.CopyOnWriteArrayList<SimHub>();

    public SimHub(int address) {
        this.address = address;
    }

    public int address() {
        return address;
    }

    /**
     * True for a hub the simulator made to hold devices the robot's configuration lacks (never in the hardware map). On a
     * robot those devices would sit on a hub already counted, so the physics gives a hidden hub no idle current of its
     * own and costs its calls as the Control Hub's.
     */
    public boolean hidden() {
        return hidden;
    }

    public void setHidden(boolean hidden) {
        this.hidden = hidden;
    }

    /**
     * Makes this (hidden) hub follow {@code configured}, the hub its devices would sit on on a robot: this hub uses that
     * hub's bulk caching mode, drops its cache when that hub's is cleared or caching turns OFF, and its bulk reads cost
     * no call of their own (on a robot the values come in that hub's bulk read). Null stops following.
     */
    public void follow(SimHub configured) {
        SimHub old = leader;
        if (old != null) old.followers.remove(this);
        leader = configured == this ? null : configured;
        if (leader != null) leader.followers.add(this);
        clearBulkCache();
    }

    /** The hub this one follows, or null. */
    public SimHub leader() {
        return leader;
    }

    // ------------------------------------------------------------------------------------------------ bulk reads

    public void addBulkSource(BulkSource source) {
        synchronized (cacheLock) {
            sources.add(source);
        }
    }

    /** The bulk caching mode in effect: the followed hub's, when this hub follows one. */
    public LynxModule.BulkCachingMode bulkCachingMode() {
        SimHub l = leader;
        if (l != null) return l.bulkCachingMode();
        synchronized (cacheLock) {
            return mode;
        }
    }

    /** As {@code LynxModule.setBulkCachingMode}: switching to OFF drops the cache; AUTO and MANUAL keep it. */
    public void setBulkCachingMode(LynxModule.BulkCachingMode m) {
        synchronized (cacheLock) {
            if (m == null) m = LynxModule.BulkCachingMode.OFF;
            if (m == LynxModule.BulkCachingMode.OFF) clearCacheLocked();
            mode = m;
        }
        if (m == LynxModule.BulkCachingMode.OFF) for (SimHub f : followers) f.clearBulkCache();
    }

    public void clearBulkCache() {
        synchronized (cacheLock) {
            clearCacheLocked();
        }
        for (SimHub f : followers) f.clearBulkCache();
    }

    private void clearCacheLocked() {
        cache = null;
        readFromCache.clear();
    }

    /** A fresh bulk read: every cacheable value on the hub now. Becomes the cache unless caching is OFF. */
    public Map<String, Object> bulkRead() {
        Map<String, Object> snapshot = new HashMap<String, Object>();
        List<BulkSource> list;
        synchronized (cacheLock) {
            list = new ArrayList<BulkSource>(sources);
        }
        for (BulkSource s : list) s.snapshot(snapshot);
        bulkReads++;
        LynxModule.BulkCachingMode m = bulkCachingMode();
        if (leader == null) call("bulk read"); // a follower's values come in its configured hub's bulk read
        synchronized (cacheLock) {
            if (m != LynxModule.BulkCachingMode.OFF) {
                cache = snapshot;
                readFromCache.clear();
            }
        }
        return snapshot;
    }

    /**
     * A cacheable read through the hub. {@code key} must be one a {@link BulkSource} puts in its snapshot; {@code fresh}
     * reads the value now (used with caching OFF, as a single hub command).
     */
    public Object read(String key, java.util.concurrent.Callable<Object> fresh) {
        Map<String, Object> c;
        LynxModule.BulkCachingMode mode = bulkCachingMode();
        synchronized (cacheLock) {
            if (mode == LynxModule.BulkCachingMode.OFF) {
                c = null;
            } else {
                if (cache == null || (mode == LynxModule.BulkCachingMode.AUTO && readFromCache.contains(key))) c = null;
                else c = cache;
                if (c != null) readFromCache.add(key);
            }
        }
        if (c == null) {
            if (bulkCachingMode() == LynxModule.BulkCachingMode.OFF) {
                call("read");
                try {
                    return fresh.call();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            }
            c = bulkRead();
            synchronized (cacheLock) {
                readFromCache.add(key);
            }
        }
        return c.get(key);
    }

    /** One hub write (a motor power, a servo position): counted for the cost model. */
    public void write() {
        call("write");
    }

    /**
     * One uncached hub read: an ADC command (the battery voltage, a hub's or a motor's current, the temperature), which
     * is never part of a bulk read, so it costs a call whatever the caching mode.
     */
    public void adcRead() {
        call("read");
    }

    private void call(String what) {
        calls++;
        CallListener l = callListener;
        if (l != null) l.onHubCall(this, what);
    }

    public long bulkReads() {
        return bulkReads;
    }

    public long calls() {
        return calls;
    }

    // ------------------------------------------------------------------------------------------------ values

    public double inputVoltage() { return inputVoltage; }
    public void setInputVoltage(double volts) { inputVoltage = volts; }
    public double current() { return currentAmps; }
    public void setCurrent(double amps) { currentAmps = amps; }
    public double gpioBusCurrent() { return gpioBusCurrentAmps; }
    public void setGpioBusCurrent(double amps) { gpioBusCurrentAmps = amps; }
    public double i2cBusCurrent() { return i2cBusCurrentAmps; }
    public void setI2cBusCurrent(double amps) { i2cBusCurrentAmps = amps; }
    public double auxiliaryVoltage() { return auxiliaryVoltage; }
    public void setAuxiliaryVoltage(double volts) { auxiliaryVoltage = volts; }
    public double temperature() { return temperatureCelsius; }
    public void setTemperature(double celsius) { temperatureCelsius = celsius; }
    public boolean isNotResponding() { return notResponding; }
    public void setNotResponding(boolean value) { notResponding = value; }

    /** The USB part of the connection text: "USB (embedded)" for a Control Hub's own module, "USB DQ..." otherwise. */
    public String usbConnection() { return usbConnection; }
    public void setUsbConnection(String text) { usbConnection = text; }
    public String firmwareVersion() { return firmwareVersion; }
    public void setFirmwareVersion(String text) { firmwareVersion = text; }

    /** Warnings the hub reports to the Driver Station (for example a fault the host injects). */
    public List<String> warnings() {
        synchronized (warnings) {
            return new ArrayList<String>(warnings);
        }
    }

    public void setWarnings(List<String> list) {
        synchronized (warnings) {
            warnings.clear();
            if (list != null) warnings.addAll(list);
        }
    }
}
