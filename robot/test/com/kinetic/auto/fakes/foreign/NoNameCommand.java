package com.kinetic.auto.fakes.foreign;

/** An FTCLib-shaped command without {@code getName()} or {@code name()}: its name is the simple class name. */
public final class NoNameCommand {
    public int initializes;

    public void initialize() {
        initializes++;
    }

    public void execute() {
    }

    public boolean isFinished() {
        return true;
    }

    public void end(boolean interrupted) {
    }
}
