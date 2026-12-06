package com.kinetic.auto.fakes.foreign;

/** Synthetic stand-in: what an Ivy command does when it conflicts with a running one. */
public enum ConflictBehavior {
    OVERRIDE, QUEUE, REJECT
}
