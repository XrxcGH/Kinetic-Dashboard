package com.kinetic.tuning.fakes;

/** A drive built with (HardwareMap, start pose), as a Road Runner drive is (synthetic). */
public final class FakeDrive {
    public final FakeHardwareMap hardwareMap;
    public final FakePose start;

    public FakeDrive(FakeHardwareMap hw, FakePose start) {
        this.hardwareMap = hw;
        this.start = start;
    }
}
