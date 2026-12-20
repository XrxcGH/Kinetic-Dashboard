package com.kinetic.desktop.config;

/** One hub of the configuration: a LynxModule (Control Hub or Expansion Hub) or a Servo Hub. */
public final class Hub {
    /** The SDK's address of the hub inside a Control Hub. */
    public static final int CONTROL_HUB_ADDRESS = 173;

    private final String name;
    private final String tag;
    private final int address;
    private final boolean embedded;
    private final boolean parent;
    private final String usbName;
    private final String usbSerial;

    Hub(String name, String tag, int address, boolean embedded, boolean parent, String usbName, String usbSerial) {
        this.name = name;
        this.tag = tag;
        this.address = address;
        this.embedded = embedded;
        this.parent = parent;
        this.usbName = usbName;
        this.usbSerial = usbSerial;
    }

    /** The configured name, which hardwareMap maps to the hub's LynxModule and its VoltageSensor. */
    public String name() {
        return name;
    }

    /** {@code LynxModule} or {@code ServoHub}. */
    public String tag() {
        return tag;
    }

    /** The module address (173 for the hub inside a Control Hub, as the SDK assumes). */
    public int address() {
        return address;
    }

    /** True for the hub built into a Control Hub. */
    public boolean embedded() {
        return embedded;
    }

    /** True for the hub the laptop or Control Hub talks to directly (the parent module). */
    public boolean parent() {
        return parent;
    }

    /** True for a Servo Hub (servo ports only). */
    public boolean servoHub() {
        return "ServoHub".equals(tag);
    }

    /** The LynxUsbDevice this hub belongs to: its name and serial number ("(embedded)" in a Control Hub). */
    public String usbName() {
        return usbName;
    }

    public String usbSerial() {
        return usbSerial;
    }

    @Override
    public String toString() {
        return name + " (" + tag + " " + address + ")";
    }
}
