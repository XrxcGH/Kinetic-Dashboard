package com.kinetic.desktop.hardware;

import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DigitalChannelController;
import com.qualcomm.robotcore.util.SerialNumber;

import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * A simulated hub's digital channels (eight on a Control Hub or Expansion Hub), under FIRST's own
 * {@code DigitalChannelImpl} and {@code RevTouchSensor}. An input reads what the plant sets with
 * {@link DigitalPort#setInput(boolean)} (high by default, like the hub's pull-up: a REV touch sensor reads not pressed);
 * an output keeps what the code writes. Input reads go through the hub's bulk cache, as on a robot.
 */
public class SimDigitalController implements DigitalChannelController {
    private final LynxModule module;
    private final SimHub hub;
    private final DigitalPort[] ports;
    private final String name;

    /** Hears each state the code writes to a channel in OUTPUT mode (a plain digital device used as an output). */
    public interface OutputListener {
        void written(DigitalPort port, boolean state);
    }

    public final class DigitalPort {
        public final int index;
        volatile DigitalChannel.Mode mode = DigitalChannel.Mode.INPUT;
        volatile boolean input = true;
        volatile boolean output;
        volatile OutputListener listener;

        DigitalPort(int index) {
            this.index = index;
        }

        public DigitalChannel.Mode mode() { return mode; }
        /** What the code wrote (meaningful in OUTPUT mode). */
        public boolean output() { return output; }
        public boolean input() { return input; }
        /** The level the pin reads as an input (a limit switch, a beam break). */
        public void setInput(boolean high) { input = high; }
        /** Hears the states the code writes while the channel is an output (null: none). */
        public void setOutputListener(OutputListener l) { listener = l; }
    }

    public SimDigitalController(String name, LynxModule module, int channelCount) {
        this.name = name;
        this.module = module;
        this.hub = module == null ? new SimHub(0) : SimHub.of(module);
        this.ports = new DigitalPort[channelCount];
        for (int i = 0; i < channelCount; i++) ports[i] = new DigitalPort(i);
        hub.addBulkSource(new SimHub.BulkSource() {
            @Override
            public void snapshot(Map<String, Object> into) {
                for (DigitalPort p : ports) into.put(key(p.index), level(p));
            }
        });
    }

    /** A Control Hub or Expansion Hub's eight digital channels. */
    public SimDigitalController(String name, LynxModule module) {
        this(name, module, 8);
    }

    public DigitalPort port(int index) {
        if (index < 0 || index >= ports.length) {
            throw new IllegalArgumentException(String.format(Locale.US, "pin %d is invalid; valid pins are %d..%d",
                    index, 0, ports.length - 1));
        }
        return ports[index];
    }

    public LynxModule getModule() {
        return module;
    }

    private String key(int port) {
        return "digital" + System.identityHashCode(this) + "." + port;
    }

    private static boolean level(DigitalPort p) {
        return p.mode == DigitalChannel.Mode.OUTPUT ? p.output : p.input;
    }

    @Override
    public SerialNumber getSerialNumber() {
        return module != null ? module.getSerialNumber() : null;
    }

    @Override
    public synchronized DigitalChannel.Mode getDigitalChannelMode(int channel) {
        return port(channel).mode;
    }

    @Override
    public synchronized void setDigitalChannelMode(int channel, DigitalChannel.Mode mode) {
        port(channel).mode = mode;
        hub.write();
    }

    @Override
    @SuppressWarnings("deprecation")
    public synchronized void setDigitalChannelMode(int channel, DigitalChannelController.Mode mode) {
        setDigitalChannelMode(channel, mode == DigitalChannelController.Mode.OUTPUT ? DigitalChannel.Mode.OUTPUT : DigitalChannel.Mode.INPUT);
    }

    @Override
    public boolean getDigitalChannelState(int channel) {
        final DigitalPort p = port(channel);
        if (p.mode == DigitalChannel.Mode.OUTPUT) return p.output;
        return (Boolean) hub.read(key(channel), new Callable<Object>() {
            @Override
            public Object call() {
                return level(p);
            }
        });
    }

    @Override
    public synchronized void setDigitalChannelState(int channel, boolean state) {
        DigitalPort p = port(channel);
        if (p.mode == DigitalChannel.Mode.OUTPUT) {
            p.output = state;
            hub.write();
            OutputListener l = p.listener;
            if (l != null) l.written(p, state);
        }
    }

    @Override
    public Manufacturer getManufacturer() {
        return Manufacturer.Lynx;
    }

    @Override
    public String getDeviceName() {
        return "Simulated hub digital channels (" + name + ")";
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
    public synchronized void resetDeviceConfigurationForOpMode() {
        for (DigitalPort p : ports) {
            p.mode = DigitalChannel.Mode.INPUT;
            p.output = false;
        }
    }

    @Override
    public void close() {
    }
}
