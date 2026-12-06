package com.kinetic.auto.fakes.foreign;

/**
 * An FTCLib- and SolversLib-shaped command, written from scratch (member shapes only): the lifecycle
 * {@code initialize}, {@code execute}, {@code isFinished}, {@code end(boolean)}, {@code getName}, and the scheduler
 * calls {@code schedule}, {@code isScheduled}, and {@code cancel} through {@link FakeScheduler}. It finishes after
 * {@code runs} executes (a negative value never finishes).
 */
public class FtcShapedCommand {
    public final CallLog log = new CallLog();
    private final String name;
    private final int runs;
    private int executed;
    /** Part of a group: scheduling it on its own throws. */
    public boolean grouped;
    /** Throw from execute (tests the never-throws rule). */
    public boolean throwInExecute;

    public FtcShapedCommand(String name, int runs) {
        this.name = name;
        this.runs = runs;
    }

    public void initialize() {
        executed = 0;
        log.add("initialize");
    }

    public void execute() {
        log.add("execute");
        if (throwInExecute) throw new IllegalStateException("execute broke");
        executed++;
    }

    public boolean isFinished() {
        return runs >= 0 && executed >= runs;
    }

    public void end(boolean interrupted) {
        log.add("end(" + interrupted + ")");
    }

    public String getName() {
        return name;
    }

    public void schedule() {
        log.add("schedule");
        FakeScheduler.getInstance().schedule(this);
    }

    public boolean isScheduled() {
        return FakeScheduler.getInstance().isScheduled(this);
    }

    public void cancel() {
        log.add("cancel");
        FakeScheduler.getInstance().cancel(this);
    }
}
