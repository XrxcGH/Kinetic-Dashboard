package com.kinetic.desktop.config;

/**
 * Turns a configuration XML tag into a {@link DeviceKind}. {@link SdkDeviceTags#SDK_12_0} is the built-in table; the
 * desktop SDK can pass one built from FIRST's own {@code @DeviceProperties}, {@code @MotorType}, and {@code @ServoType}
 * annotations, so a device type added in a later SDK is known without a Kinetic table.
 */
public interface DeviceKinds {
    /** The kind of a device tag, or null when the tag is not known. */
    DeviceKind kindOf(String xmlTag);
}
