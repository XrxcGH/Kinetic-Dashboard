package com.kinetic.adapt.fakes.ftclib;

import java.util.Arrays;
import java.util.Iterator;

/**
 * Synthetic FTCLib-shaped MotorGroup: a Motor whose own {@code motor} field is null and that iterates its motors (the
 * first is the leader). Its inherited getters would fail on a real group, so here they throw.
 */
public class MotorGroup extends Motor implements Iterable<Motor> {
    private final Motor[] group;

    public MotorGroup(Motor leader, Motor... followers) {
        group = new Motor[followers.length + 1];
        group[0] = leader;
        System.arraycopy(followers, 0, group, 1, followers.length);
    }

    @Override
    public Iterator<Motor> iterator() {
        return Arrays.asList(group).iterator();
    }

    @Override
    public int getCurrentPosition() {
        throw new IllegalStateException("the group's own getters must not be read");
    }

    @Override
    public double getCorrectedVelocity() {
        throw new IllegalStateException("the group's own getters must not be read");
    }
}
