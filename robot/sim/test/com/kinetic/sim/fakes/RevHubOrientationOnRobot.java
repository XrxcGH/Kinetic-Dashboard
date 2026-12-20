// SPDX-License-Identifier: Apache-2.0
package com.kinetic.sim.fakes;

/** Stand-in for the SDK's RevHubOrientationOnRobot (synthetic): the two facing enums. */
public final class RevHubOrientationOnRobot {
    public enum LogoFacingDirection { UP, DOWN, FORWARD, BACKWARD, LEFT, RIGHT }

    public enum UsbFacingDirection { UP, DOWN, FORWARD, BACKWARD, LEFT, RIGHT }

    public final LogoFacingDirection logo;
    public final UsbFacingDirection usb;

    public RevHubOrientationOnRobot(LogoFacingDirection logo, UsbFacingDirection usb) {
        this.logo = logo;
        this.usb = usb;
    }
}
