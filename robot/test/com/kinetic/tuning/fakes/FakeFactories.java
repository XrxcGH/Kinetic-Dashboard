package com.kinetic.tuning.fakes;

/** Team-style factories: one that builds a follower, one that fails, one with no arguments (synthetic). */
public final class FakeFactories {
    private FakeFactories() {
    }

    public static FakeFollower createFollower(FakeHardwareMap hw) {
        return new FakeFollower(hw);
    }

    public static FakeFollower broken(FakeHardwareMap hw) {
        throw new IllegalStateException("motor leftFront was not found");
    }

    public static FakeFollower plain() {
        return new FakeFollower(null);
    }
}
