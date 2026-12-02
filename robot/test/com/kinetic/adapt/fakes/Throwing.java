package com.kinetic.adapt.fakes;

/** A fake follower whose pose() throws, to check that adapters log once and never throw. */
public class Throwing {
    public int calls;

    public Object pose() {
        calls++;
        throw new IllegalStateException("localizer not ready");
    }
}
