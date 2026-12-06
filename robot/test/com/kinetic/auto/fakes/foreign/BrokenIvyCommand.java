package com.kinetic.auto.fakes.foreign;

/** An Ivy-like interface whose {@code interruptedBehavior()} enum has no END constant: toIvy returns null. */
public interface BrokenIvyCommand {
    void start();

    void execute();

    boolean done();

    BlockedBehavior interruptedBehavior();
}
