package com.kinetic.auto.fakes.foreign;

/** A supplier of fresh FTCLib-shaped commands ({@code get()} declares the command type). */
public final class FtcCommandSupplier {
    public int made;
    public FtcShapedCommand lastMade;

    public FtcShapedCommand get() {
        made++;
        lastMade = new FtcShapedCommand("Fresh " + made, 1);
        return lastMade;
    }
}
