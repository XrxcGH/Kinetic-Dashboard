package com.kinetic.desktop.sensors;

import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DigitalChannelController;
import com.qualcomm.robotcore.util.SerialNumber;

/**
 * A hub's digital channels as one device sees them (FIRST's {@code LED}, or a digital device the simulator does not
 * model): every call goes to the hub's own controller, and after each write to this device's channel, or its first read,
 * the tap runs.
 */
final class TappedDigitalController implements DigitalChannelController {
    /** Called after each write to the tapped channel ({@code write} true) and on its reads. */
    interface Tap {
        void used(int channel, boolean write);
    }

    private final DigitalChannelController hub;
    private final int channel;
    private volatile Tap tap;

    TappedDigitalController(DigitalChannelController hub, int channel) {
        this.hub = hub;
        this.channel = channel;
    }

    void setTap(Tap t) {
        tap = t;
    }

    private void tapped(int c, boolean write) {
        Tap t = tap;
        if (t != null && c == channel) t.used(c, write);
    }

    @Override public SerialNumber getSerialNumber() { return hub.getSerialNumber(); }
    @Override public DigitalChannel.Mode getDigitalChannelMode(int c) { return hub.getDigitalChannelMode(c); }
    @Override public void setDigitalChannelMode(int c, DigitalChannel.Mode mode) { hub.setDigitalChannelMode(c, mode); tapped(c, true); }

    @Override
    @SuppressWarnings("deprecation")
    public void setDigitalChannelMode(int c, DigitalChannelController.Mode mode) {
        hub.setDigitalChannelMode(c, mode);
        tapped(c, true);
    }

    @Override
    public boolean getDigitalChannelState(int c) {
        boolean v = hub.getDigitalChannelState(c);
        tapped(c, false);
        return v;
    }

    @Override public void setDigitalChannelState(int c, boolean state) { hub.setDigitalChannelState(c, state); tapped(c, true); }
    @Override public Manufacturer getManufacturer() { return hub.getManufacturer(); }
    @Override public String getDeviceName() { return hub.getDeviceName(); }
    @Override public String getConnectionInfo() { return hub.getConnectionInfo(); }
    @Override public int getVersion() { return hub.getVersion(); }
    @Override public void resetDeviceConfigurationForOpMode() { hub.resetDeviceConfigurationForOpMode(); }
    @Override public void close() { hub.close(); }
}
