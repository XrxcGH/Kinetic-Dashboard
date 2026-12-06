package com.kinetic.tuning.fakes.pedro3;

import com.kinetic.tuning.DriveIO;

/** Team-style factory for the Pedro Pathing 3 path fakes (synthetic): the drive IO stands in for the HardwareMap. */
public final class Constants {
    private Constants() {
    }

    public static Follower last;

    public static Follower createFollower(DriveIO io) {
        last = new Follower(io);
        return last;
    }
}
