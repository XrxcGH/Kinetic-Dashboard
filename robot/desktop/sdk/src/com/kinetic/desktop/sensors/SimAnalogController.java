package com.kinetic.desktop.sensors;

import com.kinetic.desktop.hardware.SimHub;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.AnalogInputController;
import com.qualcomm.robotcore.util.SerialNumber;

import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * A simulated hub's four analog inputs (0 to 3.3 V), under FIRST's own {@code AnalogInput} and analog sensor classes. A
 * channel reads a set voltage or a source (a potentiometer on an arm), clipped to the input's range; 0 V when nothing
 * drives it. Reads go through the hub's bulk cache, as the analog inputs are part of a REV hub's bulk read.
 */
public final class SimAnalogController implements AnalogInputController {
    /** A REV hub's analog input range (V). */
    public static final double MAX_VOLTS = 3.3;
    /** Analog inputs per REV hub. */
    public static final int CHANNELS = 4;

    /** Where a channel's voltage comes from. */
    public interface Source {
        double volts();
    }

    /** One analog input. */
    public final class Channel {
        public final int index;
        private volatile double volts;
        private volatile Source source;
        private volatile Runnable onFirstRead;

        Channel(int index) {
            this.index = index;
        }

        /** Drives the input with a fixed voltage (clears any source). */
        public void setVolts(double v) {
            source = null;
            volts = v;
        }

        /** Drives the input from {@code s} (null: back to the last fixed voltage). */
        public void setSource(Source s) {
            source = s;
        }

        /** The voltage the input reads now (V, 0 to {@link #MAX_VOLTS}). */
        public double volts() {
            Source s = source;
            double v = s != null ? s.volts() : volts;
            if (!(v > 0)) return 0;
            return Math.min(MAX_VOLTS, v);
        }

        /** The first read by the code runs {@code r} once (a "not simulated yet" notice). */
        public void onFirstRead(Runnable r) {
            onFirstRead = r;
        }

        void read() {
            Runnable r = onFirstRead;
            if (r == null) return;
            synchronized (this) {
                r = onFirstRead;
                onFirstRead = null;
            }
            if (r != null) r.run();
        }
    }

    private final String name;
    private final LynxModule module;
    private final SimHub hub;
    private final Channel[] channels = new Channel[CHANNELS];

    public SimAnalogController(String name, LynxModule module) {
        this.name = name == null ? "" : name;
        this.module = module;
        this.hub = module == null ? new SimHub(0) : SimHub.of(module);
        for (int i = 0; i < CHANNELS; i++) channels[i] = new Channel(i);
        hub.addBulkSource(new SimHub.BulkSource() {
            @Override
            public void snapshot(Map<String, Object> into) {
                for (Channel c : channels) into.put(key(c.index), c.volts());
            }
        });
    }

    public Channel channel(int index) {
        if (index < 0 || index >= CHANNELS) {
            throw new IllegalArgumentException(String.format(Locale.US, "analog input %d is invalid; valid inputs are 0..%d",
                    index, CHANNELS - 1));
        }
        return channels[index];
    }

    public LynxModule getModule() {
        return module;
    }

    private String key(int channel) {
        return "analog" + System.identityHashCode(this) + "." + channel;
    }

    @Override
    public double getAnalogInputVoltage(int channel) {
        final Channel c = channel(channel);
        c.read();
        return (Double) hub.read(key(channel), new Callable<Object>() {
            @Override
            public Object call() {
                return c.volts();
            }
        });
    }

    @Override
    public double getMaxAnalogInputVoltage() {
        return MAX_VOLTS;
    }

    @Override
    public SerialNumber getSerialNumber() {
        return module != null ? module.getSerialNumber() : null;
    }

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Simulated hub analog inputs (" + name + ")";
    }

    @Override
    public String getConnectionInfo() {
        return module != null ? module.getConnectionInfo() : "simulated";
    }

    @Override
    public int getVersion() {
        return 1;
    }

    @Override
    public void resetDeviceConfigurationForOpMode() {
    }

    @Override
    public void close() {
    }
}
