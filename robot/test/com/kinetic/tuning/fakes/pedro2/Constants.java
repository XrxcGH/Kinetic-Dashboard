package com.kinetic.tuning.fakes.pedro2;

import com.kinetic.tuning.DriveIO;

/** Team-style factories for the Pedro 2.x fakes (synthetic): the drive IO stands in for the HardwareMap. */
public final class Constants {
    private Constants() {
    }

    public static Follower last;

    public static Follower createFollower(DriveIO io) {
        last = new Follower(io);
        return last;
    }

    public static LegacyFollower createLegacy(DriveIO io) {
        return new LegacyFollower();
    }

    public static UncappedFollower createUncapped(DriveIO io) {
        return new UncappedFollower();
    }
}
