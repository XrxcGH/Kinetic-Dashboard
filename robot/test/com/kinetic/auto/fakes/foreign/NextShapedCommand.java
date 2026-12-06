package com.kinetic.auto.fakes.foreign;

/**
 * A NextFTC 1-shaped command, written from scratch (member shapes only): {@code start}, {@code update},
 * {@code isDone}, {@code stop(boolean)}, and {@code name()}. It is done after {@code runs} updates.
 */
public final class NextShapedCommand {
    public final CallLog log = new CallLog();
    private final String name;
    private final int runs;
    private int updates;

    public NextShapedCommand(String name, int runs) {
        this.name = name;
        this.runs = runs;
    }

    public void start() {
        updates = 0;
        log.add("start");
    }

    public void update() {
        log.add("update");
        updates++;
    }

    public boolean isDone() {
        return runs >= 0 && updates >= runs;
    }

    public void stop(boolean interrupted) {
        log.add("stop(" + interrupted + ")");
    }

    public String name() {
        return name;
    }
}
