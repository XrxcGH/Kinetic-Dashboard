package com.kinetic.desktop;

import com.qualcomm.robotcore.hardware.configuration.ConfigurationType;
import com.qualcomm.robotcore.hardware.configuration.ConfigurationTypeManager;
import com.qualcomm.robotcore.hardware.configuration.typecontainers.UserConfigurationType;

import java.lang.reflect.Field;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;

/**
 * The device-tag table: every configuration XML tag the simulated robot knows (motors from {@code @MotorType}, servos
 * from {@code @ServoType}, sensors and other devices from {@code @DeviceProperties}, plus FIRST's built-in types),
 * mapped to its configuration type. FIRST's own {@link ConfigurationTypeManager} builds it from the class scan, as on
 * a robot; this class runs the scan if needed and reads the table.
 */
public final class DeviceTags {
    /** The name of the manager's private table, which the drift test checks. */
    static final String TABLE_FIELD = "mapTagToConfigurationType";

    private DeviceTags() { }

    /** Every known tag and its type, sorted by tag. */
    public static Map<String, ConfigurationType> all() {
        DesktopRobot.scanClasses();
        ConfigurationTypeManager m = ConfigurationTypeManager.getInstance();
        try {
            Field f = ConfigurationTypeManager.class.getDeclaredField(TABLE_FIELD);
            f.setAccessible(true);
            @SuppressWarnings("unchecked") Map<String, ConfigurationType> table = (Map<String, ConfigurationType>) f.get(m);
            synchronized (m) {
                return Collections.unmodifiableMap(new TreeMap<>(table));
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("FIRST's ConfigurationTypeManager changed: no " + TABLE_FIELD, e);
        }
    }

    /** Only the tags that come from annotated device classes (not FIRST's built-in types). */
    public static Map<String, UserConfigurationType> annotated() {
        Map<String, UserConfigurationType> out = new TreeMap<>();
        for (Map.Entry<String, ConfigurationType> e : all().entrySet()) {
            if (e.getValue() instanceof UserConfigurationType) out.put(e.getKey(), (UserConfigurationType) e.getValue());
        }
        return Collections.unmodifiableMap(out);
    }

    /** The type for one tag, or null when no class declares it. */
    public static ConfigurationType forTag(String xmlTag) {
        DesktopRobot.scanClasses();
        ConfigurationType t = ConfigurationTypeManager.getInstance().configurationTypeFromTag(xmlTag);
        return t == null || t == com.qualcomm.robotcore.hardware.configuration.BuiltInConfigurationType.UNKNOWN ? null : t;
    }
}
