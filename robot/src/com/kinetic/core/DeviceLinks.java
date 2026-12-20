// SPDX-License-Identifier: Apache-2.0
package com.kinetic.core;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Where a configured device is connected, read from the SDK's {@code getConnectionInfo()} text, and the hub identity
 * made true for the app. Pure (no SDK types), so the library tests cover it.
 *
 * <p>The SDK's texts look like this (FTC SDK 8 to 12):
 * <ul>
 * <li>a hub: {@code "USB (embedded); module 173"} (the Control Hub's own module), {@code "USB DQ2ABCDE; module 2"}
 * (a hub over USB or RS485 behind it)</li>
 * <li>a motor or servo: {@code "USB (embedded); module 173; port 0"}</li>
 * <li>an I2C device: {@code "USB (embedded); module 173; bus 1; addr7=0x31"}</li>
 * <li>a network device such as a Limelight 3A: {@code "eth0:172.29.0.1"} (the interface and the address). A
 * Limelight 3A plugs into a USB port and acts as a network adapter over that link, so it is {@link #USB_NETWORK}, not
 * Ethernet (a Control Hub has no Ethernet port)</li>
 * </ul>
 * Every parser is defensive: an unexpected text gives null, never an exception.
 */
public final class DeviceLinks {
    private DeviceLinks() {
    }

    /**
     * Device link: a network device on a USB port, reached at a network address over that USB link (for example a
     * Limelight 3A, which acts as a network adapter).
     */
    public static final String USB_NETWORK = "usb-network";
    /** Device link: a network device whose SDK text says Ethernet and not USB. */
    public static final String ETHERNET = "ethernet";
    /** Device link: straight on the Robot Controller's USB (no hub module in its text). */
    public static final String USB = "usb";

    private static final Pattern MODULE =
            Pattern.compile("\\bmodule\\s*[:#=]?\\s*(\\d{1,3})\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern BUS =
            Pattern.compile("\\b(?:i2c\\s*)?bus\\s*[:#=]?\\s*(\\d{1,2})\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern IPV4 =
            Pattern.compile("(?<![\\d.])(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})(?![\\d.])");
    private static final Pattern USB_WORD = Pattern.compile("\\busb\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern ETHERNET_WORD = Pattern.compile("\\bethernet\\b", Pattern.CASE_INSENSITIVE);

    /** The hub module address in a connection text ("...; module 173; ..." gives 173), or null. */
    public static Integer module(String connection) {
        if (connection == null) return null;
        try {
            Matcher m = MODULE.matcher(connection);
            return m.find() ? Integer.valueOf(m.group(1)) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** The I2C bus in a connection text ("...; bus 1; addr7=0x31" or "I2C bus 1" gives 1), or null. */
    public static Integer i2cBus(String connection) {
        if (connection == null) return null;
        try {
            Matcher m = BUS.matcher(connection);
            return m.find() ? Integer.valueOf(m.group(1)) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** The first IPv4 address in a connection text ("eth0:172.29.0.1" gives "172.29.0.1"), or null. */
    public static String ipAddress(String connection) {
        if (connection == null) return null;
        try {
            Matcher m = IPV4.matcher(connection);
            while (m.find()) {
                boolean ok = true;
                for (int i = 1; i <= 4; i++) {
                    if (Integer.parseInt(m.group(i)) > 255) ok = false;
                }
                if (ok) return m.group();
            }
        } catch (Throwable t) {
            // not an address
        }
        return null;
    }

    /**
     * How a device that is not on a hub module is connected: for a text with a network address, {@link #ETHERNET} only
     * when it says Ethernet and not USB, else {@link #USB_NETWORK} (a Limelight 3A's {@code "eth0:172.29.0.1"} is a
     * network adapter on USB); {@link #USB} when it names USB; else null. Null too for anything on a hub module (its hub
     * says where it is).
     */
    public static String link(String connection) {
        if (connection == null || module(connection) != null) return null;
        try {
            boolean usb = USB_WORD.matcher(connection).find();
            if (ipAddress(connection) != null) {
                return !usb && ETHERNET_WORD.matcher(connection).find() ? ETHERNET : USB_NETWORK;
            }
            if (usb) return USB;
        } catch (Throwable ignored) {
        }
        return null;
    }

    /** True for the SDK's serial of the Control Hub's built-in hub module ({@code "(embedded)"}). */
    public static boolean embeddedSerial(String serial) {
        if (serial == null) return false;
        String s = serial.trim().toLowerCase();
        return s.equals("(embedded)") || s.equals("embedded");
    }

    /**
     * True for the SDK's own entry for a hub's USB connection ("Control Hub Portal", "Expansion Hub Portal 1"), which the
     * configuration lists but nobody's code uses: a {@code LynxUsbDevice} class.
     */
    public static boolean sdkPortal(String className) {
        if (className == null) return false;
        String simple = className.substring(className.lastIndexOf('.') + 1);
        return simple.equals("LynxUsbDevice") || simple.equals("LynxUsbDeviceImpl") || simple.equals("LynxUsbDeviceDelegate");
    }

    /**
     * The parent hub of an RS485 child: the parent hub whose serial equals the child's (a child reports its parent's
     * serial), else the only parent hub, else null. {@code parentSerials} maps parent hub names to their serials.
     */
    public static String parentOf(String childSerial, Map<String, String> parentSerials) {
        if (parentSerials == null || parentSerials.isEmpty()) return null;
        if (childSerial != null) {
            for (Map.Entry<String, String> e : parentSerials.entrySet()) {
                if (childSerial.equals(e.getValue())) return e.getKey();
            }
        }
        return parentSerials.size() == 1 ? parentSerials.keySet().iterator().next() : null;
    }

    /**
     * The hub identity for the app with a true serial. A child on RS485 ({@code parent} false) reports its parent's
     * serial: its serial becomes null and {@code via} names the parent hub (when known). The Control Hub's built-in
     * module reports {@code "(embedded)"}: its serial becomes null and {@code embedded} is true. A real serial (a hub on
     * USB) is kept. Null in, null out.
     */
    public static Map<String, Object> hubIdentity(Map<String, Object> raw, String parentName) {
        if (raw == null) return null;
        Map<String, Object> m = new LinkedHashMap<String, Object>(raw);
        Object serial = raw.get("serial");
        if (Boolean.FALSE.equals(raw.get("parent"))) {
            m.put("serial", null);
            if (parentName != null) m.put("via", parentName);
        } else if (serial != null && embeddedSerial(String.valueOf(serial))) {
            m.put("serial", null);
            m.put("embedded", Boolean.TRUE);
        }
        return Collections.unmodifiableMap(m);
    }
}
