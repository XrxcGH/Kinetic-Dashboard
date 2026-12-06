package com.kinetic.auto.fakes.foreign;

import java.util.Collections;
import java.util.Set;

/**
 * An Ivy-shaped command, written from scratch (member shapes only): {@code start}, {@code execute}, {@code done},
 * {@code end(EndCondition)}, plus {@code schedule}, {@code isScheduled}, and {@code cancel} on a one-command
 * scheduler of its own ({@link #runScheduler}). It is done after {@code runs} executes.
 */
public final class IvyShapedCommand implements IvyCommand {
    public final CallLog log = new CallLog();
    private final int runs;
    private int executed;
    private boolean scheduled;

    public IvyShapedCommand(int runs) {
        this.runs = runs;
    }

    @Override
    public void start() {
        executed = 0;
        log.add("start");
    }

    @Override
    public void execute() {
        log.add("execute");
        executed++;
    }

    @Override
    public boolean done() {
        return runs >= 0 && executed >= runs;
    }

    @Override
    public void end(EndCondition condition) {
        log.add("end(" + condition + ")");
    }

    @Override
    public InterruptedBehavior interruptedBehavior() {
        return InterruptedBehavior.END;
    }

    @Override
    public BlockedBehavior blockedBehavior() {
        return BlockedBehavior.CANCEL;
    }

    @Override
    public ConflictBehavior conflictBehavior() {
        return ConflictBehavior.OVERRIDE;
    }

    @Override
    public int priority() {
        return 0;
    }

    @Override
    public Set<Object> requirements() {
        return Collections.emptySet();
    }

    public void schedule() {
        log.add("schedule");
        scheduled = true;
        start();
    }

    public boolean isScheduled() {
        return scheduled;
    }

    public void cancel() {
        log.add("cancel");
        if (scheduled) end(EndCondition.CANCELED);
        scheduled = false;
    }

    /** One run of its scheduler. */
    public void runScheduler() {
        if (!scheduled) return;
        execute();
        if (done()) {
            scheduled = false;
            end(EndCondition.FINISHED);
        }
    }
}
