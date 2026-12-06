package com.kinetic.auto.fakes.foreign;

import java.util.Set;

/**
 * Synthetic stand-in for Pedro Pathing Ivy's command interface (written from scratch for the Kinetic tests; only the
 * member shapes KineticCommands reads). It is not at the real path ({@code com.pedropathing.ivy.Command}) because a
 * class there would make {@code KineticCoexist.detect()} report Ivy in every test; the tests hand its name to the
 * package-private {@code KineticCommands.toIvy(String, ...)}. Ivy's real method set is UNVERIFIED.
 */
public interface IvyCommand {
    /** Called once when the command starts. */
    void start();

    /** Called every loop while the command runs. */
    void execute();

    /** True when the command is done. */
    boolean done();

    /** Called once when the command ends. */
    void end(EndCondition condition);

    /** What happens when another command interrupts this one. */
    InterruptedBehavior interruptedBehavior();

    /** What happens when this command is blocked. */
    BlockedBehavior blockedBehavior();

    /** What happens when this command conflicts with a running one. */
    ConflictBehavior conflictBehavior();

    /** Scheduling priority (0 by default). */
    int priority();

    /** The subsystems this command needs. */
    Set<Object> requirements();
}
